import { describe, it, expect, afterEach } from 'vitest';
import { getCanonPool } from './canonPool.js';

describe('getCanonPool', () => {
  const saved = process.env.WAN_KENOBI_DATABASE_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.WAN_KENOBI_DATABASE_URL;
    else process.env.WAN_KENOBI_DATABASE_URL = saved;
  });

  it('throws when WAN_KENOBI_DATABASE_URL is missing', () => {
    delete process.env.WAN_KENOBI_DATABASE_URL;
    expect(() => getCanonPool()).toThrow('WAN_KENOBI_DATABASE_URL no está configurada');
  });
});
