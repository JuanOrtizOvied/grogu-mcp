import { TAXONOMY, isValidLeafId } from './taxonomy.js';
import type { LeafClassifier } from './lookThrough.js';

const ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const DEFAULT_MODEL = 'gpt-4o-mini';

export interface LlmClassifierDeps {
  fetchFn?: typeof fetch;
  apiKey?: string;
  model?: string;
}

/** The allowed leaf ids with human context, listed once for the prompt. */
const ALLOWED = TAXONOMY.map(
  (l) => `${l.id} = ${l.categoria} > ${l.rubro} > ${l.sub}`,
).join('\n');

const SYSTEM = [
  'Clasificás un holding de inversión (o una sub-clase de activo) en EXACTAMENTE una hoja',
  '(leaf) de la taxonomía SABBI del template de Excel. SIEMPRE elegí la hoja más cercana por',
  'la naturaleza económica del activo, aunque el calce no sea perfecto: no hay categoría',
  '"otros" ni "no clasificado". Guía para calzar el subyacente real:',
  '- Fondo de pensiones / AFP / fondo mixto balanceado → su clase pública dominante',
  '  (renta variable o renta fija de mercados públicos según su perfil).',
  '- Cuenta bancaria, efectivo, depósito a plazo, money market → Cash.',
  '- Compensación diferida, plan de retención, cuenta por cobrar futura → la renta fija',
  '  o el efectivo más parecido por plazo y certeza del flujo.',
  '- Nota estructurada → la clase de su subyacente (p. ej. índice de acciones → renta variable).',
  'Respondé SOLO con el id de la hoja de la lista permitida. Devolvé NONE ÚNICAMENTE si el',
  'texto está vacío o no describe un activo/holding financiero. Sin explicación.',
  '',
  'Hojas permitidas (id = Categoría > Rubro > Subcategoría):',
  ALLOWED,
].join('\n');

/** Pull a valid leaf id out of the model's reply, or null. */
function extractLeaf(content: unknown): string | null {
  if (typeof content !== 'string') return null;
  const cleaned = content.trim().replace(/^["'`]+|["'`.]+$/g, '').trim();
  if (isValidLeafId(cleaned)) return cleaned;
  // Lenient fallback: scan tokens for the first valid leaf id.
  for (const tok of cleaned.split(/[^a-z0-9-]+/i)) {
    if (isValidLeafId(tok)) return tok;
  }
  return null;
}

/**
 * Build an LLM-backed {@link LeafClassifier} used ONLY as a fallback when the
 * deterministic crosswalk cannot map an underlying slug (or a position has no
 * breakdown). Degrades to null on any missing key / API / parse error, so the
 * caller leaves the share unresolved rather than mapping it to a wrong row.
 * Results are cached in-process by input to avoid re-classifying the same slug.
 */
export function makeLlmLeafClassifier(deps: LlmClassifierDeps = {}): LeafClassifier {
  const apiKey = deps.apiKey ?? process.env.OPENAI_API_KEY ?? '';
  const fetchFn = deps.fetchFn ?? fetch;
  const model = deps.model ?? DEFAULT_MODEL;
  const cache = new Map<string, string | null>();

  return async ({ slug, nombre, clase }) => {
    if (!apiKey) return null;
    const key = `${slug ?? ''}|${nombre}|${clase ?? ''}`;
    if (cache.has(key)) return cache.get(key) ?? null;

    const user = [
      slug ? `slug underlying: ${slug}` : null,
      `producto: ${nombre}`,
      clase ? `clase informada: ${clase}` : null,
      '¿Qué hoja (id) es la más cercana? Respondé solo el id.',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const res = await fetchFn(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: user },
          ],
        }),
      });
      if (!res.ok) {
        cache.set(key, null);
        return null;
      }
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const leaf = extractLeaf(json?.choices?.[0]?.message?.content);
      cache.set(key, leaf);
      return leaf;
    } catch (e) {
      console.error('leafClassifier error (ignored):', e instanceof Error ? e.message : e);
      cache.set(key, null);
      return null;
    }
  };
}
