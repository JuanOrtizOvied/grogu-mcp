import { describe, it, expect } from 'vitest';
import { formatBreakdown } from './breakdown.js';

describe('formatBreakdown', () => {
  it('formats {name, percentage} entries sorted by percentage desc', () => {
    const raw = [
      { name: 'Club Deals', slugs: ['club-deals'], percentage: 19.8 },
      { name: 'Mercados Privados', slugs: ['mercados-privados'], percentage: 80.2 },
    ];
    expect(formatBreakdown(raw)).toBe('Mercados Privados 80.2%, Club Deals 19.8%');
  });

  it('shows integers without decimals and trims .0', () => {
    expect(formatBreakdown([{ name: 'Real Estate Privado (Fondos)', percentage: 7 }])).toBe(
      'Real Estate Privado (Fondos) 7%',
    );
  });

  it('parses a JSON string', () => {
    const raw = JSON.stringify([{ name: 'Private Equity', percentage: 19.9 }]);
    expect(formatBreakdown(raw)).toBe('Private Equity 19.9%');
  });

  it('falls back to slugs when name is missing', () => {
    expect(formatBreakdown([{ slugs: ['private-credit-senior'], percentage: 32.4 }])).toBe(
      'private-credit-senior 32.4%',
    );
  });

  it('returns null for empty / invalid input', () => {
    expect(formatBreakdown(null)).toBeNull();
    expect(formatBreakdown([])).toBeNull();
    expect(formatBreakdown('not json')).toBeNull();
    expect(formatBreakdown(42)).toBeNull();
  });

  it('skips entries with no usable label', () => {
    expect(formatBreakdown([{ percentage: 50 }, { name: 'X', percentage: 50 }])).toBe('X 50%');
  });
});
