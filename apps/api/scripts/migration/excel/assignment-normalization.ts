export type AssignmentStatus = 'active' | 'returned';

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
