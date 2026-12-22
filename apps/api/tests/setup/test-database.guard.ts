import { beforeAll } from 'vitest';
import { assertTestDatabase } from '../../scripts/dev-data/dev-seeder-guard';

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.DB_DATABASE ??= 'hardware_store_test';
  assertTestDatabase();
});
