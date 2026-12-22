# M-03R cleanup record

Date: December 22, 2026  
Branch: `fix/asset-return-status-contract`  
Starting revision: `103be460ae04fc57d7bfcc6dd184933ee12d5541`

## Owner decision

The local application will continue using its existing environment configuration. The actual
employee and asset migration target is `hardware_store_v2`. No migration was performed in M-03R.

## Removed temporary infrastructure

The following fixture-only Phase-M schemas were explicitly verified and removed:

- `hardware_store_m03a_baseline_test`
- `hardware_store_m03a_current_test`
- `hardware_store_m03a_baseline2_test`
- `hardware_store_m03a_current2_test`
- `hardware_store_m03a_clean_test`
- `hardware_store_m03a_baseline_clean_test`
- `hardware_store_m03b_20261222_test`
- `hardware_store_m03c_20261222_test`
- `hardware_store_m03final_20261222_test`

Each schema had 36 tables and contained the four deterministic `@fixture.local` users. No backup was
required because these were confirmed test-only schemas without migration or owner data.

The detached `.m03a-worktrees/baseline` and `.m03a-worktrees/current` worktrees were removed after
review. Their valid fixture changes were already present on the active branch. Their only unique
change was temporary HTTP test-error instrumentation. Worktree environment and dependency symlinks
were removed with the worktrees; the primary `apps/api/.env` was not changed.

The Phase-M CI migration/fixture-seeding block was reverted. CI returned to its pre-M-03A ephemeral
`itam_db_test` configuration. The API test script continues to respect an explicitly supplied
`DB_DATABASE`; the unsafe hardcoded override was not restored.

No matching M-03A files remained in `/tmp` at cleanup time.

## Final verification

- API TypeScript check passed.
- Frontend TypeScript check passed.
- Frontend lint passed.
- The focused frontend asset return status contract test passed: 9 tests.
- API lint initially found one unused M-03 test import; that import was removed and API lint was rerun.
- `hardware_store_v2` was verified read-only as the effective target; MariaDB reported
  `10.4.32-MariaDB` and one active Super Admin was present.
- A read-only inventory of `hardware_store_v2` found 36 tables and 1 user; employee, asset, and
  assignment business counts were 0. This clean target state was preserved.
- The existing local API health endpoint returned HTTP 200.
- No database-writing test was run against `hardware_store_v2` or any replacement database.

## Preserved

- `hardware_store_v2`, `hardware_store_test`, `hardware_store`, all other application schemas, and
  all system schemas.
- The committed M-03 named asset-return status contract and regression tests.
- M-03A dynamic user, employee, vendor, category, and location fixture resolution.
- The rolling request `needed_by_date` fixture correction and offboarding reference-seed CI history.
- Existing development seeder/test database guards.
- Super Admin records and access configuration.
- `Resources.xlsx`, environment files, database backups, and migration source data.

## Deferred and not run

The eight unrelated backend failures remain deferred. Database-writing API tests were not run because
M-03R forbids fixture writes to `hardware_store_v2` and authorizes no replacement database. Employee
and asset imports, M-04 work, quantity inventory, and deployment were not started.
