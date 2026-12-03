import { beforeAll } from 'vitest';
import { assertTestDatabase } from '../../scripts/dev-data/dev-seeder-guard';

beforeAll(() => {
  assertTestDatabase();
});
