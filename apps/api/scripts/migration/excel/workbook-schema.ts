import type { SheetName } from './types';

export type ColumnDefinition = {
  name: string;
  required: boolean;
  type: 'text' | 'email' | 'date' | 'integer' | 'decimal' | 'enum';
  enumValues?: readonly string[];
};

export type SheetDefinition = {
  name: SheetName;
  columns: readonly ColumnDefinition[];
};

export const SHEET_SCHEMAS: readonly SheetDefinition[] = [
  {
    name: '02 Employees',
    columns: [
      { name: 'employee_code', required: true, type: 'text' },
      { name: 'first_name', required: true, type: 'text' },
      { name: 'last_name', required: true, type: 'text' },
      { name: 'email', required: false, type: 'email' },
      { name: 'phone', required: false, type: 'text' },
      { name: 'department', required: false, type: 'text' },
      { name: 'designation', required: false, type: 'text' },
      { name: 'location', required: false, type: 'text' },
      { name: 'manager_employee_code', required: false, type: 'text' },
      { name: 'joining_date', required: false, type: 'date' },
      {
        name: 'employment_status',
        required: false,
        type: 'enum',
        enumValues: ['active', 'notice', 'resigned', 'exited'],
      },
      { name: 'exit_date', required: false, type: 'date' },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '03 Departments',
    columns: [
      { name: 'department_code', required: false, type: 'text' },
      { name: 'department_name', required: true, type: 'text' },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '04 Designations',
    columns: [
      { name: 'designation_code', required: false, type: 'text' },
      { name: 'designation_name', required: true, type: 'text' },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '05 Locations',
    columns: [
      { name: 'location_code', required: false, type: 'text' },
      { name: 'location_name', required: true, type: 'text' },
      { name: 'address', required: false, type: 'text' },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '06 Asset Categories',
    columns: [
      { name: 'category_code', required: false, type: 'text' },
      { name: 'category_name', required: true, type: 'text' },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '07 Assets',
    columns: [
      { name: 'asset_tag', required: true, type: 'text' },
      { name: 'asset_name', required: false, type: 'text' },
      { name: 'category', required: false, type: 'text' },
      { name: 'brand', required: false, type: 'text' },
      { name: 'model', required: false, type: 'text' },
      { name: 'serial_number', required: false, type: 'text' },
      { name: 'location', required: false, type: 'text' },
      { name: 'purchase_date', required: false, type: 'date' },
      { name: 'warranty_expiry', required: false, type: 'date' },
      {
        name: 'condition',
        required: false,
        type: 'enum',
        enumValues: ['new', 'good', 'fair', 'poor'],
      },
      {
        name: 'asset_status',
        required: false,
        type: 'enum',
        enumValues: ['available', 'assigned', 'pending_return', 'in_repair', 'retired', 'lost'],
      },
      { name: 'parent_asset_tag', required: false, type: 'text' },
      { name: 'specifications', required: false, type: 'text' },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '08 Asset Aliases',
    columns: [
      { name: 'asset_tag', required: true, type: 'text' },
      { name: 'legacy_asset_tag', required: true, type: 'text' },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '09 Asset Assignments',
    columns: [
      { name: 'assignment_reference', required: true, type: 'text' },
      { name: 'employee_code', required: true, type: 'text' },
      { name: 'asset_tag', required: true, type: 'text' },
      { name: 'assigned_date', required: false, type: 'date' },
      { name: 'returned_date', required: false, type: 'date' },
      {
        name: 'assignment_status',
        required: false,
        type: 'enum',
        enumValues: ['active', 'returned'],
      },
      {
        name: 'assigned_condition',
        required: false,
        type: 'enum',
        enumValues: ['new', 'good', 'fair', 'poor'],
      },
      {
        name: 'returned_condition',
        required: false,
        type: 'enum',
        enumValues: ['new', 'good', 'fair', 'poor'],
      },
      {
        name: 'return_asset_status',
        required: false,
        type: 'enum',
        enumValues: ['available', 'in_repair', 'retired', 'lost'],
      },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '10 Quantity Resources',
    columns: [
      { name: 'resource_code', required: true, type: 'text' },
      { name: 'resource_name', required: true, type: 'text' },
      { name: 'category', required: false, type: 'text' },
      { name: 'location', required: false, type: 'text' },
      { name: 'unit', required: false, type: 'text' },
      { name: 'brand', required: false, type: 'text' },
      { name: 'model', required: false, type: 'text' },
      {
        name: 'condition',
        required: false,
        type: 'enum',
        enumValues: ['new', 'good', 'fair', 'poor'],
      },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '11 Quantity Stock Movements',
    columns: [
      { name: 'movement_reference', required: true, type: 'text' },
      { name: 'resource_code', required: true, type: 'text' },
      {
        name: 'movement_type',
        required: true,
        type: 'enum',
        enumValues: [
          'opening',
          'allocate',
          'partial_return',
          'full_return',
          'adjustment',
          'damage',
          'lost',
        ],
      },
      { name: 'quantity', required: true, type: 'integer' },
      { name: 'movement_date', required: false, type: 'date' },
      {
        name: 'condition',
        required: false,
        type: 'enum',
        enumValues: ['new', 'good', 'fair', 'poor'],
      },
      { name: 'location', required: false, type: 'text' },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '12 Quantity Allocations',
    columns: [
      { name: 'allocation_reference', required: true, type: 'text' },
      { name: 'employee_code', required: true, type: 'text' },
      { name: 'resource_code', required: true, type: 'text' },
      { name: 'quantity', required: true, type: 'integer' },
      { name: 'assigned_date', required: true, type: 'date' },
      { name: 'returned_quantity', required: false, type: 'integer' },
      { name: 'returned_date', required: false, type: 'date' },
      {
        name: 'return_condition',
        required: false,
        type: 'enum',
        enumValues: ['new', 'good', 'fair', 'poor'],
      },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '13 Employee Code Corrections',
    columns: [
      { name: 'existing_employee_code', required: true, type: 'text' },
      { name: 'corrected_employee_code', required: true, type: 'text' },
      { name: 'employee_name', required: false, type: 'text' },
      { name: 'verified_email', required: false, type: 'email' },
      { name: 'correction_reference', required: true, type: 'text' },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
  {
    name: '14 Data Issues',
    columns: [
      { name: 'issue_reference', required: true, type: 'text' },
      { name: 'source_sheet', required: true, type: 'text' },
      { name: 'source_row', required: false, type: 'integer' },
      { name: 'entity_type', required: true, type: 'text' },
      { name: 'issue', required: true, type: 'text' },
      { name: 'owner_decision', required: false, type: 'text' },
      { name: 'corrected_value', required: false, type: 'text' },
      { name: 'source_column_group', required: false, type: 'text' },
    ],
  },
  {
    name: '15 Employee Logins',
    columns: [
      { name: 'employee_code', required: true, type: 'text' },
      { name: 'email', required: false, type: 'email' },
      {
        name: 'employee_status',
        required: true,
        type: 'enum',
        enumValues: ['active', 'resigned', 'unknown'],
      },
      {
        name: 'login_action',
        required: true,
        type: 'enum',
        enumValues: ['create', 'link', 'disable', 'hold'],
      },
      { name: 'remarks', required: false, type: 'text' },
    ],
  },
];

export const SHEET_BY_NAME = new Map(SHEET_SCHEMAS.map((sheet) => [sheet.name, sheet]));
