import ExcelJS from 'exceljs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { env } from '../../../Config/env';
import { sequelize } from '../../../Database/Schema';
import {
  asset_categories,
  assets,
  asset_assignments,
  employees,
  locations,
  users,
} from '../../../Database/Schema';

const workbookPath =
  process.env.RESOURCES_WORKBOOK_PATH ||
  path.resolve(process.cwd(), '../../Resources.xlsx');
const employeePath =
  process.env.EMPLOYEE_MASTER_PATH ||
  '/home/itl-lp-lenovo-13/DTL Projects/Downloads/Employee.xlsx';
const outputDirectory = path.resolve(
  process.cwd(),
  '../../.migration-output',
);

type Issue = {
  sourceSheet: string;
  sourceRow: number;
  sourceGroup?: number;
  entity: string;
  status: 'READY' | 'REVIEW_REQUIRED' | 'BLOCKED' | 'EXCLUDED';
  original?: unknown;
  normalized?: unknown;
  issue?: string;
};

function cellText(value: unknown): string {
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
    .replace(/\s+/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .trim();
}

function normalizeAlias(value: string): string {
  let normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .trim();
  normalized = normalized.replace(/^dtl/, '');
  normalized = normalized.replace(/^itl/, '');
  normalized = normalized.replace(/lp(dell|lenovo|hp)/, 'lp$1');
  return normalized;
}

function normalizeDate(value: unknown): string | null {
  const source = cellText(value);
  if (!source || source === '-' || source.toLowerCase() === 'blank') return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(source)) {
    const date = new Date(`${source}T00:00:00Z`);
    return Number.isNaN(date.valueOf()) ? null : source;
  }
  const slashOrDash = source.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slashOrDash) {
    const [, day, month, year] = slashOrDash;
    if (!day || !month || !year) return null;
    const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    const date = new Date(`${iso}T00:00:00Z`);
    return Number.isNaN(date.valueOf()) ? null : iso;
  }
  const parsed = new Date(source);
  return Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString().slice(0, 10);
}

function isPasswordHeader(header: string): boolean {
  return /password|credential|secret/i.test(header);
}

async function getSuperAdminId(): Promise<number> {
  const superAdmin = await users.findOne({
    where: { status: 1 },
    include: [
      {
        association: 'role',
        attributes: ['type'],
      },
    ],
  });
  if (!superAdmin) throw new Error('Super Admin not found.');
  const plain = superAdmin.get({ plain: true }) as any;
  if (plain.role?.type !== 'super_admin') throw new Error('Super Admin role not found.');
  return Number(plain.id);
}

function readSheetHeaders(sheet: ExcelJS.Worksheet): string[] {
  return (sheet.getRow(1).values as unknown[]).slice(1).map(cellText);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Migration failed');
  process.exitCode = 1;
});

async function main() {
  if (env.DB_DATABASE !== 'hardware_store_v2') {
    throw new Error('Refusing migration: DB_DATABASE must be hardware_store_v2');
  }
  const command = process.argv[2] || 'dry-run';
  if (!['validate', 'dry-run', 'execute', 'reconcile'].includes(command)) {
    throw new Error(`Unknown command: ${command}`);
  }

  const resourceChecksum = crypto
    .createHash('sha256')
    .update(fs.readFileSync(workbookPath))
    .digest('hex');
  const employeeChecksum = crypto
    .createHash('sha256')
    .update(fs.readFileSync(employeePath))
    .digest('hex');

  const issues: Issue[] = [];
  const employeesReady: Array<Record<string, unknown>> = [];
  const assetsReady: Array<Record<string, unknown>> = [];
  const quantityReady: Array<Record<string, unknown>> = [];
  const quantityAllocationsReady: Array<Record<string, unknown>> = [];
  const assignmentsReady: Array<Record<string, unknown>> = [];
  const historyReady: Array<Record<string, unknown>> = [];

  const employeeBook = new ExcelJS.Workbook();
  await employeeBook.xlsx.readFile(employeePath);
  const employeeSheet = employeeBook.worksheets.find((sheet) => sheet.name === 'Employee');
  if (!employeeSheet) throw new Error('Employee.xlsx must contain an Employee sheet');
  const employeeHeaders = readSheetHeaders(employeeSheet);
  const employeeColumn = (name: string) => employeeHeaders.indexOf(name);
  const employeeColumns = {
    fullName: employeeColumn('Full Name'),
    firstName: employeeColumn('First Name'),
    middleName: employeeColumn('Middle Name'),
    lastName: employeeColumn('Last Name'),
    code: employeeColumn('Employee Number'),
    status: employeeColumn('Status'),
    department: employeeColumn('Department'),
    designation: employeeColumn('Designation'),
    location: employeeColumn('Branch'),
    manager: employeeColumn('Reports to'),
    joining: employeeColumn('Date of Joining'),
    exit: employeeColumn('Relieving Date'),
    email: employeeColumn('Company Email'),
  };

  const resourceBook = new ExcelJS.Workbook();
  await resourceBook.xlsx.readFile(workbookPath);
  const currentSheet = resourceBook.worksheets.find(
    (sheet) => sheet.name === 'DTL EMP Assigned Hardware',
  );
  const historySheet = resourceBook.worksheets.find(
    (sheet) => sheet.name === 'DTL Left EMP Hardware History',
  );
  if (!currentSheet || !historySheet) {
    throw new Error('Required assignment sheets are missing');
  }

  const employeeCodeByName = new Map<string, string>();
  for (const sheet of [currentSheet, historySheet]) {
    let employeeName = '';
    let employeeCode = '';
    for (let rowNumber = 3; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const values = (sheet.getRow(rowNumber).values as unknown[]).slice(1);
      if (cellText(values[0])) employeeName = cellText(values[0]);
      if (cellText(values[1])) employeeCode = cellText(values[1]);
      if (employeeName && employeeCode) {
        employeeCodeByName.set(normalizeName(employeeName), employeeCode);
      }
    }
  }
  employeeCodeByName.set(normalizeName('Arti Yadav'), 'DTL-EMP-0041');
  employeeCodeByName.set(normalizeName('Kunj Ladani'), 'DTL-EMP-0048');
  employeeCodeByName.set(normalizeName('Akshaykumar Delvadiya'), 'DTL-EMP-0046');
  employeeCodeByName.set(normalizeName('Axaykumar Delvadiya'), 'DTL-EMP-0046');

  for (let rowNumber = 2; rowNumber <= employeeSheet.rowCount; rowNumber += 1) {
    const values = (employeeSheet.getRow(rowNumber).values as unknown[]).slice(1);
    if (!values.some((value) => cellText(value))) continue;
    const fullName = cellText(values[employeeColumns.fullName]);
    const firstName = cellText(values[employeeColumns.firstName]) || fullName.split(/\s+/)[0];
    const lastName =
      cellText(values[employeeColumns.lastName]) ||
      fullName.split(/\s+/).slice(-1)[0] ||
      '';
    const mappedCode =
      employeeCodeByName.get(normalizeName(fullName)) ||
      employeeCodeByName.get(normalizeName(`${firstName} ${lastName}`));
    const masterCode = cellText(values[employeeColumns.code]);
    const companyCode =
      /^DTL-(EMP|INT)-[A-Z0-9-]+$/i.test(masterCode) ? masterCode : null;
    const code = mappedCode || companyCode;
    const status = cellText(values[employeeColumns.status]) || 'Active';
    const email = cellText(values[employeeColumns.email]).toLowerCase();
    const joinDate = normalizeDate(values[employeeColumns.joining]);
    const exitDate = normalizeDate(values[employeeColumns.exit]);
    const safeJoinDate =
      joinDate && /^\d{4}-\d{2}-\d{2}$/.test(joinDate) ? joinDate : null;
    const safeExitDate =
      exitDate && /^\d{4}-\d{2}-\d{2}$/.test(exitDate) ? exitDate : null;
    const original = { fullName, masterCode, status };
    if (!code || !firstName || !lastName || !email) {
      issues.push({
        sourceSheet: 'Employee',
        sourceRow: rowNumber,
        entity: 'employee',
        status: 'BLOCKED',
        original,
        issue: 'Missing mandatory employee code, name, or email',
      });
      continue;
    }
    employeesReady.push({
      sourceRow: rowNumber,
      code,
      firstName,
      lastName,
      email,
      department: cellText(values[employeeColumns.department]),
      designation: cellText(values[employeeColumns.designation]),
      location: cellText(values[employeeColumns.location]),
      joinDate: safeJoinDate,
      exitDate: safeExitDate,
      status:
        status.toLowerCase() === 'active'
          ? 1
          : status.toLowerCase().includes('resign')
            ? 3
            : 4,
    });
  }

  const categoryRows = await asset_categories.findAll({
    where: { status: 1 },
  });
  const categoryByName = new Map(
    categoryRows.map((row) => [
      String(row.get('name')).toLowerCase(),
      Number(row.get('id')),
    ]),
  );
  const locationRows = await locations.findAll({ where: { status: 1 } });
  const defaultLocationId =
    locationRows.length === 1 && locationRows[0] ? Number(locationRows[0].get('id')) : null;

  const categoryNames: Record<string, string> = {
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
  const labelPrefixes: Record<string, string> = {
    Laptops: 'DTL-LP',
    Tablet: 'DTL-TAB',
    'Laptop Charges': 'DTL-ADP',
    'CPU & Desktop': 'DTL-PC',
    Screens: 'DTL-DIS',
    KeyBoards: 'DTL-KB',
    Mouses: 'DTL-MS',
    'Laptop Stands': 'DTL-STAND',
    Chairs: 'DTL-CH',
    ACs: 'DTL-AC',
    Others: 'DTL-OTH',
    HHD: 'DTL-HDD',
    'Pen Drive': 'DTL-PEN',
  };

  for (const [sheetName, categoryName] of Object.entries(categoryNames)) {
    const sheet = resourceBook.worksheets.find((item) => item.name === sheetName);
    if (!sheet) continue;
    if (/password/i.test(sheetName)) continue;
    const headers = readSheetHeaders(sheet).filter((header) => !isPasswordHeader(header));
    const column = (names: RegExp) => headers.findIndex((header) => names.test(header));
    const labelColumn = column(/company label|unique name/i);
    const brandColumn = column(/company name|^company$|^company /i);
    const modelColumn = column(/model name|model number|model/i);
    const quantityColumn = column(/^quantity$/i);
    const statusColumn = column(/^status$/i);
    const purchaseColumn = column(/purchase date/i);
    const warrantyColumn = column(/warranty/i);
    const categoryId = categoryByName.get(categoryName.toLowerCase()) ?? null;

    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const values = (sheet.getRow(rowNumber).values as unknown[]).slice(1);
      if (!values.slice(0, headers.length).some((value) => cellText(value))) continue;
      const sourceLabel =
        labelColumn >= 0 ? cellText(values[labelColumn]) : '';
      const brand =
        brandColumn >= 0 ? cellText(values[brandColumn]) : '';
      const model =
        modelColumn >= 0 ? cellText(values[modelColumn]) : '';
      const quantityValue =
        quantityColumn >= 0 ? Number(cellText(values[quantityColumn])) : null;
      const sourceStatus =
        statusColumn >= 0 ? cellText(values[statusColumn]) : '';
      const purchaseDate =
        purchaseColumn >= 0 ? normalizeDate(values[purchaseColumn]) : null;
      const warrantyDate =
        warrantyColumn >= 0 ? normalizeDate(values[warrantyColumn]) : null;
      const original = { sourceLabel, brand, model, quantityValue, sourceStatus };

      if (!categoryId) {
        issues.push({
          sourceSheet: sheetName,
          sourceRow: rowNumber,
          entity: 'asset',
          status: 'BLOCKED',
          original,
          issue: `Category master missing: ${categoryName}`,
        });
        continue;
      }

      if (['Connectors', 'Cables', 'Others', 'Mouses'].includes(sheetName)) {
        if (!Number.isFinite(quantityValue) || (quantityValue ?? 0) < 1) {
          issues.push({
            sourceSheet: sheetName,
            sourceRow: rowNumber,
            entity: 'quantity',
            status: 'BLOCKED',
            original,
            issue: 'Missing or invalid quantity',
          });
          continue;
        }
        const resourceName =
          sheetName === 'Others'
            ? cellText(values[2]) || cellText(values[1]) || 'Other resource'
            : sheetName === 'Cables'
              ? cellText(values[2]) || 'Cable'
              : sheetName === 'Connectors'
                ? cellText(values[2]) || 'Connector'
                : `${brand || 'Mouse'}${model ? ` ${model}` : ''}`;
        const code = `MIG-${sheetName.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 12)}-${rowNumber}`;
        quantityReady.push({
          sourceSheet: sheetName,
          sourceRow: rowNumber,
          categoryId,
          locationId: defaultLocationId,
          name: resourceName,
          code,
          quantity: quantityValue,
          specs: { brand, model },
        });
        continue;
      }

      let assetTag = sourceLabel;
      if (!assetTag) {
        const prefix = labelPrefixes[sheetName] || 'DTL-ASSET';
        assetTag = `${prefix}-${String(rowNumber).padStart(3, '0')}`;
      }
      const specs: Record<string, unknown> = {};
      for (let index = 0; index < headers.length; index += 1) {
        const header = headers[index];
        if (!header || isPasswordHeader(header)) continue;
        const value = cellText(values[index]);
        if (value) specs[header] = value;
      }
      const statusText = sourceStatus.toLowerCase();
      const assetStatus =
        statusText === 'not working'
          ? 4
          : statusText === 'idle'
            ? 1
            : 1;
      assetsReady.push({
        sourceSheet: sheetName,
        sourceRow: rowNumber,
        assetTag,
        categoryId,
        brand: brand || null,
        model: model || null,
        purchaseDate,
        warrantyEnd: warrantyDate,
        condition: statusText === 'not working' ? 'poor' : 'good',
        assetStatus,
        locationId: defaultLocationId,
        specs,
      });
    }
  }

  const parseAssignmentSheet = (sheet: ExcelJS.Worksheet, history: boolean) => {
    let employeeName = '';
    let employeeCode = '';
    for (let rowNumber = 3; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const values = (sheet.getRow(rowNumber).values as unknown[]).slice(1);
      if (cellText(values[0])) employeeName = cellText(values[0]);
      if (cellText(values[1])) employeeCode = cellText(values[1]);
      for (const group of [
        { hardware: 2, assigned: 3, returned: 4, status: 5, notes: 6, group: 1 },
        { hardware: 8, assigned: 9, returned: 10, status: 11, notes: 12, group: 2 },
      ]) {
        const hardware = cellText(values[group.hardware]);
        if (!hardware) continue;
        const assignedDate = normalizeDate(values[group.assigned]);
        const returnDate = normalizeDate(values[group.returned]);
        const status = cellText(values[group.status]);
        const original = {
          employeeName,
          employeeCode,
          hardware,
          assignedDate,
          returnDate,
          status,
        };
        if (!employeeCode) {
          issues.push({
            sourceSheet: sheet.name,
            sourceRow: rowNumber,
            sourceGroup: group.group,
            entity: 'assignment',
            status: 'BLOCKED',
            original,
            issue: 'Missing employee code',
          });
          continue;
        }
        const isQuantity = /connector|cable|earphone|mouse/i.test(hardware);
        if (isQuantity) {
          const quantityMatch = hardware.match(/(\d+)\s*(nos?|pcs?|pieces?|qty)/i);
          const allocatedQuantity = quantityMatch ? Number(quantityMatch[1]) : null;
          if (allocatedQuantity && employeeCode) {
            quantityAllocationsReady.push({
              sourceSheet: sheet.name,
              sourceRow: rowNumber,
              sourceGroup: group.group,
              employeeCode,
              employeeName,
              hardware,
              quantity: allocatedQuantity,
              assignedDate,
            });
          }
          issues.push({
            sourceSheet: sheet.name,
            sourceRow: rowNumber,
            sourceGroup: group.group,
            entity: 'quantity_allocation',
            status: 'REVIEW_REQUIRED',
            original,
            issue: 'Quantity allocation requires verified allocated quantity',
          });
          continue;
        }
        const asset = assetsReady.find(
          (candidate) =>
            normalizeAlias(String(candidate.assetTag)) === normalizeAlias(hardware),
        );
        if (!asset) {
          issues.push({
            sourceSheet: sheet.name,
            sourceRow: rowNumber,
            sourceGroup: group.group,
            entity: 'assignment',
            status: 'BLOCKED',
            original,
            issue: 'No verified physical asset match',
          });
          continue;
        }
        if (status.toLowerCase() === 'in use') {
          if (!assignedDate && !history) {
            issues.push({
              sourceSheet: sheet.name,
              sourceRow: rowNumber,
              sourceGroup: group.group,
              entity: 'assignment',
              status: 'BLOCKED',
              original,
              issue: 'Missing assignment date',
            });
          } else if (returnDate) {
            issues.push({
              sourceSheet: sheet.name,
              sourceRow: rowNumber,
              sourceGroup: group.group,
              entity: 'assignment',
              status: 'BLOCKED',
              original,
              issue: 'In Use record contains a return date',
            });
          } else if (!history) {
            assignmentsReady.push({
              sourceSheet: sheet.name,
              sourceRow: rowNumber,
              sourceGroup: group.group,
              employeeCode,
              employeeName,
              assetTag: asset.assetTag,
              assignedDate,
              returnDate: null,
              notes: cellText(values[group.notes]),
              status,
            });
          }
        } else if (status.toLowerCase() === 'handovered') {
          if (!assignedDate || !returnDate) {
            issues.push({
              sourceSheet: sheet.name,
              sourceRow: rowNumber,
              sourceGroup: group.group,
              entity: 'history',
              status: 'BLOCKED',
              original,
              issue: 'Missing assignment or return date',
            });
          } else {
            historyReady.push({
              sourceSheet: sheet.name,
              sourceRow: rowNumber,
              sourceGroup: group.group,
              employeeCode,
              employeeName,
              assetTag: asset.assetTag,
              assignedDate,
              returnDate,
              notes: cellText(values[group.notes]),
            });
          }
        } else if (status.toLowerCase() === 'idle') {
          issues.push({
            sourceSheet: sheet.name,
            sourceRow: rowNumber,
            sourceGroup: group.group,
            entity: 'asset',
            status: 'READY',
            original,
            normalized: { assetTag: asset.assetTag, assetStatus: 'available' },
          });
        }
      }
    }
  };
  parseAssignmentSheet(currentSheet, false);
  parseAssignmentSheet(historySheet, true);

  const summary = {
    workbookChecksum: resourceChecksum,
    employeeChecksum,
    employees: {
      source: employeesReady.length + issues.filter((issue) => issue.entity === 'employee').length,
      ready: employeesReady.length,
      blocked: issues.filter((issue) => issue.entity === 'employee').length,
    },
    assets: {
      source: assetsReady.length,
      ready: assetsReady.length,
      blocked: issues.filter((issue) => issue.entity === 'asset').length,
    },
    quantity: {
      source: quantityReady.length,
      ready: quantityReady.length,
      blocked: issues.filter((issue) => issue.entity === 'quantity').length,
      allocationsReady: quantityAllocationsReady.length,
    },
    assignments: {
      ready: assignmentsReady.length,
      blocked: issues.filter((issue) => issue.entity === 'assignment').length,
    },
    history: {
      ready: historyReady.length,
      blocked: issues.filter((issue) => issue.entity === 'history').length,
    },
    issueCount: issues.length,
  };

  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(
    path.join(outputDirectory, 'resources-dry-run.json'),
    JSON.stringify(
      {
        summary,
        issues,
        employeesReady,
        assetsReady,
        quantityReady,
        quantityAllocationsReady,
        assignmentsReady,
        historyReady,
      },
      null,
      2,
    ),
  );
  const review = new ExcelJS.Workbook();
  const summarySheet = review.addWorksheet('Summary');
  summarySheet.addRow(['Metric', 'Count']);
  summarySheet.addRow(['Employee source', summary.employees.source]);
  summarySheet.addRow(['Employee ready', summary.employees.ready]);
  summarySheet.addRow(['Asset ready', summary.assets.ready]);
  summarySheet.addRow(['Quantity resource rows', summary.quantity.ready]);
  summarySheet.addRow(['Current assignments ready', summary.assignments.ready]);
  summarySheet.addRow(['Historical assignments ready', summary.history.ready]);
  summarySheet.addRow(['Issues', summary.issueCount]);
  const issueSheet = review.addWorksheet('Data Conflicts');
  issueSheet.addRow([
    'Source Sheet',
    'Source Row',
    'Source Group',
    'Entity',
    'Status',
    'Original',
    'Normalized',
    'Issue',
  ]);
  for (const issue of issues) {
    issueSheet.addRow([
      issue.sourceSheet,
      issue.sourceRow,
      issue.sourceGroup ?? '',
      issue.entity,
      issue.status,
      JSON.stringify(issue.original ?? {}),
      JSON.stringify(issue.normalized ?? {}),
      issue.issue ?? '',
    ]);
  }
  await review.xlsx.writeFile(path.join(outputDirectory, 'Resources_Migration_Review.xlsx'));

  if (command === 'validate' || command === 'dry-run') {
    console.log(JSON.stringify(summary));
    return;
  }
  if (command === 'reconcile') {
    const reconciliation = await sequelize.transaction(async (transaction) => {
      const [employeeCount] = await sequelize.query(
        'SELECT COUNT(*) AS count FROM employees',
        { transaction },
      );
      const [assetCount] = await sequelize.query('SELECT COUNT(*) AS count FROM assets', {
        transaction,
      });
      const [assignmentCount] = await sequelize.query(
        'SELECT COUNT(*) AS count FROM asset_assignments',
        { transaction },
      );
      const [openCount] = await sequelize.query(
        'SELECT COUNT(*) AS count FROM asset_assignments WHERE returned_at IS NULL',
        { transaction },
      );
      return {
        employees: (employeeCount as any)[0].count,
        assets: (assetCount as any)[0].count,
        assignments: (assignmentCount as any)[0].count,
        openAssignments: (openCount as any)[0].count,
      };
    });
    console.log(JSON.stringify(reconciliation));
    return;
  }

  const superAdminId = await getSuperAdminId();
  const batchUuid = randomUUID();
  let batchId: number | null = null;
  let currentAssignmentsMatched = 0;
  let currentAssignmentsCreated = 0;
  let currentAssignmentsDateValid = 0;
  let currentAssignmentsEmployeeMatched = 0;
  let currentAssignmentsAssetMatched = 0;
  let historicalAssignmentsMatched = 0;
  let historicalAssignmentsCreated = 0;
  let quantityAllocationsCreated = 0;
  let migrationStage = 'batch';
  try {
    await sequelize.transaction(async (transaction) => {
    migrationStage = 'batch';
    await sequelize.query(
      `INSERT INTO migration_batches
       (batch_uuid, source_name, source_checksum, mode, batch_status, summary, started_at, created_by, status, createdAt, updatedAt)
       VALUES (?, ?, ?, 'execute', 'running', ?, NOW(), ?, 1, NOW(), NOW())`,
      {
        replacements: [
          batchUuid,
          path.basename(workbookPath),
          resourceChecksum,
          JSON.stringify(summary),
          superAdminId,
        ],
        transaction,
      },
    );
    const [batchRow] = await sequelize.query(
      'SELECT id FROM migration_batches WHERE batch_uuid=?',
      { replacements: [batchUuid], transaction },
    );
    batchId = Number((batchRow as any)[0]?.id);
    if (!Number.isSafeInteger(batchId) || batchId <= 0)
      throw new Error('Migration batch ID was not created');
    if (!Number.isSafeInteger(superAdminId) || superAdminId <= 0)
      throw new Error('Super Admin migration actor ID is invalid');

    for (const employee of employeesReady) {
      migrationStage = 'employee';
      const invalidEmployeeFields: string[] = [];
      if (!Number.isInteger(Number(employee.sourceRow))) invalidEmployeeFields.push('sourceRow');
      if (typeof employee.code !== 'string') invalidEmployeeFields.push('code');
      if (typeof employee.firstName !== 'string') invalidEmployeeFields.push('firstName');
      if (typeof employee.lastName !== 'string') invalidEmployeeFields.push('lastName');
      if (typeof employee.email !== 'string') invalidEmployeeFields.push('email');
      if (!Number.isInteger(Number(employee.status))) invalidEmployeeFields.push('status');
      if (employee.joinDate != null &&
          /^\d{4}-\d{2}-\d{2}$/.test(String(employee.joinDate)) === false)
        invalidEmployeeFields.push('joinDate');
      if (employee.exitDate != null &&
          /^\d{4}-\d{2}-\d{2}$/.test(String(employee.exitDate)) === false)
        invalidEmployeeFields.push('exitDate');
      if (invalidEmployeeFields.length)
        throw new Error(`Migration employee record contains invalid fields: ${invalidEmployeeFields.join(',')}`);
      const existing = await employees.findOne({
        where: { employee_code: String(employee.code) },
        transaction,
      });
      let targetEmployee = existing;
      if (!targetEmployee) {
        migrationStage = 'employee_create';
        targetEmployee = await employees.create(
          {
            employee_code: employee.code,
            first_name: employee.firstName,
            last_name: employee.lastName,
            email: employee.email,
            department_id: null,
            designation_id: null,
            location_id: defaultLocationId,
            join_date: employee.joinDate ?? null,
            last_working_date: employee.exitDate ?? null,
            employment_status: employee.status,
            status: 1,
            created_by: superAdminId,
          },
          { transaction },
        );
      }
      migrationStage = 'employee_provenance';
      const targetEmployeeId = targetEmployee ? Number(targetEmployee.get('id')) : 0;
      if (
        !Number.isSafeInteger(targetEmployeeId) ||
        targetEmployeeId <= 0 ||
        !Number.isInteger(Number(employee.sourceRow)) ||
        Number(employee.sourceRow) <= 0
      ) {
        throw new Error('Employee provenance contains invalid target or source IDs');
      }
      await sequelize.query(
        `INSERT IGNORE INTO migration_records
         (batch_id, source_sheet, source_row, entity_type, source_key, target_table, target_id, outcome, normalized_record, status, created_by, createdAt, updatedAt)
         VALUES (?, 'Employee', ?, 'employee', ?, 'employees', ?, ?, ?, 1, ?, NOW(), NOW())`,
        {
          replacements: [
            batchId,
            employee.sourceRow,
            `employee:${employee.code}`,
            targetEmployee ? targetEmployee.get('id') : null,
            existing ? 'matched' : 'created',
            JSON.stringify(employee),
            superAdminId,
          ],
          transaction,
        },
      );
    }

    for (const asset of assetsReady) {
      migrationStage = 'asset';
      const existing = await assets.findOne({
        where: { asset_tag: String(asset.assetTag) },
        transaction,
      });
      let targetAsset = existing;
      if (!targetAsset) {
        targetAsset = await assets.create(
          {
            asset_tag: asset.assetTag,
            category_id: asset.categoryId,
            brand: asset.brand,
            model: asset.model,
            purchase_date: asset.purchaseDate,
            warranty_end: asset.warrantyEnd,
            condition: asset.condition,
            asset_status: asset.assetStatus,
            location_id: asset.locationId,
            specs: asset.specs,
            status: 1,
            created_by: superAdminId,
          },
          { transaction },
        );
      }
      await sequelize.query(
        `INSERT IGNORE INTO legacy_asset_aliases
         (asset_id, alias, normalized_alias, source_sheet, source_row, status, created_by, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, 1, ?, NOW(), NOW())`,
        {
          replacements: [
            targetAsset.get('id'),
            asset.assetTag,
            normalizeAlias(String(asset.assetTag)),
            asset.sourceSheet,
            asset.sourceRow,
            superAdminId,
          ],
          transaction,
        },
      );
      await sequelize.query(
        `INSERT IGNORE INTO migration_records
         (batch_id, source_sheet, source_row, entity_type, source_key, target_table, target_id, outcome, normalized_record, status, created_by, createdAt, updatedAt)
         VALUES (?, ?, ?, 'asset', ?, 'assets', ?, ?, ?, 1, ?, NOW(), NOW())`,
        {
          replacements: [
            batchId,
            asset.sourceSheet,
            asset.sourceRow,
            `asset:${asset.assetTag}`,
            targetAsset.get('id'),
            existing ? 'matched' : 'created',
            JSON.stringify(asset),
            superAdminId,
          ],
          transaction,
        },
      );
    }

    for (const quantity of quantityReady) {
      migrationStage = 'quantity';
      const [existingQuantityRecord] = await sequelize.query(
        'SELECT id FROM migration_records WHERE entity_type=? AND source_key=?',
        {
          replacements: ['quantity', `quantity:${quantity.code}`],
          transaction,
        },
      );
      if ((existingQuantityRecord as any[]).length) continue;
      const [resourceResult] = await sequelize.query(
        `INSERT INTO quantity_resource_items
         (category_id, location_id, name, code, specs, total_quantity, available_quantity,
          assigned_quantity, damaged_quantity, lost_quantity, status, created_by, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 1, ?, NOW(), NOW())
         ON DUPLICATE KEY UPDATE
           total_quantity = total_quantity + VALUES(total_quantity),
           available_quantity = available_quantity + VALUES(available_quantity),
           updatedAt = NOW()`,
        {
          replacements: [
            quantity.categoryId,
            quantity.locationId,
            quantity.name,
            quantity.code,
            JSON.stringify(quantity.specs),
            quantity.quantity,
            quantity.quantity,
            superAdminId,
          ],
          transaction,
        },
      );
      let resourceId: number | null = null;
      if ((resourceResult as any).insertId) {
        resourceId = Number((resourceResult as any).insertId);
      } else {
        const [resourceRow] = await sequelize.query(
          'SELECT id FROM quantity_resource_items WHERE code=?',
          { replacements: [quantity.code], transaction },
        );
        resourceId = (resourceRow as any)[0]?.id ? Number((resourceRow as any)[0].id) : null;
      }
      if (resourceId) {
        await sequelize.query(
          `INSERT INTO quantity_stock_movements
           (resource_id, movement_type, quantity, source_sheet, source_row, status, created_by, createdAt, updatedAt)
           VALUES (?, 'opening', ?, ?, ?, 1, ?, NOW(), NOW())`,
          {
            replacements: [
              resourceId,
              quantity.quantity,
              quantity.sourceSheet,
              quantity.sourceRow,
              superAdminId,
            ],
            transaction,
          },
        );
        await sequelize.query(
          `INSERT IGNORE INTO migration_records
           (batch_id, source_sheet, source_row, entity_type, source_key, target_table, target_id, outcome, normalized_record, status, created_by, createdAt, updatedAt)
           VALUES (?, ?, ?, 'quantity', ?, 'quantity_resource_items', ?, 'created', ?, 1, ?, NOW(), NOW())`,
          {
            replacements: [
              batchId,
              quantity.sourceSheet,
              quantity.sourceRow,
              `quantity:${quantity.code}`,
              resourceId,
              JSON.stringify(quantity),
              superAdminId,
            ],
            transaction,
          },
        );
      }
    }

    for (const allocation of quantityAllocationsReady) {
      migrationStage = 'quantity_allocation';
      const sourceKey = `quantity_allocation:${allocation.sourceSheet}:${allocation.sourceRow}:${allocation.sourceGroup}`;
      const [existingRecord] = await sequelize.query(
        'SELECT id FROM migration_records WHERE entity_type=? AND source_key=?',
        {
          replacements: ['quantity_allocation', sourceKey],
          transaction,
        },
      );
      if ((existingRecord as any[]).length) continue;

      let employee = await employees.findOne({
        where: { employee_code: String(allocation.employeeCode) },
        transaction,
      });
      if (!employee && typeof allocation.employeeName === 'string') {
        const [employeeRows] = await sequelize.query(
          "SELECT id FROM employees WHERE LOWER(CONCAT(TRIM(first_name),' ',TRIM(last_name)))=LOWER(?)",
          { replacements: [allocation.employeeName], transaction },
        );
        const employeeId = (employeeRows as any[])[0]?.id;
        if (employeeId) employee = await employees.findByPk(Number(employeeId), { transaction });
      }
      if (!employee) continue;

      const [resourceRows] = await sequelize.query(
        'SELECT id,name,available_quantity,assigned_quantity FROM quantity_resource_items WHERE status=1 FOR UPDATE',
        { transaction },
      );
      const hardwareName = normalizeName(
        String(allocation.hardware).replace(/\(?\d+\s*(nos?|pcs?|pieces?|qty)\)?/i, ''),
      );
      const candidateResources = (resourceRows as any[])
        .map((resource) => {
          const resourceName = normalizeName(String(resource.name));
          const overlap =
            resourceName && hardwareName
              ? resourceName.includes(hardwareName) || hardwareName.includes(resourceName)
              : false;
          return overlap ? resource : null;
        })
        .filter(Boolean);
      if (candidateResources.length !== 1) continue;
      const resource = candidateResources[0] as any;
      const quantity = Number(allocation.quantity);
      if (
        !Number.isSafeInteger(quantity) ||
        quantity <= 0 ||
        Number(resource.available_quantity) < quantity
      ) {
        continue;
      }

      await sequelize.query(
        `INSERT INTO quantity_resource_allocations
         (resource_id, employee_id, quantity, assigned_at, returned_quantity, return_condition,
          source_sheet, source_row, status, created_by, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, 0, NULL, ?, ?, 1, ?, NOW(), NOW())`,
        {
          replacements: [
            resource.id,
            employee.get('id'),
            quantity,
            allocation.assignedDate
              ? new Date(`${allocation.assignedDate}T00:00:00Z`)
              : new Date(),
            allocation.sourceSheet,
            allocation.sourceRow,
            superAdminId,
          ],
          transaction,
        },
      );
      await sequelize.query(
        `UPDATE quantity_resource_items
         SET available_quantity=?,
             assigned_quantity=?,
             updatedAt=NOW()
         WHERE id=?`,
        {
          replacements: [
            Number(resource.available_quantity) - quantity,
            Number(resource.assigned_quantity) + quantity,
            resource.id,
          ],
          transaction,
        },
      );
      await sequelize.query(
        `INSERT INTO quantity_stock_movements
         (resource_id, movement_type, quantity, employee_id, source_sheet, source_row,
          status, created_by, createdAt, updatedAt)
         VALUES (?, 'allocate', ?, ?, ?, ?, 1, ?, NOW(), NOW())`,
        {
          replacements: [
            resource.id,
            quantity,
            employee.get('id'),
            allocation.sourceSheet,
            allocation.sourceRow,
            superAdminId,
          ],
          transaction,
        },
      );
      await sequelize.query(
        `INSERT IGNORE INTO migration_records
         (batch_id, source_sheet, source_row, source_group, entity_type, source_key,
          target_table, target_id, outcome, normalized_record, status, created_by, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, 'quantity_allocation', ?, 'quantity_resource_allocations', NULL,
                 'created', ?, 1, ?, NOW(), NOW())`,
        {
          replacements: [
            batchId,
            allocation.sourceSheet,
            allocation.sourceRow,
            allocation.sourceGroup,
            sourceKey,
            JSON.stringify(allocation),
            superAdminId,
          ],
          transaction,
        },
      );
      quantityAllocationsCreated += 1;
    }

    for (const assignment of assignmentsReady) {
      migrationStage = 'assignment';
      const sourceKey = `assignment:${assignment.sourceSheet}:${assignment.sourceRow}:${assignment.sourceGroup}`;
      const [existingAssignmentRecord] = await sequelize.query(
        'SELECT id FROM migration_records WHERE entity_type=? AND source_key=?',
        {
          replacements: ['assignment', sourceKey],
          transaction,
        },
      );
      if ((existingAssignmentRecord as any[]).length) continue;
      if (!assignment.assignedDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(assignment.assignedDate))) continue;
      currentAssignmentsDateValid += 1;
      let employee = await employees.findOne({
        where: { employee_code: String(assignment.employeeCode) },
        transaction,
      });
      if (!employee && typeof assignment.employeeName === 'string') {
        const [employeeRows] = await sequelize.query(
          "SELECT id FROM employees WHERE LOWER(CONCAT(TRIM(first_name),' ',TRIM(last_name)))=LOWER(?)",
          { replacements: [assignment.employeeName], transaction },
        );
        const employeeId = (employeeRows as any[])[0]?.id;
        if (employeeId) employee = await employees.findByPk(Number(employeeId), { transaction });
      }
      if (employee) currentAssignmentsEmployeeMatched += 1;
      const asset = await assets.findOne({
        where: { asset_tag: String(assignment.assetTag) },
        transaction,
      });
      if (asset) currentAssignmentsAssetMatched += 1;
      if (!employee || !asset) continue;
      currentAssignmentsMatched += 1;
      const open = await asset_assignments.findOne({
        where: { asset_id: asset.get('id'), returned_at: null },
        transaction,
      });
      if (!open) {
        await asset_assignments.create(
          {
            asset_id: asset.get('id'),
            employee_id: employee.get('id'),
            assigned_at: new Date(`${assignment.assignedDate}T00:00:00Z`),
            assigned_by: superAdminId,
            note: assignment.notes,
            status: 1,
            created_by: superAdminId,
          },
          { transaction },
        );
        await asset.update({ asset_status: 2, updated_by: superAdminId }, { transaction });
        currentAssignmentsCreated += 1;
      }
      await sequelize.query(
        `INSERT IGNORE INTO migration_records
         (batch_id, source_sheet, source_row, source_group, entity_type, source_key, target_table, target_id, outcome, normalized_record, status, created_by, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, 'assignment', ?, 'asset_assignments', ?, 'created', ?, 1, ?, NOW(), NOW())`,
        {
          replacements: [
            batchId,
            assignment.sourceSheet,
            assignment.sourceRow,
            assignment.sourceGroup,
            `assignment:${assignment.sourceSheet}:${assignment.sourceRow}:${assignment.sourceGroup}`,
            asset.get('id'),
            JSON.stringify(assignment),
            superAdminId,
          ],
          transaction,
        },
      );
    }

    for (const history of historyReady) {
      migrationStage = 'history';
      const sourceKey = `history:${history.sourceSheet}:${history.sourceRow}:${history.sourceGroup}`;
      const [existingHistoryRecord] = await sequelize.query(
        'SELECT id FROM migration_records WHERE entity_type=? AND source_key=?',
        {
          replacements: ['history', sourceKey],
          transaction,
        },
      );
      if ((existingHistoryRecord as any[]).length) continue;
      if (
        !history.assignedDate ||
        !history.returnDate ||
        !/^\d{4}-\d{2}-\d{2}$/.test(String(history.assignedDate)) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(String(history.returnDate))
      ) {
        continue;
      }
      let employee = await employees.findOne({
        where: { employee_code: String(history.employeeCode) },
        transaction,
      });
      if (!employee && typeof history.employeeName === 'string') {
        const [employeeRows] = await sequelize.query(
          "SELECT id FROM employees WHERE LOWER(CONCAT(TRIM(first_name),' ',TRIM(last_name)))=LOWER(?)",
          { replacements: [history.employeeName], transaction },
        );
        const employeeId = (employeeRows as any[])[0]?.id;
        if (employeeId) employee = await employees.findByPk(Number(employeeId), { transaction });
      }
      const asset = await assets.findOne({
        where: { asset_tag: String(history.assetTag) },
        transaction,
      });
      if (!employee || !asset) continue;
      historicalAssignmentsMatched += 1;
      await asset_assignments.create(
        {
          asset_id: asset.get('id'),
          employee_id: employee.get('id'),
          assigned_at: new Date(`${history.assignedDate}T00:00:00Z`),
          assigned_by: superAdminId,
          returned_at: new Date(`${history.returnDate}T00:00:00Z`),
          received_by: superAdminId,
          return_notes: history.notes,
          status: 1,
          created_by: superAdminId,
        },
        { transaction },
      );
      await asset.update({ asset_status: 1, updated_by: superAdminId }, { transaction });
      historicalAssignmentsCreated += 1;
      await sequelize.query(
        `INSERT IGNORE INTO migration_records
         (batch_id, source_sheet, source_row, source_group, entity_type, source_key, target_table, target_id, outcome, normalized_record, status, created_by, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, 'history', ?, 'asset_assignments', ?, 'created', ?, 1, ?, NOW(), NOW())`,
        {
          replacements: [
            batchId,
            history.sourceSheet,
            history.sourceRow,
            history.sourceGroup,
            `history:${history.sourceSheet}:${history.sourceRow}:${history.sourceGroup}`,
            asset.get('id'),
            JSON.stringify(history),
            superAdminId,
          ],
          transaction,
        },
      );
    }

    await sequelize.query(
      `UPDATE migration_batches
       SET batch_status='completed', summary=?, finished_at=NOW(), updatedAt=NOW()
       WHERE id=?`,
      {
        replacements: [JSON.stringify(summary), batchId],
        transaction,
      },
    );
    });
  } catch (error) {
    throw new Error(
      `Migration transaction rolled back at stage ${migrationStage}: ${
        error instanceof Error ? error.message : 'Unknown database error'
      }`,
    );
  }

  console.log(
    JSON.stringify({
      batchUuid,
      batchId,
      status: 'completed',
      summary,
      reconciliation: {
        currentAssignmentsMatched,
        currentAssignmentsCreated,
        currentAssignmentsDateValid,
        currentAssignmentsEmployeeMatched,
        currentAssignmentsAssetMatched,
        historicalAssignmentsMatched,
        historicalAssignmentsCreated,
        quantityAllocationsCreated,
      },
    }),
  );
}
