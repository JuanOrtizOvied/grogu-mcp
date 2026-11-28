import 'dotenv/config';
import { describe, it, expect } from 'vitest';
import { buscarProducto } from './catalogSearch.js';
import { poolExecutor, getPool } from './pool.js';

const hasDb = !!process.env.DATABASE_URL;

(hasDb ? describe : describe.skip)('catalogSearch (live DB)', () => {
  it('returns a well-shaped result for a generic query', async () => {
    try {
      const r = await buscarProducto(poolExecutor, { consulta: 'fondo', limite: 3 });
      expect(typeof r.encontrado).toBe('boolean');
      expect(r.umbral).toBe(0.95);
      expect(Array.isArray(r.candidatos)).toBe(true);
      expect(r.candidatos.length).toBeLessThanOrEqual(3);
      for (const c of r.candidatos) {
        expect(typeof c.name).toBe('string');
        expect(c.score).toBeGreaterThanOrEqual(0);
        expect(c.score).toBeLessThanOrEqual(1);
      }
      expect(typeof r.mensaje).toBe('string');
    } finally {
      await getPool().end();
    }
  });
});
