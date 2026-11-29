import type { QueryExecutor } from './pool.js';

export interface CanonCandidate {
  content: string;
  estado: string;
  conflicto_flag: boolean;
  score: number;
  dominio: unknown;
  contraargumento: unknown;
  contradice: unknown;
  aplicabilidad_peru: unknown;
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

const SQL = `SELECT content, estado, conflicto_flag, ficha_metadata,
       (1 - (embedding <=> $1::vector))::float8 AS score
FROM public.canon_chunks
WHERE embedding IS NOT NULL
  AND ($2::text IS NULL OR estado = $2)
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
  const { rows } = await exec(SQL, [literal, opts.estado ?? null, limite]);

  const candidatos: CanonCandidate[] = rows.map((r) => {
    const meta = r.ficha_metadata && typeof r.ficha_metadata === 'object' ? r.ficha_metadata : {};
    return {
      content: r.content,
      estado: r.estado,
      conflicto_flag: r.conflicto_flag,
      score: Number(r.score),
      dominio: meta.dominio ?? null,
      contraargumento: meta.contraargumento ?? null,
      contradice: meta.contradice ?? null,
      aplicabilidad_peru: meta.aplicabilidad_peru ?? null,
    };
  });

  const mensaje =
    `Se encontraron ${candidatos.length} fichas del canon para "${consulta}". ` +
    `Respetá el "estado" de cada ficha: CONSENSO es una visión compartida; TESIS_SABBI es una tesis propia de Sabbi, NO consenso; ` +
    `ABIERTA es un tema sin cerrar. ` +
    `Cuando exista "contraargumento" o "conflicto_flag" = true, señalalo explícitamente al usuario.`;

  return { consulta, candidatos, mensaje };
}
