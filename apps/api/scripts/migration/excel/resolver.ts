import { sequelize } from '../../../Config/database';
import { normalizeAssetIdentifier } from './assignment-normalization';

export type ResolvedRecord = {
  id: number | null;
  matches: number;
  employmentStatus?: number | null;
  availableQuantity?: number | null;
  assignedQuantity?: number | null;
};

export type ResolvedUser = ResolvedRecord & {
  userId: number | null;
  roleId: number | null;
  roleType: string;
  status: number | null;
};

export async function resolveEmployee(employeeCode: string): Promise<ResolvedRecord> {
  const [rows] = await sequelize.query(
    'SELECT id,employment_status FROM employees WHERE employee_code=? AND status<>2 LIMIT 2',
    { replacements: [employeeCode] },
  );
  const matches = (rows as any[]).length;
  return {
    id: matches === 1 ? Number((rows as any[])[0].id) : null,
    matches,
    employmentStatus: matches === 1 ? Number((rows as any[])[0].employment_status) : null,
  };
}

export async function resolveAsset(assetTag: string): Promise<ResolvedRecord> {
  const [rows] = await sequelize.query(
    'SELECT id FROM assets WHERE asset_tag=? AND status<>2 LIMIT 2',
    { replacements: [assetTag] },
  );
  const matches = (rows as any[]).length;
  return { id: matches === 1 ? Number((rows as any[])[0].id) : null, matches };
}

export async function resolveAlias(assetTagOrAlias: string): Promise<ResolvedRecord> {
  const assetTag = assetTagOrAlias.trim();
  const [canonical] = await sequelize.query(
    'SELECT id FROM assets WHERE asset_tag=? AND status<>2 LIMIT 2',
    { replacements: [assetTag] },
  );
  if ((canonical as any[]).length)
    return {
      id: (canonical as any[]).length === 1 ? Number((canonical as any[])[0].id) : null,
      matches: (canonical as any[]).length,
    };
  const normalized = normalizeAssetIdentifier(assetTag);
  if (!normalized) return { id: null, matches: 0 };
  const [normalizedCanonical] = await sequelize.query(
    `SELECT id FROM assets
     WHERE REGEXP_REPLACE(LOWER(asset_tag),'[^a-z0-9]','')=? AND status<>2 LIMIT 2`,
    { replacements: [normalized] },
  );
  if ((normalizedCanonical as any[]).length)
    return {
      id:
        (normalizedCanonical as any[]).length === 1
          ? Number((normalizedCanonical as any[])[0].id)
          : null,
      matches: (normalizedCanonical as any[]).length,
    };
  const [aliases] = await sequelize.query(
    'SELECT asset_id FROM legacy_asset_aliases WHERE normalized_alias=? AND status<>2 LIMIT 2',
    { replacements: [normalized] },
  );
  return {
    id: (aliases as any[]).length === 1 ? Number((aliases as any[])[0].asset_id) : null,
    matches: (aliases as any[]).length,
  };
}

export async function resolveNamedRecord(
  table: 'departments' | 'designations' | 'locations' | 'asset_categories',
  name: string,
): Promise<ResolvedRecord> {
  if (!name) return { id: null, matches: 0 };
  const [rows] = await sequelize.query(
    `SELECT id FROM ${table} WHERE name=? AND status<>2 LIMIT 2`,
    { replacements: [name] },
  );
  return {
    id: (rows as any[]).length === 1 ? Number((rows as any[])[0].id) : null,
    matches: (rows as any[]).length,
  };
}

export async function resolveQuantityResource(resourceCode: string): Promise<ResolvedRecord> {
  const [rows] = await sequelize.query(
    'SELECT id,available_quantity,assigned_quantity FROM quantity_resource_items WHERE code=? AND status<>2 LIMIT 2',
    { replacements: [resourceCode] },
  );
  return {
    id: (rows as any[]).length === 1 ? Number((rows as any[])[0].id) : null,
    matches: (rows as any[]).length,
    availableQuantity:
      (rows as any[]).length === 1 ? Number((rows as any[])[0].available_quantity) : null,
    assignedQuantity:
      (rows as any[]).length === 1 ? Number((rows as any[])[0].assigned_quantity) : null,
  };
}

export async function resolveUserByEmail(email: string): Promise<ResolvedUser> {
  if (!email)
    return {
      id: null,
      matches: 0,
      userId: null,
      roleId: null,
      roleType: '',
      status: null,
    };
  const [rows] = await sequelize.query(
    `SELECT u.id,u.role_id,u.status,r.type role_type
     FROM users u LEFT JOIN roles r ON r.id=u.role_id
     WHERE LOWER(u.email)=? LIMIT 2`,
    { replacements: [email.toLowerCase()] },
  );
  return {
    id: (rows as any[]).length === 1 ? Number((rows as any[])[0].id) : null,
    matches: (rows as any[]).length,
    userId: (rows as any[]).length === 1 ? Number((rows as any[])[0].id) : null,
    roleId: (rows as any[]).length === 1 ? Number((rows as any[])[0].role_id) : null,
    roleType: (rows as any[]).length === 1 ? String((rows as any[])[0].role_type ?? '') : '',
    status: (rows as any[]).length === 1 ? Number((rows as any[])[0].status) : null,
  };
}

export async function resolveUserById(userId: number): Promise<ResolvedUser> {
  const [rows] = await sequelize.query(
    `SELECT u.id,u.role_id,u.status,r.type role_type
     FROM users u LEFT JOIN roles r ON r.id=u.role_id
     WHERE u.id=? LIMIT 2`,
    { replacements: [userId] },
  );
  return {
    id: (rows as any[]).length === 1 ? Number((rows as any[])[0].id) : null,
    matches: (rows as any[]).length,
    userId: (rows as any[]).length === 1 ? Number((rows as any[])[0].id) : null,
    roleId: (rows as any[]).length === 1 ? Number((rows as any[])[0].role_id) : null,
    roleType: (rows as any[]).length === 1 ? String((rows as any[])[0].role_type ?? '') : '',
    status: (rows as any[]).length === 1 ? Number((rows as any[])[0].status) : null,
  };
}

export async function resolveEmployeeUserId(employeeCode: string): Promise<number | null> {
  const [rows] = await sequelize.query(
    'SELECT user_id FROM employees WHERE employee_code=? AND status<>2 LIMIT 2',
    { replacements: [employeeCode] },
  );
  return (rows as any[]).length === 1 && (rows as any[])[0].user_id
    ? Number((rows as any[])[0].user_id)
    : null;
}

export async function resolveEmployeeIdForUser(
  userId: number,
): Promise<{ id: number | null; matches: number }> {
  const [rows] = await sequelize.query(
    'SELECT id FROM employees WHERE user_id=? AND status<>2 LIMIT 2',
    { replacements: [userId] },
  );
  return {
    id: (rows as any[]).length === 1 ? Number((rows as any[])[0].id) : null,
    matches: (rows as any[]).length,
  };
}

export async function resolveStableRecord(
  entityType: string,
  sourceKey: string,
): Promise<ResolvedRecord> {
  const generatedId =
    entityType === 'assignment'
      ? sourceKey.match(/^assignment-(\d+)$/)
      : entityType === 'stock_movement'
        ? sourceKey.match(/^movement-(\d+)$/)
        : entityType === 'quantity_allocation'
          ? sourceKey.match(/^allocation-(\d+)$/)
          : null;
  if (generatedId?.[1]) {
    const table =
      entityType === 'assignment'
        ? 'asset_assignments'
        : entityType === 'stock_movement'
          ? 'quantity_stock_movements'
          : 'quantity_resource_allocations';
    const [rows] = await sequelize.query(
      `SELECT id FROM ${table} WHERE id=? AND status=1 LIMIT 2`,
      { replacements: [Number(generatedId[1])] },
    );
    if ((rows as any[]).length)
      return {
        id: (rows as any[]).length === 1 ? Number((rows as any[])[0].id) : null,
        matches: (rows as any[]).length,
      };
  }
  const [rows] = await sequelize.query(
    'SELECT target_id FROM migration_records WHERE entity_type=? AND source_key=? AND status<>2 ORDER BY id DESC LIMIT 2',
    { replacements: [entityType, sourceKey] },
  );
  return {
    id:
      (rows as any[]).length === 1 && (rows as any[])[0].target_id
        ? Number((rows as any[])[0].target_id)
        : null,
    matches: (rows as any[]).length,
  };
}

export async function resolveOpenAssignments(
  assetId: number,
): Promise<Array<{ assignmentId: number; employeeId: number; assignedDate: string }>> {
  const [rows] = await sequelize.query(
    `SELECT id,employee_id,DATE_FORMAT(assigned_at,'%Y-%m-%d') assigned_date
     FROM asset_assignments
     WHERE asset_id=? AND returned_at IS NULL AND status=1
     ORDER BY id`,
    { replacements: [assetId] },
  );
  return (rows as any[]).map((row) => ({
    assignmentId: Number(row.id),
    employeeId: Number(row.employee_id),
    assignedDate: String(row.assigned_date ?? ''),
  }));
}
