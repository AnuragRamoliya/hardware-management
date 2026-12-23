# Standard Excel migration format

Schema version: `1.1`

Version `1.0` workbooks remain valid; the `15 Employee Logins` sheet is an
optional extension in `1.1`.

The migration workbook is validated and parsed dynamically. ChatGPT and external conversion
tools must use the exact sheet names and column names in this document.

## Common rules

- Use ISO dates: `YYYY-MM-DD`.
- Leave optional values blank; blank values do not overwrite existing nonblank database values.
- Do not include passwords or credential fields.
- Do not include internal database primary IDs.
- Ignore completely blank rows.
- Employee codes and asset tags are verified business identifiers, not generated values.
- Placeholder asset tags such as `NO`, `N/A`, `NA`, `-`, `Unknown`, and blank values are invalid.
- Stable references prevent duplicate imports across reruns and renamed files.

## Sheets

### 01 Instructions

Contains `schema_version` and migration guidance. The parser requires version `1.0`.

### 02 Employees

Required: `employee_code`, `first_name`, `last_name`, `email`.

Optional: `phone`, `department`, `designation`, `location`, `manager_employee_code`,
`joining_date`, `employment_status`, `exit_date`, `remarks`.

Employment status values: `active`, `notice`, `resigned`, `exited`.

### 03 Departments

Required: `department_name`.
Optional: `department_code`, `remarks`.

### 04 Designations

Required: `designation_name`.
Optional: `designation_code`, `remarks`.

### 05 Locations

Required: `location_name`.
Optional: `location_code`, `address`, `remarks`.

### 06 Asset Categories

Required: `category_name`.
Optional: `category_code`, `remarks`.

### 07 Assets

Required: `asset_tag`.

Optional: `asset_name`, `category`, `brand`, `model`, `serial_number`, `location`,
`purchase_date`, `warranty_expiry`, `condition`, `asset_status`, `parent_asset_tag`,
`specifications`, `remarks`.

Asset conditions: `new`, `good`, `fair`, `poor`.

Asset statuses: `available`, `assigned`, `pending_return`, `in_repair`, `retired`, `lost`.

### 08 Asset Aliases

Required: `asset_tag`, `legacy_asset_tag`.

Optional: `remarks`.

An alias must resolve to exactly one canonical asset.

### 09 Asset Assignments

Required: `assignment_reference`, `employee_code`, `asset_tag`.

Optional: `assigned_date`, `returned_date`, `assignment_status`, `assigned_condition`,
`returned_condition`, `return_asset_status`, `remarks`.

Assignment status values: `active`, `returned`.

Return asset status values: `available`, `in_repair`, `retired`, `lost`.

Active assignments require `assigned_date`. Returned assignments require verified
`assigned_date` and `returned_date`. Do not use the migration date as a historical date.

### 10 Quantity Resources

Required: `resource_code`, `resource_name`.

Optional: `category`, `location`, `unit`, `brand`, `model`, `condition`, `remarks`.

Resource codes are stable identifiers. One resource definition must not represent
additional physical stock merely because it has employee allocations.

### 11 Quantity Stock Movements

Required: `movement_reference`, `resource_code`, `movement_type`, `quantity`.

Optional: `movement_date`, `location`, `remarks`.

Movement values: `opening`, `allocate`, `partial_return`, `full_return`, `adjustment`,
`damage`, `lost`.

Quantities must be non-negative integers. Allocation operations must prevent negative
stock and over-allocation.

### 12 Quantity Allocations

Required: `allocation_reference`, `employee_code`, `resource_code`, `quantity`,
`assigned_date`.

Optional: `returned_quantity`, `returned_date`, `remarks`.

Allocated quantities must be positive integers. Returned quantities cannot exceed
allocated quantity.

### 13 Employee Code Corrections

Required: `existing_employee_code`, `corrected_employee_code`,
`correction_reference`.

Optional: `employee_name`, `verified_email`, `remarks`.

The existing code must resolve uniquely. The corrected code cannot belong to another
employee. Corrections preserve employee primary IDs and user relationships.

### 14 Data Issues

Required: `issue_reference`, `source_sheet`, `entity_type`, `issue`.

Optional: `source_row`, `owner_decision`, `corrected_value`.

Use this sheet to preserve unresolved records for owner review.

### 15 Employee Logins

Required: `employee_code`, `email`, `employee_status`, `login_action`.

Optional: `remarks`.

Employee status values: `active`, `resigned`, `unknown`.

Login action values: `create`, `link`, `disable`, `hold`.

No password column is supported. Account creation uses secure random setup credentials
and no activation email is sent by migration. Resigned employees must use `disable`.

## CLI

```bash
npm run migration:excel:template -- --output=PATH
npm run migration:excel:example -- --output=PATH
npm run migration:excel:current -- --output=PATH
npm run migration:excel:validate -- --file=PATH
npm run migration:excel:dry-run -- --file=PATH --output=PATH
npm run migration:excel:execute -- --file=PATH
npm run migration:excel:reconcile -- --file=PATH
```

`execute` and database-based modes require the effective database to be
`hardware_store_v2`. `execute` creates a transactional migration batch and
does not create login accounts or notifications unless separately implemented
and authorized.

## Synthetic example

The example workbook uses only synthetic identifiers and data. It must never be used
as an approved source of company employee or asset records.
