import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool } from './pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.resolve(__dirname, '../../db/schema.sql');

async function migrate() {
  const pool = getPool();
  if (!pool) {
    console.error('DATABASE_URL is not set. Add it to server/.env before running migrations.');
    process.exit(1);
  }
  const sql = fs.readFileSync(schemaPath, 'utf8');
  await pool.query(sql);
  console.log('BloodLink AI PostgreSQL schema migrated successfully.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
