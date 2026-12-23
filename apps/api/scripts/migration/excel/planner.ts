import type { MigrationWorkbook, MigrationPlanItem } from './types';
import {
  resolveAlias,
  resolveAsset,
  resolveEmployeeIdForUser,
  resolveEmployee,
  resolveEmployeeUserId,
  resolveNamedRecord,
  resolveOpenAssignments,
  resolveQuantityResource,
  resolveStableRecord,
  resolveUserById,
  resolveUserByEmail,
} from './resolver';
import { isOfficialEmployeeCode } from './assignment-normalization';
import { isPlaceholderAssetTag } from './validator';

function duplicateKeys(values: string[]): Set<string> {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([key]) => key));
}

const EXECUTION_ORDER: Readonly<Record<string, number>> = {
  departments: 0,
  designations: 0,
  locations: 0,
  asset_categories: 0,
  employee_correction: 1,
  employee: 2,
  employee_login: 3,
  asset: 4,
  asset_alias: 5,
  quantity: 6,
  stock_movement: 7,
  assignment: 8,
  quantity_allocation: 9,
};

export function orderMigrationPlanForExecution(plan: MigrationPlanItem[]): MigrationPlanItem[] {
  return plan
    .map((item, index) => ({ item, index }))
    .sort(
      (left, right) =>
        (EXECUTION_ORDER[left.item.entityType] ?? Number.MAX_SAFE_INTEGER) -
          (EXECUTION_ORDER[right.item.entityType] ?? Number.MAX_SAFE_INTEGER) ||
        left.index - right.index,
    )
    .map(({ item }) => item);
}

export async function buildMigrationPlan(
  workbook: MigrationWorkbook,
): Promise<MigrationPlanItem[]> {
  const plan: MigrationPlanItem[] = [];
  const plannedActiveAssets = new Set<string>();
  const duplicateEmployeeCodes = duplicateKeys(
    (workbook.sheets['02 Employees'] ?? [])
      .map((row) =>
        String(row.employee_code ?? '')
          .trim()
          .toUpperCase(),
      )
      .filter(Boolean),
  );
  const duplicateAssetTags = duplicateKeys(
    (workbook.sheets['07 Assets'] ?? [])
      .map((row) =>
        String(row.asset_tag ?? '')
          .trim()
          .toLowerCase(),
      )
      .filter((tag) => !isPlaceholderAssetTag(tag)),
  );
  const duplicateQuantityCodes = duplicateKeys(
    (workbook.sheets['10 Quantity Resources'] ?? [])
      .map((row) =>
        String(row.resource_code ?? '')
          .trim()
          .toUpperCase(),
      )
      .filter(Boolean),
  );
  const plannedEmployeeCodes = new Set(
    (workbook.sheets['02 Employees'] ?? [])
      .map((row) => String(row.employee_code ?? '').trim())
      .filter(isOfficialEmployeeCode),
  );
  const plannedAssetTags = new Set(
    (workbook.sheets['07 Assets'] ?? [])
      .map((row) => String(row.asset_tag ?? '').trim())
      .filter((tag) => !isPlaceholderAssetTag(tag)),
  );
  const plannedAliases = new Map<string, string>();
  for (const row of workbook.sheets['08 Asset Aliases'] ?? []) {
    const canonical = String(row.asset_tag ?? '').trim();
    const alias = String(row.legacy_asset_tag ?? '').trim();
    if (canonical && alias)
      plannedAliases.set(alias.toLowerCase().replace(/[^a-z0-9]+/g, ''), canonical);
  }
  const plannedResources = new Set(
    (workbook.sheets['10 Quantity Resources'] ?? [])
      .map((row) => String(row.resource_code ?? '').trim())
      .filter(Boolean),
  );
  const plannedCategories = new Set(
    (workbook.sheets['06 Asset Categories'] ?? [])
      .map((row) =>
        String(row.category_name ?? '')
          .trim()
          .toLowerCase(),
      )
      .filter(Boolean),
  );
  const plannedLocations = new Set(
    (workbook.sheets['05 Locations'] ?? [])
      .map((row) =>
        String(row.location_name ?? '')
          .trim()
          .toLowerCase(),
      )
      .filter(Boolean),
  );

  for (const row of workbook.sheets['02 Employees'] ?? []) {
    const code = String(row.employee_code ?? '').trim();
    const existing = await resolveEmployee(code);
    const employmentStatusMap: Record<string, number> = {
      active: 1,
      notice: 2,
      resigned: 3,
      exited: 4,
    };
    const targetStatus = employmentStatusMap[String(row.employment_status ?? '').toLowerCase()];
    const reason = !isOfficialEmployeeCode(code)
      ? 'Employee code is not a verified company-issued code.'
      : duplicateEmployeeCodes.has(code.toUpperCase())
        ? 'Company employee code is duplicated within the migration workbook.'
        : existing.matches > 1
          ? 'Duplicate existing employee code.'
          : null;
    plan.push({
      sheet: '02 Employees',
      sourceRow: row.__row,
      entityType: 'employee',
      businessReference: code,
      action: reason
        ? 'BLOCKED'
        : existing.id
          ? targetStatus !== undefined && existing.employmentStatus !== targetStatus
            ? 'UPDATE'
            : 'MATCHED'
          : 'INSERT',
      existingId: existing.id,
      normalizedRecord: { ...row, employee_code: code },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  const correctedEmployeeIds = new Map<string, number>();
  for (const row of workbook.sheets['13 Employee Code Corrections'] ?? []) {
    const existingCode = String(row.existing_employee_code ?? '').trim();
    const correctedCode = String(row.corrected_employee_code ?? '').trim();
    const existing = await resolveEmployee(existingCode);
    const corrected = await resolveEmployee(correctedCode);
    let reason: string | null = null;
    if (!existing.id) reason = 'Existing employee code was not found.';
    else if (!isOfficialEmployeeCode(correctedCode))
      reason = 'Corrected code is not a verified company-issued code.';
    else if (corrected.id && corrected.id !== existing.id)
      reason = 'Corrected code belongs to another employee.';
    if (!reason && existing.id) correctedEmployeeIds.set(correctedCode, existing.id);
    plan.push({
      sheet: '13 Employee Code Corrections',
      sourceRow: row.__row,
      entityType: 'employee_correction',
      businessReference: String(row.correction_reference ?? existingCode),
      action: reason ? 'BLOCKED' : existing.id ? 'UPDATE' : 'BLOCKED',
      existingId: existing.id,
      normalizedRecord: {
        existing_employee_code: existingCode,
        corrected_employee_code: correctedCode,
        ...row,
      },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  for (const row of workbook.sheets['15 Employee Logins'] ?? []) {
    const employeeCode = String(row.employee_code ?? '').trim();
    const email = String(row.email ?? '')
      .trim()
      .toLowerCase();
    const employee = await resolveEmployee(employeeCode);
    const user = email
      ? await resolveUserByEmail(email)
      : {
          id: null,
          matches: 0,
          userId: null,
          roleId: null,
          roleType: '',
          status: null,
        };
    const action = String(row.login_action ?? '').toLowerCase();
    const status = String(row.employee_status ?? '').toLowerCase();
    let reason: string | null = null;
    let plannedAction: MigrationPlanItem['action'] = 'INSERT';
    const employeeId = employee.id ?? correctedEmployeeIds.get(employeeCode) ?? null;
    const linkedUserId = employee.id ? await resolveEmployeeUserId(employeeCode) : null;
    const linkedUser = linkedUserId ? await resolveUserById(linkedUserId) : null;
    const linkedEmployee = user.userId ? await resolveEmployeeIdForUser(user.userId) : null;
    if (!isOfficialEmployeeCode(employeeCode))
      reason = 'Employee code is not a verified company-issued code.';
    else if (employee.matches > 1)
      reason = 'Company employee code matches multiple existing employee records.';
    else if (!employee.id && !plannedEmployeeCodes.has(employeeCode))
      reason = 'Employee code could not be resolved uniquely.';
    else if (status === 'unknown') reason = 'Employment status is unresolved.';
    else if (!['active', 'resigned'].includes(status)) reason = 'Employment status is invalid.';
    else if (!['create', 'link', 'disable', 'hold'].includes(action))
      reason = 'Login action is invalid.';
    else if (action === 'hold') plannedAction = 'SKIPPED';
    else if (action === 'disable' && status !== 'resigned')
      reason = 'Only confirmed resigned employees can have login access disabled.';
    else if (['create', 'link'].includes(action) && status !== 'active')
      reason = 'Resigned employees cannot receive or link new login access.';
    else if (action === 'disable' && linkedUserId && linkedUser?.matches !== 1)
      reason = 'Linked employee account could not be resolved uniquely.';
    else if (action === 'disable' && linkedUserId && linkedUser?.roleType !== 'employee')
      reason = 'Linked account is not assigned the Employee role and will not be disabled.';
    else if (action === 'disable' && linkedUserId && linkedUser?.status === 1)
      plannedAction = 'UPDATE';
    else if (action === 'disable' && linkedUserId) plannedAction = 'SKIPPED';
    else if (action === 'disable' && user.userId)
      reason = 'Email account is not linked to this employee; refusing to disable it.';
    else if (action === 'disable') plannedAction = 'SKIPPED';
    else if (!email) reason = 'Verified company email is required to create or link an account.';
    else if (user.matches > 1) reason = 'Duplicate existing user email.';
    else if (user.userId && user.roleType !== 'employee')
      reason = 'Existing account is not assigned the Employee role.';
    else if (user.userId && user.status !== 1)
      reason = 'Existing employee account is inactive and requires owner review.';
    else if (
      user.userId &&
      linkedEmployee?.matches &&
      (!employeeId || linkedEmployee.id !== employeeId)
    )
      reason = 'Existing user account is already linked to a different employee.';
    else if (linkedUserId && user.userId && linkedUserId !== user.userId)
      reason = 'Employee is already linked to a different user account.';
    else if (action === 'create' && !user.userId) plannedAction = 'INSERT';
    else if (action === 'create' && user.userId && linkedUserId === user.userId)
      plannedAction = 'MATCHED';
    else if (action === 'create' && user.userId) plannedAction = 'UPDATE';
    else if (action === 'link' && !user.userId)
      reason = 'Requested employee account link has no existing user.';
    else if (action === 'link' && linkedUserId === user.userId) plannedAction = 'MATCHED';
    else if (action === 'link' && user.userId) plannedAction = 'UPDATE';
    plan.push({
      sheet: '15 Employee Logins',
      sourceRow: row.__row,
      entityType: 'employee_login',
      businessReference: `${employeeCode}|${email}`,
      action: reason ? 'BLOCKED' : plannedAction,
      existingId: action === 'disable' ? linkedUserId : user.userId,
      normalizedRecord: { ...row, employee_code: employeeCode, email },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  for (const row of workbook.sheets['07 Assets'] ?? []) {
    const tag = String(row.asset_tag ?? '').trim();
    const existing = await resolveAlias(tag);
    const categoryName = String(row.category ?? '').trim();
    const locationName = String(row.location ?? '').trim();
    const category = categoryName
      ? await resolveNamedRecord('asset_categories', categoryName)
      : { id: null, matches: 0 };
    const location = locationName
      ? await resolveNamedRecord('locations', locationName)
      : { id: null, matches: 0 };
    let reason: string | null = null;
    if (isPlaceholderAssetTag(tag)) reason = 'Missing or placeholder asset tag.';
    else if (duplicateAssetTags.has(tag.toLowerCase()))
      reason = 'Asset tag is duplicated within the migration workbook.';
    else if (existing.matches > 1) reason = 'Duplicate asset or legacy alias match.';
    else if (categoryName && !category.id && !plannedCategories.has(categoryName.toLowerCase()))
      reason = 'Asset category could not be resolved or created in this batch.';
    else if (locationName && !location.id && !plannedLocations.has(locationName.toLowerCase()))
      reason = 'Asset location could not be resolved or created in this batch.';
    plan.push({
      sheet: '07 Assets',
      sourceRow: row.__row,
      entityType: 'asset',
      businessReference: tag,
      action: reason ? 'BLOCKED' : existing.id ? 'MATCHED' : 'INSERT',
      existingId: existing.id,
      normalizedRecord: { ...row, asset_tag: tag },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  for (const row of workbook.sheets['08 Asset Aliases'] ?? []) {
    const canonical = await resolveAsset(String(row.asset_tag ?? '').trim());
    const legacy = await resolveAlias(String(row.legacy_asset_tag ?? '').trim());
    let reason: string | null = null;
    if (!canonical.id && !plannedAssetTags.has(String(row.asset_tag ?? '').trim()))
      reason = 'Canonical asset tag was not found.';
    else if (legacy.id && legacy.id !== canonical.id)
      reason = 'Legacy alias belongs to another asset.';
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
    let action: MigrationPlanItem['action'] = 'INSERT';
    let existingId: number | null = null;
    const status = String(row.assignment_status ?? '').toLowerCase();
    const assignedDate = String(row.assigned_date ?? '').trim();
    const returnedDate = String(row.returned_date ?? '').trim();
    if (!isOfficialEmployeeCode(String(row.employee_code ?? '').trim()))
      reason = 'Employee code is not a verified company-issued code.';
    else if (!employee.id && !plannedEmployeeCodes.has(String(row.employee_code ?? '').trim()))
      reason = 'Employee code could not be resolved uniquely.';
    else if (
      !asset.id &&
      !plannedAssetTags.has(String(row.asset_tag ?? '').trim()) &&
      !plannedAliases.has(
        String(row.asset_tag ?? '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ''),
      )
    )
      reason = 'Asset tag or alias could not be resolved uniquely.';
    else if (stable.matches > 1) reason = 'Duplicate stable assignment records already exist.';
    else if (!['active', 'returned'].includes(status))
      reason = 'Assignment status is missing or invalid.';
    else if (!assignedDate) reason = 'Assignment is missing assigned_date.';
    else if (status === 'returned' && !returnedDate)
      reason = 'Returned or historical assignment is missing returned_date.';
    else if (status === 'active' && returnedDate)
      reason = 'Active assignment also contains a returned_date.';
    else if (returnedDate && returnedDate < assignedDate)
      reason = 'Return date precedes assignment date.';
    if (!reason && stable.matches === 1) {
      action = 'SKIPPED';
      existingId = stable.id;
    }
    if (!reason && action !== 'SKIPPED' && status === 'active' && asset.id) {
      const openAssignments = await resolveOpenAssignments(asset.id);
      const sameAssignment = employee.id
        ? openAssignments.find(
            (item) => item.employeeId === employee.id && item.assignedDate === assignedDate,
          )
        : undefined;
      if (sameAssignment) {
        action = 'SKIPPED';
        existingId = sameAssignment.assignmentId;
      } else if (openAssignments.length) {
        reason = 'Asset already has a different active assignment in the database.';
      }
    }
    const plannedAssetKey = String(row.asset_tag ?? '')
      .trim()
      .toLowerCase();
    if (!reason && action !== 'SKIPPED' && status === 'active') {
      if (plannedActiveAssets.has(plannedAssetKey))
        reason = 'Multiple active assignments for the same asset are planned in this workbook.';
      else plannedActiveAssets.add(plannedAssetKey);
    }
    plan.push({
      sheet: '09 Asset Assignments',
      sourceRow: row.__row,
      entityType: 'assignment',
      businessReference: reference,
      action: reason ? 'BLOCKED' : action,
      existingId,
      normalizedRecord: { ...row },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  const availableQuantityByResource = new Map<string, number>();
  const assignedQuantityByResource = new Map<string, number>();
  for (const row of workbook.sheets['10 Quantity Resources'] ?? []) {
    const code = String(row.resource_code ?? '').trim();
    const stable = await resolveStableRecord('quantity', code);
    const existing = await resolveQuantityResource(code);
    availableQuantityByResource.set(code, existing.availableQuantity ?? 0);
    assignedQuantityByResource.set(code, existing.assignedQuantity ?? 0);
    const categoryName = String(row.category ?? '').trim();
    const locationName = String(row.location ?? '').trim();
    const category = categoryName
      ? await resolveNamedRecord('asset_categories', categoryName)
      : { id: null, matches: 0 };
    const location = locationName
      ? await resolveNamedRecord('locations', locationName)
      : { id: null, matches: 0 };
    let reason: string | null = null;
    if (duplicateQuantityCodes.has(code.toUpperCase()))
      reason = 'Quantity resource code is duplicated within the migration workbook.';
    else if (stable.matches > 1)
      reason = 'Duplicate stable quantity-resource records already exist.';
    else if (categoryName && !category.id && !plannedCategories.has(categoryName.toLowerCase()))
      reason = 'Quantity resource category could not be resolved or created in this batch.';
    else if (locationName && !location.id && !plannedLocations.has(locationName.toLowerCase()))
      reason = 'Quantity resource location could not be resolved or created in this batch.';
    plan.push({
      sheet: '10 Quantity Resources',
      sourceRow: row.__row,
      entityType: 'quantity',
      businessReference: code,
      action: reason ? 'BLOCKED' : stable.matches === 1 || existing.id ? 'MATCHED' : 'INSERT',
      existingId: stable.id ?? existing.id,
      normalizedRecord: { ...row },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    });
  }

  const duplicateMovementReferences = duplicateKeys(
    (workbook.sheets['11 Quantity Stock Movements'] ?? [])
      .map((row) =>
        String(row.movement_reference ?? '')
          .trim()
          .toLowerCase(),
      )
      .filter(Boolean),
  );
  const deferredStockMovements: MigrationPlanItem[] = [];
  for (const row of workbook.sheets['11 Quantity Stock Movements'] ?? []) {
    const reference = String(row.movement_reference ?? '').trim();
    const resourceCode = String(row.resource_code ?? '').trim();
    const resource = await resolveQuantityResource(resourceCode);
    const stable = await resolveStableRecord('stock_movement', reference);
    const quantity = Number(row.quantity);
    const movementType = String(row.movement_type ?? '').toLowerCase();
    let reason: string | null = null;
    if (duplicateMovementReferences.has(reference.toLowerCase()))
      reason = 'Stock movement reference is duplicated within the migration workbook.';
    else if (!resource.id && !plannedResources.has(resourceCode))
      reason = 'Resource code could not be resolved uniquely.';
    else if (
      ![
        'opening',
        'allocate',
        'partial_return',
        'full_return',
        'adjustment',
        'damage',
        'lost',
      ].includes(movementType)
    )
      reason = 'Stock movement type is invalid.';
    else if (!Number.isSafeInteger(quantity) || quantity < 1)
      reason = 'Quantity must be a positive integer.';
    else if (
      ['partial_return', 'full_return'].includes(movementType) &&
      !String(row.condition ?? '').trim()
    )
      reason = 'A verified condition is required for returned stock.';
    else if (stable.matches > 1) reason = 'Duplicate stable stock movement records already exist.';
    const movementItem: MigrationPlanItem = {
      sheet: '11 Quantity Stock Movements',
      sourceRow: row.__row,
      entityType: 'stock_movement',
      businessReference: reference,
      action: reason ? 'BLOCKED' : stable.matches === 1 ? 'SKIPPED' : 'INSERT',
      existingId: stable.id,
      normalizedRecord: { ...row },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    };
    plan.push(movementItem);
    if (movementType === 'opening' && movementItem.action === 'INSERT') {
      availableQuantityByResource.set(
        resourceCode,
        (availableQuantityByResource.get(resourceCode) ?? resource.availableQuantity ?? 0) +
          quantity,
      );
    } else if (movementType !== 'opening') {
      deferredStockMovements.push(movementItem);
    }
  }

  const duplicateAllocationReferences = duplicateKeys(
    (workbook.sheets['12 Quantity Allocations'] ?? [])
      .map((row) =>
        String(row.allocation_reference ?? '')
          .trim()
          .toLowerCase(),
      )
      .filter(Boolean),
  );
  for (const row of workbook.sheets['12 Quantity Allocations'] ?? []) {
    const reference = String(row.allocation_reference ?? '').trim();
    const employeeCode = String(row.employee_code ?? '').trim();
    const resourceCode = String(row.resource_code ?? '').trim();
    const employee = await resolveEmployee(employeeCode);
    const resource = await resolveQuantityResource(resourceCode);
    const stable = await resolveStableRecord('quantity_allocation', reference);
    let reason: string | null = null;
    if (duplicateAllocationReferences.has(reference.toLowerCase()))
      reason = 'Quantity allocation reference is duplicated within the migration workbook.';
    else if (!isOfficialEmployeeCode(employeeCode))
      reason = 'Employee code is not a verified company-issued code.';
    else if (employee.matches > 1)
      reason = 'Employee code matches multiple existing employee records.';
    else if (!employee.id && !plannedEmployeeCodes.has(employeeCode))
      reason = 'Employee code could not be resolved uniquely.';
    else if (resource.matches > 1)
      reason = 'Quantity resource code matches multiple existing resource records.';
    else if (!resource.id && !plannedResources.has(resourceCode))
      reason = 'Resource code could not be resolved uniquely.';
    else if (!row.assigned_date) reason = 'Assigned date is required.';
    else if (stable.matches > 1)
      reason = 'Duplicate stable quantity allocation records already exist.';
    const quantity = Number(row.quantity);
    if (!reason && (!Number.isSafeInteger(quantity) || quantity < 1))
      reason = 'Quantity must be a positive integer.';
    const returnedQuantity = Number(row.returned_quantity ?? 0);
    if (
      !reason &&
      (!Number.isSafeInteger(returnedQuantity) ||
        returnedQuantity < 0 ||
        returnedQuantity > quantity)
    )
      reason = 'Returned quantity must be a non-negative integer no greater than the allocation.';
    if (!reason && returnedQuantity > 0 && !row.returned_date)
      reason = 'Return date is required when returned quantity is greater than zero.';
    if (!reason && returnedQuantity > 0 && !row.return_condition)
      reason = 'Return condition is required when returned quantity is greater than zero.';
    if (!reason && returnedQuantity > 0 && String(row.returned_date) < String(row.assigned_date))
      reason = 'Return date precedes the assignment date.';
    if (!reason && stable.matches !== 1) {
      const available =
        availableQuantityByResource.get(resourceCode) ?? resource.availableQuantity ?? 0;
      if (available < quantity) reason = 'Quantity allocation exceeds verified available stock.';
      else {
        const condition = String(row.return_condition ?? '').toLowerCase();
        const availableReturn = returnedQuantity > 0 && condition !== 'poor' ? returnedQuantity : 0;
        availableQuantityByResource.set(resourceCode, available - quantity + availableReturn);
        assignedQuantityByResource.set(
          resourceCode,
          (assignedQuantityByResource.get(resourceCode) ?? resource.assignedQuantity ?? 0) +
            quantity -
            returnedQuantity,
        );
      }
    }
    const allocationItem: MigrationPlanItem = {
      sheet: '12 Quantity Allocations',
      sourceRow: row.__row,
      entityType: 'quantity_allocation',
      businessReference: reference,
      action: reason ? 'BLOCKED' : stable.matches === 1 ? 'SKIPPED' : 'INSERT',
      existingId: stable.id,
      normalizedRecord: { ...row },
      validationStatus: reason ? 'BLOCKED' : 'READY',
      reason,
    };
    plan.push(allocationItem);
  }

  for (const item of deferredStockMovements) {
    if (item.validationStatus === 'BLOCKED' || item.action === 'SKIPPED') continue;
    const record = item.normalizedRecord;
    const resourceCode = String(record.resource_code ?? '').trim();
    const movementType = String(record.movement_type ?? '').toLowerCase();
    const condition = String(record.condition ?? '').toLowerCase();
    const quantity = Number(record.quantity);
    const available = availableQuantityByResource.get(resourceCode) ?? 0;
    const assigned = assignedQuantityByResource.get(resourceCode) ?? 0;
    if (['damage', 'lost', 'allocate'].includes(movementType) && available < quantity) {
      item.action = 'BLOCKED';
      item.validationStatus = 'BLOCKED';
      item.reason = `Stock movement '${movementType}' exceeds verified available stock.`;
    } else if (['full_return', 'partial_return'].includes(movementType) && assigned < quantity) {
      item.action = 'BLOCKED';
      item.validationStatus = 'BLOCKED';
      item.reason = `Stock movement '${movementType}' exceeds verified assigned stock.`;
    } else if (['damage', 'lost', 'allocate'].includes(movementType)) {
      availableQuantityByResource.set(resourceCode, available - quantity);
      if (movementType === 'allocate')
        assignedQuantityByResource.set(resourceCode, assigned + quantity);
    } else if (['full_return', 'partial_return'].includes(movementType)) {
      assignedQuantityByResource.set(resourceCode, assigned - quantity);
      if (condition !== 'poor') availableQuantityByResource.set(resourceCode, available + quantity);
    } else if (movementType === 'adjustment') {
      availableQuantityByResource.set(resourceCode, available + quantity);
    }
  }

  for (const sheetName of [
    '03 Departments',
    '04 Designations',
    '05 Locations',
    '06 Asset Categories',
  ] as const) {
    for (const row of workbook.sheets[sheetName] ?? []) {
      const name = String(
        row.department_name ?? row.designation_name ?? row.location_name ?? row.category_name ?? '',
      ).trim();
      const table =
        sheetName === '03 Departments'
          ? 'departments'
          : sheetName === '04 Designations'
            ? 'designations'
            : sheetName === '05 Locations'
              ? 'locations'
              : 'asset_categories';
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

  const executionOrder: Record<string, number> = {
    employee: 1,
    departments: 2,
    designations: 2,
    locations: 2,
    asset_categories: 2,
    employee_login: 3,
    asset: 4,
    asset_alias: 5,
    assignment: 6,
    quantity: 7,
    stock_movement: 8,
    quantity_allocation: 9,
    employee_correction: 0,
  };
  const executionOrderFor = (item: MigrationPlanItem): number =>
    item.entityType === 'stock_movement' &&
    String(item.normalizedRecord.movement_type ?? '').toLowerCase() !== 'opening'
      ? 10
      : (executionOrder[item.entityType] ?? 10);
  return plan.sort(
    (left, right) =>
      executionOrderFor(left) - executionOrderFor(right) || left.sourceRow - right.sourceRow,
  );
}
