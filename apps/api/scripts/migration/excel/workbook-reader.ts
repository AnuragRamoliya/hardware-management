import ExcelJS from 'exceljs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { MIGRATION_SCHEMA_VERSION, type MigrationWorkbook, type NormalizedRow, type SheetName } from './types';
import { SHEET_BY_NAME } from './workbook-schema';

export function readCellText(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const object = value as { text?: unknown; result?: unknown };
    if (object.text != null) return String(object.text).trim();
    if (object.result != null) return String(object.result).trim();
  }
  return String(value).trim();
}

export async function readMigrationWorkbook(filePath: string): Promise<MigrationWorkbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const instructions = workbook.worksheets.find((sheet) => sheet.name === '01 Instructions');
  let schemaVersion = MIGRATION_SCHEMA_VERSION;
  if (instructions) {
    for (let row = 1; row <= instructions.rowCount; row += 1) {
      const first = readCellText(instructions.getRow(row).getCell(1).value);
      if (first === 'schema_version') {
        schemaVersion = readCellText(instructions.getRow(row).getCell(2).value);
        break;
      }
    }
  }
  const sheets: Partial<Record<SheetName, NormalizedRow[]>> = {};
  for (const sheetDefinition of SHEET_BY_NAME.values()) {
    const worksheet = workbook.worksheets.find((sheet) => sheet.name === sheetDefinition.name);
    if (!worksheet) continue;
    const headers = (worksheet.getRow(1).values as unknown[]).slice(1).map(readCellText);
    const rows: NormalizedRow[] = [];
    for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
      const values = (worksheet.getRow(rowNumber).values as unknown[]).slice(1);
      if (!values.some((value) => readCellText(value) !== '')) continue;
      const row: Record<string, unknown> = {};
      for (let index = 0; index < headers.length; index += 1) {
        const header = headers[index];
        if (!header) continue;
        row[header] = readCellText(values[index]);
      }
      rows.push({ ...row, __sheet: sheetDefinition.name, __row: rowNumber });
    }
    sheets[sheetDefinition.name] = rows;
  }
  return {
    schemaVersion,
    checksum: crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex'),
    sheets,
  };
}
