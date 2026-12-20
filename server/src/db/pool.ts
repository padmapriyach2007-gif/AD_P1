import pg from 'pg';
import { env, hasDatabaseUrl } from '../config/env.js';

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool | null {
  if (!hasDatabaseUrl()) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: env.databaseUrl,
      ssl: env.databaseSsl ? { rejectUnauthorized: false } : undefined,
      max: 12,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 6000,
    });
    pool.on('error', (err) => {
      console.error('[postgres] unexpected pool error:', err.message);
    });
  }
  return pool;
}

export async function checkDatabaseHealth(): Promise<{
  configured: boolean;
  connected: boolean;
  error?: string;
}> {
  if (!hasDatabaseUrl()) {
    return { configured: false, connected: false };
  }
  try {
    const db = getPool();
    if (!db) return { configured: false, connected: false };
    await db.query('SELECT 1');
    return { configured: true, connected: true };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : 'Database connection failed',
    };
  }
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<pg.QueryResult<T>> {
  const db = getPool();
  if (!db) {
    const error = new Error(
      'PostgreSQL database is not configured. Set DATABASE_URL in server/.env and run npm run db:migrate.',
    );
    (error as Error & { statusCode?: number }).statusCode = 503;
    throw error;
  }
  return db.query<T>(text, params);
}
