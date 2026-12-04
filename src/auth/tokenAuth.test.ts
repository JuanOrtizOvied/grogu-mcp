import { describe, it, expect } from 'vitest';
import { isValidToken, tokenToSub, MIN_TOKEN_LENGTH } from './tokenAuth.js';

const GOOD = 'a'.repeat(MIN_TOKEN_LENGTH);

describe('isValidToken', () => {
  it('accepts a string of at least the minimum length', () => {
    expect(isValidToken(GOOD)).toBe(true);
    expect(isValidToken('x'.repeat(MIN_TOKEN_LENGTH + 10))).toBe(true);
  });

  it('rejects empty, too-short, or non-string tokens', () => {
    expect(isValidToken('')).toBe(false);
    expect(isValidToken('short')).toBe(false);
    expect(isValidToken('a'.repeat(MIN_TOKEN_LENGTH - 1))).toBe(false);
    expect(isValidToken(undefined)).toBe(false);
    expect(isValidToken(null)).toBe(false);
    expect(isValidToken(123)).toBe(false);
  });

  it('counts length after trimming surrounding whitespace', () => {
    expect(isValidToken(`  ${'a'.repeat(5)}  `)).toBe(false);
    expect(isValidToken(`  ${GOOD}  `)).toBe(true);
  });
});

describe('tokenToSub', () => {
  it('derives a tok_ prefixed subject with 32 hex chars', () => {
    const sub = tokenToSub(GOOD);
    expect(sub).toMatch(/^tok_[0-9a-f]{32}$/);
  });

  it('is deterministic: same token maps to the same subject', () => {
    expect(tokenToSub(GOOD)).toBe(tokenToSub(GOOD));
  });

  it('maps different tokens to different subjects', () => {
    expect(tokenToSub(GOOD)).not.toBe(tokenToSub('b'.repeat(MIN_TOKEN_LENGTH)));
  });

  it('ignores surrounding whitespace (same subject as the trimmed token)', () => {
    expect(tokenToSub(`  ${GOOD}  `)).toBe(tokenToSub(GOOD));
  });

  it('throws on an invalid token (never derives an account from junk)', () => {
    expect(() => tokenToSub('short')).toThrow();
  });
});
