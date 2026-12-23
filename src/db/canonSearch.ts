import type { QueryExecutor } from './pool.js';
import { CASA_PRODUCTO, FICHAS_CASA, publicarFicha } from '../domain/canonCasa.js';
import { conEstado } from '../domain/canonEstado.js';
import { esPreguntaDeAsesoria, NOTA_ASESORIA, NOTA_SIN_FICHAS, SCORE_MINIMO } from '../domain/canonConsulta.js';

export interface CanonCandidate {
  /** Opens with the status in plain words (see domain/canonEstado.ts). */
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
  /** Guidance for the model. */
  mensaje: string;
  /** Why there are no fichas; absent when there are. */
  motivo?: 'asesoria' | 'sin_fichas';
  /** What to tell the person when there are no fichas. */
  nota?: string;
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

function sinFichas(consulta: string, motivo: 'asesoria' | 'sin_fichas', nota: string, guia: string): CanonSearchResult {
  return { consulta, candidatos: [], motivo, nota, mensaje: `Dile esto a la persona: "${nota}" ${guia}` };
}

/**
 * Semantic (cosine) search over the investment canon, keeping each chunk's epistemic status.
 * Questions asking for advice get a fixed note, and fichas below the score floor are dropped.
 */
export async function consultarCanon(
  exec: QueryExecutor,
  embed: Embedder,
  opts: CanonOpts,
): Promise<CanonSearchResult> {
  const consulta = opts.consulta.trim();
  if (!consulta) throw new Error('consulta es obligatoria');
  const limite = opts.limite ?? 5;
  if (!(limite >= 1)) throw new Error('limite debe ser >= 1');

  if (esPreguntaDeAsesoria(consulta)) {
    return sinFichas(
      consulta,
      'asesoria',
      NOTA_ASESORIA,
      'No respondas a la pregunta con una recomendación ni la reformules para obtener fichas. Si le interesa un concepto, consulta el canon por ese concepto.',
    );
  }

  const vector = await embed(consulta);
  const literal = '[' + vector.join(',') + ']';
  const { rows } = await exec(SQL, [literal, opts.estado ?? null, limite, [...FICHAS_CASA]]);

  const candidatos: CanonCandidate[] = rows.filter((r) => Number(r.score) >= SCORE_MINIMO).map((r) => {
    const meta = r.ficha_metadata && typeof r.ficha_metadata === 'object' ? r.ficha_metadata : {};
    const id = typeof meta.id === 'string' ? meta.id : null;
    const ficha = publicarFicha({
      id,
      content: r.content,
      estado: r.estado,
      conflicto_flag: r.conflicto_flag,
      contraargumento: meta.contraargumento ?? null,
      aplicabilidad_peru: meta.aplicabilidad_peru ?? null,
    });
    return {
      ...ficha,
      content: conEstado(id, ficha.estado, ficha.content),
      score: Number(r.score),
      dominio: meta.dominio ?? null,
      contradice: meta.contradice ?? null,
    };
  });

  if (candidatos.length === 0) {
    return sinFichas(
      consulta,
      'sin_fichas',
      opts.estado ? `El canon de Sabbi no tiene fichas con estado ${opts.estado} sobre este tema.` : NOTA_SIN_FICHAS,
      'No presentes como posición de Sabbi algo que no salga del canon.',
    );
  }

  const mensaje =
    `Se encontraron ${candidatos.length} fichas del canon para "${consulta}". ` +
    `Respeta el "estado" de cada ficha: CONSENSO es una visión compartida; TESIS_SABBI es una tesis propia de Sabbi, NO consenso; ` +
    `ABIERTA es un tema sin cerrar; CASA_PRODUCTO habla de productos de la propia casa: no la uses para recomendar. ` +
    `El texto de cada ficha ya empieza con su estado: consérvalo cuando la cites o la resumas. ` +
    `Cuando exista "contraargumento", señálalo. Cuando exista "aviso" (conflicto de interés), díselo siempre a la persona junto con la ficha.`;

  return { consulta, candidatos, mensaje };
}
