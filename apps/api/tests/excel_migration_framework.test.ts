import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { generateTemplate } from '../scripts/migration/excel/template-generator';
import { isPlaceholderAssetTag, validateWorkbook } from '../scripts/migration/excel/validator';
import { readMigrationWorkbook } from '../scripts/migration/excel/workbook-reader';
import { applyQuantityMovement } from '../scripts/migration/excel/quantity-stock';
import { orderMigrationPlanForExecution } from '../scripts/migration/excel/planner';
import {
  buildOwnerDecisionSummary,
  isHeldLoginAction,
} from '../scripts/migration/excel/review-generator';
import {
  isOfficialEmployeeCode,
  normalizeAssetInventoryStatus,
  normalizeAssetIdentifier,
  normalizeAssignmentStatus,
  normalizeEmployeeCode,
  uniqueEmailForEmployeeCode,
} from '../scripts/migration/excel/assignment-normalization';
import type { MigrationPlanItem } from '../scripts/migration/excel/types';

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

  it('normalizes asset identifiers consistently across punctuation', () => {
    expect(normalizeAssetIdentifier(' Asset_A.B-01 ')).toBe('assetab01');
  });

  it('resolves a verified login email only when the company code has one candidate', () => {
    const candidates = new Map([
      ['DTL-EMP-0001', new Set(['employee@example.local'])],
      ['DTL-EMP-0002', new Set(['first@example.local', 'second@example.local'])],
    ]);

    expect(uniqueEmailForEmployeeCode('dtl-emp-1', candidates)).toBe('employee@example.local');
    expect(uniqueEmailForEmployeeCode('DTL-EMP-0002', candidates)).toBeNull();
    expect(uniqueEmailForEmployeeCode('HR-EMP-0001', candidates)).toBeNull();
  });

  it('recognizes held login plans for pending review', () => {
    expect(isHeldLoginAction(' hold ')).toBe(true);
    expect(isHeldLoginAction('create')).toBe(false);
  });

  it('maps display failures to repair and keeps missing asset status unresolved', () => {
    expect(normalizeAssetInventoryStatus('Display not working')).toEqual({
      condition: 'poor',
      assetStatus: 'in_repair',
      supported: true,
    });
    expect(normalizeAssetInventoryStatus('')).toEqual({
      condition: '',
      assetStatus: '',
      supported: false,
    });
  });

  it('orders migration inserts before their same-batch dependents', () => {
    const planItem = (
      sheet: MigrationPlanItem['sheet'],
      entityType: string,
      sourceRow: number,
    ): MigrationPlanItem => ({
      sheet,
      sourceRow,
      entityType,
      businessReference: `${entityType}-${sourceRow}`,
      action: 'INSERT',
      existingId: null,
      normalizedRecord: {},
      validationStatus: 'READY',
    });
    const items: MigrationPlanItem[] = [
      planItem('12 Quantity Allocations', 'quantity_allocation', 2),
      planItem('11 Quantity Stock Movements', 'stock_movement', 3),
      planItem('10 Quantity Resources', 'quantity', 4),
      planItem('09 Asset Assignments', 'assignment', 5),
      planItem('08 Asset Aliases', 'asset_alias', 6),
      planItem('07 Assets', 'asset', 7),
      planItem('15 Employee Logins', 'employee_login', 8),
      planItem('02 Employees', 'employee', 9),
      planItem('06 Asset Categories', 'asset_categories', 10),
    ];

    expect(orderMigrationPlanForExecution(items).map((item) => item.entityType)).toEqual([
      'asset_categories',
      'employee',
      'employee_login',
      'asset',
      'asset_alias',
      'assignment',
      'quantity',
      'stock_movement',
      'quantity_allocation',
    ]);
  });

  it('groups dependent pending assignments and allocations by asset and resource', () => {
    const workbook = new ExcelJS.Workbook();
    const assets = workbook.addWorksheet('07 Assets');
    assets.addRow(['asset_tag', 'specifications']);
    assets.addRow(['ASSET-001', JSON.stringify({ source_sheet: 'Screens', source_row: 9 })]);
    const assignments = workbook.addWorksheet('09 Asset Assignments');
    assignments.addRow(['employee_code', 'asset_tag', 'remarks']);
    assignments.addRow(['DTL-EMP-0001', 'ASSET-001', 'Source Hardware row 4 group 1']);
    assignments.addRow(['DTL-EMP-0002', 'ASSET-001', 'Source Hardware row 5 group 1']);
    const allocations = workbook.addWorksheet('12 Quantity Allocations');
    allocations.addRow(['employee_code', 'resource_code', 'remarks']);
    allocations.addRow(['DTL-EMP-0001', 'RES-001', 'Source Mouse row 4']);
    allocations.addRow(['DTL-EMP-0002', 'RES-001', 'Source Mouse row 5']);

    const summary = buildOwnerDecisionSummary(workbook);

    expect(
      summary.find(
        (group) => group.entityType === 'asset' && group.businessReference === 'ASSET-001',
      )?.assignmentRecords,
    ).toBe(2);
    expect(
      summary.find(
        (group) =>
          group.entityType === 'quantity resource' && group.businessReference === 'RES-001',
      )?.allocationRecords,
    ).toBe(2);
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

  it('blocks an asset row linked to an unresolved source-data issue', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-excel-asset-issue-'));
    const file = path.join(directory, 'asset-issue.xlsx');
    await generateTemplate(path.join(directory, 'base.xlsx'), false);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path.join(directory, 'base.xlsx'));
    workbook
      .getWorksheet('07 Assets')
      ?.addRow([
        'ASSET-001',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        JSON.stringify({ source_sheet: 'Screens', source_row: 9 }),
      ]);
    workbook
      .getWorksheet('14 Data Issues')
      ?.addRow([
        'asset-status-Screens-9',
        'Screens',
        9,
        'asset_status',
        'Source asset status is missing',
        'Confirm asset condition and allocation status',
        '',
        '',
      ]);
    await workbook.xlsx.writeFile(file);

    const issues = await validateWorkbook(file);
    expect(
      issues.some(
        (issue) => issue.sheet === '07 Assets' && issue.row === 2 && issue.severity === 'BLOCKED',
      ),
    ).toBe(true);
  });
});
