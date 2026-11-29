const ENDPOINT = 'https://api.openai.com/v1/embeddings';
const MODEL = 'text-embedding-3-small';

export interface EmbedDeps {
  fetchFn?: typeof fetch;
  apiKey?: string;
}

/** Embed text with OpenAI text-embedding-3-small (1536 dims) via the REST API. */
export async function embed(text: string, deps: EmbedDeps = {}): Promise<number[]> {
  const apiKey = deps.apiKey ?? process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY no está configurada');
  const fetchFn = deps.fetchFn ?? fetch;

  const res = await fetchFn(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: MODEL, input: text }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`OpenAI embeddings falló (HTTP ${res.status}): ${detail}`);
  }
  const json: any = await res.json();
  const vector = json?.data?.[0]?.embedding;
  if (!Array.isArray(vector) || vector.length === 0) {
    throw new Error('Respuesta inesperada de OpenAI embeddings');
  }
  return vector as number[];
}
