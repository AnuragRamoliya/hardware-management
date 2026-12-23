import type { MigrationWorkbook, MigrationPlanItem } from './types';
import {
  resolveAlias,
  resolveAsset,
  resolveEmployee,
  resolveNamedRecord,
  resolveQuantityResource,
  resolveStableRecord,
  resolveUserByEmail,
} from './resolver';

export async function buildMigrationPlan(workbook: MigrationWorkbook): Promise<MigrationPlanItem[]> {
  const plan: MigrationPlanItem[] = [];
  const plannedEmployeeCodes = new Set(
    (workbook.sheets['02 Employees'] ?? [])
      .map((row) => String(row.employee_code ?? '').trim())
      .filter(Boolean),
  );
  const plannedAssetTags = new Set(
    (workbook.sheets['07 Assets'] ?? [])
      .map((row) => String(row.asset_tag ?? '').trim())
      .filter((tag) => tag && !/^no$|^n\/a$|^unknown$|^-$/i.test(tag)),
  );
  const plannedAliases = new Map<string, string>();
  for (const row of workbook.sheets['08 Asset Aliases'] ?? []) {
    const canonical = String(row.asset_tag ?? '').trim();
    const alias = String(row.legacy_asset_tag ?? '').trim();
    if (canonical && alias) plannedAliases.set(alias.toLowerCase().replace(/[^a-z0-9]+/g, ''), canonical);
  }
  const plannedResources = new Set(
    (workbook.sheets['10 Quantity Resources'] ?? [])
      .map((row) => String(row.resource_code ?? '').trim())
      .filter(Boolean),
  );

  for (const row of workbook.sheets['02 Employees'] ?? []) {
    const code = String(row.employee_code ?? '').trim();
    const existing = await resolveEmployee(code);
    plan.push({
      sheet: '02 Employees',
      sourceRow: row.__row,
      entityType: 'employee',
      businessReference: code,
      action: existing.matches > 1 ? 'BLOCKED' : existing.id ? 'MATCHED' : 'INSERT',
      existingId: existing.id,
      normalizedRecord: { ...row, employee_code: code },
      validationStatus: existing.matches > 1 ? 'BLOCKED' : 'READY',
      reason: existing.matches > 1 ? 'Duplicate existing employee code.' : null,
    });
  }

  for (const row of workbook.sheets['13 Employee Code Corrections'] ?? []) {
    const existingCode = String(row.existing_employee_code ?? '').trim();
    const correctedCode = String(row.corrected_employee_code ?? '').trim();
    const existing = await resolveEmployee(existingCode);
    const corrected = await resolveEmployee(correctedCode);
    let reason: string | null = null;
    if (!existing.id) reason = 'Existing employee code was not found.';
    else if (corrected.id && corrected.id !== existing.id) reason = 'Corrected code belongs to another employee.';
    plan.push({
      sheet: '13 Employee Code Corrections',
      sourceRow: row.__row,
      entityType: 'employee_correction',
      businessReference: String(row.correction_reference ?? existingCode),
      action: reason ? 'BLOCKED' : existing.id ? 'UPDATE' : 'BLOCKED',
      existingId: existing.id,
      normalizedRecord: { existing_employee_code: existingCode, corrected_employee_code: correctedCode, ...row },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  for (const row of workbook.sheets['15 Employee Logins'] ?? []) {
    const employeeCode = String(row.employee_code ?? '').trim();
    const email = String(row.email ?? '').trim().toLowerCase();
    const employee = await resolveEmployee(employeeCode);
    const user = await resolveUserByEmail(email);
    const action = String(row.login_action ?? '').toLowerCase();
    const status = String(row.employee_status ?? '').toLowerCase();
    let reason: string | null = null;
    if (!employee.id && !plannedEmployeeCodes.has(employeeCode))
      reason = 'Employee code could not be resolved uniquely.';
    else if (!email) reason = 'Official login email is missing.';
    else if (user.matches > 1) reason = 'Duplicate existing user email.';
    else if (status === 'unknown') reason = 'Employment status is unresolved.';
    else if (status === 'active' && action === 'disable') reason = 'Cannot disable an active employee through login provisioning.';
    else if (status === 'resigned' && action === 'create') reason = 'Resigned employees cannot receive new login access.';
    plan.push({
      sheet: '15 Employee Logins',
      sourceRow: row.__row,
      entityType: 'employee_login',
      businessReference: `${employeeCode}|${email}`,
      action: reason ? 'BLOCKED' : action === 'hold' ? 'SKIPPED' : 'INSERT',
      existingId: user.userId,
      normalizedRecord: { ...row, employee_code: employeeCode, email },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  for (const row of workbook.sheets['07 Assets'] ?? []) {
    const tag = String(row.asset_tag ?? '').trim();
    const existing = await resolveAlias(tag);
    plan.push({
      sheet: '07 Assets',
      sourceRow: row.__row,
      entityType: 'asset',
      businessReference: tag,
      action: existing.matches > 1 ? 'BLOCKED' : existing.id ? 'MATCHED' : 'INSERT',
      existingId: existing.id,
      normalizedRecord: { ...row, asset_tag: tag },
      validationStatus: existing.matches > 1 ? 'BLOCKED' : 'READY',
      reason: existing.matches > 1 ? 'Duplicate asset or legacy alias match.' : null,
    });
  }

  for (const row of workbook.sheets['08 Asset Aliases'] ?? []) {
    const canonical = await resolveAsset(String(row.asset_tag ?? '').trim());
    const legacy = await resolveAlias(String(row.legacy_asset_tag ?? '').trim());
    let reason: string | null = null;
    if (!canonical.id && !plannedAssetTags.has(String(row.asset_tag ?? '').trim()))
      reason = 'Canonical asset tag was not found.';
    else if (legacy.id && legacy.id !== canonical.id) reason = 'Legacy alias belongs to another asset.';
    plan.push({
      sheet: '08 Asset Aliases',
      sourceRow: row.__row,
      entityType: 'asset_alias',
      businessReference: `${row.asset_tag}|${row.legacy_asset_tag}`,
      action: reason ? 'BLOCKED' : 'INSERT',
      existingId: canonical.id,
      normalizedRecord: { ...row },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  for (const row of workbook.sheets['09 Asset Assignments'] ?? []) {
    const reference = String(row.assignment_reference ?? '').trim();
    const employee = await resolveEmployee(String(row.employee_code ?? '').trim());
    const asset = await resolveAlias(String(row.asset_tag ?? '').trim());
    const stable = await resolveStableRecord('assignment', reference);
    let reason: string | null = null;
    if (!employee.id && !plannedEmployeeCodes.has(String(row.employee_code ?? '').trim()))
      reason = 'Employee code could not be resolved uniquely.';
    else if (!asset.id && !plannedAssetTags.has(String(row.asset_tag ?? '').trim())
      && !plannedAliases.has(String(row.asset_tag ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '')))
      reason = 'Asset tag or alias could not be resolved uniquely.';
    else if (String(row.assignment_status ?? '').toLowerCase() === 'active' && !row.assigned_date) reason = 'Active assignment is missing assigned_date.';
    else if (row.returned_date && row.assigned_date && String(row.returned_date) < String(row.assigned_date)) reason = 'Return date precedes assignment date.';
    plan.push({
      sheet: '09 Asset Assignments',
      sourceRow: row.__row,
      entityType: 'assignment',
      businessReference: reference,
      action: reason ? 'BLOCKED' : stable.id ? 'SKIPPED' : 'INSERT',
      existingId: stable.id,
      normalizedRecord: { ...row },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  for (const row of workbook.sheets['10 Quantity Resources'] ?? []) {
    const code = String(row.resource_code ?? '').trim();
    const stable = await resolveStableRecord('quantity', code);
    const existing = await resolveQuantityResource(code);
    plan.push({
      sheet: '10 Quantity Resources',
      sourceRow: row.__row,
      entityType: 'quantity',
      businessReference: code,
      action: stable.id || existing.id ? 'MATCHED' : 'INSERT',
      existingId: stable.id ?? existing.id,
      normalizedRecord: { ...row },
      validationStatus: 'READY',
      reason: null,
    });
  }

  for (const row of workbook.sheets['11 Quantity Stock Movements'] ?? []) {
    const reference = String(row.movement_reference ?? '').trim();
    const resource = await resolveQuantityResource(String(row.resource_code ?? '').trim());
    const stable = await resolveStableRecord('stock_movement', reference);
    const quantity = Number(row.quantity);
    const reason = !resource.id && !plannedResources.has(String(row.resource_code ?? '').trim())
      ? 'Resource code could not be resolved uniquely.'
      : !Number.isSafeInteger(quantity) || quantity < 1
        ? 'Quantity must be a positive integer.'
        : null;
    plan.push({
      sheet: '11 Quantity Stock Movements',
      sourceRow: row.__row,
      entityType: 'stock_movement',
      businessReference: reference,
      action: reason ? 'BLOCKED' : stable.id ? 'SKIPPED' : 'INSERT',
      existingId: stable.id,
      normalizedRecord: { ...row },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  for (const row of workbook.sheets['12 Quantity Allocations'] ?? []) {
    const reference = String(row.allocation_reference ?? '').trim();
    const employee = await resolveEmployee(String(row.employee_code ?? '').trim());
    const resource = await resolveQuantityResource(String(row.resource_code ?? '').trim());
    const stable = await resolveStableRecord('quantity_allocation', reference);
    let reason: string | null = null;
    if (!employee.id && !plannedEmployeeCodes.has(String(row.employee_code ?? '').trim()))
      reason = 'Employee code could not be resolved uniquely.';
    else if (!resource.id && !plannedResources.has(String(row.resource_code ?? '').trim()))
      reason = 'Resource code could not be resolved uniquely.';
    else if (!row.assigned_date) reason = 'Assigned date is required.';
    const quantity = Number(row.quantity);
    if (!reason && (!Number.isSafeInteger(quantity) || quantity < 1)) reason = 'Quantity must be a positive integer.';
    plan.push({
      sheet: '12 Quantity Allocations',
      sourceRow: row.__row,
      entityType: 'quantity_allocation',
      businessReference: reference,
      action: reason ? 'BLOCKED' : stable.id ? 'SKIPPED' : 'INSERT',
      existingId: stable.id,
      normalizedRecord: { ...row },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  for (const sheetName of ['03 Departments', '04 Designations', '05 Locations', '06 Asset Categories'] as const) {
    for (const row of workbook.sheets[sheetName] ?? []) {
      const name = String(row.department_name ?? row.designation_name ?? row.location_name ?? row.category_name ?? '').trim();
      const table = sheetName === '03 Departments' ? 'departments' : sheetName === '04 Designations' ? 'designations' : sheetName === '05 Locations' ? 'locations' : 'asset_categories';
      const existing = await resolveNamedRecord(table, name);
      plan.push({
        sheet: sheetName,
        sourceRow: row.__row,
        entityType: table,
        businessReference: name,
        action: existing.matches > 1 ? 'BLOCKED' : existing.id ? 'MATCHED' : 'INSERT',
        existingId: existing.id,
        normalizedRecord: { ...row },
        validationStatus: existing.matches > 1 ? 'BLOCKED' : 'READY',
        reason: existing.matches > 1 ? 'Duplicate master record name.' : null,
      });
    }
  }

  return plan;
}
