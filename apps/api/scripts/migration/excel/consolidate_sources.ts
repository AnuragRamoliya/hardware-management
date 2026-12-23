import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../../../Config/env';
import { sequelize } from '../../../Config/database';
import { generateTemplate } from './template-generator';

function argument(name: string): string | null {
  const prefix = `--${name}=`;
  const value = process.argv.find((item) => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : null;
}

function text(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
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

function normalizeDate(value: unknown): string {
  const source = text(value);
  if (!source || source === '-' || /^blank$/i.test(source)) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(source)) return source;
  const match = source.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (!match) return '';
  const day = match[1];
  const month = match[2];
  const year = match[3];
  if (!day || !month || !year) return '';
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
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
  if (!resourcesPath || !loginPath || !hardwarePath)
    throw new Error('Supply --resources=PATH --logins=PATH --hardware=PATH');
  if (!fs.existsSync(resourcesPath) || !fs.existsSync(loginPath) || !fs.existsSync(hardwarePath))
    throw new Error('One or more source workbooks do not exist');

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
  for (const sheetName of [
    'DTL EMP Assigned Hardware',
    'DTL Left EMP Hardware History',
  ]) {
    const sheet = resources.worksheets.find((item) => item.name === sheetName);
    if (!sheet) continue;
    let name = '';
    let code = '';
    for (let rowNumber = 3; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const values = (sheet.getRow(rowNumber).values as unknown[]).slice(1);
      if (text(values[0])) name = text(values[0]);
      if (text(values[1])) code = text(values[1]);
      if (!name || !/^DTL-(EMP|INT)-[A-Z0-9-]+$/i.test(code)) continue;
      codeByName.set(normalizeName(name), code);
    }
  }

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
  const emailMap = new Map<string, string>();
  const emailSheet = loginBook.worksheets.find((sheet) => sheet.name === 'New Email List');
  if (emailSheet) {
    const headers = (emailSheet.getRow(1).values as unknown[]).slice(1).map(text);
    const nameIndex = headerIndex(headers, /^new emp name$/i);
    const emailIndex = headerIndex(headers, /^new email id/i);
    for (let rowNumber = 2; rowNumber <= emailSheet.rowCount; rowNumber += 1) {
      const values = (emailSheet.getRow(rowNumber).values as unknown[]).slice(1);
      const name = nameIndex >= 0 ? text(values[nameIndex]) : '';
      const email = emailIndex >= 0 ? text(values[emailIndex]).toLowerCase() : '';
      if (name && email) emailMap.set(normalizeName(name), email);
    }
  }
  for (const row of dbEmployees as any[]) {
    const dbCode = String(row.employee_code);
    const name = `${String(row.first_name)} ${String(row.last_name)}`.trim();
    const sourceCode =
      codeByName.get(normalizeName(name)) ||
      (/^DTL-(EMP|INT)-[A-Z0-9-]+$/i.test(dbCode) ? dbCode : '');
    if (sourceCode && dbCode !== sourceCode) {
      correctionSheet?.addRow([
        dbCode,
        sourceCode,
        name,
        row.email ?? '',
        `employee-code-${row.id}`,
        'Verified by consolidated source workbook',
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
      row.employment_status === 3 ? 'resigned' : row.employment_status === 4 ? 'exited' : 'active',
      '',
      '',
    ]);
    seenEmployees.add(normalizeName(name));
  }

  const activeSheet = loginBook.worksheets.find((sheet) => sheet.name === 'DTL Emp Details');
  if (activeSheet) {
    const headers = (activeSheet.getRow(1).values as unknown[]).slice(1).map(text);
    const nameIndex = headerIndex(headers, /^name$/i);
    const codeIndex = headerIndex(headers, /^employee code$/i);
    for (let rowNumber = 3; rowNumber <= activeSheet.rowCount; rowNumber += 1) {
      const values = (activeSheet.getRow(rowNumber).values as unknown[]).slice(1);
      const name = text(values[nameIndex]);
      const sourceCode = text(values[codeIndex]);
      if (!name) continue;
      const verifiedCode = codeByName.get(normalizeName(name)) || sourceCode;
      if (!codeByName.has(normalizeName(name)) && /^DTL-(EMP|INT)-[A-Z0-9-]+$/i.test(verifiedCode)) {
        codeByName.set(normalizeName(name), verifiedCode);
      }
      if (!verifiedCode) {
        issueSheet?.addRow([
          `login-code-${rowNumber}`,
          activeSheet.name,
          rowNumber,
          'employee_login',
          'Employee code missing',
          '',
          '',
        ]);
        continue;
      }
      if (!seenEmployees.has(normalizeName(name))) {
        const nameParts = name.split(/\s+/);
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
          'active',
          '',
          '',
        ]);
      }
      seenEmployees.add(normalizeName(name));
    }
  }

  if (activeSheet) {
    const headers = (activeSheet.getRow(1).values as unknown[]).slice(1).map(text);
    const nameIndex = headerIndex(headers, /^name$/i);
    const codeIndex = headerIndex(headers, /^employee code$/i);
    for (let rowNumber = 3; rowNumber <= activeSheet.rowCount; rowNumber += 1) {
      const values = (activeSheet.getRow(rowNumber).values as unknown[]).slice(1);
      const name = text(values[nameIndex]);
      if (!name) continue;
      const sourceCode = text(values[codeIndex]);
      const employeeCode = codeByName.get(normalizeName(name)) || sourceCode;
      const email = emailMap.get(normalizeName(name));
      if (!employeeCode || !email) {
        issueSheet?.addRow([
          `active-login-${rowNumber}`,
          activeSheet.name,
          rowNumber,
          'employee_login',
          !employeeCode ? 'Employee code missing' : 'Verified company email missing',
          '',
          '',
        ]);
        continue;
      }
      loginSheet?.addRow([
        employeeCode,
        email,
        'active',
        'create',
        'Provision only after owner approval',
      ]);
    }
  }

  const resignedSheet = loginBook.worksheets.find((sheet) => sheet.name === 'Resign Emp Details');
  if (resignedSheet) {
    const headers = (resignedSheet.getRow(1).values as unknown[]).slice(1).map(text);
    const nameIndex = headerIndex(headers, /^name$/i);
    for (let rowNumber = 3; rowNumber <= resignedSheet.rowCount; rowNumber += 1) {
      const values = (resignedSheet.getRow(rowNumber).values as unknown[]).slice(1);
      const name = text(values[nameIndex]);
      if (!name) continue;
      const employeeCode = codeByName.get(normalizeName(name));
      const email = emailMap.get(normalizeName(name));
      employeeSheet?.addRow([
        employeeCode || '',
        name.split(/\s+/)[0] || '',
        name.split(/\s+/).slice(1).join(' ') || '',
        email || '',
        '',
        '',
        '',
        '',
        '',
        '',
        'resigned',
        '',
        '',
      ]);
      if (employeeCode && email) {
        loginSheet?.addRow([
          employeeCode,
          email,
          'resigned',
          'disable',
          'Confirmed resigned employee',
        ]);
      } else {
        issueSheet?.addRow([
          `resigned-${rowNumber}`,
          resignedSheet.name,
          rowNumber,
          'resigned_employee',
          'Employee code or verified email missing',
          '',
          '',
        ]);
      }
    }
  }

  const categorySheet = workbook.getWorksheet('06 Asset Categories');
  const assetSheet = workbook.getWorksheet('07 Assets');
  const assignmentSheet = workbook.getWorksheet('09 Asset Assignments');
  const quantitySheet = workbook.getWorksheet('10 Quantity Resources');
  const movementSheet = workbook.getWorksheet('11 Quantity Stock Movements');
  const seenAssetTags = new Set<string>();
  const aliasSheet = workbook.getWorksheet('08 Asset Aliases');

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

  for (const [sheetName, categoryName] of Object.entries(categoryBySheet)) {
    categorySheet?.addRow([sheetName, categoryName, 'Converted from source inventory']);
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
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const values = (sheet.getRow(rowNumber).values as unknown[]).slice(1);
      if (!values.some((value) => text(value))) continue;
      const tag = labelIndex >= 0 ? text(values[labelIndex]) : '';
      const brand = brandIndex >= 0 ? text(values[brandIndex]) : '';
      const model = modelIndex >= 0 ? text(values[modelIndex]) : '';
      const quantity = quantityIndex >= 0 ? text(values[quantityIndex]) : '';
      const status = statusIndex >= 0 ? text(values[statusIndex]).toLowerCase() : '';
      if (['Connectors', 'Cables', 'Mouses', 'Others'].includes(sheetName)) {
        const resourceCode = `SRC-${sheetName.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 12)}-${rowNumber}`;
        quantitySheet?.addRow([
          resourceCode,
          sheetName,
          categoryName,
          '',
          'piece',
          brand,
          model,
          'good',
          `Source ${sheetName} row ${rowNumber}`,
        ]);
        const quantityNumber = Number(quantity);
        if (Number.isSafeInteger(quantityNumber) && quantityNumber > 0) {
          movementSheet?.addRow([
            `opening-${sheetName}-${rowNumber}`,
            resourceCode,
            'opening',
            quantityNumber,
            '',
            '',
            `Opening stock from ${sheetName} row ${rowNumber}`,
          ]);
        } else {
          issueSheet?.addRow([
            `quantity-${sheetName}-${rowNumber}`,
            sheetName,
            rowNumber,
            'quantity_resource',
            'Missing or invalid quantity',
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
        continue;
      }
      const assetStatus =
        status === 'in use' ? 'assigned'
        : status === 'not working' ? 'in_repair'
        : status === 'idle' ? 'available'
        : 'available';
      assetSheet?.addRow([
        tag,
        '',
        categoryName,
        brand,
        model,
        '',
        '',
        purchaseIndex >= 0 ? normalizeDate(values[purchaseIndex]) : '',
        warrantyIndex >= 0 ? normalizeDate(values[warrantyIndex]) : '',
        status === 'not working' ? 'poor' : 'good',
        assetStatus,
        '',
        JSON.stringify({ source_sheet: sheetName, source_row: rowNumber }),
        `Source ${sheetName} row ${rowNumber}`,
      ]);
      seenAssetTags.add(tag);
      aliasSheet?.addRow([tag, tag, `Source ${sheetName} row ${rowNumber}`]);
    }
  }

  const [databaseAssets] = await sequelize.query(
    `SELECT a.asset_tag,a.brand,a.model,a.serial_no,c.name category,l.name location,
            a.purchase_date,a.warranty_end,a.condition,a.asset_status,a.specs,a.notes
     FROM assets a
     LEFT JOIN asset_categories c ON c.id=a.category_id
     LEFT JOIN locations l ON l.id=a.location_id
     WHERE a.status<>2 ORDER BY a.id`,
  );
  for (const asset of databaseAssets as any[]) {
    const tag = String(asset.asset_tag ?? '').trim();
    if (!tag || /^no$|^n\/a$|^unknown$|^-$/i.test(tag) || seenAssetTags.has(tag)) continue;
    seenAssetTags.add(tag);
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
      const values = (sheet.getRow(rowNumber).values as unknown[]).slice(1);
      if (text(values[0])) name = text(values[0]);
      if (text(values[1])) code = text(values[1]);
      if (!name) continue;
      for (const group of [
        { hardware: 2, assigned: 3, returned: 4, status: 5, notes: 6, group: 1 },
        { hardware: 8, assigned: 9, returned: 10, status: 11, notes: 12, group: 2 },
      ]) {
        const hardware = text(values[group.hardware]);
        if (!hardware) continue;
        const employeeCode =
          codeByName.get(normalizeName(name)) ||
          (/^DTL-(EMP|INT)-[A-Z0-9-]+$/i.test(code) ? code : '');
        const canonicalAssetTag =
          [...seenAssetTags].find(
            (tag) => normalizeName(tag) === normalizeName(hardware),
          ) ?? hardware;
        const assignedDate = text(values[group.assigned]);
        const returnedDate = text(values[group.returned]);
        const status = text(values[group.status]).toLowerCase();
        if (!employeeCode) {
          issueSheet?.addRow([
            `assignment-${sheet.name}-${rowNumber}-${group.group}`,
            sheet.name,
            rowNumber,
            'employee_assignment',
            'Employee code missing',
            '',
            '',
          ]);
          continue;
        }
        assignmentSheet?.addRow([
          `${history ? 'history' : 'current'}-${rowNumber}-${group.group}`,
          employeeCode,
          canonicalAssetTag,
          normalizeDate(assignedDate),
          normalizeDate(returnedDate),
          status === 'handovered' || returnedDate ? 'returned' : 'active',
          '',
          '',
          status === 'not working' ? 'in_repair' : '',
          text(values[group.notes]),
        ]);
      }
    }
  }

  fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
  await workbook.xlsx.writeFile(resolvedOutput);
  const sourceChecksums = [resourcesPath, loginPath, hardwarePath]
    .map((file) => `${path.basename(file)}:${crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`)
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
