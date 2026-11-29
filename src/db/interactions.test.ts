import { describe, it, expect, vi } from 'vitest';
import { sanitizeArgs, logInteraction } from './interactions.js';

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
