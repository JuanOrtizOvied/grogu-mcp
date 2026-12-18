import 'dotenv/config';
import { getGroguPool } from './groguPool.js';
import { poolExecutor } from './pool.js';
import { classifyPositionsToTemplate } from '../domain/lookThrough.js';
import { composeLeafClassifier, makeLlmLeafClassifier } from '../domain/leafClassifier.js';
import { getLeafByName, CROSSWALK } from './classifyProduct.js';
import type { Posicion } from '../domain/portfolio.js';

/**
 * One-off backfill: populate `metadata.clasificacionTemplate` (+ `sinClasificar`) on
 * existing portfolio_items that predate the save-time persistence. Additive and
 * idempotent: items already carrying a classification are skipped (unless --force).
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
const classify = composeLeafClassifier((n) => getLeafByName(poolExecutor, n), makeLlmLeafClassifier({}));

function toPosicion(m: Record<string, unknown>): Posicion {
  return {
    n: String(m.n),
    a: Number(m.peso) || 0,
    c: String(m.c ?? ''),
    g: String(m.g ?? ''),
    liq: (m.liq as Posicion['liq']) ?? 'Media',
    sub: (m.sub as string | null) ?? null,
    underlying: m.underlying,
    asset_class: m.asset_class,
  };
}

async function main() {
  const { rows: ports } = await pool.query(`SELECT id, user_id FROM portfolios ORDER BY id`);
  let scanned = 0;
  let toUpdate = 0;
  let updated = 0;
  let skipped = 0;
  let printed = 0;

  for (const port of ports as Array<{ id: string; user_id: string }>) {
    const { rows: items } = await pool.query(
      `SELECT id, metadata FROM portfolio_items WHERE portfolio_id = $1 ORDER BY id`,
      [port.id],
    );
    const rows = items as Array<{ id: string; metadata: Record<string, unknown> | null }>;

    const positions: Posicion[] = [];
    const itemIdx: number[] = [];
    rows.forEach((it, i) => {
      const m = it.metadata;
      if (m && typeof m === 'object' && typeof m.n === 'string') {
        positions.push(toPosicion(m));
        itemIdx.push(i);
      }
    });
    if (positions.length === 0) continue;

    let cls;
    try {
      cls = await classifyPositionsToTemplate(positions, classify, CROSSWALK);
    } catch (e) {
      console.error(`portfolio ${port.id}: classify failed (skipped):`, e instanceof Error ? e.message : e);
      continue;
    }

    for (let k = 0; k < cls.length; k++) {
      const it = rows[itemIdx[k]];
      const m = (it.metadata ?? {}) as Record<string, unknown>;
      scanned++;
      if (!force && Array.isArray(m.clasificacionTemplate)) {
        skipped++;
        continue;
      }
      toUpdate++;
      const newMeta = { ...m, clasificacionTemplate: cls[k].leaves, sinClasificar: cls[k].unresolved };
      if (apply) {
        await pool.query(`UPDATE portfolio_items SET metadata = $1 WHERE id = $2`, [
          JSON.stringify(newMeta),
          it.id,
        ]);
        updated++;
      } else if (printed < 40) {
        printed++;
        const leaves = cls[k].leaves.map((l) => `${l.categoria}/${l.sub} ${(l.portion * 100).toFixed(0)}%`).join(' · ');
        console.log(`  [${port.user_id.slice(0, 8)}] ${String(m.n).slice(0, 34).padEnd(34)} -> ${leaves || 'SIN CLASIF'}`);
      }
    }
  }

  console.log(
    `\n${apply ? 'APPLIED' : 'DRY-RUN (nada escrito)'} | portafolios=${ports.length} items=${scanned} a_actualizar=${toUpdate} ya_tenían=${skipped} actualizados=${updated}`,
  );
}

main()
  .then(() => pool.end())
  .catch((e) => {
    console.error(e);
    return pool.end();
  });
