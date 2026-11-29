import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getGroguPool } from './groguPool.js';

describe('groguPool', () => {
  const prev = process.env.GROGU_DATABASE_URL;
  beforeEach(() => {
    delete process.env.GROGU_DATABASE_URL;
  });
  afterEach(() => {
    if (prev !== undefined) process.env.GROGU_DATABASE_URL = prev;
  });

  it('throws a clear error when GROGU_DATABASE_URL is not set', () => {
    expect(() => getGroguPool()).toThrow('GROGU_DATABASE_URL');
  });
});
