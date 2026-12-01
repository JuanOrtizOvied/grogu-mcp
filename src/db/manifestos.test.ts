import { describe, it, expect, vi } from 'vitest';
import { saveManifesto, getManifesto } from './manifestos.js';

const queueExec = (...responses: unknown[][]) => {
  const fn = vi.fn();
  for (const rows of responses) fn.mockResolvedValueOnce({ rows });
  return fn;
};

describe('saveManifesto', () => {
  it('upserts with expected params and returns id + version', async () => {
    const exec = queueExec([{ id: 'm1', version: 1 }]);
    const r = await saveManifesto(exec, 'u-1', {
      titulo: ' Mi Tesis ',
      contenido: 'Largo plazo',
      metadata: { k: 1 },
    });
    expect(r).toEqual({ manifestoId: 'm1', version: 1 });
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0][0]).toContain('INSERT INTO manifestos');
    expect(exec.mock.calls[0][0]).toContain('ON CONFLICT (user_id, name) DO UPDATE');
    expect(exec.mock.calls[0][0]).toContain('version = manifestos.version + 1');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default', 'Mi Tesis', 'Largo plazo', '{"k":1}']);
  });

  it('defaults the title and null metadata when omitted', async () => {
    const exec = queueExec([{ id: 'm1', version: 1 }]);
    await saveManifesto(exec, 'u-1', { contenido: 'x' });
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default', 'Mi Filosofía de Inversión', 'x', null]);
  });

  it('uses a custom name and maps the bumped version', async () => {
    const exec = queueExec([{ id: 'm1', version: 2 }]);
    const r = await saveManifesto(exec, 'u-1', { contenido: 'x' }, 'alt');
    expect(r).toEqual({ manifestoId: 'm1', version: 2 });
    expect(exec.mock.calls[0][1][1]).toBe('alt');
  });

  it('throws on empty userId', async () => {
    await expect(saveManifesto(queueExec(), ' ', { contenido: 'x' })).rejects.toThrow('userId es obligatorio');
  });

  it('throws on empty contenido', async () => {
    await expect(saveManifesto(queueExec(), 'u-1', { contenido: '  ' })).rejects.toThrow('contenido es obligatorio');
  });
});

describe('getManifesto', () => {
  it('returns null when there are no rows', async () => {
    const exec = queueExec([]);
    expect(await getManifesto(exec, 'u-1')).toBeNull();
    expect(exec.mock.calls[0][0]).toContain('FROM manifestos');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default']);
  });

  it('maps a row to the manifesto shape', async () => {
    const exec = queueExec([{ titulo: 'T', contenido: 'C', version: 3, updated_at: '2026-01-01T00:00:00Z' }]);
    expect(await getManifesto(exec, 'u-1')).toEqual({
      titulo: 'T',
      contenido: 'C',
      version: 3,
      updatedAt: '2026-01-01T00:00:00Z',
    });
  });

  it('throws on empty userId', async () => {
    await expect(getManifesto(queueExec(), '')).rejects.toThrow('userId es obligatorio');
  });
});
