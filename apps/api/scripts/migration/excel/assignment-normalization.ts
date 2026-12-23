export type AssignmentStatus = 'active' | 'returned';
export type AssetInventoryStatus = {
  condition: 'good' | 'poor' | '';
  assetStatus: 'available' | 'assigned' | 'in_repair' | '';
  supported: boolean;
};

export function normalizeAssignmentStatus(
  status: string,
  isHistorical: boolean,
  hasReturnDate: boolean,
): AssignmentStatus | null {
  if (isHistorical) return 'returned';

  const normalized = status.trim().toLowerCase();
  if (['in use', 'using', 'assigned', 'active', 'not working'].includes(normalized))
    return 'active';
  if (['handovered', 'returned', 'not using', 'not in use'].includes(normalized)) return 'returned';
  if (normalized === 'idle' && hasReturnDate) return 'returned';
  return null;
}

export function normalizeAssetInventoryStatus(value: string): AssetInventoryStatus {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return { condition: '', assetStatus: '', supported: false };
  if (/\bnot working\b/.test(normalized))
    return { condition: 'poor', assetStatus: 'in_repair', supported: true };
  if (normalized === 'in use')
    return { condition: 'good', assetStatus: 'assigned', supported: true };
  if (normalized === 'active' || normalized === 'idle')
    return { condition: 'good', assetStatus: 'available', supported: true };
  return { condition: '', assetStatus: '', supported: false };
}

export function isOfficialEmployeeCode(value: string): boolean {
  return /^DTL-EMP-\d{4}$/i.test(value) || /^DTL-INT-\d{3}$/i.test(value);
}

export function normalizeEmployeeCode(value: string): string | null {
  const match = value.trim().match(/^DTL-(EMP|INT)-(\d+)$/i);
  if (!match) return null;
  const prefix = match[1]?.toUpperCase();
  const digits = match[2] ?? '';
  const width = prefix === 'EMP' ? 4 : 3;
  if (digits.length > width) return null;
  const normalized = `DTL-${prefix}-${digits.padStart(width, '0')}`;
  return isOfficialEmployeeCode(normalized) ? normalized : null;
}

export function normalizeAssetIdentifier(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function uniqueEmailForEmployeeCode(
  employeeCode: string,
  candidatesByCode: ReadonlyMap<string, ReadonlySet<string>>,
): string | null {
  const code = normalizeEmployeeCode(employeeCode);
  if (!code) return null;
  const candidates = candidatesByCode.get(code);
  return candidates?.size === 1 ? ([...candidates][0] ?? null) : null;
}
