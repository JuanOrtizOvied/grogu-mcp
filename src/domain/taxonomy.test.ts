import { describe, it, expect } from 'vitest';
import { TAXONOMY, leafById, isValidLeafId } from './taxonomy.js';

describe('TAXONOMY', () => {
  it('has exactly 33 leaves', () => {
    expect(TAXONOMY).toHaveLength(33);
  });

  it('has unique ids', () => {
    expect(new Set(TAXONOMY.map((l) => l.id)).size).toBe(TAXONOMY.length);
  });

  it('has unique dRow values', () => {
    expect(new Set(TAXONOMY.map((l) => l.dRow)).size).toBe(TAXONOMY.length);
  });

  it('keeps category numbers within 1..6', () => {
    for (const l of TAXONOMY) {
      expect(l.categoriaNum).toBeGreaterThanOrEqual(1);
      expect(l.categoriaNum).toBeLessThanOrEqual(6);
    }
  });

  it('maps representative leaves to their template rows', () => {
    expect(leafById('re-peru-residencial')?.dRow).toBe(17);
    expect(leafById('pub-rv-us-large')?.dRow).toBe(59);
    expect(leafById('cash-depositos-mm')?.dRow).toBe(89);
  });
});

describe('leafById / isValidLeafId', () => {
  it('round-trips every leaf', () => {
    for (const l of TAXONOMY) {
      expect(leafById(l.id)).toBe(l);
      expect(isValidLeafId(l.id)).toBe(true);
    }
  });

  it('rejects an unknown id', () => {
    expect(leafById('nope')).toBeUndefined();
    expect(isValidLeafId('nope')).toBe(false);
  });
});
