import { sequelize } from '../../../Config/database';

export type ResolvedRecord = {
  id: number | null;
  matches: number;
};

export async function resolveEmployee(employeeCode: string): Promise<ResolvedRecord> {
  const [rows] = await sequelize.query(
    'SELECT id FROM employees WHERE employee_code=? AND status<>2 LIMIT 2',
    { replacements: [employeeCode] },
  );
  const matches = (rows as any[]).length;
  return { id: matches === 1 ? Number((rows as any[])[0].id) : null, matches };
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
  const normalized = assetTagOrAlias
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  const [canonical] = await sequelize.query(
    'SELECT id FROM assets WHERE LOWER(REPLACE(REPLACE(asset_tag, "-", ""), " ", ""))=? AND status<>2 LIMIT 2',
    { replacements: [normalized] },
  );
  if ((canonical as any[]).length === 1)
    return { id: Number((canonical as any[])[0].id), matches: 1 };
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
    'SELECT id FROM quantity_resource_items WHERE code=? AND status<>2 LIMIT 2',
    { replacements: [resourceCode] },
  );
  return {
    id: (rows as any[]).length === 1 ? Number((rows as any[])[0].id) : null,
    matches: (rows as any[]).length,
  };
}

export async function resolveUserByEmail(email: string): Promise<ResolvedRecord & { userId: number | null }> {
  if (!email) return { id: null, matches: 0, userId: null };
  const [rows] = await sequelize.query(
    'SELECT id FROM users WHERE email=? LIMIT 2',
    { replacements: [email.toLowerCase()] },
  );
  return {
    id: (rows as any[]).length === 1 ? Number((rows as any[])[0].id) : null,
    matches: (rows as any[]).length,
    userId: (rows as any[]).length === 1 ? Number((rows as any[])[0].id) : null,
  };
}

export async function resolveStableRecord(
  entityType: string,
  sourceKey: string,
): Promise<ResolvedRecord> {
  const [rows] = await sequelize.query(
    'SELECT target_id FROM migration_records WHERE entity_type=? AND source_key=? AND status<>2 ORDER BY id DESC LIMIT 2',
    { replacements: [entityType, sourceKey] },
  );
  return {
    id: (rows as any[]).length === 1 && (rows as any[])[0].target_id
      ? Number((rows as any[])[0].target_id)
      : null,
    matches: (rows as any[]).length,
  };
}
