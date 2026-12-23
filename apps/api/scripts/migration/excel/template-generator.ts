import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import { MIGRATION_SCHEMA_VERSION } from './types';
import { SHEET_BY_NAME } from './workbook-schema';
import { sequelize } from '../../../Config/database';

function styleHeader(sheet: ExcelJS.Worksheet) {
  const row = sheet.getRow(1);
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
  });
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

function addInstructions(workbook: ExcelJS.Workbook, synthetic: boolean) {
  const sheet = workbook.addWorksheet('01 Instructions');
  sheet.columns = [{ width: 32 }, { width: 90 }];
  sheet.addRows([
    ['schema_version', MIGRATION_SCHEMA_VERSION],
    ['mode', synthetic ? 'Synthetic example' : 'Standard blank template'],
    ['date_format', 'YYYY-MM-DD'],
    ['employee_code', 'Company-issued code only; never use a generated replacement code'],
    ['asset_tag', 'Validated company asset identifier; placeholder tags are blocked'],
    [
      'stable_references',
      'Use assignment_reference, movement_reference, allocation_reference and correction_reference',
    ],
  ]);
  styleHeader(sheet);
  if (synthetic) {
    sheet.addRow([]);
    sheet.addRow(['Synthetic employee example', 'EMP-EXAMPLE-0001']);
  }
}

export async function generateTemplate(outputPath: string, synthetic = false) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const workbook = new ExcelJS.Workbook();
  addInstructions(workbook, synthetic);
  for (const definition of SHEET_BY_NAME.values()) {
    const sheet = workbook.addWorksheet(definition.name);
    sheet.addRow(definition.columns.map((column) => column.name));
    styleHeader(sheet);
    sheet.columns = definition.columns.map((column) => ({
      header: column.name,
      width: Math.min(36, Math.max(14, column.name.length + 4)),
    }));
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: definition.columns.length },
    };
    if (synthetic) {
      if (definition.name === '02 Employees') {
        sheet.addRow([
          'EMP-EXAMPLE-0001',
          'Example',
          'Employee',
          'employee@example.local',
          '',
          'Example Department',
          'Example Designation',
          'Example Location',
          '',
          '2026-01-01',
          'active',
          '',
          'Synthetic only',
        ]);
      } else if (definition.name === '07 Assets') {
        sheet.addRow([
          'AST-EXAMPLE-0001',
          'Example Laptop',
          'Laptop',
          'Example Brand',
          'Example Model',
          'SN-EXAMPLE',
          'Example Location',
          '2026-01-01',
          '2027-01-01',
          'good',
          'available',
          '',
          '{}',
          'Synthetic only',
        ]);
      } else if (definition.name === '10 Quantity Resources') {
        sheet.addRow([
          'RES-EXAMPLE-001',
          'Example Cable',
          'Cables & Connectors',
          'Example Location',
          'piece',
          '',
          '',
          'good',
          'Synthetic only',
        ]);
      }
    }
  }
  await workbook.xlsx.writeFile(outputPath);
  return outputPath;
}

export async function generateCurrentWorkbook(outputPath: string) {
  const workbook = new ExcelJS.Workbook();
  addInstructions(workbook, false);
  for (const definition of SHEET_BY_NAME.values()) {
    const sheet = workbook.addWorksheet(definition.name);
    sheet.addRow(definition.columns.map((column) => column.name));
    styleHeader(sheet);
    sheet.columns = definition.columns.map((column) => ({
      header: column.name,
      width: Math.min(36, Math.max(14, column.name.length + 4)),
    }));
  }
  const [employeeRows] = await sequelize.query(
    `SELECT e.employee_code,e.first_name,e.last_name,e.email,e.phone,
            d.name department,ds.name designation,l.name location,e.join_date,e.last_working_date,e.employment_status
     FROM employees e
     LEFT JOIN departments d ON d.id=e.department_id
     LEFT JOIN designations ds ON ds.id=e.designation_id
     LEFT JOIN locations l ON l.id=e.location_id
     WHERE e.status=1 ORDER BY e.id`,
  );
  const employeeSheet = workbook.getWorksheet('02 Employees');
  for (const row of employeeRows as any[]) {
    employeeSheet?.addRow([
      row.employee_code,
      row.first_name,
      row.last_name,
      row.email,
      row.phone ?? '',
      row.department ?? '',
      row.designation ?? '',
      row.location ?? '',
      '',
      row.join_date ?? '',
      row.employment_status === 1
        ? 'active'
        : row.employment_status === 2
          ? 'notice'
          : row.employment_status === 3
            ? 'resigned'
            : 'exited',
      row.last_working_date ?? '',
      '',
    ]);
  }
  const [assetRows] = await sequelize.query(
    `SELECT a.asset_tag,a.brand,a.model,a.serial_no,c.name category,a.location_id,l.name location,
            a.purchase_date,a.warranty_end,a.condition,a.asset_status,a.parent_asset_id,a.specs
     FROM assets a
     LEFT JOIN asset_categories c ON c.id=a.category_id
     LEFT JOIN locations l ON l.id=a.location_id
     WHERE a.status=1 ORDER BY a.id`,
  );
  const assetSheet = workbook.getWorksheet('07 Assets');
  for (const row of assetRows as any[]) {
    let status = 'available';
    if (row.asset_status === 2) status = 'assigned';
    else if (row.asset_status === 3) status = 'pending_return';
    else if (row.asset_status === 4) status = 'in_repair';
    else if (row.asset_status === 5) status = 'retired';
    else if (row.asset_status === 6) status = 'lost';
    assetSheet?.addRow([
      row.asset_tag,
      '',
      row.category ?? '',
      row.brand ?? '',
      row.model ?? '',
      row.serial_no ?? '',
      row.location ?? '',
      row.purchase_date ?? '',
      row.warranty_end ?? '',
      row.condition ?? 'good',
      status,
      '',
      JSON.stringify(row.specs ?? {}),
      '',
    ]);
  }
  const [assignmentRows] = await sequelize.query(
    `SELECT aa.id,e.employee_code,a.asset_tag,aa.assigned_at,aa.returned_at,aa.return_condition,aa.return_notes,aa.note
     FROM asset_assignments aa
     JOIN employees e ON e.id=aa.employee_id
     JOIN assets a ON a.id=aa.asset_id
     WHERE aa.status=1
     ORDER BY aa.id`,
  );
  const assignmentSheet = workbook.getWorksheet('09 Asset Assignments');
  for (const row of assignmentRows as any[]) {
    assignmentSheet?.addRow([
      `assignment-${row.id}`,
      row.employee_code,
      row.asset_tag,
      row.assigned_at ? new Date(row.assigned_at).toISOString().slice(0, 10) : '',
      row.returned_at ? new Date(row.returned_at).toISOString().slice(0, 10) : '',
      row.returned_at ? 'returned' : 'active',
      '',
      row.return_condition ?? '',
      row.returned_at ? 'available' : '',
      row.return_notes ?? row.note ?? '',
    ]);
  }
  const [quantityRows] = await sequelize.query(
    `SELECT q.code,q.name,q.specs,c.name category,l.name location
     FROM quantity_resource_items q
     LEFT JOIN asset_categories c ON c.id=q.category_id
     LEFT JOIN locations l ON l.id=q.location_id
     WHERE q.status=1 ORDER BY q.id`,
  );
  const quantitySheet = workbook.getWorksheet('10 Quantity Resources');
  for (const row of quantityRows as any[]) {
    quantitySheet?.addRow([
      row.code,
      row.name,
      row.category ?? '',
      row.location ?? '',
      '',
      '',
      '',
      'good',
      '',
    ]);
  }
  const [allocationRows] = await sequelize.query(
    `SELECT qa.id,e.employee_code,q.code,qa.quantity,qa.assigned_at,qa.returned_quantity,qa.returned_at,qa.return_condition,qa.note
     FROM quantity_resource_allocations qa
     JOIN employees e ON e.id=qa.employee_id
     JOIN quantity_resource_items q ON q.id=qa.resource_id
     WHERE qa.status=1 ORDER BY qa.id`,
  );
  const allocationSheet = workbook.getWorksheet('12 Quantity Allocations');
  for (const row of allocationRows as any[]) {
    allocationSheet?.addRow([
      `allocation-${row.id}`,
      row.employee_code,
      row.code,
      row.quantity,
      row.assigned_at ? new Date(row.assigned_at).toISOString().slice(0, 10) : '',
      row.returned_quantity ?? 0,
      row.returned_at ? new Date(row.returned_at).toISOString().slice(0, 10) : '',
      row.return_condition ?? '',
      row.note ?? '',
    ]);
  }
  const [movementRows] = await sequelize.query(
    `SELECT sm.id,q.code,sm.movement_type,sm.quantity,sm.createdAt,sm.source_sheet,sm.source_row,sm.note
     FROM quantity_stock_movements sm
     JOIN quantity_resource_items q ON q.id=sm.resource_id
     WHERE sm.status=1 ORDER BY sm.id`,
  );
  const movementSheet = workbook.getWorksheet('11 Quantity Stock Movements');
  for (const row of movementRows as any[]) {
    const note = String(row.note ?? '');
    const condition = ['new', 'good', 'fair', 'poor'].find((value) =>
      note.toLowerCase().startsWith(value),
    );
    movementSheet?.addRow([
      `movement-${row.id}`,
      row.code,
      row.movement_type,
      row.quantity,
      row.createdAt ? new Date(row.createdAt).toISOString().slice(0, 10) : '',
      condition ?? '',
      '',
      row.note ?? '',
    ]);
  }
  const [aliasRows] = await sequelize.query(
    `SELECT a.asset_tag,l.alias
     FROM legacy_asset_aliases l
     JOIN assets a ON a.id=l.asset_id
     WHERE l.status=1 ORDER BY l.id`,
  );
  const aliasSheet = workbook.getWorksheet('08 Asset Aliases');
  for (const row of aliasRows as any[]) {
    aliasSheet?.addRow([row.asset_tag, row.alias, '']);
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  await workbook.xlsx.writeFile(outputPath);
  return outputPath;
}
