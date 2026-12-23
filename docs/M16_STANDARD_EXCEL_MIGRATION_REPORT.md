# M-16 Standard Excel Migration Framework

Date: December 23, 2026

Branch: `feature/m16-standard-excel-migration`

## Existing migration architecture reviewed

The previous resource migration under `apps/api/scripts/migration/resources/` used legacy
source workbooks and hardcoded source-specific identity assumptions. M-16 adds a reusable
schema-driven importer under `apps/api/scripts/migration/excel/`.

## Hardcoded business data removed

Hardcoded source-specific employee names and codes were removed from the reusable framework.
Legacy migration scripts no longer contain absolute owner-home paths or hardcoded company
employee-code mappings. The standard importer contains no company employee names, asset tags,
asset aliases, quantities, assignment dates or source-row corrections.

## Existing functionality reused

- Existing `employees`, `assets`, `asset_assignments`, `migration_batches`,
  `migration_records`, legacy alias and quantity inventory tables.
- Existing asset and employee validation concepts.
- Existing migration batch and provenance tables.
- Existing Sequelize transactions and ExcelJS dependency.

## Schema

- Version: `1.0`
- Employee, master, asset, alias, assignment, quantity resource, movement, allocation,
  employee correction and data issue sheets.

## Generated deliverables

- [Hardware_Migration_Template.xlsx](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/.migration-output/Hardware_Migration_Template.xlsx)
- [Hardware_Migration_Example.xlsx](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/.migration-output/Hardware_Migration_Example.xlsx)
- [Hardware_Migration_Current.xlsx](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/.migration-output/Hardware_Migration_Current.xlsx)
- [Migration_Dry_Run.xlsx](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/.migration-output/Migration_Dry_Run.xlsx)
- [EXCEL_MIGRATION_FORMAT.md](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/docs/EXCEL_MIGRATION_FORMAT.md)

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

## Verification

- Template validation: passed, 0 issues.
- Synthetic example validation: passed, 0 issues.
- Synthetic framework tests: 5 passed.
- Current workbook validation: 1 blocked placeholder asset tag.
- Current read-only dry run: generated.
- Current read-only reconciliation:
  - 28 employees
  - 158 assets
  - 18 assignments
- API typecheck: passed.
- API lint: passed.
- API build: passed.
- Database writes: none for M-16.
- The `execute` command was not run against company data.
