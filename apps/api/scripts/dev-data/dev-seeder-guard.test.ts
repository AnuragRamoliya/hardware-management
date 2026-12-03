import { describe, expect, it } from 'vitest';
import { assertDevSeederSafe, assertTestDatabase, isAllowListedDatabase } from './dev-seeder-guard';

describe('dev seeder guard', () => {
  it('allows a confirmed scratch database on localhost', () => {
    expect(() =>
      assertDevSeederSafe({
        nodeEnv: 'development',
        database: 'hardware_store_scratch',
        host: 'localhost',
        argv: ['node', 'seed', '--confirm=hardware_store_scratch'],
      }),
    ).not.toThrow();
  });

  it.each([
    ['production', 'hardware_store_scratch', 'localhost', ['--confirm=hardware_store_scratch']],
    ['development', 'hardware_store_v2', 'localhost', ['--confirm=hardware_store_v2']],
    ['development', 'hardware_store', 'localhost', ['--confirm=hardware_store']],
    ['development', 'hardware_store_scratch', 'localhost', []],
    ['development', 'hardware_store_scratch', 'localhost', ['--confirm=wrong']],
    [
      'development',
      'hardware_store_scratch',
      'db.example.com',
      ['--confirm=hardware_store_scratch'],
    ],
  ])('refuses unsafe combination %s/%s', (nodeEnv, database, host, argv) => {
    expect(() =>
      assertDevSeederSafe({
        nodeEnv: String(nodeEnv),
        database: String(database),
        host: String(host),
        argv: ['node', 'seed', ...argv],
      }),
    ).toThrow();
  });

  it('recognizes only allow-listed database suffixes', () => {
    expect(isAllowListedDatabase('company_dev')).toBe(true);
    expect(isAllowListedDatabase('company_test')).toBe(true);
    expect(isAllowListedDatabase('company_scratch')).toBe(true);
    expect(isAllowListedDatabase('hardware_store_v2')).toBe(false);
  });
});

describe('test database guard', () => {
  it('allows *_test databases', () => {
    expect(() => assertTestDatabase('hardware_store_test')).not.toThrow();
  });

  it.each(['hardware_store', 'hardware_store_v2', 'hardware_store_dev', 'itam_db'])(
    'refuses %s',
    (database) => {
      expect(() => assertTestDatabase(database)).toThrow();
    },
  );
});
