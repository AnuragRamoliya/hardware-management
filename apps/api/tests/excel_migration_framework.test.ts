import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { generateTemplate } from '../scripts/migration/excel/template-generator';
import { validateWorkbook } from '../scripts/migration/excel/validator';
import { readMigrationWorkbook } from '../scripts/migration/excel/workbook-reader';

describe('Standard Excel migration framework', () => {
  it('generates a template that validates without business rows', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-excel-template-'));
    const file = path.join(directory, 'template.xlsx');
    await generateTemplate(file, false);
    const issues = await validateWorkbook(file);
    expect(issues).toEqual([]);
  });

  it('reads the versioned workbook and ignores blank rows', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-excel-reader-'));
    const file = path.join(directory, 'reader.xlsx');
    await generateTemplate(file, true);
    const workbook = await readMigrationWorkbook(file);
    expect(workbook.schemaVersion).toBe('1.1');
    expect(workbook.sheets['02 Employees']?.length).toBe(1);
  });

  it('rejects placeholder asset tags', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-excel-invalid-'));
    const file = path.join(directory, 'invalid.xlsx');
    await generateTemplate(path.join(directory, 'base.xlsx'), false);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path.join(directory, 'base.xlsx'));
    const assets = workbook.getWorksheet('07 Assets');
    assets?.addRow(['NO', '', 'Laptop', '', '', '', '', '', '', 'good', 'available']);
    await workbook.xlsx.writeFile(file);
    const issues = await validateWorkbook(file);
    expect(issues.some((issue) => issue.field === 'asset_tag')).toBe(true);
  });

  it('rejects duplicate stable assignment references', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-excel-duplicate-'));
    const file = path.join(directory, 'duplicate.xlsx');
    await generateTemplate(path.join(directory, 'base.xlsx'), false);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path.join(directory, 'base.xlsx'));
    const assignments = workbook.getWorksheet('09 Asset Assignments');
    assignments?.addRow(['assignment-1', 'DTL-EMP-0001', 'AST-0001', '2026-01-01', '', 'active']);
    assignments?.addRow(['assignment-1', 'DTL-EMP-0002', 'AST-0002', '2026-01-02', '', 'active']);
    await workbook.xlsx.writeFile(file);
    const issues = await validateWorkbook(file);
    expect(issues.some((issue) => issue.message.includes('Duplicate stable reference'))).toBe(true);
  });

  it('rejects ambiguous or invalid date strings', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-excel-date-'));
    const file = path.join(directory, 'date.xlsx');
    await generateTemplate(path.join(directory, 'base.xlsx'), false);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path.join(directory, 'base.xlsx'));
    const employees = workbook.getWorksheet('02 Employees');
    employees?.addRow(['DTL-EMP-0001', 'Example', 'Employee', 'employee@example.local', '', '', '', '', '', '31/01/2026']);
    await workbook.xlsx.writeFile(file);
    const issues = await validateWorkbook(file);
    expect(issues.some((issue) => issue.field === 'joining_date')).toBe(true);
  });

  it('rejects missing employee codes and invalid quantities', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-excel-required-'));
    const file = path.join(directory, 'required.xlsx');
    await generateTemplate(path.join(directory, 'base.xlsx'), false);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path.join(directory, 'base.xlsx'));
    workbook.getWorksheet('02 Employees')?.addRow([
      '', 'Example', 'Employee', 'employee@example.local',
    ]);
    workbook.getWorksheet('11 Quantity Stock Movements')?.addRow([
      'movement-1', 'RES-1', 'opening', -5, '2026-01-01',
    ]);
    await workbook.xlsx.writeFile(file);
    const issues = await validateWorkbook(file);
    expect(issues.some((issue) => issue.field === 'employee_code')).toBe(true);
    expect(issues.some((issue) => issue.field === 'quantity')).toBe(true);
  });

  it('validates employee login provisioning without password columns', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-excel-login-'));
    const file = path.join(directory, 'login.xlsx');
    await generateTemplate(path.join(directory, 'base.xlsx'), false);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path.join(directory, 'base.xlsx'));
    workbook.getWorksheet('15 Employee Logins')?.addRow([
      'DTL-EMP-0001',
      'employee@example.local',
      'active',
      'create',
    ]);
    await workbook.xlsx.writeFile(file);
    const issues = await validateWorkbook(file);
    expect(issues).toEqual([]);
  });
});
