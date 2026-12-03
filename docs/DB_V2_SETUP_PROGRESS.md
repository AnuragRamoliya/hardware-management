# Database V2 Setup Progress

## Status

- Branch: `chore/db-v2-setup`
- Task: create `hardware_store_v2`, isolate dev/test data, and verify a clean production-like database.
- Step 0 inventory: complete.
- Step 1 seeder lockdown: implementation complete; guard tests passed.
- Step 2 V2 creation: migrations and essential seeds complete; Super Admin created; full state report obtained.
- Step 3 lockdown proof: V2, production, old database, and missing-confirm refusals verified; scratch bulk/clean proof obtained.
- Step 4 employee import: not implemented.
- Step 3 lockdown proof: not started.
- Step 4 employee import: not started.

## Read-only environment inventory

- API database variable: `DB_DATABASE`
- API database host variable: `DB_HOST`
- API database port variable: `DB_PORT`
- API database user variable: `DB_USERNAME`
- API database password variable: `DB_PASSWORD`
- Test database is currently named `itam_db_test` in CI, but no `DB_NAME_TEST` variable is defined.
- Local `DB_DATABASE` currently points to `hardware_store_v2`.
- Local `DB_HOST` is `localhost`; `DB_PORT` is set.
- Local API database password is configured separately; no value is recorded in this file.
- Local `NODE_ENV` is `development`.
- Database availability: `hardware_store` has 37 tables; `hardware_store_v2` exists and currently has 0 tables.
- Charset/collation:
  - `hardware_store`: `utf8mb4` / `utf8mb4_general_ci`
  - `hardware_store_v2`: `utf8mb4` / `utf8mb4_general_ci`

## Step 0 findings

### `hardware_store` references

- `apps/api/.env`: `DB_DATABASE=hardware_store_v2` (value confirmed without exposing secrets).
- `apps/api/Config/database.cjs`: uses `DB_DATABASE` for the Sequelize CLI development config.
- `apps/api/Config/database.ts`: uses `DB_DATABASE` for the runtime Sequelize config.
- `.github/workflows/ci.yml`: uses `itam_db_test`, not `hardware_store`.
- `docker-compose.yml`: defaults to `itam_db`, not `hardware_store`.
- `docker-compose.dev.yml`: defaults to `itam_db`, not `hardware_store`.
- No direct `hardware_store` references were found in the database config or compose files.
- Current scripts are unsafe: root `db:seed` and API `seed` run every seeder under `Database/Seeders`.

### Current seed-all path

Sequelize sorts files by filename. The current default path is:

1. `20261117091000-seed-rbac.js`
2. `20261117092000-seed-super-admin.js`
3. `20261117092500-seed-departments-designations.js`
4. `20261117092600-seed-asset-categories.js`
5. `20261117110000-seed-bulk-employees.js`
6. `20261117130000-seed-bulk-assets.js`
7. `20261118151000-seed-vault.js`
8. `20261118152000-seed-bulk-credentials.js`
9. `20261119151000-seed-offboarding.js`
10. `20261119152000-seed-bulk-offboarding.js`

The exact on-disk list is maintained in `docs/DB_SEEDER_INVENTORY.md`.

### Implicit DEV-ONLY reachability before isolation

| Path                                             | DEV-ONLY reachable                                                                      |
| ------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `npm run db:seed` / API `npm run seed`           | Yes: executes all Seeders                                                               |
| `npm run db:seed:bulk` / API `npm run seed:bulk` | Yes                                                                                     |
| `npm run seed:requests-bulk`                     | Yes                                                                                     |
| `npm run seed:reports-bulk`                      | Yes                                                                                     |
| `npm run seed:test-fixture`                      | Yes                                                                                     |
| `npm run test:all-fixture`                       | Yes                                                                                     |
| `npm run perf:benchmark`                         | Yes                                                                                     |
| Server startup or migrations                     | No direct dev seeder call found; default seed is separate                               |
| Docker entrypoints                               | No seeder call found                                                                    |
| Vitest setup                                     | Fixture writes are present in API integration tests, but no central seed hook was found |
| CI                                               | Uses `itam_db_test` in API tests; Playwright fixtures require fixture setup             |

## Open approval items

The following REFERENCE items are OFF by default until approved:

- Departments in `20261117092500-seed-departments-designations.js`
- Designations in `20261117092500-seed-departments-designations.js`
- Asset categories in `20261117092600-seed-asset-categories.js`
- Offboarding checklist templates in `20261119151000-seed-offboarding.js`

ESSENTIAL setup can proceed without approval: RBAC roles/modules/permissions and app-setting/credential-type essentials. No REFERENCE seeder will run unless explicitly approved or selected.
