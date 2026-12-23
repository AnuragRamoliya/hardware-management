import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import type { ValidationIssue } from './types';
import { readMigrationWorkbook } from './workbook-reader';
import { buildMigrationPlan } from './planner';
import { isPlaceholderAssetTag } from './validator';

type OwnerDecisionGroup = {
  key: string;
  entityType: 'employee' | 'asset' | 'quantity resource';
  businessReference: string;
  pendingRecords: number;
  assignmentRecords: number;
  allocationRecords: number;
  affectedEmployees: Set<string>;
  sourceReferences: Set<string>;
  blockingReasons: Set<string>;
  proposedResolutions: Set<string>;
};

export function isHeldLoginAction(loginAction: string): boolean {
  return loginAction.trim().toLowerCase() === 'hold';
}

function sourceReferenceFromRow(
  worksheetName: string,
  values: unknown[],
  headers: string[],
  rowNumber: number,
): { sheet: string; row: number; group: string } {
  const remarksIndex = headers.indexOf('remarks');
  const remarks = remarksIndex >= 0 ? String(values[remarksIndex] ?? '') : '';
  const specificationsIndex = headers.indexOf('specifications');
  if (worksheetName === '07 Assets' && specificationsIndex >= 0) {
    try {
      const source = JSON.parse(String(values[specificationsIndex] ?? '')) as {
        source_sheet?: unknown;
        source_row?: unknown;
      };
      if (typeof source.source_sheet === 'string' && Number.isInteger(Number(source.source_row)))
        return {
          sheet: source.source_sheet,
          row: Number(source.source_row),
          group: '',
        };
    } catch {
      return { sheet: worksheetName, row: rowNumber, group: '' };
    }
  }
  const match = remarks.match(/Source (.+?) row (\d+)(?: group (\d+))?/);
  return match
    ? { sheet: match[1] ?? worksheetName, row: Number(match[2]), group: match[3] ?? '' }
    : { sheet: worksheetName, row: rowNumber, group: '' };
}

export function buildOwnerDecisionSummary(workbook: ExcelJS.Workbook): OwnerDecisionGroup[] {
  const groups = new Map<string, OwnerDecisionGroup>();
  const sourceGroups = new Map<string, Set<string>>();
  const addSourceGroup = (
    reference: { sheet: string; row: number; group: string },
    key: string,
  ) => {
    for (const group of [reference.group, '']) {
      const sourceKey = `${reference.sheet}|${reference.row}|${group}`;
      const keys = sourceGroups.get(sourceKey) ?? new Set<string>();
      keys.add(key);
      sourceGroups.set(sourceKey, keys);
    }
  };
  const getGroup = (
    entityType: OwnerDecisionGroup['entityType'],
    businessReference: string,
  ): OwnerDecisionGroup => {
    const key = `${entityType}|${businessReference.toLowerCase()}`;
    const existing = groups.get(key);
    if (existing) return existing;
    const group: OwnerDecisionGroup = {
      key,
      entityType,
      businessReference,
      pendingRecords: 0,
      assignmentRecords: 0,
      allocationRecords: 0,
      affectedEmployees: new Set<string>(),
      sourceReferences: new Set<string>(),
      blockingReasons: new Set<string>(),
      proposedResolutions: new Set<string>(),
    };
    groups.set(key, group);
    return group;
  };

  for (const sheet of workbook.worksheets) {
    if (
      ![
        '02 Employees',
        '07 Assets',
        '08 Asset Aliases',
        '09 Asset Assignments',
        '10 Quantity Resources',
        '11 Quantity Stock Movements',
        '12 Quantity Allocations',
        '13 Employee Code Corrections',
        '15 Employee Logins',
      ].includes(sheet.name)
    )
      continue;
    const headers = (sheet.getRow(1).values as unknown[])
      .slice(1)
      .map((value) => String(value ?? '').trim());
    const index = (name: string) => headers.indexOf(name);
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const values = (sheet.getRow(rowNumber).values as unknown[]).slice(1);
      if (!values.some((value) => String(value ?? '').trim())) continue;
      const employeeCode = String(values[index('employee_code')] ?? '').trim();
      const firstName = String(values[index('first_name')] ?? '').trim();
      const lastName = String(values[index('last_name')] ?? '').trim();
      const employeeName = [firstName, lastName].filter(Boolean).join(' ');
      const assetTag = String(values[index('asset_tag')] ?? '').trim();
      const resourceCode = String(values[index('resource_code')] ?? '').trim();
      const source = sourceReferenceFromRow(sheet.name, values, headers, rowNumber);
      const sourceLabel = `${source.sheet}:${source.row}${source.group ? `:${source.group}` : ''}`;
      let group: OwnerDecisionGroup;

      if (
        sheet.name === '02 Employees' ||
        sheet.name === '15 Employee Logins' ||
        sheet.name === '13 Employee Code Corrections'
      ) {
        const code = employeeCode || String(values[index('corrected_employee_code')] ?? '').trim();
        const reference = code || employeeName || `unresolved:${sourceLabel}`;
        group = getGroup('employee', reference);
        if (employeeCode) group.affectedEmployees.add(employeeCode);
      } else if (
        sheet.name === '10 Quantity Resources' ||
        sheet.name === '11 Quantity Stock Movements' ||
        sheet.name === '12 Quantity Allocations'
      ) {
        group = getGroup('quantity resource', resourceCode || `unresolved:${sourceLabel}`);
        if (employeeCode) group.affectedEmployees.add(employeeCode);
        if (sheet.name === '12 Quantity Allocations') group.allocationRecords += 1;
      } else {
        const validAssetTag = assetTag && !isPlaceholderAssetTag(assetTag);
        if (validAssetTag) {
          group = getGroup('asset', assetTag);
        } else if (employeeCode && sheet.name === '09 Asset Assignments') {
          group = getGroup('employee', employeeCode);
        } else {
          group = getGroup('asset', `unresolved:${sourceLabel}`);
        }
        if (employeeCode) group.affectedEmployees.add(employeeCode);
        if (sheet.name === '09 Asset Assignments') group.assignmentRecords += 1;
      }

      if (!['09 Asset Assignments', '12 Quantity Allocations'].includes(sheet.name))
        group.pendingRecords += 1;
      group.sourceReferences.add(sourceLabel);
      addSourceGroup(source, group.key);
    }
  }

  const issues = workbook.getWorksheet('14 Data Issues');
  if (issues) {
    const headers = (issues.getRow(1).values as unknown[])
      .slice(1)
      .map((value) => String(value ?? '').trim());
    const index = (name: string) => headers.indexOf(name);
    for (let rowNumber = 2; rowNumber <= issues.rowCount; rowNumber += 1) {
      const values = (issues.getRow(rowNumber).values as unknown[]).slice(1);
      const sourceSheet = String(values[index('source_sheet')] ?? '').trim();
      const sourceRow = Number(values[index('source_row')]);
      const sourceGroup = String(values[index('source_column_group')] ?? '').trim();
      const sourceKey = `${sourceSheet}|${sourceRow}|${sourceGroup}`;
      const keys = sourceGroups.get(sourceKey) ?? sourceGroups.get(`${sourceSheet}|${sourceRow}|`);
      if (!keys) continue;
      const message = String(values[index('issue')] ?? '').trim();
      const resolution = String(values[index('owner_decision')] ?? '').trim();
      for (const key of keys) {
        const group = groups.get(key);
        if (!group) continue;
        if (message) group.blockingReasons.add(message);
        if (resolution) group.proposedResolutions.add(resolution);
      }
    }
  }

  return [...groups.values()].sort(
    (left, right) =>
      left.entityType.localeCompare(right.entityType) ||
      left.businessReference.localeCompare(right.businessReference),
  );
}

export async function generateReadyAndPendingWorkbooks(
  sourcePath: string,
  readyPath: string,
  pendingPath: string,
  issues: ValidationIssue[],
) {
  fs.mkdirSync(path.dirname(readyPath), { recursive: true });
  fs.mkdirSync(path.dirname(pendingPath), { recursive: true });

  const blocked = new Map<string, Set<number>>();
  for (const issue of issues) {
    if (issue.severity !== 'BLOCKED') continue;
    const rows = blocked.get(issue.sheet) ?? new Set<number>();
    rows.add(issue.row);
    blocked.set(issue.sheet, rows);
  }
  const workbook = await readMigrationWorkbook(sourcePath);
  const plan = await buildMigrationPlan(workbook);
  for (const item of plan) {
    if (item.validationStatus !== 'BLOCKED') continue;
    const rows = blocked.get(item.sheet) ?? new Set<number>();
    rows.add(item.sourceRow);
    blocked.set(item.sheet, rows);
  }
  for (const issue of issues) {
    if (!issue.message.startsWith('Duplicate stable reference')) continue;
  }

  const source = new ExcelJS.Workbook();
  await source.xlsx.readFile(sourcePath);
  const sourceIssueRows: unknown[][] = [];
  const sourceIssues = source.getWorksheet('14 Data Issues');
  if (sourceIssues) {
    for (let rowNumber = 2; rowNumber <= sourceIssues.rowCount; rowNumber += 1) {
      const values = (sourceIssues.getRow(rowNumber).values as unknown[]).slice(1);
      if (
        values.some((value) => value !== null && value !== undefined && String(value).trim() !== '')
      )
        sourceIssueRows.push(values);
    }
  }
  const ready = new ExcelJS.Workbook();
  const pending = new ExcelJS.Workbook();
  const duplicateValues = new Map<string, Set<string>>();
  for (const sheet of source.worksheets) {
    const headers = (sheet.getRow(1).values as unknown[])
      .slice(1)
      .map((value) => String(value ?? '').trim());
    const referenceColumn =
      sheet.name === '02 Employees'
        ? 'employee_code'
        : sheet.name === '07 Assets'
          ? 'asset_tag'
          : sheet.name === '10 Quantity Resources'
            ? 'resource_code'
            : sheet.name === '09 Asset Assignments'
              ? 'assignment_reference'
              : sheet.name === '11 Quantity Stock Movements'
                ? 'movement_reference'
                : sheet.name === '12 Quantity Allocations'
                  ? 'allocation_reference'
                  : sheet.name === '13 Employee Code Corrections'
                    ? 'correction_reference'
                    : sheet.name === '15 Employee Logins'
                      ? 'employee_code'
                      : null;
    if (!referenceColumn) continue;
    const index = headers.indexOf(referenceColumn);
    if (index < 0) continue;
    const counts = new Map<string, number>();
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const value = String((sheet.getRow(rowNumber).values as unknown[])[index + 1] ?? '').trim();
      if (!value) continue;
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    duplicateValues.set(
      sheet.name,
      new Set([...counts.entries()].filter(([, count]) => count > 1).map(([value]) => value)),
    );
  }
  const blockedEmployeeCodes = new Set<string>();
  const employeeSheet = source.getWorksheet('02 Employees');
  if (employeeSheet) {
    for (let rowNumber = 2; rowNumber <= employeeSheet.rowCount; rowNumber += 1) {
      const code = String((employeeSheet.getRow(rowNumber).values as unknown[])[1] ?? '').trim();
      if (code && blocked.get('02 Employees')?.has(rowNumber)) blockedEmployeeCodes.add(code);
    }
  }
  const blockedAssetTags = new Set<string>();
  const assetSheet = source.getWorksheet('07 Assets');
  if (assetSheet) {
    for (let rowNumber = 2; rowNumber <= assetSheet.rowCount; rowNumber += 1) {
      const tag = String((assetSheet.getRow(rowNumber).values as unknown[])[1] ?? '').trim();
      if (tag && blocked.get('07 Assets')?.has(rowNumber)) blockedAssetTags.add(tag.toLowerCase());
    }
  }
  const blockedResourceCodes = new Set<string>();
  const resourceSheet = source.getWorksheet('10 Quantity Resources');
  if (resourceSheet) {
    for (let rowNumber = 2; rowNumber <= resourceSheet.rowCount; rowNumber += 1) {
      const code = String((resourceSheet.getRow(rowNumber).values as unknown[])[1] ?? '').trim();
      if (code && blocked.get('10 Quantity Resources')?.has(rowNumber))
        blockedResourceCodes.add(code.toLowerCase());
    }
  }

  let blockedRows = 0;
  for (const sheet of source.worksheets) {
    if (sheet.name === '14 Data Issues') continue;
    const readySheet = ready.addWorksheet(sheet.name);
    const pendingSheet = pending.addWorksheet(sheet.name);
    readySheet.addRow((sheet.getRow(1).values as unknown[]).slice(1));
    pendingSheet.addRow((sheet.getRow(1).values as unknown[]).slice(1));
    const headers = (sheet.getRow(1).values as unknown[])
      .slice(1)
      .map((value) => String(value ?? '').trim());
    const referenceColumn =
      sheet.name === '02 Employees'
        ? 'employee_code'
        : sheet.name === '07 Assets'
          ? 'asset_tag'
          : sheet.name === '10 Quantity Resources'
            ? 'resource_code'
            : sheet.name === '09 Asset Assignments'
              ? 'assignment_reference'
              : sheet.name === '11 Quantity Stock Movements'
                ? 'movement_reference'
                : sheet.name === '12 Quantity Allocations'
                  ? 'allocation_reference'
                  : sheet.name === '13 Employee Code Corrections'
                    ? 'correction_reference'
                    : sheet.name === '15 Employee Logins'
                      ? 'employee_code'
                      : null;
    const referenceIndex = referenceColumn ? headers.indexOf(referenceColumn) : -1;
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const values = (sheet.getRow(rowNumber).values as unknown[]).slice(1);
      if (
        !values.some(
          (value) => value !== null && value !== undefined && String(value).trim() !== '',
        )
      )
        continue;
      const referenceValue = referenceIndex >= 0 ? String(values[referenceIndex] ?? '').trim() : '';
      const duplicateReference =
        referenceValue !== '' && Boolean(duplicateValues.get(sheet.name)?.has(referenceValue));
      let dependentRowBlocked = false;
      if (sheet.name === '09 Asset Assignments') {
        const employeeCode = String(values[1] ?? '').trim();
        const assetTag = String(values[2] ?? '').trim();
        dependentRowBlocked =
          blockedEmployeeCodes.has(employeeCode) || blockedAssetTags.has(assetTag.toLowerCase());
      } else if (sheet.name === '08 Asset Aliases') {
        dependentRowBlocked = blockedAssetTags.has(
          String(values[0] ?? '')
            .trim()
            .toLowerCase(),
        );
      } else if (sheet.name === '11 Quantity Stock Movements') {
        dependentRowBlocked = blockedResourceCodes.has(
          String(values[1] ?? '')
            .trim()
            .toLowerCase(),
        );
      } else if (sheet.name === '12 Quantity Allocations') {
        const employeeCode = String(values[1] ?? '').trim();
        const resourceCode = String(values[2] ?? '').trim();
        dependentRowBlocked =
          blockedEmployeeCodes.has(employeeCode) ||
          blockedResourceCodes.has(resourceCode.toLowerCase());
      } else if (sheet.name === '15 Employee Logins') {
        dependentRowBlocked = blockedEmployeeCodes.has(String(values[0] ?? '').trim());
      }
      const loginActionIndex = headers.indexOf('login_action');
      const heldLogin =
        sheet.name === '15 Employee Logins' &&
        loginActionIndex >= 0 &&
        isHeldLoginAction(String(values[loginActionIndex] ?? ''));
      if (
        blocked.get(sheet.name)?.has(rowNumber) ||
        duplicateReference ||
        dependentRowBlocked ||
        heldLogin
      ) {
        pendingSheet.addRow(values);
        blockedRows += 1;
      } else {
        readySheet.addRow(values);
      }
    }
    readySheet.views = [{ state: 'frozen', ySplit: 1 }];
    pendingSheet.views = [{ state: 'frozen', ySplit: 1 }];
  }

  const readyIssues = ready.addWorksheet('14 Data Issues');
  readyIssues.addRow([
    'issue_reference',
    'source_sheet',
    'source_row',
    'entity_type',
    'issue',
    'owner_decision',
    'corrected_value',
    'source_column_group',
  ]);
  if (issues.length === 0 && !plan.some((item) => item.validationStatus === 'BLOCKED'))
    readyIssues.addRow([
      'NONE',
      'All sheets',
      '',
      'validation',
      'No blocking validation issues',
      '',
      '',
      '',
    ]);

  const pendingIssues = pending.addWorksheet('14 Data Issues');
  pendingIssues.addRow([
    'issue_reference',
    'source_sheet',
    'source_row',
    'entity_type',
    'issue',
    'owner_decision',
    'corrected_value',
    'source_column_group',
  ]);
  for (const values of sourceIssueRows) {
    const reference = String(values[0] ?? '');
    const match = reference.match(/(?:^|-)(?:hardware-)?(?:current|history)-\d+-(\d+)$/);
    pendingIssues.addRow([...values.slice(0, 7), values[7] ?? match?.[1] ?? '']);
  }
  for (const issue of issues) {
    if (issue.sheet === '14 Data Issues') continue;
    const assignmentSheet = source.getWorksheet('09 Asset Assignments');
    const assignmentHeaders = (assignmentSheet?.getRow(1).values as unknown[] | undefined)
      ?.slice(1)
      .map((value) => String(value ?? '').trim());
    const assignmentReferenceIndex = assignmentHeaders?.indexOf('assignment_reference') ?? -1;
    const assignmentReference =
      issue.sheet === '09 Asset Assignments' && assignmentSheet && assignmentReferenceIndex >= 0
        ? String(
            (assignmentSheet.getRow(issue.row).values as unknown[])[assignmentReferenceIndex + 1] ??
              '',
          )
        : '';
    const groupMatch = assignmentReference.match(
      /(?:^|-)(?:hardware-)?(?:current|history)-\d+-(\d+)$/,
    );
    pendingIssues.addRow([
      `validation-${issue.sheet}-${issue.row}`,
      issue.sheet,
      issue.row,
      issue.field ?? 'validation',
      issue.message,
      '',
      '',
      groupMatch?.[1] ?? '',
    ]);
  }

  const ownerDecisions = pending.addWorksheet('Owner Decisions');
  ownerDecisions.addRow([
    'entity_type',
    'business_reference',
    'pending_records',
    'dependent_assignment_records',
    'dependent_quantity_allocation_records',
    'affected_employee_codes',
    'source_references',
    'blocking_reasons',
    'proposed_resolution',
    'owner_decision_or_corrected_value',
  ]);
  for (const group of buildOwnerDecisionSummary(pending)) {
    const proposedResolutions = [...group.proposedResolutions];
    if (proposedResolutions.length === 0) {
      proposedResolutions.push(
        group.entityType === 'employee'
          ? 'Verify the company-issued code, identity, employment status and official email; preserve unresolved history without creating an employee.'
          : group.entityType === 'asset'
            ? 'Confirm the asset identity, physical condition and current allocation status from source or owner records.'
            : 'Confirm the resource identity, opening balance, allocations, returns and available stock without inferring quantities.',
      );
    }
    ownerDecisions.addRow([
      group.entityType,
      group.businessReference,
      group.pendingRecords,
      group.assignmentRecords,
      group.allocationRecords,
      [...group.affectedEmployees].join('; '),
      [...group.sourceReferences].join('; '),
      [...group.blockingReasons].join('; '),
      proposedResolutions.join('; '),
      '',
    ]);
  }
  ownerDecisions.views = [{ state: 'frozen', ySplit: 1 }];

  await ready.xlsx.writeFile(readyPath);
  await pending.xlsx.writeFile(pendingPath);
  return {
    readyPath,
    pendingPath,
    blockedRows,
  };
}
