import 'dotenv/config';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import bcrypt from 'bcrypt';
import mysql from 'mysql2/promise';

async function main() {
  const database = process.env.DB_DATABASE;
  if (database !== 'hardware_store_v2') {
    throw new Error(
      `Super Admin script refused: DB_DATABASE must be hardware_store_v2, got "${database ?? '<unset>'}".`,
    );
  }

  let email = process.env.SUPER_ADMIN_EMAIL?.trim();
  let password = process.env.SUPER_ADMIN_PASSWORD;
  if (!email) {
    const rl = readline.createInterface({ input, output });
    email = (await rl.question('Super Admin email: ')).trim();
    password = await rl.question('Super Admin password: ', { signal: undefined });
    rl.close();
  }
  if (!email || !email.includes('@')) throw new Error('SUPER_ADMIN_EMAIL must be a valid email.');
  if (!password || password.length < 12) {
    throw new Error('A strong Super Admin password of at least 12 characters is required.');
  }

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD || '',
  });
  await connection.query('USE `hardware_store_v2`');
  const [existing] = await connection.query(
    "SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE r.type='super_admin' LIMIT 2",
  );
  const force = process.argv.includes('--force');
  if (Array.isArray(existing) && existing.length > 0 && !force) {
    await connection.end();
    throw new Error('A Super Admin already exists; pass --force only to replace it.');
  }
  const [[role]] = (await connection.query(
    "SELECT id FROM roles WHERE type='super_admin' AND status=1 LIMIT 1",
  )) as unknown as [[{ id: number }], unknown];
  if (!role) {
    await connection.end();
    throw new Error('Super Admin role not found; run db:seed:essential first.');
  }
  const hash = await bcrypt.hash(password, 12);
  await connection.execute(
    "INSERT INTO users (role_id, first_name, last_name, email, password, status, createdAt, updatedAt) VALUES (?, 'Super', 'Admin', ?, ?, 1, NOW(), NOW()) ON DUPLICATE KEY UPDATE role_id=VALUES(role_id), first_name=VALUES(first_name), last_name=VALUES(last_name), password=VALUES(password), status=1",
    [role.id, email, hash],
  );
  await connection.end();
  console.log('Super Admin created or updated on hardware_store_v2.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Super Admin creation failed.');
  process.exit(1);
});
