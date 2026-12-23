# M-17 Actual Data Consolidation and Login Provisioning Report

Date: December 23, 2026

Branch: `feature/m17-actual-data-consolidation`

## Sources

- `hardware sheets/Resources.xlsx`
- `hardware sheets/Employee account login Details.xlsx`
- `hardware sheets/Hardware Data.xlsx`

The source workbooks remain outside Git.

## Secure handling

- Laptop Password and external credential sheets were not used as credential sources.
- No password or credential values were copied into consolidated workbooks or source code.
- Generated workbooks are stored in the gitignored `.migration-output/` directory.

## Deliverables

- [Hardware_Migration_Consolidated.xlsx](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/.migration-output/Hardware_Migration_Consolidated.xlsx)
- [Hardware_Migration_Pending_Review.xlsx](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/.migration-output/Hardware_Migration_Pending_Review.xlsx)
- [Hardware_Migration_Dry_Run.xlsx](/home/itl-lp-lenovo-13/DTL%20Projects/DTL/hardware-management/.migration-output/Hardware_Migration_Dry_Run.xlsx)

## Consolidated record counts

- Employee rows: 91
- Asset rows: 100
- Assignment rows: 264
- Quantity resource rows: 127
- Data issue rows: 178

## Validation

- Schema version: `1.1`
- Workbook validation issues: 110
- Dry-run plan: 264 inserts, 144 matches, 307 blocked
- Missing codes/emails and duplicate identities remain owner-review items.

## Employee login provisioning

- The workbook includes `15 Employee Logins`.
- Supported actions: `create`, `link`, `disable`, `hold`.
- Active employee accounts use the existing Employee role.
- Creation uses a secure random initial password hash.
- No activation email or shared default password is sent.
- Resigned employees are planned for disablement, not deletion.
- Ambiguous codes, statuses or emails are held for review.

## Database impact

Before and after M-17 preparation:

- Employees: 28
- Assets: 158
- Asset assignments: 18
- Quantity resources: 102
- Quantity allocations: 1
- Stock movements: 103

No actual company-data migration was executed.

## Blocking owner decisions

- Resolve missing employee codes and official emails.
- Approve active employee login rows.
- Confirm resigned employee identities and accounts to disable.
- Resolve duplicate employee code identities.
- Resolve placeholder or missing asset tags.
- Confirm assignment dates and employee/asset relationships.
- Confirm quantity allocations and stock balances.

## Actual execution command

After owner approval:

```bash
npm run migration:excel:execute -- --file="/path/to/approved/Hardware_Migration_Consolidated.xlsx"
```
