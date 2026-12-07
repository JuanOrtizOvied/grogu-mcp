import 'dotenv/config';
import { getGroguPool } from './groguPool.js';
import { purgeAllMontos } from './purgeMontos.js';
import type { QueryExecutor } from './pool.js';

/**
 * One-off migration runner: remove montos already stored in the grogu DB.
 * Run with `npm run purge:montos` (needs GROGU_DATABASE_URL). Atomic: all
 * changes commit together or roll back. Idempotent: safe to re-run.
 */
const pool = getGroguPool();

(async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const exec: QueryExecutor = (sql, params) => client.query(sql, params);
    const r = await purgeAllMontos(exec);
    await client.query('COMMIT');
    console.log(
      `montos purgados — portfolio_items: ${r.portfolioItems}, interactions: ${r.interactions}`,
    );
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('purge failed (rolled back):', e instanceof Error ? e.message : e);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
})();
