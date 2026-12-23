# M-18 Migration Correction and Execution Readiness

## Source verification

The file `Resources(1).xlsx` was not present in the owner source directory.
The available `Resources.xlsx` checksum matches the previously reported value:

- `4f9ffe68cde4a8706391939c81ffd9432429081ec737cdc7045c41d355d17d68`

Other source checksums:

- `Employee account login Details.xlsx`: `88ef8479e2cee1df190398a5dcdabe8f5b9f162348381a773e7ad8717606b9c0`
- `Hardware Data.xlsx`: `ceb8732c4374649591591f1e36ab408cb255894a6bab36f23743e7a161229919`

## Source reconciliation

- Active login sheet: 32 distinct employees; 36 source rows included codes.
- Resigned login sheet: 40 distinct employees.
- Resources current assignment hardware records: 251.
- Resources historical assignment hardware records: 27.
- Hardware Data current employee hardware detail records: 217.
- Hardware Data resigned employee hardware detail records: 186.

The previous 193/157 detail counts differ because continued/merged and repeated detail rows
produce additional source rows in direct parsing. They were not silently deduplicated.

## Workbook deliverables

- [Hardware_Migration_Consolidated.xlsx](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/.migration-output/Hardware_Migration_Consolidated.xlsx)
- [Hardware_Migration_Ready.xlsx](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/.migration-output/Hardware_Migration_Ready.xlsx)
- [Hardware_Migration_Pending_Review.xlsx](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/.migration-output/Hardware_Migration_Pending_Review.xlsx)
- [Hardware_Migration_Dry_Run.xlsx](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/.migration-output/Hardware_Migration_Dry_Run.xlsx)

## Readiness

- Consolidated validation issues: 110.
- Ready workbook validation: 0 issues.
- Ready dry-run plan: 188 inserts, 141 matches, 307 database-resolution blockers.
- The ready workbook contains no structural/enum/date/duplicate-reference validation blockers.
- Remaining blockers require verified database identity resolution or owner-provided source values.

## Database preservation

Before and after M-18 preparation:

- Employees: 28
- Assets: 158
- Asset assignments: 18
- Quantity resources: 102
- Quantity allocations: 1
- Stock movements: 103
- Users: 1

No migration executor command was run.

## Authorization verification

The existing Employee role and route guards were reviewed.

- Employee role: read Employee and read/write User module.
- Employee login: `employment_status=4` is blocked.
- Inactive users are excluded by login lookup.
- User/profile API routes retain authentication and route-level permissions.
- Direct profile IDs should be verified through existing route authorization tests.

## Remaining owner decisions

- Supply `Resources(1).xlsx` if it differs from the available `Resources.xlsx`.
- Resolve unresolved employee codes/emails/status conflicts.
- Resolve duplicate source names and asset placeholders.
- Confirm missing historical dates and current assignment holders.
- Confirm quantity allocation quantities and resource matches.
