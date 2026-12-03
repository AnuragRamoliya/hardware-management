import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { assertDevSeederSafe } from './dev-seeder-guard';

assertDevSeederSafe();
const confirmArg = process.argv.find((value) => value.startsWith('--confirm='));
if (!confirmArg) throw new Error('DEV seed cleanup refused: --confirm=<database> is required.');

const result = spawnSync(
  'npx',
  ['sequelize-cli', 'db:seed:undo:all', '--seeders-path', 'Database/DevSeeders'],
  {
    cwd: process.cwd(),
    env: { ...process.env, DEV_SEED_CONFIRM: confirmArg },
    stdio: 'inherit',
  },
);
if (result.error) throw result.error;
process.exit(result.status ?? 1);
