import 'dotenv/config';
import { getGroguPool } from './groguPool.js';
import { poolExecutor, type QueryExecutor } from './pool.js';
import { updateItemMetadata } from './portfolios.js';
import { computeClasificacionUpdates, type ItemMeta } from '../domain/clasificacionBackfill.js';
import { composeLeafClassifier, makeLlmLeafClassifier } from '../domain/leafClassifier.js';
import { getLeafByName, CROSSWALK } from './classifyProduct.js';

/**
 * One-off backfill: populate `metadata.clasificacionTemplate` (+ `sinClasificar`) on
 * existing portfolio_items that predate the save-time persistence. Additive and
 * idempotent: items already persisted AND resolved are skipped (unless --force);
 * persisted-but-unresolved items are retried. Shares computeClasificacionUpdates with the
 * per-investor admin button, so both apply the exact same rule.
 *
 *   npx tsx src/db/backfill-clasificacion.ts            # DRY-RUN (writes nothing)
 *   npx tsx src/db/backfill-clasificacion.ts --apply    # apply the updates
 *   npx tsx src/db/backfill-clasificacion.ts --apply --force  # re-classify everything
 *
 * Reads the boba catalog (DATABASE_URL) for getLeafByName and OPENAI_API_KEY for the
 * LLM fallback. Never touches montos (there are none stored).
 */
const apply = process.argv.includes('--apply');
const force = process.argv.includes('--force');
const pool = getGroguPool();
const groguExec: QueryExecutor = (sql, params) => pool.query(sql, params);
const classify = composeLeafClassifier((n) => getLeafByName(poolExecutor, n), makeLlmLeafClassifier({}));

async function main() {
  const { rows: ports } = await pool.query(`SELECT id, user_id FROM portfolios WHERE name = 'default' ORDER BY id`);
  let candidatos = 0;
  let updated = 0;
  let sinResolver = 0;
  let printed = 0;

  for (const port of ports as Array<{ id: string; user_id: string }>) {
    const { rows } = await pool.query(
      `SELECT id, metadata FROM portfolio_items WHERE portfolio_id = $1 ORDER BY id`,
      [port.id],
    );
    const items: ItemMeta[] = (rows as Array<{ id: string; metadata: Record<string, unknown> | null }>).map((r) => ({
      id: String(r.id),
      metadata: r.metadata,
    }));

    let result;
    try {
      result = await computeClasificacionUpdates(items, classify, CROSSWALK, { force });
    } catch (e) {
      console.error(`portfolio ${port.id}: classify failed (skipped):`, e instanceof Error ? e.message : e);
      continue;
    }
    candidatos += result.stats.candidatos;
    sinResolver += result.stats.sinResolver;

    for (const u of result.updates) {
      if (apply) {
        await updateItemMetadata(groguExec, u.id, u.metadata);
        updated++;
      } else if (printed < 40) {
        printed++;
        const leaves = (u.metadata.clasificacionTemplate as Array<{ categoria: string; sub: string; portion: number }>)
          .map((l) => `${l.categoria}/${l.sub} ${(l.portion * 100).toFixed(0)}%`)
          .join(' · ');
        console.log(`  [${port.user_id.slice(0, 8)}] ${String(u.metadata.n).slice(0, 34).padEnd(34)} -> ${leaves || 'SIN CLASIF'}`);
      }
    }
  }

  console.log(
    `\n${apply ? 'APPLIED' : 'DRY-RUN (nada escrito)'} | portafolios=${ports.length} candidatos=${candidatos} sin_resolver=${sinResolver} actualizados=${updated}`,
  );
}

main()
  .then(() => pool.end())
  .catch((e) => {
    console.error(e);
    return pool.end();
  });
