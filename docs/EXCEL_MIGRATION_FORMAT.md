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

Contains `schema_version` and migration guidance. The current schema is `1.1`; version `1.0`
workbooks remain supported.

### 02 Employees

Required: `employee_code`, `first_name`, `last_name`.

Optional: `email`, `phone`, `department`, `designation`, `location`, `manager_employee_code`,
`joining_date`, `employment_status`, `exit_date`, `remarks`.

Employment status values: `active`, `notice`, `resigned`, `exited`.
For legacy historical records, email may be blank. A missing email must not prevent preserving
an employee or historical assignment; it does prevent login provisioning. Accept only verified
company employee codes (for this migration, `DTL-EMP-XXXX` or `DTL-INT-XXX`). Never generate a
replacement employee code or merge people based only on similar names.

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
Do not infer a condition or availability status when the source does not establish one. Hold the
asset and dependent assignment records for review rather than defaulting them to `good` or
`available`.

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

Optional: `movement_date`, `condition`, `location`, `remarks`.

Movement values: `opening`, `allocate`, `partial_return`, `full_return`, `adjustment`,
`damage`, `lost`.

Condition values are `new`, `good`, `fair`, or `poor`; provide a verified condition for
returns. Quantities must be positive integers. Opening movements add verified starting stock;
allocations, damage, loss, and returns update available/assigned/damaged/lost balances and
must not overdraw them.

### 12 Quantity Allocations

Required: `allocation_reference`, `employee_code`, `resource_code`, `quantity`,
`assigned_date`.

Optional: `returned_quantity`, `returned_date`, `return_condition`, `remarks`.

Allocated quantities must be positive integers. Returned quantities cannot exceed allocated
quantity. A nonzero return requires a verified return date and condition; returned quantity
reduces assigned stock and increases available or damaged stock according to that condition.

### 13 Employee Code Corrections

Required: `existing_employee_code`, `corrected_employee_code`,
`correction_reference`.

Optional: `employee_name`, `verified_email`, `remarks`.

The existing code must resolve uniquely. The corrected code cannot belong to another
employee. Corrections preserve employee primary IDs and user relationships.

### 14 Data Issues

Required: `issue_reference`, `source_sheet`, `entity_type`, `issue`.

Optional: `source_row`, `owner_decision`, `corrected_value`, `source_column_group`.

Use this sheet to preserve unresolved records for owner review. Any unresolved issue blocks
execution of that record and its dependent operations; do not make a workbook appear ready by
dropping blocked source records. Keep the source sheet, row, and hardware column group where
available. For two-group assignment sheets, `source_column_group` is the group number from the
source row (1 or 2); the assignment reference and remarks also retain the source group.
Generated Pending Review workbooks may include an `Owner Decisions` summary grouped by employee,
asset, or quantity-resource identity; it supplements rather than replaces the detailed issue rows.

### 15 Employee Logins

Required: `employee_code`, `email`, `employee_status`, `login_action`.

Optional: `remarks`.

Employee status values: `active`, `resigned`, `unknown`.

Login action values: `create`, `link`, `disable`, `hold`.

No password column is supported. Account creation uses secure random setup credentials
and no activation email is sent by migration. Resigned employees must use `disable`. Do not
copy password or other credential values from source workbooks. Hold unresolved employee identity,
official email, or employment status rather than provisioning an account.

## CLI

```bash
npm run migration:excel:template -- --output=PATH
npm run migration:excel:example -- --output=PATH
npm run migration:excel:current -- --output=PATH
npm run migration:excel:validate -- --file=PATH
npm run migration:excel:dry-run -- --file=PATH --output=PATH
npm run migration:excel:split-review -- --file=PATH --ready=PATH --pending=PATH
npm run migration:excel:execute -- --file=PATH
npm run migration:excel:execute -- --file=PATH --rollback-only=true
npm run migration:excel:reconcile -- --file=PATH
```

`execute` and database-based modes require the effective database to be
`hardware_store_v2`. `execute` creates a transactional migration batch and can create, link, or
disable user accounts according to the `15 Employee Logins` sheet. This does not send activation
emails. New accounts receive a random password hash; the existing forgot-password, OTP verification,
and reset-password routes provide the password setup path. The `--rollback-only=true` option runs
the executor within a transaction and rolls the transaction back after successful verification; it
does not commit migration records. Do not execute a committing migration until structural
validation and the database dry run report zero blockers for the approved Ready workbook, required
backup and integrity checks are complete, and the owner has explicitly approved both the workbook
and the backup scope. Do not release provisioned employee accounts until authentication and
authorization have been verified.

Quantity allocations are not evidence of opening stock. Add opening movements only from verified
inventory counts; do not infer stock dates, quantities, returns, or balances from employee
assignment records. Historical returned assignments require verified assignment and return dates.

## Synthetic example

The example workbook uses only synthetic identifiers and data. It must never be used
as an approved source of company employee or asset records.
