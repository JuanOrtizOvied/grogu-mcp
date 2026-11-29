import 'dotenv/config';
import { describe, it, expect } from 'vitest';
import { consultarCanon } from './canonSearch.js';
import { canonExecutor, getCanonPool } from './canonPool.js';
import { embed } from '../embeddings/openai.js';

const hasEnv = !!process.env.WAN_KENOBI_DATABASE_URL && !!process.env.OPENAI_API_KEY;

(hasEnv ? describe : describe.skip)('canonSearch (live DB + OpenAI)', () => {
  it('returns a well-shaped result for a generic query', async () => {
    try {
      const r = await consultarCanon(canonExecutor, (t) => embed(t), { consulta: 'asset allocation', limite: 3 });
      expect(r.consulta).toBe('asset allocation');
      expect(Array.isArray(r.candidatos)).toBe(true);
      expect(r.candidatos.length).toBeLessThanOrEqual(3);
      for (const c of r.candidatos) {
        expect(typeof c.content).toBe('string');
        expect(typeof c.estado).toBe('string');
        expect(typeof c.score).toBe('number');
      }
      expect(typeof r.mensaje).toBe('string');
    } finally {
      await getCanonPool().end();
    }
  });
});
