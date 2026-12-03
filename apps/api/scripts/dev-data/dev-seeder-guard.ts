import 'dotenv/config';

export const isAllowListedDatabase = (database: string): boolean =>
  /_(dev|test|scratch)$/.test(database) &&
  database !== 'hardware_store' &&
  database !== 'hardware_store_v2';

export function assertDevSeederSafe(
  options: {
    nodeEnv?: string;
    database?: string;
    host?: string;
    argv?: string[];
    allowRemote?: boolean;
  } = {},
): void {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
  const database = options.database ?? process.env.DB_DATABASE;
  const host = options.host ?? process.env.DB_HOST;
  const argv = options.argv ?? process.argv;
  const allowRemote = options.allowRemote ?? process.env.DEV_SEED_ALLOW_REMOTE === 'true';

  if (!database) throw new Error('DEV seed refused: DB_DATABASE is required.');
  console.log(`DEV seed target: database=${database} host=${host || '<unset>'}`);
  if (nodeEnv === 'production') {
    throw new Error('DEV seed refused: NODE_ENV=production is forbidden.');
  }
  if (database === 'hardware_store' || database === 'hardware_store_v2') {
    throw new Error(`DEV seed refused: protected database "${database}".`);
  }
  if (!isAllowListedDatabase(database)) {
    throw new Error(
      `DEV seed refused: database "${database}" is not in the allow list (*_dev, *_test, *_scratch).`,
    );
  }
  const confirm =
    argv.find((value) => value.startsWith('--confirm='))?.split('=')[1] ??
    process.env.DEV_SEED_CONFIRM?.split('=')[1];
  if (confirm !== database) {
    throw new Error(`DEV seed refused: pass --confirm=${database}.`);
  }
  if (!['localhost', '127.0.0.1', '::1'].includes(host ?? '') && !allowRemote) {
    throw new Error('DEV seed refused: remote database host requires DEV_SEED_ALLOW_REMOTE=true.');
  }
}

export function assertTestDatabase(database = process.env.DB_DATABASE): void {
  if (!database) throw new Error('Test database guard refused: DB_DATABASE is required.');
  if (database === 'hardware_store' || database === 'hardware_store_v2') {
    throw new Error(`Test database guard refused: protected database "${database}".`);
  }
  if (!database.endsWith('_test')) {
    throw new Error(`Test database guard refused: "${database}" must end in _test.`);
  }
}
