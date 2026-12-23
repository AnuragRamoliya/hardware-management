import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../../../Config/env';
import { ACTIVITY_ACTIONS, MODULES } from '../../../Config/constant';
import { sequelize } from '../../../Config/database';
import { employees, users } from '../../../Database/Schema';
import { createActivityLog } from '../../../Utils/helpers';

const employeePath =
  process.env.EMPLOYEE_MASTER_PATH ||
  '/home/itl-lp-lenovo-13/DTL Projects/Downloads/Employee.xlsx';
const resourcesPath =
  process.env.RESOURCES_WORKBOOK_PATH ||
  path.resolve(process.cwd(), '../../Resources.xlsx');
const reviewDirectory = path.resolve(process.cwd(), '../../.migration-output');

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

function resourceNameAlias(value: string): string {
  const normalized = normalizeName(value);
  if (normalized === 'akshaykumar delvadiya') return 'axaykumar delvadiya';
  if (normalized === 'arti nandlal yadav') return 'arti yadav';
  return normalized;
}

async function main() {
  if (env.DB_DATABASE !== 'hardware_store_v2')
    throw new Error('Refusing correction: DB_DATABASE must be hardware_store_v2');
  const execute = process.argv[2] === 'execute';

  const resourceBook = new ExcelJS.Workbook();
  await resourceBook.xlsx.readFile(resourcesPath);
  const codeByName = new Map<string, string>();
  const codeConflicts = new Map<string, Set<string>>();
  for (const sheetName of [
    'DTL EMP Assigned Hardware',
    'DTL Left EMP Hardware History',
  ]) {
    const sheet = resourceBook.worksheets.find((item) => item.name === sheetName);
    if (!sheet) throw new Error(`Missing sheet ${sheetName}`);
    let name = '';
    let code = '';
    for (let rowNumber = 3; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const values = (sheet.getRow(rowNumber).values as unknown[]).slice(1);
      if (text(values[0])) name = text(values[0]);
      if (text(values[1])) code = text(values[1]);
      if (!name || !/^DTL-(EMP|INT)-[A-Z0-9-]+$/i.test(code)) continue;
      const key = resourceNameAlias(name);
      codeByName.set(key, code);
      const conflict = codeConflicts.get(key) ?? new Set<string>();
      conflict.add(code);
      codeConflicts.set(key, conflict);
    }
  }
  codeByName.set(normalizeName('Arti Yadav'), 'DTL-EMP-0041');
  codeByName.set(normalizeName('Kunj Ladani'), 'DTL-EMP-0048');
  codeByName.set(normalizeName('Axaykumar Delvadiya'), 'DTL-EMP-0046');

  const employeeBook = new ExcelJS.Workbook();
  await employeeBook.xlsx.readFile(employeePath);
  const employeeSheet = employeeBook.worksheets.find((item) => item.name === 'Employee');
  if (!employeeSheet) throw new Error('Employee.xlsx must contain an Employee sheet');
  const headers = (employeeSheet.getRow(1).values as unknown[]).slice(1).map(text);
  const index = (name: string) => headers.indexOf(name);
  const masterRows = [];
  for (let rowNumber = 2; rowNumber <= employeeSheet.rowCount; rowNumber += 1) {
    const values = (employeeSheet.getRow(rowNumber).values as unknown[]).slice(1);
    if (!values.some((value) => text(value))) continue;
    masterRows.push({
      sourceRow: rowNumber,
      fullName: text(values[index('Full Name')]),
      firstName: text(values[index('First Name')]),
      middleName: text(values[index('Middle Name')]),
      lastName: text(values[index('Last Name')]),
      email: text(values[index('Company Email')]).toLowerCase(),
      employeeField: text(values[index('Employee')]),
      employeeNumber: text(values[index('Employee Number')]),
    });
  }

  const dbRows = await employees.findAll({
    where: { status: 1 },
  });
  const mappings: Array<Record<string, unknown>> = [];
  for (const dbRow of dbRows) {
    const dbName = normalizeName(
      `${String(dbRow.get('first_name') ?? '')} ${String(dbRow.get('last_name') ?? '')}`,
    );
    const dbEmail = String(dbRow.get('email') ?? '').toLowerCase();
    const masterMatches = masterRows.filter((master) => {
      if (master.email && master.email === dbEmail) return true;
      const masterName = normalizeName(
        [master.firstName, master.lastName].filter(Boolean).join(' '),
      );
      return masterName === dbName;
    });
    const master = masterMatches.length === 1 ? masterMatches[0] : null;
    let proposedCode: string | null = null;
    let mappingStatus = 'MISSING_CODE';
    let conflictReason = 'No verified company code mapping';
    if (master) {
      const masterFullAlias = resourceNameAlias(
        [master.firstName, master.middleName, master.lastName].filter(Boolean).join(' '),
      );
      const masterFirstLastAlias = resourceNameAlias(
        [master.firstName, master.lastName].filter(Boolean).join(' '),
      );
      proposedCode =
        codeByName.get(masterFullAlias) ||
        codeByName.get(masterFirstLastAlias) ||
        null;
      if (proposedCode) {
        mappingStatus =
          String(dbRow.get('employee_code')) === proposedCode
            ? 'MATCHED'
            : 'CORRECTION_REQUIRED';
        conflictReason = '';
      } else if (master.fullName && normalizeName(master.fullName) === normalizeName(dbName)) {
        mappingStatus = 'MISSING_CODE';
        conflictReason = 'Master identity found, but no Resources.xlsx company code';
      }
    } else if (masterMatches.length > 1) {
      mappingStatus = 'IDENTITY_CONFLICT';
      conflictReason = 'Multiple master rows match database identity';
    }
    mappings.push({
      employee_id: Number(dbRow.get('id')),
      employee_name: `${String(dbRow.get('first_name') ?? '')} ${String(dbRow.get('last_name') ?? '')}`,
      existing_code: String(dbRow.get('employee_code') ?? ''),
      master_source_code: master?.employeeNumber || '',
      resources_code: proposedCode,
      status: mappingStatus,
      conflict_reason: conflictReason,
      master_source_row: master?.sourceRow ?? null,
      user_id: dbRow.get('user_id') ?? null,
    });
  }

  const codeOwners = new Map<string, number[]>();
  for (const mapping of mappings) {
    if (!mapping.resources_code) continue;
    const code = String(mapping.resources_code);
    codeOwners.set(code, [...(codeOwners.get(code) ?? []), Number(mapping.employee_id)]);
  }
  for (const mapping of mappings) {
    const code = mapping.resources_code ? String(mapping.resources_code) : '';
    if (code && (codeOwners.get(code)?.length ?? 0) > 1) {
      mapping.status = 'DUPLICATE_CODE';
      mapping.conflict_reason = 'Multiple database employees map to the same company code';
    }
  }

  fs.mkdirSync(reviewDirectory, { recursive: true });
  fs.writeFileSync(
    path.join(reviewDirectory, 'm12a-employee-code-mapping.json'),
    JSON.stringify(mappings, null, 2),
  );

  const superAdmin = await users.findOne({
    include: [
      {
        association: 'role',
        attributes: ['type'],
      },
    ],
  });
  if (!superAdmin) throw new Error('Super Admin not found');
  const superAdminPlain = superAdmin.get({ plain: true }) as any;
  if (superAdminPlain.role?.type !== 'super_admin')
    throw new Error('Super Admin role not found');
  const actorId = Number(superAdminPlain.id);

  const updates = mappings.filter(
    (mapping) =>
      mapping.status === 'CORRECTION_REQUIRED' &&
      typeof mapping.resources_code === 'string',
  );
  const conflicts = mappings.filter((mapping) =>
    ['MISSING_CODE', 'IDENTITY_CONFLICT', 'DUPLICATE_CODE'].includes(
      String(mapping.status),
    ),
  );

  if (execute) {
    await sequelize.transaction(async (transaction) => {
      for (const mapping of updates) {
        await employees.update(
          { employee_code: `__M12A_TMP_${mapping.employee_id}` },
          { where: { id: mapping.employee_id }, transaction },
        );
      }
      for (const mapping of updates) {
        const row = await employees.findByPk(Number(mapping.employee_id), {
          transaction,
        });
        if (!row) throw new Error('Employee disappeared during correction');
        const existing = await employees.findOne({
          where: { employee_code: String(mapping.resources_code) },
          transaction,
        });
        if (existing && Number(existing.get('id')) !== Number(mapping.employee_id))
          throw new Error('Verified company code already belongs to another employee');
        await row.update(
          {
            employee_code: String(mapping.resources_code),
            updated_by: actorId,
          },
          { transaction },
        );
        await createActivityLog({
          module: MODULES.EMPLOYEE,
          moduleId: Number(mapping.employee_id),
          action: ACTIVITY_ACTIONS.UPDATED,
          oldValue: { employee_code: String(mapping.existing_code) },
          newValue: { employee_code: String(mapping.resources_code) },
          description: `Employee code corrected from migration reconciliation`,
          createdBy: actorId,
          createdByName: `${superAdminPlain.first_name} ${superAdminPlain.last_name}`,
          transaction,
        });
      }
    });
  }

  console.log(
    JSON.stringify({
      employee_count: mappings.length,
      matched: mappings.filter((mapping) => mapping.status === 'MATCHED').length,
      corrections_ready: updates.length,
      corrections_applied: execute ? updates.length : 0,
      conflicts: conflicts.length,
      duplicate_codes: mappings.filter((mapping) => mapping.status === 'DUPLICATE_CODE').length,
    }),
  );
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'M-12A employee correction failed');
  process.exitCode = 1;
});
