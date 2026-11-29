import { describe, it, expect, vi } from 'vitest';
import { getLeafByName } from './classifyProduct.js';

const fakeExec = (rows: unknown[]) => vi.fn().mockResolvedValue({ rows });
const u = (slug: string, percentage: number) => ({ name: slug, slugs: [slug], percentage });

describe('getLeafByName', () => {
  it('maps a single underlying to its leaf, querying with the trimmed name', async () => {
    const exec = fakeExec([{ underlying: [u('us-large-cap', 100)], score: 0.9 }]);
    expect(await getLeafByName(exec, '  Fondo Alpha  ')).toBe('pub-rv-us-large');
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0][1]).toEqual(['Fondo Alpha']);
  });

  it('uses the dominant underlying of a blend', async () => {
    const exec = fakeExec([{ underlying: [u('bonos-peru', 30), u('oro', 70)], score: 0.9 }]);
    expect(await getLeafByName(exec, 'Blend')).toBe('otros-commodities-oro');
  });

  it('handles underlying returned as a JSON string', async () => {
    const exec = fakeExec([{ underlying: JSON.stringify([u('cash', 100)]), score: 0.9 }]);
    expect(await getLeafByName(exec, 'Cash fund')).toBe('cash-depositos-mm');
  });

  it('returns null for an unmapped slug', async () => {
    const exec = fakeExec([{ underlying: [u('reits-publicos', 100)], score: 0.9 }]);
    expect(await getLeafByName(exec, 'REIT')).toBeNull();
  });

  it('returns null when the score is below the threshold', async () => {
    const exec = fakeExec([{ underlying: [u('us-large-cap', 100)], score: 0.3 }]);
    expect(await getLeafByName(exec, 'Fondo Alpha')).toBeNull();
  });

  it('returns null without querying for an empty or whitespace name', async () => {
    const exec = fakeExec([]);
    expect(await getLeafByName(exec, '   ')).toBeNull();
    expect(exec).not.toHaveBeenCalled();
  });

  it('returns null for empty, missing or no rows', async () => {
    expect(await getLeafByName(fakeExec([{ underlying: [], score: 0.9 }]), 'X')).toBeNull();
    expect(await getLeafByName(fakeExec([{ underlying: null, score: 0.9 }]), 'X')).toBeNull();
    expect(await getLeafByName(fakeExec([]), 'X')).toBeNull();
  });
});
