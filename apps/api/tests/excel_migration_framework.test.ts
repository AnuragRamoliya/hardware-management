import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { generateTemplate } from '../scripts/migration/excel/template-generator';
import { isPlaceholderAssetTag, validateWorkbook } from '../scripts/migration/excel/validator';
import { readMigrationWorkbook } from '../scripts/migration/excel/workbook-reader';
import { applyQuantityMovement } from '../scripts/migration/excel/quantity-stock';
import {
  isOfficialEmployeeCode,
  normalizeAssignmentStatus,
  normalizeEmployeeCode,
} from '../scripts/migration/excel/assignment-normalization';

describe('Standard Excel migration framework', () => {
  it('keeps historical assignments returned and rejects unknown statuses', () => {
    expect(normalizeAssignmentStatus('In Use', true, false)).toBe('returned');
    expect(normalizeAssignmentStatus('Handovered', false, true)).toBe('returned');
    expect(normalizeAssignmentStatus('In Use', false, false)).toBe('active');
    expect(normalizeAssignmentStatus('Unknown', false, true)).toBeNull();
  });

  it('accepts only company-issued employee code formats', () => {
    expect(isOfficialEmployeeCode('DTL-EMP-0021')).toBe(true);
    expect(isOfficialEmployeeCode('DTL-INT-013')).toBe(true);
    expect(isOfficialEmployeeCode('HR-EMP-0021')).toBe(false);
    expect(isOfficialEmployeeCode('DTL-EMP-21')).toBe(false);
  });

  it('normalizes only valid zero-padding variants of company codes', () => {
    expect(normalizeEmployeeCode(' dtl-emp-41 ')).toBe('DTL-EMP-0041');
    expect(normalizeEmployeeCode('DTL-INT-13')).toBe('DTL-INT-013');
    expect(normalizeEmployeeCode('DTL-EMP-10000')).toBeNull();
    expect(normalizeEmployeeCode('HR-EMP-0041')).toBeNull();
  });

  it('updates quantity balances for stock movements and rejects overdraws', () => {
    const opening = applyQuantityMovement(
      {
        totalQuantity: 0,
        availableQuantity: 0,
        assignedQuantity: 0,
        damagedQuantity: 0,
        lostQuantity: 0,
      },
      'opening',
      5,
      '',
      'opening-1',
    );
    const allocated = applyQuantityMovement(opening, 'allocate', 2, '', 'allocate-1');
    const returned = applyQuantityMovement(allocated, 'full_return', 1, 'poor', 'return-1');

    expect(returned).toEqual({
      totalQuantity: 5,
      availableQuantity: 3,
      assignedQuantity: 1,
      damagedQuantity: 1,
      lostQuantity: 0,
    });
    expect(() => applyQuantityMovement(returned, 'full_return', 2, 'good', 'return-2')).toThrow(
      'exceeds assigned stock',
    );
  });

  it('rejects missing and placeholder asset tags', () => {
    expect(isPlaceholderAssetTag('')).toBe(true);
    expect(isPlaceholderAssetTag('NO')).toBe(true);
    expect(isPlaceholderAssetTag('N/A')).toBe(true);
    expect(isPlaceholderAssetTag('AST-000123')).toBe(false);
  });

  it('generates a template that validates without business rows', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-excel-template-'));
    const file = path.join(directory, 'template.xlsx');
    await generateTemplate(file, false);
    const issues = await validateWorkbook(file);
    expect(issues).toEqual([]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    expect(workbook.getWorksheet('14 Data Issues')?.getRow(1).values).toContain(
      'source_column_group',
    );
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
    employees?.addRow([
      'DTL-EMP-0001',
      'Example',
      'Employee',
      'employee@example.local',
      '',
      '',
      '',
      '',
      '',
      '31/01/2026',
    ]);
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
    workbook
      .getWorksheet('02 Employees')
      ?.addRow(['', 'Example', 'Employee', 'employee@example.local']);
    workbook
      .getWorksheet('11 Quantity Stock Movements')
      ?.addRow(['movement-1', 'RES-1', 'opening', -5, '2026-01-01']);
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
    workbook
      .getWorksheet('15 Employee Logins')
      ?.addRow(['DTL-EMP-0001', 'employee@example.local', 'active', 'create']);
    await workbook.xlsx.writeFile(file);
    const issues = await validateWorkbook(file);
    expect(issues).toEqual([]);
  });
});
