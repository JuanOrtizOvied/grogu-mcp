import type { QueryExecutor } from './pool.js';
import { CASA_PRODUCTO, FICHAS_CASA, publicarFicha } from '../domain/canonCasa.js';

export interface CanonCandidate {
  content: string;
  estado: string;
  conflicto_flag: boolean;
  score: number;
  dominio: unknown;
  contraargumento: unknown;
  contradice: unknown;
  aplicabilidad_peru: unknown;
  /** Conflict-of-interest notice; absent when the ficha has none. */
  aviso?: string;
}

export interface CanonSearchResult {
  consulta: string;
  candidatos: CanonCandidate[];
  mensaje: string;
}

export interface CanonOpts {
  consulta: string;
  limite?: number;
  estado?: string;
}

export type Embedder = (text: string) => Promise<number[]>;

// The filter runs on the PUBLISHED status (see domain/canonCasa.ts), not the stored one.
const SQL = `SELECT content, estado, conflicto_flag, ficha_metadata,
       (1 - (embedding <=> $1::vector))::float8 AS score
FROM public.canon_chunks
WHERE embedding IS NOT NULL
  AND ($2::text IS NULL
       OR $2 = CASE WHEN ficha_metadata->>'id' = ANY($4::text[]) THEN '${CASA_PRODUCTO}' ELSE estado END)
ORDER BY embedding <=> $1::vector
LIMIT $3`;

/** Semantic (cosine) search over the investment canon, keeping each chunk's epistemic status. */
export async function consultarCanon(
  exec: QueryExecutor,
  embed: Embedder,
  opts: CanonOpts,
): Promise<CanonSearchResult> {
  const consulta = opts.consulta.trim();
  if (!consulta) throw new Error('consulta es obligatoria');
  const limite = opts.limite ?? 5;
  if (!(limite >= 1)) throw new Error('limite debe ser >= 1');

  const vector = await embed(consulta);
  const literal = '[' + vector.join(',') + ']';
  const { rows } = await exec(SQL, [literal, opts.estado ?? null, limite, [...FICHAS_CASA]]);

  const candidatos: CanonCandidate[] = rows.map((r) => {
    const meta = r.ficha_metadata && typeof r.ficha_metadata === 'object' ? r.ficha_metadata : {};
    return {
      ...publicarFicha({
        id: typeof meta.id === 'string' ? meta.id : null,
        content: r.content,
        estado: r.estado,
        conflicto_flag: r.conflicto_flag,
        contraargumento: meta.contraargumento ?? null,
        aplicabilidad_peru: meta.aplicabilidad_peru ?? null,
      }),
      score: Number(r.score),
      dominio: meta.dominio ?? null,
      contradice: meta.contradice ?? null,
    };
  });

  const mensaje =
    `Se encontraron ${candidatos.length} fichas del canon para "${consulta}". ` +
    `Respeta el "estado" de cada ficha: CONSENSO es una visión compartida; TESIS_SABBI es una tesis propia de Sabbi, NO consenso; ` +
    `ABIERTA es un tema sin cerrar; CASA_PRODUCTO habla de productos de la propia casa: no la uses para recomendar. ` +
    `Cuando exista "contraargumento", señálalo. Cuando exista "aviso" (conflicto de interés), díselo siempre a la persona junto con la ficha.`;

  return { consulta, candidatos, mensaje };
}
