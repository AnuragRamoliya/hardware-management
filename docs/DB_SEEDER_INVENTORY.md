# Database Seeder and Data-loading Inventory

This inventory is read-only and describes the implementation as found before isolation. No database writes were performed during this inventory.

## Seeders under `apps/api/Database/Seeders`

| File                                              | Data created                                                                            | Classification                                                                                               | Current reachability               |
| ------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `20261117091000-seed-rbac.js`                     | Super Admin, Hardware Manager, HR, Employee roles; module rows; role/module permissions | ESSENTIAL                                                                                                    | Default `db:seed:all`              |
| `20261117092000-seed-super-admin.js`              | One Super Admin user from `SUPER_ADMIN_EMAIL`/`SUPER_ADMIN_PASSWORD`                    | ESSENTIAL setup seed; runtime credentials must be new                                                        | Default `db:seed:all`              |
| `20261117092500-seed-departments-designations.js` | Master departments and designations                                                     | REFERENCE                                                                                                    | Default `db:seed:all`              |
| `20261117092600-seed-asset-categories.js`         | Master asset categories                                                                 | REFERENCE                                                                                                    | Default `db:seed:all`              |
| `20261117110000-seed-bulk-employees.js`           | 100,000 load-test employee rows with `LOADTEST-%` codes; `NODE_ENV=development` only    | DEV-ONLY                                                                                                     | Default `db:seed:all`, `seed:bulk` |
| `20261117130000-seed-bulk-assets.js`              | 100,000 load-test assets with `LOADTEST-%` serial numbers; `NODE_ENV=development` only  | DEV-ONLY                                                                                                     | Default `db:seed:all`, `seed:bulk` |
| `20261118151000-seed-vault.js`                    | Vault modules, credential types, app settings, checklist-related vault configuration    | ESSENTIAL (credential types are production reference and need separate approval only for master-data policy) | Default `db:seed:all`              |
| `20261118152000-seed-bulk-credentials.js`         | Load-test credentials labeled `LOADTEST-%`; `NODE_ENV=development` only                 | DEV-ONLY                                                                                                     | Default `db:seed:all`, `seed:bulk` |
| `20261119151000-seed-offboarding.js`              | Offboarding modules/settings/checklist templates                                        | REFERENCE                                                                                                    | Default `db:seed:all`              |
| `20261119152000-seed-bulk-offboarding.js`         | Bulk offboarding cases/tasks with fixture-style values                                  | DEV-ONLY                                                                                                     | Default `db:seed:all`, `seed:bulk` |

## Scripts under `apps/api/scripts`

| File/script                                | Data created                                                                                                                            | Classification                | Current reachability    |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ----------------------- |
| `seed_requests_bulk.ts`                    | 20,000 synthetic requests with `REQ-BULK-*`; marker in `app_settings`                                                                   | DEV-ONLY                      | `seed:requests-bulk`    |
| `seed_reports_bulk.ts`                     | 1,500+ software, 3,000+ maintenance records, 100,000+ audit/activity logs                                                               | DEV-ONLY                      | `seed:reports-bulk`     |
| `seed_test_fixture.ts`                     | Deterministic users/employees/assets/requests/offboarding/vendor/credential fixture records using fixture/local or FIX/TAG/REQ prefixes | DEV-ONLY                      | `seed:test-fixture`     |
| `test_all_fixture.ts`                      | Writes no fixture data itself; runs golden fixture verification against existing fixture data                                           | DEV-ONLY test runner          | `test:all-fixture`      |
| `perf_benchmark_reports.ts`                | No seeding; reads benchmark data and writes `docs/PHASE_6_PERF.md`                                                                      | DEV-ONLY benchmark            | `perf:benchmark`        |
| `smoke_phase4.ts`                          | Smoke benchmark checks; may read/write test data depending on called services                                                           | DEV-ONLY/smoke                | No package script found |
| `smoke_phase5_r.ts`                        | Smoke/API validation with test/nonexistent values                                                                                       | DEV-ONLY/smoke                | No package script found |
| `smoke_phase6.ts`                          | Smoke fixture users from `@fixture.local`                                                                                               | DEV-ONLY/smoke                | No package script found |
| `audit-verify.ts`                          | No data seeding; verifies audit hash chain                                                                                              | ESSENTIAL operational utility | `audit:verify`          |
| `audit_routes.ts`                          | Route audit utility; no fixture load                                                                                                    | ESSENTIAL operational utility | No package script found |
| `vault-generate-key.ts`, `vault-rotate.ts` | Secret management only                                                                                                                  | ESSENTIAL operational utility | Package scripts         |
| `gen-module.mjs`                           | Generates source code                                                                                                                   | Build/development utility     | `gen:module`            |

## Package scripts

| Script                           | DEV-ONLY implications                                                       |
| -------------------------------- | --------------------------------------------------------------------------- |
| `db:seed` / API `seed`           | Implicitly runs every current seeder, including bulk/fixture-style seeders  |
| `db:seed:bulk` / API `seed:bulk` | Runs employee, asset, credential, and offboarding bulk seeders              |
| `seed:requests-bulk`             | Runs 20,000 synthetic requests                                              |
| `seed:reports-bulk`              | Runs bulk reports data                                                      |
| `seed:test-fixture`              | Runs fixture dataset                                                        |
| `perf:benchmark`                 | Runs reports benchmark                                                      |
| `test:all-fixture`               | Executes fixture verification                                               |
| `test` / CI test jobs            | Integration tests use fixture accounts; database selection must be isolated |
| `migrate`, Docker startup        | No seeder call found in the current files                                   |

## `.sequelizerc`

The default `seeders-path` is `apps/api/Database/Seeders`, so every file there is eligible for `sequelize-cli db:seed:all`. This currently mixes essential, reference, and DEV-ONLY seeders.

## Database-write tests and scripts

| Surface                        | Database                                     | Potential V2 touch                                                                                 |
| ------------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| API Vitest suites              | Uses runtime `DB_DATABASE`/CI `itam_db_test` | Could touch V2 only if a developer runs tests with `DB_DATABASE=hardware_store_v2`; guard required |
| Golden tests                   | Uses runtime API database                    | Same risk; must be `_test` only                                                                    |
| `test:all-fixture`             | Uses runtime database                        | Same risk; must be `_test` only                                                                    |
| Playwright setup/spec fixtures | Uses fixture accounts/API runtime database   | Must run only against `_test`                                                                      |
| Fixture unlock helpers         | Runtime API database                         | Must refuse non-test databases                                                                     |
| Audit/hash-chain tests         | Runtime API database                         | Must use `_test`                                                                                   |

## REFERENCE exact values pending approval

No approval was available in this session. The exact source values remain OFF and are kept in:

- Departments and designations: `20261117092500-seed-departments-designations.js`
- Asset categories: `20261117092600-seed-asset-categories.js`
- Offboarding checklist templates: `20261119151000-seed-offboarding.js`
- Credential types: `20261118151000-seed-vault.js`

Approval is required before adding these reference sets to `db:seed:reference`.
