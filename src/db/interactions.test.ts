import { describe, it, expect, vi } from 'vitest';
import { sanitizeArgs, logInteraction, listInteractionsByUser } from './interactions.js';

describe('sanitizeArgs', () => {
  it('redacts secret-looking keys at top level and one nested level', () => {
    const out = sanitizeArgs({
      consulta: 'x',
      Password: 'p',
      api_key: 'k',
      nested: { token: 't', ok: 1, deeper: { secret: 's' } },
    });
    expect(out).toEqual({
      consulta: 'x',
      Password: '[redacted]',
      api_key: '[redacted]',
      nested: { token: '[redacted]', ok: 1, deeper: { secret: 's' } },
    });
  });

  it('does not mutate the input', () => {
    const input = { token: 't' };
    sanitizeArgs(input);
    expect(input.token).toBe('t');
  });

  it('returns non-objects unchanged', () => {
    expect(sanitizeArgs('s')).toBe('s');
    expect(sanitizeArgs(null)).toBeNull();
    expect(sanitizeArgs([1, 2])).toEqual([1, 2]);
  });

  it('strips confidential amounts (a, monto) from every position in a `posiciones` array', () => {
    const out = sanitizeArgs({
      titulo: 'Mi portafolio',
      posiciones: [
        { n: 'NVIDIA', c: 'Renta variable', a: 600, g: 'EEUU', liq: 'Baja' },
        { n: 'Bono', c: 'Renta fija', monto: 400, a: 400, g: 'Perú', liq: 'Media' },
      ],
    });
    expect(out).toEqual({
      titulo: 'Mi portafolio',
      posiciones: [
        { n: 'NVIDIA', c: 'Renta variable', g: 'EEUU', liq: 'Baja' },
        { n: 'Bono', c: 'Renta fija', g: 'Perú', liq: 'Media' },
      ],
    });
  });

  it('redacts amounts written in a position description', () => {
    const out = sanitizeArgs({ posiciones: [{ n: 'Fondo 50000', cod: 'BD-00006', d: 'Monto invertido USD 125,000.40' }] });
    expect(out).toEqual({ posiciones: [{ n: 'Fondo 50000', cod: 'BD-00006', d: 'Monto invertido [monto]' }] });
  });

  it('does not mutate the input positions', () => {
    const input = { posiciones: [{ n: 'X', a: 10 }] };
    sanitizeArgs(input);
    expect(input.posiciones[0].a).toBe(10);
  });
});

describe('sanitizeArgs: free-text amounts', () => {
  it('redacts amounts in conversation and manifesto text, at any depth', () => {
    const out = sanitizeArgs({
      respuesta: 'perdí 200 mil dólares',
      siguiente_pregunta: '¿Y los 200 mil dólares?',
      temas: [{ tema: 'riesgo', estado: 'parcial', resumen: 'perdió 200 mil dólares', falta: 'si repuso 50k' }],
      secciones: { me_formo: 'Perdí 200 mil dólares.', principios: 'Tope de 8%.' },
    });
    expect(out).toEqual({
      respuesta: 'perdí [monto]',
      siguiente_pregunta: '¿Y los [monto]?',
      temas: [{ tema: 'riesgo', estado: 'parcial', resumen: 'perdió [monto]', falta: 'si repuso [monto]' }],
      secciones: { me_formo: 'Perdí [monto].', principios: 'Tope de 8%.' },
    });
  });

  it('leaves unrelated text untouched', () => {
    expect(sanitizeArgs({ consulta: 'Fondo 500000' })).toEqual({ consulta: 'Fondo 500000' });
  });
});

describe('logInteraction', () => {
  it('inserts sanitized JSON with the right params', async () => {
    const exec = vi.fn().mockResolvedValue({ rows: [] });
    await logInteraction(exec, { userId: 'u-1', tool: 'buscar_producto', args: { q: 'a', authorization: 'Bearer z' } });
    expect(exec.mock.calls[0][0]).toContain('INSERT INTO interactions');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'buscar_producto', '{"q":"a","authorization":"[redacted]"}']);
  });

  it('accepts null userId and missing args', async () => {
    const exec = vi.fn().mockResolvedValue({ rows: [] });
    await logInteraction(exec, { userId: null, tool: 't' });
    expect(exec.mock.calls[0][1]).toEqual([null, 't', 'null']);
  });

  it('throws on empty tool', async () => {
    await expect(logInteraction(vi.fn(), { userId: null, tool: ' ' })).rejects.toThrow('tool es obligatorio');
  });
});

describe('listInteractionsByUser', () => {
  it('returns the user rows newest-first with a bounded limit', async () => {
    const calls: unknown[][] = [];
    const exec = async (sql: string, params: unknown[]) => {
      calls.push([sql, params]);
      return {
        rows: [
          { id: 2, tool: 'consultar_canon', args: { q: 'x' }, created_at: '2026-03-02' },
          { id: 1, tool: 'buscar_producto', args: { nombre: 'AAPL' }, created_at: '2026-03-01' },
        ],
      };
    };
    const out = await listInteractionsByUser(exec, 'u1', 50);
    expect(calls[0][0]).toMatch(/ORDER BY created_at DESC LIMIT/i);
    expect(calls[0][1]).toEqual(['u1', 50]);
    expect(out[0]).toMatchObject({ id: '2', tool: 'consultar_canon' });
    expect(out).toHaveLength(2);
  });

  it('requires a userId', async () => {
    const exec = async () => ({ rows: [] });
    await expect(listInteractionsByUser(exec, '')).rejects.toThrow();
  });
});

describe('sanitizeArgs: other free text of a portfolio', () => {
  it('redacts amounts in the title and in position labels', () => {
    expect(sanitizeArgs({ titulo: 'Mi plata US$ 2,000,000', posiciones: [{ n: 'Fondo con USD 500000', cod: '350000' }] })).toEqual({
      titulo: 'Mi plata [monto]',
      posiciones: [{ n: 'Fondo con [monto]', cod: '350000' }],
    });
  });
});
