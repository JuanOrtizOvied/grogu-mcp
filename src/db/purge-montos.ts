import 'dotenv/config';
import { getGroguPool } from './groguPool.js';
import { purgeAllMontos, soloContar } from './purgeMontos.js';
import type { QueryExecutor } from './pool.js';

/**
 * Remove montos already stored in the grogu DB (needs GROGU_DATABASE_URL).
 * Dry run by default: `npm run purge:montos` only prints how many rows hold an
 * amount. `npm run purge:montos -- --apply` cleans them. Atomic: all changes
 * commit together or roll back. Idempotent: safe to re-run.
 */
const apply = process.argv.includes('--apply');
const pool = getGroguPool();

(async () => {
  const client = await pool.connect();
  try {
    await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
    const directo: QueryExecutor = (sql, params) => client.query(sql, params);
    const r = await purgeAllMontos(apply ? directo : soloContar(directo));
    await client.query('COMMIT');
    console.log(
      `${apply ? 'montos purgados' : 'filas con montos (dry-run, no se cambió nada)'} — ` +
        `portfolio_items: ${r.portfolioItems}, nombres o custodios: ${r.portfolioLabels}, portfolio_versions: ${r.portfolioVersions}, interactions: ${r.interactions}`,
    );
    if (!apply) console.log('Usa --apply para limpiarlas.');
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('purge failed (rolled back):', e instanceof Error ? e.message : e);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
})();
