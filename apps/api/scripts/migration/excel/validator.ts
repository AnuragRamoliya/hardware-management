import ExcelJS from 'exceljs';
import { MIGRATION_SCHEMA_VERSION, type ValidationIssue } from './types';
import { SHEET_BY_NAME } from './workbook-schema';
import { isOfficialEmployeeCode } from './assignment-normalization';

const PLACEHOLDER_TAGS = new Set(['', 'no', 'n/a', 'na', '-', 'unknown']);

export function isPlaceholderAssetTag(value: unknown): boolean {
  return PLACEHOLDER_TAGS.has(text(value).trim().toLowerCase());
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

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export async function validateWorkbook(filePath: string): Promise<ValidationIssue[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const issues: ValidationIssue[] = [];
  const instructions = workbook.worksheets.find((sheet) => sheet.name === '01 Instructions');
  let schemaVersion = '';
  if (instructions) {
    for (let row = 1; row <= instructions.rowCount; row += 1) {
      if (text(instructions.getRow(row).getCell(1).value) === 'schema_version') {
        schemaVersion = text(instructions.getRow(row).getCell(2).value);
      }
    }
  }
  if (
    !['1.0', '1.1'].includes(schemaVersion) ||
    (schemaVersion === '1.1' && schemaVersion !== MIGRATION_SCHEMA_VERSION)
  ) {
    issues.push({
      sheet: '01 Instructions',
      row: 1,
      field: 'schema_version',
      severity: 'BLOCKED',
      message:
        'Unsupported schema version ' +
        (schemaVersion || '(missing)').toString() +
        '. Expected ' +
        MIGRATION_SCHEMA_VERSION +
        '.',
    });
  }

  const supportedNames = new Set(['01 Instructions', ...SHEET_BY_NAME.keys()]);
  for (const sheet of workbook.worksheets) {
    if (!supportedNames.has(sheet.name)) {
      issues.push({
        sheet: sheet.name,
        row: 1,
        severity: 'BLOCKED',
        message: 'Unsupported workbook sheet.',
      });
    }
  }

  for (const definition of SHEET_BY_NAME.values()) {
    const sheet = workbook.worksheets.find((candidate) => candidate.name === definition.name);
    if (!sheet) continue;
    const headers = (sheet.getRow(1).values as unknown[]).slice(1).map(text);
    const headerCounts = new Map<string, number>();
    for (const header of headers) {
      headerCounts.set(header, (headerCounts.get(header) ?? 0) + 1);
    }
    for (const [header, count] of headerCounts) {
      if (count > 1) {
        issues.push({
          sheet: sheet.name,
          row: 1,
          field: header,
          severity: 'BLOCKED',
          message: 'Duplicate header.',
        });
      }
    }
    const allowedHeaders = new Set(definition.columns.map((column) => column.name));
    for (const header of headers) {
      if (header && !allowedHeaders.has(header)) {
        issues.push({
          sheet: sheet.name,
          row: 1,
          field: header,
          severity: 'BLOCKED',
          message: 'Unexpected column.',
        });
      }
    }
    for (const column of definition.columns) {
      if (column.required && !headers.includes(column.name)) {
        issues.push({
          sheet: sheet.name,
          row: 1,
          field: column.name,
          severity: 'BLOCKED',
          message: 'Required column is missing.',
        });
      }
    }

    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const values = (sheet.getRow(rowNumber).values as unknown[]).slice(1);
      if (!values.some((value) => text(value) !== '')) continue;
      const row = Object.fromEntries(headers.map((header, index) => [header, text(values[index])]));
      for (const column of definition.columns) {
        const value = row[column.name] ?? '';
        if (column.required && value === '') {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: column.name,
            severity: 'BLOCKED',
            message: 'Required value is missing.',
          });
        }
        if (!value) continue;
        if (column.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: column.name,
            severity: 'BLOCKED',
            message: 'Invalid email address.',
          });
        }
        if (column.type === 'date' && !isIsoDate(value)) {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: column.name,
            severity: 'BLOCKED',
            message: 'Date must be an ISO YYYY-MM-DD date.',
          });
        }
        if (
          column.type === 'integer' &&
          (!Number.isSafeInteger(Number(value)) || Number(value) < 0)
        ) {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: column.name,
            severity: 'BLOCKED',
            message: 'Quantity must be a non-negative integer.',
          });
        }
        if (column.enumValues && !column.enumValues.includes(value.toLowerCase())) {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: column.name,
            severity: 'BLOCKED',
            message: 'Invalid value ' + String(value) + '.',
          });
        }
      }
      if (definition.name === '07 Assets') {
        const assetTag = text(row.asset_tag).trim();
        if (isPlaceholderAssetTag(assetTag)) {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: 'asset_tag',
            severity: 'BLOCKED',
            message: 'Placeholder asset tags are not valid identifiers.',
          });
        }
      }
      if (
        definition.name === '02 Employees' &&
        row.employee_code &&
        !isOfficialEmployeeCode(String(row.employee_code))
      ) {
        issues.push({
          sheet: sheet.name,
          row: rowNumber,
          field: 'employee_code',
          severity: 'BLOCKED',
          message: 'Employee code must use a verified DTL-EMP-XXXX or DTL-INT-XXX format.',
        });
      }
      if (definition.name === '15 Employee Logins') {
        const action = String(row.login_action ?? '').toLowerCase();
        const status = String(row.employee_status ?? '').toLowerCase();
        if (['create', 'link'].includes(action) && !row.email) {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: 'email',
            severity: 'BLOCKED',
            message: 'A verified company email is required to create or link an account.',
          });
        }
        if (action === 'disable' && status !== 'resigned') {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: 'employee_status',
            severity: 'BLOCKED',
            message: 'Only confirmed resigned employees can have login access disabled.',
          });
        }
      }
      if (definition.name === '11 Quantity Stock Movements') {
        const movementType = String(row.movement_type ?? '').toLowerCase();
        if (['full_return', 'partial_return'].includes(movementType) && !row.condition) {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: 'condition',
            severity: 'BLOCKED',
            message: 'A verified condition is required for returned stock.',
          });
        }
      }
      if (definition.name === '12 Quantity Allocations') {
        const returnedQuantity = Number(row.returned_quantity ?? 0);
        if (returnedQuantity > 0 && !row.returned_date) {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: 'returned_date',
            severity: 'BLOCKED',
            message: 'A return date is required when returned quantity is greater than zero.',
          });
        }
        if (returnedQuantity > 0 && !row.return_condition) {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: 'return_condition',
            severity: 'BLOCKED',
            message: 'A verified return condition is required for returned quantity.',
          });
        }
        if (
          returnedQuantity > Number(row.quantity ?? 0) ||
          (returnedQuantity > 0 &&
            row.returned_date &&
            row.assigned_date &&
            String(row.returned_date) < String(row.assigned_date))
        ) {
          issues.push({
            sheet: sheet.name,
            row: rowNumber,
            field: 'returned_quantity',
            severity: 'BLOCKED',
            message: 'Return quantity or date is inconsistent with the allocation.',
          });
        }
      }
    }
    if (sheet.name === '14 Data Issues') {
      const issueIndex = headers.indexOf('issue');
      const sourceSheetIndex = headers.indexOf('source_sheet');
      const sourceRowIndex = headers.indexOf('source_row');
      const entityTypeIndex = headers.indexOf('entity_type');
      const assets = workbook.getWorksheet('07 Assets');
      const assetHeaders = (assets?.getRow(1).values as unknown[] | undefined)?.slice(1).map(text);
      const specificationsIndex = assetHeaders?.indexOf('specifications') ?? -1;
      for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
        const values = (sheet.getRow(rowNumber).values as unknown[]).slice(1);
        const message = issueIndex >= 0 ? text(values[issueIndex]) : '';
        if (!message || /^no blocking validation issues$/i.test(message)) continue;
        const entityType = text(values[entityTypeIndex]);
        const sourceName = text(values[sourceSheetIndex]);
        const sourceRow = Number(text(values[sourceRowIndex]));
        if (
          assets &&
          ['asset', 'asset_status'].includes(entityType) &&
          sourceName &&
          Number.isInteger(sourceRow) &&
          sourceRow > 0 &&
          specificationsIndex >= 0
        ) {
          let matched = false;
          for (let assetRow = 2; assetRow <= assets.rowCount; assetRow += 1) {
            const assetValues = (assets.getRow(assetRow).values as unknown[]).slice(1);
            let source: { source_sheet?: unknown; source_row?: unknown } = {};
            try {
              source = JSON.parse(text(assetValues[specificationsIndex]) || '{}') as typeof source;
            } catch {
              continue;
            }
            if (source.source_sheet === sourceName && Number(source.source_row) === sourceRow) {
              issues.push({
                sheet: '07 Assets',
                row: assetRow,
                field: 'asset_status',
                severity: 'BLOCKED',
                message: `Unresolved source data issue: ${message}`,
              });
              matched = true;
            }
          }
          if (matched) continue;
        }
        issues.push({
          sheet: sheet.name,
          row: rowNumber,
          field: 'issue',
          severity: 'BLOCKED',
          message: 'Unresolved source data issue requires review.',
        });
      }
    }
  }

  for (const sheetName of [
    '02 Employees',
    '07 Assets',
    '10 Quantity Resources',
    '09 Asset Assignments',
    '11 Quantity Stock Movements',
    '12 Quantity Allocations',
    '13 Employee Code Corrections',
    '15 Employee Logins',
  ]) {
    const sheet = workbook.worksheets.find((candidate) => candidate.name === sheetName);
    if (!sheet) continue;
    const headers = (sheet.getRow(1).values as unknown[]).slice(1).map(text);
    const referenceIndex =
      sheetName === '02 Employees'
        ? 'employee_code'
        : sheetName === '07 Assets'
          ? 'asset_tag'
          : sheetName === '10 Quantity Resources'
            ? 'resource_code'
            : sheetName === '09 Asset Assignments'
              ? 'assignment_reference'
              : sheetName === '11 Quantity Stock Movements'
                ? 'movement_reference'
                : sheetName === '12 Quantity Allocations'
                  ? 'allocation_reference'
                  : sheetName === '15 Employee Logins'
                    ? 'employee_code'
                    : 'correction_reference';
    const index = headers.indexOf(referenceIndex);
    if (index < 0) continue;
    const references = new Map<string, number[]>();
    for (let row = 2; row <= sheet.rowCount; row += 1) {
      const value = text((sheet.getRow(row).values as unknown[])[index + 1]);
      if (!value) continue;
      const rows = references.get(value) ?? [];
      rows.push(row);
      references.set(value, rows);
    }
    for (const [value, rows] of references) {
      if (rows.length > 1) {
        for (const row of rows) {
          issues.push({
            sheet: sheetName,
            row,
            field: referenceIndex,
            severity: 'BLOCKED',
            message: 'Duplicate stable reference ' + String(value) + '.',
          });
        }
      }
    }
  }
  return issues;
}
