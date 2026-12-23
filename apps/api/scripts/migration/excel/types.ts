export const MIGRATION_SCHEMA_VERSION = '1.1';

export type SheetName =
  | '01 Instructions'
  | '02 Employees'
  | '03 Departments'
  | '04 Designations'
  | '05 Locations'
  | '06 Asset Categories'
  | '07 Assets'
  | '08 Asset Aliases'
  | '09 Asset Assignments'
  | '10 Quantity Resources'
  | '11 Quantity Stock Movements'
  | '12 Quantity Allocations'
  | '13 Employee Code Corrections'
  | '14 Data Issues'
  | '15 Employee Logins';

export type IssueSeverity = 'BLOCKED' | 'WARNING';

export type ValidationIssue = {
  sheet: string;
  row: number;
  field?: string;
  severity: IssueSeverity;
  message: string;
};

export type NormalizedRow = Record<string, unknown> & {
  __sheet: SheetName;
  __row: number;
};

export type MigrationWorkbook = {
  schemaVersion: string;
  checksum: string;
  sheets: Partial<Record<SheetName, NormalizedRow[]>>;
};

export type PlannedAction =
  | 'INSERT'
  | 'UPDATE'
  | 'MATCHED'
  | 'SKIPPED'
  | 'BLOCKED';

export type MigrationPlanItem = {
  sheet: string;
  sourceRow: number;
  entityType: string;
  businessReference: string;
  action: PlannedAction;
  existingId: number | null;
  normalizedRecord: Record<string, unknown>;
  validationStatus: 'READY' | 'BLOCKED';
  reason: string | null;
};
