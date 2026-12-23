import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../../../Config/env';
import { sequelize } from '../../../Config/database';
import { generateTemplate } from './template-generator';
import {
  isOfficialEmployeeCode,
  normalizeAssetInventoryStatus,
  normalizeAssignmentStatus,
  normalizeEmployeeCode,
  uniqueEmailForEmployeeCode,
} from './assignment-normalization';

function argument(name: string): string | null {
  const prefix = `--${name}=`;
  const value = process.argv.find((item) => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : null;
}

function text(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date)
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  if (typeof value === 'object') {
    const object = value as { text?: unknown; result?: unknown };
    if (object.text != null) return String(object.text).trim();
    if (object.result != null) return String(object.result).trim();
  }
  return String(value).trim();
}

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function employeeIdentityKey(employeeCode: string, name: string): string {
  return employeeCode ? `code:${employeeCode.toUpperCase()}` : `name:${normalizeName(name)}`;
}

function isMeaningfulDescriptor(value: string): boolean {
  return value !== '' && !['-', 'n/a', 'na', 'unknown'].includes(value.trim().toLowerCase());
}

function normalizeDate(value: unknown): string {
  const source = text(value);
  if (!source || source === '-' || /^blank$/i.test(source)) return '';
  if (value instanceof Date) return text(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(source)) {
    const parsed = new Date(`${source}T00:00:00Z`);
    return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === source
      ? source
      : '';
  }
  const match = source.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      day > 0 &&
      month > 0 &&
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
    ) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return '';
  }
  const parsed = new Date(source);
  return Number.isNaN(parsed.valueOf()) ? '' : text(parsed);
}

function headerIndex(headers: string[], pattern: RegExp): number {
  return headers.findIndex((header) =>
    typeof header === 'string' ? pattern.test(header.trim()) : false,
  );
}

async function main() {
  if (env.DB_DATABASE !== 'hardware_store_v2')
    throw new Error('Refusing consolidation: effective database must be hardware_store_v2');
  const resourcesPath = argument('resources');
  const loginPath = argument('logins');
  const hardwarePath = argument('hardware');
  const output = argument('output');
  const employeeMappingsPath = argument('employee-mappings');
  if (!resourcesPath || !loginPath || !hardwarePath)
    throw new Error('Supply --resources=PATH --logins=PATH --hardware=PATH');
  if (!fs.existsSync(resourcesPath) || !fs.existsSync(loginPath) || !fs.existsSync(hardwarePath))
    throw new Error('One or more source workbooks do not exist');
  if (employeeMappingsPath && !fs.existsSync(employeeMappingsPath))
    throw new Error('Approved employee mapping file does not exist');

  const resolvedOutput =
    output ||
    path.resolve(process.cwd(), '../../.migration-output/Hardware_Migration_Consolidated.xlsx');
  await generateTemplate(resolvedOutput, false);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(resolvedOutput);

  const resources = new ExcelJS.Workbook();
  await resources.xlsx.readFile(resourcesPath);
  const loginBook = new ExcelJS.Workbook();
  await loginBook.xlsx.readFile(loginPath);
  const hardware = new ExcelJS.Workbook();
  await hardware.xlsx.readFile(hardwarePath);

  const codeByName = new Map<string, string>();
  const ambiguousCodeNames = new Set<string>();
  const approvedMappings = employeeMappingsPath
    ? (JSON.parse(fs.readFileSync(employeeMappingsPath, 'utf8')) as unknown)
    : [];
  if (!Array.isArray(approvedMappings))
    throw new Error('Approved employee mappings must be a JSON array');
  for (const [index, entry] of approvedMappings.entries()) {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !('employee_name' in entry) ||
      !('employee_code' in entry) ||
      typeof entry.employee_name !== 'string' ||
      typeof entry.employee_code !== 'string'
    ) {
      throw new Error(`Approved employee mapping ${index + 1} has an invalid shape`);
    }
    const name = entry.employee_name.trim();
    const code = normalizeEmployeeCode(entry.employee_code);
    if (!name || !code)
      throw new Error(`Approved employee mapping ${index + 1} has an invalid name or company code`);
    const key = normalizeName(name);
    const previous = codeByName.get(key);
    if (previous && previous !== code) {
      throw new Error(`Approved employee mappings conflict for normalized name '${name}'`);
    }
    codeByName.set(key, code);
  }
  for (const sheetName of ['DTL EMP Assigned Hardware', 'DTL Left EMP Hardware History']) {
    const sheet = resources.worksheets.find((item) => item.name === sheetName);
    if (!sheet) continue;
    let name = '';
    let code = '';
    for (let rowNumber = 3; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      const currentName = text(row.getCell(1).value);
      if (currentName && normalizeName(currentName) !== normalizeName(name)) code = '';
      if (currentName) name = currentName;
      const currentCode = text(row.getCell(2).value);
      if (currentCode) code = currentCode;
      const normalizedCode = normalizeEmployeeCode(code);
      if (!name || !normalizedCode) continue;
      const nameKey = normalizeName(name);
      const priorCode = codeByName.get(nameKey);
      if (priorCode && priorCode !== normalizedCode) ambiguousCodeNames.add(nameKey);
      else codeByName.set(nameKey, normalizedCode);
    }
  }
  const sourceCodeForName = (name: string): string => {
    const key = normalizeName(name);
    return ambiguousCodeNames.has(key) ? '' : (codeByName.get(key) ?? '');
  };

  const [dbEmployees] = await sequelize.query(
    `SELECT e.id,e.employee_code,e.first_name,e.last_name,e.email,e.employment_status,
            d.name department,ds.name designation,l.name location
     FROM employees e
     LEFT JOIN departments d ON d.id=e.department_id
     LEFT JOIN designations ds ON ds.id=e.designation_id
     LEFT JOIN locations l ON l.id=e.location_id
     WHERE e.status<>2 ORDER BY e.id`,
  );

  const employeeSheet = workbook.getWorksheet('02 Employees');
  const loginSheet = workbook.getWorksheet('15 Employee Logins');
  const correctionSheet = workbook.getWorksheet('13 Employee Code Corrections');
  const issueSheet = workbook.getWorksheet('14 Data Issues');
  const seenEmployees = new Set<string>();
  const emailCandidates = new Map<string, Set<string>>();
  const emailConflicts = new Set<string>();
  const emailCandidatesByCode = new Map<string, Set<string>>();
  const emailConflictsByCode = new Set<string>();
  const employeeCodeCandidatesByEmail = new Map<string, Set<string>>();
  const activeSheet = loginBook.worksheets.find((sheet) => sheet.name === 'DTL Emp Details');
  const resignedSheet = loginBook.worksheets.find((sheet) => sheet.name === 'Resign Emp Details');
  const addEmailCandidate = (name: string, email: string, employeeCode = '') => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
    const normalizedEmail = email.toLowerCase();
    const code = normalizeEmployeeCode(employeeCode);
    if (code) {
      const codeCandidates = emailCandidatesByCode.get(code) ?? new Set<string>();
      codeCandidates.add(normalizedEmail);
      emailCandidatesByCode.set(code, codeCandidates);
      if (codeCandidates.size > 1) emailConflictsByCode.add(code);
    }
    if (!name) return;
    const key = normalizeName(name);
    const nameCandidates = emailCandidates.get(key) ?? new Set<string>();
    nameCandidates.add(normalizedEmail);
    emailCandidates.set(key, nameCandidates);
    if (nameCandidates.size > 1) emailConflicts.add(key);
  };
  const addSourceEmployeeCode = (
    name: string,
    code: string,
    sheetName: string,
    rowNumber: number,
  ) => {
    const normalizedCode = normalizeEmployeeCode(code);
    if (!name || !normalizedCode) return;
    const key = normalizeName(name);
    const priorCode = codeByName.get(key);
    if (priorCode && priorCode !== normalizedCode) {
      ambiguousCodeNames.add(key);
      issueSheet?.addRow([
        `employee-code-conflict-${sheetName}-${rowNumber}`,
        sheetName,
        rowNumber,
        'employee_code',
        'Conflicting company employee codes for the same exact normalized name',
        'Confirm the correct company-issued employee code',
        '',
      ]);
      return;
    }
    codeByName.set(key, normalizedCode);
  };
  const addCodeForEmail = (email: string, code: string) => {
    const normalizedCode = normalizeEmployeeCode(code);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !normalizedCode) return;
    const key = email.toLowerCase();
    const candidates = employeeCodeCandidatesByEmail.get(key) ?? new Set<string>();
    candidates.add(normalizedCode);
    employeeCodeCandidatesByEmail.set(key, candidates);
  };
  const emailSheet = loginBook.worksheets.find((sheet) => sheet.name === 'New Email List');
  if (emailSheet) {
    const headers = (emailSheet.getRow(1).values as unknown[]).slice(1).map(text);
    const nameIndex = headerIndex(headers, /^new emp name$/i);
    const emailIndex = headerIndex(headers, /^new email id/i);
    for (let rowNumber = 2; rowNumber <= emailSheet.rowCount; rowNumber += 1) {
      const row = emailSheet.getRow(rowNumber);
      const name = nameIndex >= 0 ? text(row.getCell(nameIndex + 1).value) : '';
      const email = emailIndex >= 0 ? text(row.getCell(emailIndex + 1).value).toLowerCase() : '';
      addEmailCandidate(name, email);
    }
  }
  const googleEmailColumns = (
    sheet: ExcelJS.Worksheet | undefined,
    headerRow: number,
    groupHeaderRow: number,
    groupName: string,
  ) => {
    if (!sheet) return [];
    const columns: number[] = [];
    for (let column = 1; column <= sheet.columnCount; column += 1) {
      const group = text(sheet.getRow(groupHeaderRow).getCell(column).value);
      const header = text(sheet.getRow(headerRow).getCell(column).value);
      if (group.toLowerCase() === groupName.toLowerCase() && /^email$/i.test(header))
        columns.push(column);
    }
    return columns;
  };
  if (activeSheet) {
    const emailColumns = googleEmailColumns(activeSheet, 2, 1, 'Google Details');
    let nameColumn = 0;
    let codeColumn = 0;
    for (let column = 1; column <= activeSheet.columnCount; column += 1) {
      const header = text(activeSheet.getRow(2).getCell(column).value);
      if (/^name$/i.test(header)) nameColumn ||= column;
      if (/^employee code$/i.test(header)) codeColumn ||= column;
    }
    for (let rowNumber = 3; rowNumber <= activeSheet.rowCount; rowNumber += 1) {
      const row = activeSheet.getRow(rowNumber);
      if (!nameColumn || !codeColumn) break;
      const name = text(row.getCell(nameColumn).value);
      const code = text(row.getCell(codeColumn).value);
      if (!name || /^name$/i.test(name)) continue;
      addSourceEmployeeCode(name, code, activeSheet.name, rowNumber);
      for (const column of emailColumns) {
        const email = text(row.getCell(column).value).toLowerCase();
        addEmailCandidate(name, email, code);
        addCodeForEmail(email, code);
      }
    }
  }
  const emailMap = new Map(
    [...emailCandidates.entries()]
      .filter(([, candidates]) => candidates.size === 1)
      .map(([name, candidates]) => [name, [...candidates][0] as string]),
  );
  const loginCandidates = new Map<
    string,
    { employeeCode: string; email: string; status: string; action: string; remarks: string }
  >();
  const ambiguousLoginCodes = new Set<string>();
  const queueLogin = (
    employeeCode: string,
    email: string,
    status: string,
    action: string,
    remarks: string,
    sourceSheet: string,
    sourceRow: number,
  ) => {
    const key = employeeCode.toUpperCase();
    if (ambiguousLoginCodes.has(key)) return;
    const candidate = { employeeCode: key, email, status, action, remarks };
    const existing = loginCandidates.get(key);
    if (existing && JSON.stringify(existing) !== JSON.stringify(candidate)) {
      loginCandidates.delete(key);
      ambiguousLoginCodes.add(key);
      issueSheet?.addRow([
        `login-conflict-${key}`,
        sourceSheet,
        sourceRow,
        'employee_login',
        'Conflicting login status or email for the same company employee code',
        'Confirm the employee account and employment status',
        '',
      ]);
      return;
    }
    loginCandidates.set(key, candidate);
  };
  const sourceCodeForEmail = (email: string): string => {
    const candidates = employeeCodeCandidatesByEmail.get(email.toLowerCase());
    return candidates?.size === 1 ? ([...candidates][0] ?? '') : '';
  };
  const sourceEmailForCode = (employeeCode: string): string => {
    const code = normalizeEmployeeCode(employeeCode);
    if (!code || emailConflictsByCode.has(code)) return '';
    return uniqueEmailForEmployeeCode(code, emailCandidatesByCode) ?? '';
  };
  const sourceEmploymentStatuses = new Map<string, Set<'active' | 'resigned'>>();
  const sourceEmploymentStatusesByName = new Map<string, Set<'active' | 'resigned'>>();
  const addEmploymentStatus = (name: string, code: string, status: 'active' | 'resigned') => {
    const nameKey = normalizeName(name);
    if (nameKey) {
      const nameStatuses =
        sourceEmploymentStatusesByName.get(nameKey) ?? new Set<'active' | 'resigned'>();
      nameStatuses.add(status);
      sourceEmploymentStatusesByName.set(nameKey, nameStatuses);
    }
    const normalizedCode = normalizeEmployeeCode(code);
    if (!normalizedCode) return;
    const key = normalizedCode;
    const statuses = sourceEmploymentStatuses.get(key) ?? new Set<'active' | 'resigned'>();
    statuses.add(status);
    sourceEmploymentStatuses.set(key, statuses);
  };
  if (activeSheet) {
    let nameColumn = 0;
    let codeColumn = 0;
    for (let column = 1; column <= activeSheet.columnCount; column += 1) {
      const header = text(activeSheet.getRow(2).getCell(column).value);
      if (/^name$/i.test(header)) nameColumn ||= column;
      if (/^employee code$/i.test(header)) codeColumn ||= column;
    }
    if (nameColumn && codeColumn) {
      for (let rowNumber = 3; rowNumber <= activeSheet.rowCount; rowNumber += 1) {
        const row = activeSheet.getRow(rowNumber);
        const name = text(row.getCell(nameColumn).value);
        if (!name || /^name$/i.test(name)) continue;
        const code =
          normalizeEmployeeCode(text(row.getCell(codeColumn).value)) ||
          sourceCodeForName(name) ||
          '';
        addEmploymentStatus(name, code, 'active');
      }
    }
  }
  if (resignedSheet) {
    let nameColumn = 0;
    for (let column = 1; column <= resignedSheet.columnCount; column += 1) {
      if (/^name$/i.test(text(resignedSheet.getRow(2).getCell(column).value))) {
        nameColumn = column;
        break;
      }
    }
    if (nameColumn) {
      for (let rowNumber = 3; rowNumber <= resignedSheet.rowCount; rowNumber += 1) {
        const name = text(resignedSheet.getRow(rowNumber).getCell(nameColumn).value);
        if (!name || /^name$/i.test(name)) continue;
        addEmploymentStatus(name, sourceCodeForName(name), 'resigned');
      }
    }
  }

  for (const row of dbEmployees as any[]) {
    const dbCode = String(row.employee_code);
    const name = `${String(row.first_name)} ${String(row.last_name)}`.trim();
    const sourceNameCode = sourceCodeForName(name);
    const sourceEmailCode = sourceCodeForEmail(String(row.email ?? ''));
    const sourceCode =
      sourceNameCode && sourceEmailCode && sourceNameCode !== sourceEmailCode
        ? ''
        : sourceEmailCode ||
          sourceNameCode ||
          (isOfficialEmployeeCode(dbCode) ? dbCode.toUpperCase() : '');
    if (sourceNameCode && sourceEmailCode && sourceNameCode !== sourceEmailCode) {
      issueSheet?.addRow([
        `employee-identity-conflict-${row.id}`,
        'Database employee',
        Number(row.id),
        'employee_identity',
        'Exact employee name and verified email resolve to different company employee codes',
        'Confirm employee identity and code correction',
        '',
      ]);
    }
    const sourceStatuses =
      sourceEmploymentStatusesByName.get(normalizeName(name)) ??
      (sourceCode ? sourceEmploymentStatuses.get(sourceCode) : undefined);
    if (sourceStatuses && sourceStatuses.size > 1) {
      issueSheet?.addRow([
        `employment-status-conflict-${row.id}`,
        'Employee login workbook',
        Number(row.id),
        'employment_status',
        'Employee appears in both active and resigned source sections',
        'Confirm current employment status before provisioning or disabling access',
        '',
      ]);
    }
    if (sourceCode && dbCode !== sourceCode) {
      correctionSheet?.addRow([
        dbCode,
        sourceCode,
        name,
        sourceEmailCode ? String(row.email ?? '') : (emailMap.get(normalizeName(name)) ?? ''),
        `employee-code-${row.id}`,
        'Verified by consolidated source workbook',
      ]);
    } else if (!sourceCode && !isOfficialEmployeeCode(dbCode)) {
      correctionSheet?.addRow([
        dbCode,
        '',
        name,
        emailMap.get(normalizeName(name)) ?? '',
        `employee-code-review-${row.id}`,
        'No deterministic company-code mapping found; owner confirmation required',
      ]);
      issueSheet?.addRow([
        `employee-code-review-${row.id}`,
        'Database employees',
        Number(row.id),
        'employee_code_correction',
        'Existing placeholder employee code has no verified source-code match',
        'Provide the actual company-issued DTL-EMP-XXXX or DTL-INT-XXX code',
        '',
      ]);
    }
    employeeSheet?.addRow([
      sourceCode || dbCode,
      row.first_name,
      row.last_name,
      row.email,
      '',
      row.department ?? '',
      row.designation ?? '',
      row.location ?? '',
      '',
      '',
      sourceStatuses && sourceStatuses.size > 1
        ? 'unknown'
        : sourceStatuses?.size === 1
          ? [...sourceStatuses][0]
          : row.employment_status === 3
            ? 'resigned'
            : row.employment_status === 4
              ? 'exited'
              : 'active',
      '',
      '',
    ]);
    seenEmployees.add(employeeIdentityKey(sourceCode || dbCode, name));
  }

  if (activeSheet) {
    const headers = (activeSheet.getRow(2).values as unknown[]).slice(1).map(text);
    const nameIndex = headerIndex(headers, /^name$/i);
    const codeIndex = headerIndex(headers, /^employee code$/i);
    for (let rowNumber = 3; rowNumber <= activeSheet.rowCount; rowNumber += 1) {
      const row = activeSheet.getRow(rowNumber);
      const name = nameIndex >= 0 ? text(row.getCell(nameIndex + 1).value) : '';
      const sourceCode = codeIndex >= 0 ? text(row.getCell(codeIndex + 1).value) : '';
      if (!name || /^name$/i.test(name)) continue;
      const verifiedCode = normalizeEmployeeCode(sourceCode) || sourceCodeForName(name) || '';
      if (
        !sourceCodeForName(name) &&
        isOfficialEmployeeCode(verifiedCode) &&
        !ambiguousCodeNames.has(normalizeName(name))
      ) {
        codeByName.set(normalizeName(name), verifiedCode.toUpperCase());
      }
      const nameKey = normalizeName(name);
      const identityKey = employeeIdentityKey(verifiedCode, name);
      const sourceStatuses = sourceEmploymentStatusesByName.get(nameKey);
      if (!verifiedCode) {
        if (!seenEmployees.has(identityKey)) {
          const nameParts = name.split(/\s+/);
          employeeSheet?.addRow([
            '',
            nameParts[0] || '',
            nameParts.slice(1).join(' ') || '',
            emailMap.get(nameKey) || '',
            '',
            '',
            '',
            '',
            '',
            '',
            sourceStatuses?.size === 2 ? 'unknown' : 'active',
            '',
            `Source ${activeSheet.name} row ${rowNumber}`,
          ]);
          issueSheet?.addRow([
            `employee-code-${rowNumber}`,
            activeSheet.name,
            rowNumber,
            'employee',
            'Verified company employee code is missing or ambiguous',
            'Provide the verified company-issued DTL-EMP-XXXX or DTL-INT-XXX code',
            '',
          ]);
          seenEmployees.add(identityKey);
        }
        continue;
      }
      if (!seenEmployees.has(identityKey)) {
        const nameParts = name.split(/\s+/);
        const employmentConflict =
          sourceStatuses?.size === 2 || (sourceEmploymentStatuses.get(verifiedCode)?.size ?? 0) > 1;
        employeeSheet?.addRow([
          verifiedCode,
          nameParts[0] || '',
          nameParts.slice(1).join(' ') || '',
          emailMap.get(normalizeName(name)) || '',
          '',
          '',
          '',
          '',
          '',
          '',
          employmentConflict ? 'unknown' : 'active',
          '',
          `Source ${activeSheet.name} row ${rowNumber}`,
        ]);
      }
      seenEmployees.add(identityKey);
    }
  }

  const employeeNamesByCode = new Map<string, Set<string>>();
  for (const [name, code] of codeByName) {
    if (ambiguousCodeNames.has(name)) continue;
    const key = code.toUpperCase();
    const names = employeeNamesByCode.get(key) ?? new Set<string>();
    names.add(name);
    employeeNamesByCode.set(key, names);
  }
  const ambiguousEmployeeCodes = new Set(
    [...employeeNamesByCode.entries()].filter(([, names]) => names.size > 1).map(([code]) => code),
  );
  if (activeSheet) {
    const reportedLoginIssues = new Set<string>();
    const headers = (activeSheet.getRow(2).values as unknown[]).slice(1).map(text);
    const nameIndex = headerIndex(headers, /^name$/i);
    const codeIndex = headerIndex(headers, /^employee code$/i);
    for (let rowNumber = 3; rowNumber <= activeSheet.rowCount; rowNumber += 1) {
      const row = activeSheet.getRow(rowNumber);
      const name = nameIndex >= 0 ? text(row.getCell(nameIndex + 1).value) : '';
      if (!name || /^name$/i.test(name)) continue;
      const sourceCode = codeIndex >= 0 ? text(row.getCell(codeIndex + 1).value) : '';
      const employeeCode = normalizeEmployeeCode(sourceCode) || sourceCodeForName(name) || '';
      const nameKey = normalizeName(name);
      const codeEmail = sourceEmailForCode(employeeCode);
      const nameEmail = emailMap.get(nameKey) ?? '';
      const conflictingEmail =
        emailConflictsByCode.has(employeeCode) ||
        (codeEmail ? Boolean(nameEmail && codeEmail !== nameEmail) : emailConflicts.has(nameKey));
      const email = codeEmail || nameEmail;
      const employmentConflict =
        sourceEmploymentStatusesByName.get(nameKey)?.size === 2 ||
        (employeeCode && (sourceEmploymentStatuses.get(employeeCode)?.size ?? 0) > 1);
      if (!employeeCode) continue;
      const codeConflict = ambiguousEmployeeCodes.has(employeeCode.toUpperCase());
      if (!email || conflictingEmail || employmentConflict || codeConflict) {
        if (!reportedLoginIssues.has(nameKey)) {
          const reason = codeConflict
            ? 'Company employee code maps to multiple distinct identities; login provisioning held'
            : employmentConflict
              ? 'Employee appears in both active and resigned source sections; login provisioning held'
              : conflictingEmail
                ? 'Conflicting company email sources; login provisioning held'
                : 'Verified company email missing; login provisioning held';
          issueSheet?.addRow([
            `active-login-${rowNumber}`,
            activeSheet.name,
            rowNumber,
            'employee_login',
            reason,
            codeConflict
              ? 'Confirm the company code and employee identity'
              : employmentConflict
                ? 'Confirm current employment status'
                : 'Confirm the verified company email address',
            '',
          ]);
          reportedLoginIssues.add(nameKey);
        }
        continue;
      }
      queueLogin(
        employeeCode,
        email,
        'active',
        'create',
        'Provision only after owner approval',
        activeSheet.name,
        rowNumber,
      );
    }
  }

  if (resignedSheet) {
    const reportedResignedIssues = new Set<string>();
    const headers = (resignedSheet.getRow(2).values as unknown[]).slice(1).map(text);
    const nameIndex = headerIndex(headers, /^name$/i);
    for (let rowNumber = 3; rowNumber <= resignedSheet.rowCount; rowNumber += 1) {
      const row = resignedSheet.getRow(rowNumber);
      const name = nameIndex >= 0 ? text(row.getCell(nameIndex + 1).value) : '';
      if (!name || /^name$/i.test(name)) continue;
      const employeeCode = sourceCodeForName(name);
      const email = emailMap.get(normalizeName(name));
      const nameKey = normalizeName(name);
      const identityKey = employeeIdentityKey(employeeCode, name);
      const alreadyRepresented = seenEmployees.has(identityKey);
      const sourceStatuses = sourceEmploymentStatusesByName.get(nameKey);
      if (!alreadyRepresented) {
        employeeSheet?.addRow([
          employeeCode,
          name.split(/\s+/)[0] || '',
          name.split(/\s+/).slice(1).join(' ') || '',
          email || '',
          '',
          '',
          '',
          '',
          '',
          '',
          sourceStatuses?.size === 2 ? 'unknown' : 'resigned',
          '',
          `Source ${resignedSheet.name} row ${rowNumber}`,
        ]);
      }
      seenEmployees.add(identityKey);
      const employmentConflict =
        sourceStatuses?.size === 2 ||
        (employeeCode && (sourceEmploymentStatuses.get(employeeCode)?.size ?? 0) > 1);
      const codeConflict = employeeCode && ambiguousEmployeeCodes.has(employeeCode.toUpperCase());
      if (employeeCode && !employmentConflict && !codeConflict) {
        queueLogin(
          employeeCode,
          email ?? '',
          'resigned',
          'disable',
          'Disable linked employee account if one exists; no login email required',
          resignedSheet.name,
          rowNumber,
        );
      } else if (employeeCode && (employmentConflict || codeConflict)) {
        if (!reportedResignedIssues.has(nameKey)) {
          issueSheet?.addRow([
            `resigned-${rowNumber}`,
            resignedSheet.name,
            rowNumber,
            'resigned_employee',
            codeConflict
              ? 'Company employee code maps to multiple distinct identities; account deactivation held'
              : 'Employee appears in both active and resigned source sections; account deactivation held',
            codeConflict
              ? 'Confirm the company code and employee identity'
              : 'Confirm current employment status',
            '',
          ]);
          reportedResignedIssues.add(nameKey);
        }
      } else if (!employeeCode && !reportedResignedIssues.has(nameKey)) {
        issueSheet?.addRow([
          `resigned-${rowNumber}`,
          resignedSheet.name,
          rowNumber,
          'resigned_employee',
          'Employee code missing; historical employee identity requires review',
          'Provide the verified company-issued employee code to preserve and link this history',
          '',
        ]);
        reportedResignedIssues.add(nameKey);
      }
    }
  }

  const employeeHeaders = (employeeSheet?.getRow(1).values as unknown[] | undefined)
    ?.slice(1)
    .map(text);
  const employeeIndex = (name: string) => employeeHeaders?.indexOf(name) ?? -1;
  const loginRowsByCode = new Set(loginCandidates.keys());
  if (employeeSheet && employeeHeaders) {
    for (let rowNumber = 2; rowNumber <= employeeSheet.rowCount; rowNumber += 1) {
      const row = employeeSheet.getRow(rowNumber);
      const code = text(row.getCell(employeeIndex('employee_code') + 1).value);
      const employeeCode = normalizeEmployeeCode(code);
      const employmentStatus = text(
        row.getCell(employeeIndex('employment_status') + 1).value,
      ).toLowerCase();
      if (
        !employeeCode ||
        !['active', 'unknown'].includes(employmentStatus) ||
        loginRowsByCode.has(employeeCode)
      )
        continue;
      const firstName = text(row.getCell(employeeIndex('first_name') + 1).value);
      const lastName = text(row.getCell(employeeIndex('last_name') + 1).value);
      const employeeName = `${firstName} ${lastName}`.trim();
      const nameKey = normalizeName(employeeName);
      const codeEmail = sourceEmailForCode(employeeCode);
      const nameEmail = emailMap.get(nameKey) ?? '';
      const conflictingEmail =
        emailConflictsByCode.has(employeeCode) ||
        (codeEmail ? Boolean(nameEmail && codeEmail !== nameEmail) : emailConflicts.has(nameKey));
      const sourceStatuses = sourceEmploymentStatuses.get(employeeCode);
      const sourceStatusConflict = sourceStatuses?.size === 2;
      const identityConflict =
        ambiguousLoginCodes.has(employeeCode) || ambiguousEmployeeCodes.has(employeeCode);
      if (identityConflict) {
        const reason =
          'Company employee code maps to multiple distinct identities; login provisioning held';
        loginCandidates.set(employeeCode, {
          employeeCode,
          email: '',
          status: employmentStatus,
          action: 'hold',
          remarks: `Source 02 Employees row ${rowNumber}: ${reason}`,
        });
        issueSheet?.addRow([
          `login-hold-${employeeCode}`,
          '02 Employees',
          rowNumber,
          'employee_login',
          reason,
          'Confirm the company code and employee identity before provisioning',
          '',
        ]);
        loginRowsByCode.add(employeeCode);
        continue;
      }
      if (
        employmentStatus === 'active' &&
        !sourceStatusConflict &&
        !conflictingEmail &&
        (codeEmail || nameEmail)
      ) {
        queueLogin(
          employeeCode,
          codeEmail || nameEmail,
          'active',
          'create',
          'Provision only after owner approval',
          '02 Employees',
          rowNumber,
        );
        loginRowsByCode.add(employeeCode);
        continue;
      }
      const reason =
        sourceStatusConflict || employmentStatus === 'unknown'
          ? 'Employment status is unresolved; login provisioning held'
          : conflictingEmail
            ? 'Conflicting company email sources; login provisioning held'
            : 'No unique verified company email could be matched; login provisioning held';
      queueLogin(
        employeeCode,
        '',
        sourceStatusConflict ? 'unknown' : employmentStatus,
        'hold',
        `Source 02 Employees row ${rowNumber}: ${reason}`,
        '02 Employees',
        rowNumber,
      );
      issueSheet?.addRow([
        `login-hold-${employeeCode}`,
        '02 Employees',
        rowNumber,
        'employee_login',
        reason,
        'Confirm the official company email and identity, or explicitly leave login access unprovisioned',
        '',
      ]);
      loginRowsByCode.add(employeeCode);
    }
  }

  for (const candidate of loginCandidates.values()) {
    loginSheet?.addRow([
      candidate.employeeCode,
      candidate.email,
      candidate.status,
      candidate.action,
      candidate.remarks,
    ]);
  }

  const categorySheet = workbook.getWorksheet('06 Asset Categories');
  const assetSheet = workbook.getWorksheet('07 Assets');
  const assignmentSheet = workbook.getWorksheet('09 Asset Assignments');
  const quantitySheet = workbook.getWorksheet('10 Quantity Resources');
  const movementSheet = workbook.getWorksheet('11 Quantity Stock Movements');
  const allocationSheet = workbook.getWorksheet('12 Quantity Allocations');
  const seenAssetTags = new Set<string>();
  const seenQuantityResources = new Set<string>();
  const seenAssignmentEvidence = new Map<string, string>();

  function addAssignmentCandidate(record: {
    referencePrefix: string;
    sourceSheet: string;
    sourceRow: number;
    group: number;
    employeeName: string;
    employeeCode: string;
    assetTag: string;
    assignedDate: unknown;
    returnedDate: unknown;
    status: string;
    historical: boolean;
    remarks: string;
  }) {
    const reference = `${record.referencePrefix}-${record.sourceRow}-${record.group}`;
    const assignedDate = normalizeDate(record.assignedDate);
    const returnedDate = normalizeDate(record.returnedDate);
    const assignmentStatus = normalizeAssignmentStatus(
      record.status,
      record.historical,
      Boolean(returnedDate),
    );
    if (!record.employeeCode) {
      issueSheet?.addRow([
        `assignment-employee-${reference}`,
        record.sourceSheet,
        record.sourceRow,
        'employee_assignment',
        `Unresolved employee identity: ${record.employeeName || '(blank)'}`,
        '',
        '',
      ]);
    }
    const assignedSource = text(record.assignedDate);
    const returnedSource = text(record.returnedDate);
    const hasAssignedSource = assignedSource !== '' && assignedSource !== '-';
    const hasReturnedSource = returnedSource !== '' && returnedSource !== '-';
    if (hasAssignedSource && !assignedDate) {
      issueSheet?.addRow([
        `assignment-date-${reference}`,
        record.sourceSheet,
        record.sourceRow,
        'employee_assignment',
        'Assignment date is not a supported date value',
        '',
        '',
      ]);
    }
    if (hasReturnedSource && !returnedDate) {
      issueSheet?.addRow([
        `return-date-${reference}`,
        record.sourceSheet,
        record.sourceRow,
        'employee_assignment',
        'Return date is not a supported date value',
        '',
        '',
      ]);
    }
    if (!assignmentStatus) {
      issueSheet?.addRow([
        `assignment-status-${reference}`,
        record.sourceSheet,
        record.sourceRow,
        'employee_assignment',
        `Unrecognized assignment status: ${record.status || '(blank)'}`,
        '',
        '',
      ]);
    }

    const identity =
      record.employeeCode ||
      normalizeName(record.employeeName) ||
      `unresolved:${record.sourceSheet}:${record.sourceRow}`;
    const evidenceKey = [
      identity,
      record.assetTag.trim().toLowerCase(),
      assignedDate,
      returnedDate,
      assignmentStatus ?? '',
    ].join('|');
    const duplicateOf =
      assignedDate || returnedDate ? seenAssignmentEvidence.get(evidenceKey) : undefined;
    if (duplicateOf) {
      issueSheet?.addRow([
        `duplicate-assignment-${reference}`,
        record.sourceSheet,
        record.sourceRow,
        'employee_assignment',
        `Potential duplicate assignment event; compare with ${duplicateOf}`,
        'Confirm whether these rows describe the same physical assignment',
        '',
      ]);
      return;
    }
    if (assignedDate || returnedDate) seenAssignmentEvidence.set(evidenceKey, reference);
    assignmentSheet?.addRow([
      reference,
      record.employeeCode,
      record.assetTag,
      assignedDate,
      returnedDate,
      assignmentStatus ?? '',
      '',
      '',
      '',
      [record.remarks, `Source ${record.sourceSheet} row ${record.sourceRow} group ${record.group}`]
        .filter(Boolean)
        .join('; '),
    ]);
  }

  const categoryBySheet: Record<string, string> = {
    Laptops: 'Laptop',
    Tablet: 'Tablets',
    'Laptop Charges': 'Batteries & Chargers',
    'CPU & Desktop': 'Desktop Computer',
    Screens: 'Monitor & Display',
    KeyBoards: 'Keyboard & Mouse',
    Mouses: 'Keyboard & Mouse',
    Connectors: 'Cables & Connectors',
    Cables: 'Cables & Connectors',
    'Laptop Stands': 'Laptop Accessories',
    Chairs: 'Office Chairs',
    ACs: 'Air Conditioning',
    Others: 'Other Assets',
    HHD: 'Storage Devices',
    'Pen Drive': 'Storage Devices',
  };

  const [databaseQuantityRows] = await sequelize.query(
    `SELECT q.id,q.code,q.name,c.name category,l.name location
     FROM quantity_resource_items q
     LEFT JOIN asset_categories c ON c.id=q.category_id
     LEFT JOIN locations l ON l.id=q.location_id
     WHERE q.status<>2 ORDER BY q.id`,
  );
  const databaseQuantityResources = databaseQuantityRows as Array<{
    id: number;
    code: string;
    name: string;
    category: string | null;
    location: string | null;
  }>;
  const sourceQuantityCodes = new Map<string, string>();
  const ensureQuantityResource = (
    categoryName: string,
    resourceName: string,
    brand: string,
    model: string,
    sourceSheet: string,
    sourceRow: number,
  ): string => {
    const descriptor = [categoryName, resourceName, brand, model]
      .map((value) => value.trim().toLowerCase())
      .join('|');
    let resourceCode = sourceQuantityCodes.get(descriptor) ?? '';
    if (!sourceQuantityCodes.has(descriptor)) {
      const matches = databaseQuantityResources.filter(
        (resource) =>
          String(resource.name ?? '')
            .trim()
            .toLowerCase() === resourceName.trim().toLowerCase() &&
          String(resource.category ?? '')
            .trim()
            .toLowerCase() === categoryName.trim().toLowerCase(),
      );
      if (matches.length === 1 && matches[0]) {
        resourceCode = String(matches[0].code);
      } else if (matches.length > 1) {
        issueSheet?.addRow([
          `quantity-match-${sourceSheet}-${sourceRow}`,
          sourceSheet,
          sourceRow,
          'quantity_resource',
          'Multiple existing quantity resources have the same exact name and category',
          'Select the existing quantity resource to preserve its stock balance',
          '',
        ]);
      } else {
        const digest = crypto
          .createHash('sha256')
          .update(descriptor)
          .digest('hex')
          .slice(0, 12)
          .toUpperCase();
        resourceCode = `SRC-RES-${digest}`;
      }
      sourceQuantityCodes.set(descriptor, resourceCode);
    }
    const quantityRecordKey = resourceCode || `review:${descriptor}`;
    if (!seenQuantityResources.has(quantityRecordKey)) {
      quantitySheet?.addRow([
        resourceCode,
        resourceName,
        categoryName,
        '',
        'piece',
        brand,
        model,
        'good',
        `Candidate resource type from ${sourceSheet} row ${sourceRow}`,
      ]);
      seenQuantityResources.add(quantityRecordKey);
    }
    return resourceCode;
  };

  const categoryNames = new Set<string>();
  for (const [sheetName, categoryName] of Object.entries(categoryBySheet)) {
    if (categoryNames.has(categoryName)) continue;
    categoryNames.add(categoryName);
    categorySheet?.addRow([
      categoryName.toUpperCase().replace(/[^A-Z0-9]+/g, '-'),
      categoryName,
      `Source category ${sheetName}`,
    ]);
  }

  for (const [sheetName, categoryName] of Object.entries(categoryBySheet)) {
    const sheet = resources.worksheets.find((item) => item.name === sheetName);
    if (!sheet) continue;
    const headers = (sheet.getRow(1).values as unknown[]).slice(1).map(text);
    const labelIndex = headerIndex(headers, /company label|unique name/i);
    const brandIndex = headerIndex(headers, /company name|^company$|^company /i);
    const modelIndex = headerIndex(headers, /model name|model number|model/i);
    const statusIndex = headerIndex(headers, /^status$/i);
    const purchaseIndex = headerIndex(headers, /purchase date/i);
    const warrantyIndex = headerIndex(headers, /warranty/i);
    const quantityIndex = headerIndex(headers, /^quantity$/i);
    const employeeIndex = headerIndex(headers, /employee name\s*\/?\s*id/i);
    const itemIndex =
      sheetName === 'Connectors'
        ? headerIndex(headers, /connector type/i)
        : sheetName === 'Cables'
          ? headerIndex(headers, /cable types/i)
          : sheetName === 'Others'
            ? headerIndex(headers, /^hardware name$/i)
            : -1;
    const sourceColumns = [
      labelIndex,
      brandIndex,
      modelIndex,
      statusIndex,
      purchaseIndex,
      warrantyIndex,
      quantityIndex,
      employeeIndex,
      itemIndex,
    ].filter((index) => index >= 0);
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      const value = (index: number): unknown => (index >= 0 ? row.getCell(index + 1).value : '');
      if (!sourceColumns.some((index) => text(value(index)))) continue;
      const tag = text(value(labelIndex));
      const brand = text(value(brandIndex));
      const model = text(value(modelIndex));
      const quantity = text(value(quantityIndex));
      const status = text(value(statusIndex)).toLowerCase();
      const normalizedStatus = normalizeAssetInventoryStatus(status);
      if (!normalizedStatus.supported) {
        issueSheet?.addRow([
          `asset-status-${sheetName}-${rowNumber}`,
          sheetName,
          rowNumber,
          'asset_status',
          status
            ? `Unrecognized asset status '${status}'; condition and availability are unverified`
            : 'Source asset status is missing; condition and availability are unverified',
          'Confirm the physical condition and current allocation status',
          '',
        ]);
      }
      if (['Connectors', 'Cables', 'Mouses', 'Others'].includes(sheetName)) {
        const resourceName =
          sheetName === 'Mouses'
            ? [brand, model].filter(isMeaningfulDescriptor).join(' ')
            : itemIndex >= 0
              ? text(value(itemIndex))
              : '';
        if (!resourceName) {
          issueSheet?.addRow([
            `quantity-name-${sheetName}-${rowNumber}`,
            sheetName,
            rowNumber,
            'quantity_resource',
            'Resource description is missing',
            '',
            '',
          ]);
          continue;
        }
        const resourceCode = ensureQuantityResource(
          categoryName,
          resourceName,
          brand,
          model,
          sheetName,
          rowNumber,
        );

        const quantityNumber = Number(quantity);
        const rawEmployee = text(value(employeeIndex));
        const employeeCodeMatch = rawEmployee.match(/\b(DTL-(?:EMP|INT)-\d+)\b/i);
        const employeeCode = normalizeEmployeeCode(employeeCodeMatch?.[1] ?? '') ?? '';
        if (rawEmployee && !employeeCode) {
          issueSheet?.addRow([
            `quantity-employee-${sheetName}-${rowNumber}`,
            sheetName,
            rowNumber,
            'quantity_allocation',
            'Employee reference does not contain a verified company employee code',
            '',
            '',
          ]);
        }
        if (!Number.isSafeInteger(quantityNumber) || quantityNumber < 1) {
          issueSheet?.addRow([
            `quantity-${sheetName}-${rowNumber}`,
            sheetName,
            rowNumber,
            'quantity_allocation',
            'Missing or invalid allocated quantity',
            '',
            '',
          ]);
        }
        if (rawEmployee) {
          allocationSheet?.addRow([
            `allocation-${sheetName}-${rowNumber}`,
            employeeCode,
            resourceCode,
            Number.isSafeInteger(quantityNumber) ? quantityNumber : quantity,
            '',
            0,
            '',
            '',
            `Source ${sheetName} row ${rowNumber}; assignment date not provided`,
          ]);
        } else {
          issueSheet?.addRow([
            `quantity-stock-${sheetName}-${rowNumber}`,
            sheetName,
            rowNumber,
            'quantity_stock',
            'Source row does not establish whether quantity is available stock or an allocation; no opening movement generated',
            '',
            '',
          ]);
        }
        continue;
      }
      if (!tag || /^no|n\/a|unknown|-$/i.test(tag)) {
        issueSheet?.addRow([
          `asset-${sheetName}-${rowNumber}`,
          sheetName,
          rowNumber,
          'asset',
          'Placeholder or missing asset tag',
          '',
          '',
        ]);
        assetSheet?.addRow([
          tag,
          '',
          categoryName,
          brand,
          model,
          '',
          '',
          purchaseIndex >= 0 ? normalizeDate(value(purchaseIndex)) : '',
          warrantyIndex >= 0 ? normalizeDate(value(warrantyIndex)) : '',
          normalizedStatus.condition,
          normalizedStatus.assetStatus,
          '',
          JSON.stringify({ source_sheet: sheetName, source_row: rowNumber }),
          `Source ${sheetName} row ${rowNumber}; placeholder asset label`,
        ]);
        if (tag) seenAssetTags.add(tag);
        continue;
      }
      assetSheet?.addRow([
        tag,
        '',
        categoryName,
        brand,
        model,
        '',
        '',
        purchaseIndex >= 0 ? normalizeDate(value(purchaseIndex)) : '',
        warrantyIndex >= 0 ? normalizeDate(value(warrantyIndex)) : '',
        normalizedStatus.condition,
        normalizedStatus.assetStatus,
        '',
        JSON.stringify({ source_sheet: sheetName, source_row: rowNumber }),
        `Source ${sheetName} row ${rowNumber}`,
      ]);
      seenAssetTags.add(tag);
    }
  }

  type QuantitySummary = {
    sheetName: 'Keyboard' | 'Mouse';
    sourceRow: number;
    brand: string;
    model: string;
    resourceCode: string;
    total: number | null;
    assigned: number | null;
    unassigned: number | null;
    damaged: number | null;
    assignments: Array<{ sourceRow: number; employeeCode: string; assignedDate: string }>;
    hasAmbiguousAssignment: boolean;
  };
  const quantitySummaries: QuantitySummary[] = [];
  const parseCount = (value: unknown): number | null => {
    const source = text(value);
    if (!source || source === '-') return 0;
    const parsed = Number(source);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  };
  for (const sheetName of ['Keyboard', 'Mouse'] as const) {
    const sheet = hardware.worksheets.find((item) => item.name === sheetName);
    if (!sheet) continue;
    const headers = (sheet.getRow(1).values as unknown[]).slice(1).map(text);
    const brandColumns = headers
      .map((header, index) => (/^brand name$/i.test(header) ? index : -1))
      .filter((index) => index >= 0);
    const summaryBrandIndex = brandColumns.at(-1) ?? -1;
    const assignmentBrandIndex = brandColumns[0] ?? -1;
    const modelIndex = headerIndex(headers, /^model name$/i);
    const lastHeaderIndex = (pattern: RegExp): number =>
      headers
        .map((header, index) => (pattern.test(header) ? index : -1))
        .filter((index) => index >= 0)
        .at(-1) ?? -1;
    const quantityIndex = lastHeaderIndex(/^qty$/i);
    const assignedIndex = lastHeaderIndex(/^assigned$/i);
    const unassignedIndex = lastHeaderIndex(/^unassigned$/i);
    const damagedIndex = lastHeaderIndex(/^not working$/i);
    const employeeIndex = headerIndex(headers, /^user name$/i);
    const assignedDateIndex = headerIndex(headers, /^given date$/i);
    const requiredSummaryColumns = [
      summaryBrandIndex,
      quantityIndex,
      assignedIndex,
      unassignedIndex,
      damagedIndex,
    ];
    if (
      requiredSummaryColumns.some((index) => index < 0) ||
      assignmentBrandIndex < 0 ||
      employeeIndex < 0 ||
      assignedDateIndex < 0
    ) {
      issueSheet?.addRow([
        `quantity-summary-headers-${sheetName}`,
        sheetName,
        1,
        'quantity_stock',
        'Current quantity summary or allocation headers could not be resolved',
        'Confirm the summary and employee-allocation columns',
        '',
      ]);
      continue;
    }

    let blankSummaryRows = 0;
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      const brand = text(row.getCell(summaryBrandIndex + 1).value);
      if (!brand || /^brand name$|^total$/i.test(brand)) {
        blankSummaryRows += 1;
        if (blankSummaryRows >= 2) break;
        continue;
      }
      blankSummaryRows = 0;
      const sourceModel = modelIndex >= 0 ? text(row.getCell(modelIndex + 1).value) : '';
      const model = isMeaningfulDescriptor(sourceModel) ? sourceModel : '';
      const total = parseCount(row.getCell(quantityIndex + 1).value);
      const assigned = parseCount(row.getCell(assignedIndex + 1).value);
      const unassigned = parseCount(row.getCell(unassignedIndex + 1).value);
      const damaged = parseCount(row.getCell(damagedIndex + 1).value);
      const resourceName = [brand, model].filter(isMeaningfulDescriptor).join(' ');
      const resourceCode = ensureQuantityResource(
        'Keyboard & Mouse',
        resourceName,
        brand,
        model,
        sheetName,
        rowNumber,
      );
      quantitySummaries.push({
        sheetName,
        sourceRow: rowNumber,
        brand,
        model,
        resourceCode,
        total,
        assigned,
        unassigned,
        damaged,
        assignments: [],
        hasAmbiguousAssignment: false,
      });
    }

    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      const brand = text(row.getCell(assignmentBrandIndex + 1).value);
      const employeeName = text(row.getCell(employeeIndex + 1).value);
      if (!brand || /^brand name$/i.test(brand) || !employeeName || /^-$/i.test(employeeName))
        continue;
      const matches = quantitySummaries.filter(
        (summary) =>
          summary.sheetName === sheetName && normalizeName(summary.brand) === normalizeName(brand),
      );
      const employeeCode = sourceCodeForName(employeeName);
      const assignedDate = normalizeDate(row.getCell(assignedDateIndex + 1).value);
      const summary = matches.length === 1 ? matches[0] : undefined;
      if (matches.length !== 1) {
        for (const candidate of matches) candidate.hasAmbiguousAssignment = true;
        issueSheet?.addRow([
          `quantity-assignment-resource-${sheetName}-${rowNumber}`,
          sheetName,
          rowNumber,
          'quantity_allocation',
          'Employee allocation brand does not resolve to exactly one stock-summary model',
          'Confirm the exact keyboard or mouse model for this employee allocation',
          '',
        ]);
      }
      if (!employeeCode) {
        issueSheet?.addRow([
          `quantity-assignment-employee-${sheetName}-${rowNumber}`,
          sheetName,
          rowNumber,
          'quantity_allocation',
          'Employee allocation name does not resolve to one verified company employee code',
          'Confirm the employee identity and company-issued employee code',
          '',
        ]);
      }
      if (!assignedDate) {
        issueSheet?.addRow([
          `quantity-assignment-date-${sheetName}-${rowNumber}`,
          sheetName,
          rowNumber,
          'quantity_allocation',
          'Employee allocation date is missing or unsupported',
          'Provide the source assignment date; do not infer it',
          '',
        ]);
      }
      const resourceCode = summary?.resourceCode ?? '';
      const allocationReference = `quantity-${sheetName.toLowerCase()}-${rowNumber}`;
      allocationSheet?.addRow([
        allocationReference,
        employeeCode,
        resourceCode,
        1,
        assignedDate,
        0,
        '',
        '',
        `Source ${sheetName} row ${rowNumber}`,
      ]);
      if (summary) summary.assignments.push({ sourceRow: rowNumber, employeeCode, assignedDate });
    }
  }

  for (const summary of quantitySummaries) {
    const components = [summary.total, summary.assigned, summary.unassigned, summary.damaged];
    const countsValid = components.every((value) => value !== null);
    const quantitiesReconcile =
      countsValid &&
      summary.total ===
        (summary.assigned ?? 0) + (summary.unassigned ?? 0) + (summary.damaged ?? 0);
    const assignmentsReconcile = summary.assignments.length === (summary.assigned ?? 0);
    const assignmentsValid = summary.assignments.every(
      (assignment) => assignment.employeeCode !== '' && assignment.assignedDate !== '',
    );
    if (!countsValid || !quantitiesReconcile) {
      issueSheet?.addRow([
        `quantity-summary-balance-${summary.sheetName}-${summary.sourceRow}`,
        summary.sheetName,
        summary.sourceRow,
        'quantity_stock',
        'Total, assigned, unassigned and non-working quantities do not reconcile',
        'Confirm the current physical count and stock condition breakdown',
        '',
      ]);
    }
    if (!assignmentsReconcile || summary.hasAmbiguousAssignment || !assignmentsValid) {
      issueSheet?.addRow([
        `quantity-summary-allocations-${summary.sheetName}-${summary.sourceRow}`,
        summary.sheetName,
        summary.sourceRow,
        'quantity_allocation',
        'Employee allocation rows do not reconcile with the assigned stock count',
        'Confirm employee allocations, model identities and assignment dates',
        '',
      ]);
    }
    if (
      !countsValid ||
      !quantitiesReconcile ||
      !assignmentsReconcile ||
      summary.hasAmbiguousAssignment ||
      !assignmentsValid ||
      !summary.resourceCode ||
      (summary.total ?? 0) < 1
    )
      continue;

    movementSheet?.addRow([
      `opening-${summary.sheetName.toLowerCase()}-${summary.sourceRow}`,
      summary.resourceCode,
      'opening',
      summary.total,
      '',
      '',
      '',
      `Opening quantity from ${summary.sheetName} current stock summary row ${summary.sourceRow}`,
    ]);
    if ((summary.damaged ?? 0) > 0) {
      movementSheet?.addRow([
        `damage-${summary.sheetName.toLowerCase()}-${summary.sourceRow}`,
        summary.resourceCode,
        'damage',
        summary.damaged,
        '',
        'poor',
        '',
        `Non-working quantity from ${summary.sheetName} current stock summary row ${summary.sourceRow}`,
      ]);
    }
  }

  const [databaseAssets] = await sequelize.query(
    `SELECT a.id,a.asset_tag,a.brand,a.model,a.serial_no,c.name category,l.name location,
            a.purchase_date,a.warranty_end,a.condition,a.asset_status,a.specs,a.notes
     FROM assets a
     LEFT JOIN asset_categories c ON c.id=a.category_id
     LEFT JOIN locations l ON l.id=a.location_id
     WHERE a.status<>2 ORDER BY a.id`,
  );
  for (const asset of databaseAssets as any[]) {
    const tag = String(asset.asset_tag ?? '').trim();
    const placeholderTag = !tag || /^no$|^n\/a$|^unknown$|^-$/i.test(tag);
    if (!placeholderTag && seenAssetTags.has(tag)) continue;
    if (placeholderTag) {
      issueSheet?.addRow([
        `asset-database-${asset.id}`,
        'Database assets',
        Number(asset.id),
        'asset',
        'Existing database asset has a missing or placeholder asset tag; record preserved for review',
        'Identify the physical asset or confirm retirement',
        '',
      ]);
    }
    if (tag && !placeholderTag) seenAssetTags.add(tag);
    let assetStatus = 'available';
    if (Number(asset.asset_status) === 2) assetStatus = 'assigned';
    else if (Number(asset.asset_status) === 3) assetStatus = 'pending_return';
    else if (Number(asset.asset_status) === 4) assetStatus = 'in_repair';
    else if (Number(asset.asset_status) === 5) assetStatus = 'retired';
    else if (Number(asset.asset_status) === 6) assetStatus = 'lost';
    assetSheet?.addRow([
      tag,
      '',
      asset.category ?? '',
      asset.brand ?? '',
      asset.model ?? '',
      asset.serial_no ?? '',
      asset.location ?? '',
      asset.purchase_date ?? '',
      asset.warranty_end ?? '',
      asset.condition ?? 'good',
      assetStatus,
      '',
      JSON.stringify(asset.specs ?? {}),
      'Existing database asset preserved',
    ]);
  }

  const currentSheet = resources.worksheets.find(
    (sheet) => sheet.name === 'DTL EMP Assigned Hardware',
  );
  const historySheet = resources.worksheets.find(
    (sheet) => sheet.name === 'DTL Left EMP Hardware History',
  );
  for (const [sheet, history] of [
    [currentSheet, false],
    [historySheet, true],
  ] as const) {
    if (!sheet) continue;
    let name = '';
    let code = '';
    for (let rowNumber = 3; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      const firstValue = text(row.getCell(1).value);
      if (/^(employee name|employee id|employee code)$/i.test(firstValue)) {
        name = '';
        code = '';
        continue;
      }
      if (firstValue && normalizeName(firstValue) !== normalizeName(name)) code = '';
      if (firstValue) name = firstValue;
      const rawCode = text(row.getCell(2).value);
      if (rawCode) code = rawCode;
      for (const group of [
        { hardware: 2, assigned: 3, returned: 4, status: 5, group: 1 },
        { hardware: 8, assigned: 9, returned: 10, status: 11, group: 2 },
      ]) {
        const hardware = text(row.getCell(group.hardware + 1).value);
        if (!hardware) continue;
        const employeeCode = normalizeEmployeeCode(code) || sourceCodeForName(name) || '';
        addAssignmentCandidate({
          referencePrefix: history ? 'history' : 'current',
          sourceSheet: sheet.name,
          sourceRow: rowNumber,
          group: group.group,
          employeeName: name,
          employeeCode,
          assetTag: hardware,
          assignedDate: row.getCell(group.assigned + 1).value,
          returnedDate: row.getCell(group.returned + 1).value,
          status: text(row.getCell(group.status + 1).value),
          historical: history,
          remarks: '',
        });
      }
    }
  }

  for (const resource of databaseQuantityResources) {
    const code = String(resource.code ?? '').trim();
    if (!code || seenQuantityResources.has(code)) continue;
    quantitySheet?.addRow([
      code,
      resource.name ?? '',
      resource.category ?? '',
      resource.location ?? '',
      '',
      '',
      '',
      'good',
      'Existing database quantity resource preserved; no stock movement proposed',
    ]);
    seenQuantityResources.add(code);
  }

  for (const [sheetName, historical] of [
    ['DTL Emp Hardware Details', false],
    ['Resign Emp Hardware Details', true],
  ] as const) {
    const sheet = hardware.worksheets.find((item) => item.name === sheetName);
    if (!sheet) continue;
    let name = '';
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      const firstValue = text(row.getCell(1).value);
      if (/^emp name$/i.test(firstValue)) {
        name = '';
        continue;
      }
      if (firstValue) name = firstValue;
      const assetTag = text(row.getCell(4).value);
      if (!assetTag) continue;
      const assignedDate = row.getCell(5).value;
      const status = text(row.getCell(6).value);
      const employeeCode = sourceCodeForName(name);
      addAssignmentCandidate({
        referencePrefix: historical ? 'hardware-history' : 'hardware-current',
        sourceSheet: sheetName,
        sourceRow: rowNumber,
        group: 1,
        employeeName: name,
        employeeCode,
        assetTag,
        assignedDate,
        returnedDate: '',
        status,
        historical,
        remarks: '',
      });
    }
  }

  const issueHeaders = (issueSheet?.getRow(1).values as unknown[] | undefined)?.slice(1) ?? [];
  const issueReferenceIndex = issueHeaders.indexOf('issue_reference') + 1;
  const issueGroupIndex = issueHeaders.indexOf('source_column_group') + 1;
  if (issueSheet && issueReferenceIndex > 0 && issueGroupIndex > 0) {
    for (let rowNumber = 2; rowNumber <= issueSheet.rowCount; rowNumber += 1) {
      const reference = text(issueSheet.getRow(rowNumber).getCell(issueReferenceIndex).value);
      const match = reference.match(/(?:^|-)(?:hardware-)?(?:current|history)-\d+-(\d+)$/);
      if (match) issueSheet.getRow(rowNumber).getCell(issueGroupIndex).value = match[1];
    }
  }

  fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
  await workbook.xlsx.writeFile(resolvedOutput);
  const sourceChecksums = [resourcesPath, loginPath, hardwarePath]
    .map(
      (file) =>
        `${path.basename(file)}:${crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`,
    )
    .join('|');
  console.log(
    JSON.stringify({
      output: resolvedOutput,
      sourceChecksums,
      employees: employeeSheet?.rowCount ? employeeSheet.rowCount - 1 : 0,
      assets: assetSheet?.rowCount ? assetSheet.rowCount - 1 : 0,
      assignments: assignmentSheet?.rowCount ? assignmentSheet.rowCount - 1 : 0,
      quantity_resources: quantitySheet?.rowCount ? quantitySheet.rowCount - 1 : 0,
      data_issues: issueSheet?.rowCount ? issueSheet.rowCount - 1 : 0,
    }),
  );
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Consolidation failed');
  process.exitCode = 1;
});
