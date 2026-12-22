import { describe, it, expect, vi } from 'vitest';
import { archivar, listarArchivos } from './archivos.js';

describe('archivar', () => {
  it.each([
    ['portafolio', ['portfolios', 'portfolio_versions', 'manifesto_portfolio_choices'], ['manifesto_turns', 'manifesto_versions']],
    [
      'filosofia',
      ['manifestos', 'manifesto_versions', 'manifesto_turns', 'manifesto_topics', 'manifesto_portfolio_choices'],
      ['portfolios', 'portfolio_versions'],
    ],
  ] as const)('%s: one atomic statement that only renames its own tables', async (tipo, mueve, noToca) => {
    const exec = vi.fn().mockResolvedValue({ rows: [{ id: 1 }] });
    expect(await archivar(exec, 'u1', tipo)).toBe(true);
    expect(exec).toHaveBeenCalledTimes(1);
    const [sql, params] = exec.mock.calls[0];
    for (const t of mueve) expect(sql).toContain(`UPDATE ${t} SET name = $2 WHERE user_id = $1 AND name = 'default'`);
    for (const t of noToca) expect(sql).not.toContain(`UPDATE ${t} `);
    expect(sql).not.toMatch(/delete/i);
    expect(params[0]).toBe('u1');
    expect(params[1]).toMatch(/^archivo-/);
    expect(params[2]).toBe(tipo);
  });

  it('uses a new name every time and reports when there was nothing', async () => {
    const exec = vi.fn().mockResolvedValue({ rows: [] });
    expect(await archivar(exec, 'u1', 'filosofia')).toBe(false);
    await archivar(exec, 'u1', 'filosofia');
    expect(exec.mock.calls[0][1][1]).not.toBe(exec.mock.calls[1][1][1]);
  });

  it('requires a user', async () => {
    await expect(archivar(vi.fn(), ' ', 'portafolio')).rejects.toThrow('userId');
  });
});

describe('listarArchivos', () => {
  it('maps rows, newest first', async () => {
    const exec = vi.fn().mockResolvedValue({ rows: [{ id: 3, tipo: 'filosofia', name: 'archivo-x', created_at: '2026-12-22' }] });
    expect(await listarArchivos(exec, 'u1')).toEqual([
      { id: '3', tipo: 'filosofia', name: 'archivo-x', createdAt: '2026-12-22' },
    ]);
    expect(exec.mock.calls[0][0]).toMatch(/ORDER BY id DESC/);
  });
});
