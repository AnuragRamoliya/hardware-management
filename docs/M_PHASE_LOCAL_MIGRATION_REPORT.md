# Phase M local migration report

Date: December 23, 2026

Branch: `feature/phase-m-local-resource-migration`

## Backup

A pre-migration backup was created outside Git at the session migration directory with SHA-256:
`605d09ba0266c12b2e13833362a4e89f1427571f4c15443db658a081a490bbef`.

## Source verification

- Resources workbook: 18 expected sheets reviewed; `Laptop Password` was excluded.
- Resources workbook SHA-256:
  `980c573eb85d6b60518514aa250db4715a3f2dfed01e2b88f07205c5d23ca37c`
- Employee source: `Employee.xlsx`.
- Employee source SHA-256:
  `09abf4e5787757e24caf37e737a024ab8f54c507e5dd030ba1923b1e8ac60307`
- No password values were read or persisted.

## Applied migration

- Target database: `hardware_store_v2`
- Migration applied: `20261222120000-add-migration-provenance-and-quantity`
- Migration batches completed: 4 successful execution batches
- Employees imported or matched: 28
- Individual assets imported or matched: 158
- Quantity resource definitions: 102
- Quantity opening stock movements: 102
- Asset assignments imported: 0
- Historical assignments imported: 0
- Duplicate asset tags: 0
- Orphan assignments: 0

## Tracking model

The existing `assets` and `asset_assignments` tables were reused for identifiable individual
hardware. A minimum quantity-resource structure was added for explicit quantity-based workbook
rows: resource definitions, opening stock movements, allocations, and append-only movement history.

## Unresolved

The migration dry run identified unresolved employee and asset identity records. Current and
historical assignments were not invented or imported when employee code/name and physical asset
matching could not be verified. Quantity allocations remain review items until allocated quantities
and employee relationships are confirmed.

## Safety

- Resources workbook and employee source remain untracked/outsider repository.
- Review output is stored under `.migration-output/`.
- No credentials were imported.
- Super Admin access was preserved.
- Migration writes used transactions and idempotent source-key checks.

## M-12A employee-code and assignment reconciliation

- Nineteen existing employee records were corrected in place from `HR-EMP-*` values to
  verified `DTL-EMP-*` or `DTL-INT-*` company codes.
- Employee primary IDs and user relationships were preserved.
- Nine employees remain unresolved because no verified company code could be established.
- Sixteen current assignments and two historical assignments were imported.
- One quantity allocation was imported because it contained an explicit quantity of 2.
- The remaining quantity allocation records were excluded because allocated quantities were not
  verified.
- Final duplicate checks found zero duplicate employee codes, zero duplicate asset tags, zero
  orphan employee relationships, and zero orphan asset relationships.
