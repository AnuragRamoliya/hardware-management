'use strict';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

function parseConfirm(argv) {
  const match = argv.find((value) => value.startsWith('--confirm='));
  if (match) return match.slice('--confirm='.length);
  const envMatch = process.env.DEV_SEED_CONFIRM;
  return envMatch ? envMatch.slice('--confirm='.length) : '';
}

function isAllowListedDatabase(database) {
  return (
    /_(dev|test|scratch)$/.test(database) &&
    database !== 'hardware_store' &&
    database !== 'hardware_store_v2'
  );
}

function assertDevSeederSafe({
  nodeEnv = process.env.NODE_ENV,
  database = process.env.DB_DATABASE,
  host = process.env.DB_HOST,
  argv = process.argv,
  allowRemote = process.env.DEV_SEED_ALLOW_REMOTE === 'true',
} = {}) {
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
  if (parseConfirm(argv) !== database) {
    throw new Error(`DEV seed refused: pass --confirm=${database}.`);
  }
  if (!LOCAL_HOSTS.has(String(host)) && !allowRemote) {
    throw new Error('DEV seed refused: remote database host requires DEV_SEED_ALLOW_REMOTE=true.');
  }
}

function assertTestDatabase(database = process.env.DB_DATABASE) {
  if (!database) throw new Error('Test database guard refused: DB_DATABASE is required.');
  if (database === 'hardware_store' || database === 'hardware_store_v2') {
    throw new Error(`Test database guard refused: protected database "${database}".`);
  }
  if (!database.endsWith('_test')) {
    throw new Error(`Test database guard refused: "${database}" must end in _test.`);
  }
}

async function markSeed(queryInterface, key, value) {
  await queryInterface.sequelize.query(
    'INSERT INTO app_settings (`key`, `value`, `description`, `status`, `createdAt`, `updatedAt`) ' +
      "VALUES (?, ?, 'DEV seed marker', 1, NOW(), NOW()) " +
      'ON DUPLICATE KEY UPDATE `value` = VALUES(`value`), `status` = 1, `updatedAt` = NOW()',
    { replacements: [key, value] },
  );
}

async function hasSeedMarker(queryInterface, key) {
  const [rows] = await queryInterface.sequelize.query(
    'SELECT id FROM app_settings WHERE `key` = ? AND status = 1 LIMIT 1',
    { replacements: [key] },
  );
  return rows.length > 0;
}

async function clearSeedMarker(queryInterface, key) {
  await queryInterface.sequelize.query('DELETE FROM app_settings WHERE `key` = ?', {
    replacements: [key],
  });
}

module.exports = {
  parseConfirm,
  isAllowListedDatabase,
  assertDevSeederSafe,
  assertTestDatabase,
  markSeed,
  hasSeedMarker,
  clearSeedMarker,
};
