# Database Setup

## Create a clean environment

1. Configure `DB_DATABASE`, `DB_HOST`, `DB_PORT`, `DB_USERNAME`, and `DB_PASSWORD`.
2. Create the database with `scripts/db/create-v2.sql`.
3. Run `npm run db:migrate`.
4. Run `npm run db:seed:essential`.
5. Run `npm run db:seed:reference` only after REFERENCE items are approved.
6. Create the first Super Admin with `cd apps/api && npx tsx scripts/db/create-super-admin.ts`.

## Seed scripts

- `db:seed:essential`: RBAC, modules, permissions, app settings, and essential vault configuration.
- `db:seed:reference`: explicitly approved master data only.
- `dev:seed:bulk`: bulk/load data, restricted to local allow-listed databases.
- `dev:seed:fixture`: deterministic test fixture data.
- `test:all-fixture`: fixture verification against `_test` databases only.

Every DEV-ONLY script requires `NODE_ENV != production`, a database ending in `_dev`, `_test`, or `_scratch`, `--confirm=<database>`, and a local host unless `DEV_SEED_ALLOW_REMOTE=true` is set separately.

## Forbidden operations

Never run DEV-ONLY seeders against `hardware_store`, `hardware_store_v2`, or a production environment. Never seed dev data from migrations, server startup, Docker entrypoints, postinstall, CI, or normal test setup.
