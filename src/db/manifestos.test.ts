import { describe, it, expect, vi } from 'vitest';
import {
  saveManifestoVersion,
  getLatestManifesto,
  listManifestoVersions,
  getManifestoVersion,
  restoreManifestoVersion,
} from './manifestos.js';

const SECC = {
  filosofia: 'f',
  digo_vs_tengo: 'd',
  me_formo: 'm',
  principios: 'p',
  puntos_ciegos: 'c',
};

const queueExec = (...responses: unknown[][]) => {
  const fn = vi.fn();
  for (const rows of responses) fn.mockResolvedValueOnce({ rows });
  return fn;
};

describe('saveManifestoVersion (append-only, structured sections)', () => {
  it('inserts a new version computing the next version number', async () => {
    const exec = queueExec([{ id: 'v1', version: 1 }]);
    const r = await saveManifestoVersion(exec, 'u-1', { titulo: ' Mi Tesis ', secciones: SECC });
    expect(r).toEqual({ manifestoId: 'v1', version: 1 });
    const sql = exec.mock.calls[0][0];
    expect(sql).toContain('INSERT INTO manifesto_versions');
    expect(sql).toContain('MAX(version)');
    expect(sql).not.toContain('ON CONFLICT');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default', 'Mi Tesis', JSON.stringify(SECC)]);
  });

  it('defaults the title and accepts a custom name', async () => {
    const exec = queueExec([{ id: 'v2', version: 3 }]);
    const r = await saveManifestoVersion(exec, 'u-1', { secciones: SECC }, 'alt');
    expect(r.version).toBe(3);
    expect(exec.mock.calls[0][1][1]).toBe('alt');
    expect(exec.mock.calls[0][1][2]).toBe('Mi Filosofía de Inversión');
  });

  it('throws on empty userId', async () => {
    await expect(saveManifestoVersion(queueExec(), ' ', { secciones: SECC })).rejects.toThrow(
      'userId es obligatorio',
    );
  });

  it('throws when a required section is missing', async () => {
    await expect(
      saveManifestoVersion(queueExec(), 'u-1', { secciones: { filosofia: 'x' } as never }),
    ).rejects.toThrow('secciones');
  });
});

describe('getLatestManifesto', () => {
  it('returns null when there are no versions', async () => {
    const exec = queueExec([]);
    expect(await getLatestManifesto(exec, 'u-1')).toBeNull();
    const sql = exec.mock.calls[0][0];
    expect(sql).toContain('FROM manifesto_versions');
    expect(sql).toContain('ORDER BY version DESC');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default']);
  });

  it('maps the latest row (sections already an object)', async () => {
    const exec = queueExec([{ titulo: 'T', secciones: SECC, version: 2, created_at: '2026-01-01T00:00:00Z' }]);
    expect(await getLatestManifesto(exec, 'u-1')).toEqual({
      titulo: 'T',
      secciones: SECC,
      version: 2,
      createdAt: '2026-01-01T00:00:00Z',
    });
  });

  it('parses sections when stored as a json string', async () => {
    const exec = queueExec([{ titulo: 'T', secciones: JSON.stringify(SECC), version: 1, created_at: 'x' }]);
    const r = await getLatestManifesto(exec, 'u-1');
    expect(r?.secciones).toEqual(SECC);
  });
});

describe('listManifestoVersions', () => {
  it('lists versions newest first', async () => {
    const exec = queueExec([
      { version: 2, titulo: 'T', created_at: 'b' },
      { version: 1, titulo: 'T', created_at: 'a' },
    ]);
    const r = await listManifestoVersions(exec, 'u-1');
    expect(r).toEqual([
      { version: 2, titulo: 'T', createdAt: 'b' },
      { version: 1, titulo: 'T', createdAt: 'a' },
    ]);
    const sql = exec.mock.calls[0][0];
    expect(sql).toContain('FROM manifesto_versions');
    expect(sql).toContain('ORDER BY version DESC');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default']);
  });
});

describe('getManifestoVersion', () => {
  it('returns a specific version', async () => {
    const exec = queueExec([{ titulo: 'T', secciones: SECC, version: 1, created_at: 'a' }]);
    const r = await getManifestoVersion(exec, 'u-1', 'default', 1);
    expect(r).toEqual({ titulo: 'T', secciones: SECC, version: 1, createdAt: 'a' });
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default', 1]);
  });

  it('returns null when that version does not exist', async () => {
    expect(await getManifestoVersion(queueExec([]), 'u-1', 'default', 9)).toBeNull();
  });
});

describe('restoreManifestoVersion (append copy)', () => {
  it('appends a new version copying the chosen snapshot', async () => {
    const exec = queueExec([{ version: 4 }]);
    const r = await restoreManifestoVersion(exec, 'u-1', 'default', 2);
    expect(r).toEqual({ version: 4 });
    const sql = exec.mock.calls[0][0];
    expect(sql).toContain('INSERT INTO manifesto_versions');
    expect(sql).toContain('SELECT');
    expect(sql).toContain('MAX(version)');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default', 2]);
  });

  it('throws when the source version does not exist', async () => {
    await expect(restoreManifestoVersion(queueExec([]), 'u-1', 'default', 9)).rejects.toThrow('no existe');
  });
});
