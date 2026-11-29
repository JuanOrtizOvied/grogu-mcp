import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadSecrets } from './secrets.js';

const KEYS = ['AWS_SECRETS_ID', 'DATABASE_URL', 'OPENAI_API_KEY', 'NULLY'];
let snapshot: Record<string, string | undefined>;

beforeEach(() => {
  snapshot = {};
  for (const k of KEYS) {
    snapshot[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(() => {
  for (const k of KEYS) {
    if (snapshot[k] === undefined) delete process.env[k];
    else process.env[k] = snapshot[k];
  }
});

describe('loadSecrets', () => {
  it('is a no-op when AWS_SECRETS_ID is unset (fetch not called)', async () => {
    const fetchSecret = vi.fn().mockResolvedValue('{"DATABASE_URL":"x"}');
    await expect(loadSecrets({ fetchSecret })).resolves.toBeUndefined();
    expect(fetchSecret).not.toHaveBeenCalled();
    expect(process.env.DATABASE_URL).toBeUndefined();
  });

  it('sets unset keys from the secret JSON', async () => {
    process.env.AWS_SECRETS_ID = 'prod/grogu';
    const fetchSecret = vi.fn().mockResolvedValue('{"DATABASE_URL":"x","OPENAI_API_KEY":"y"}');
    await loadSecrets({ fetchSecret });
    expect(fetchSecret).toHaveBeenCalledWith('prod/grogu');
    expect(process.env.DATABASE_URL).toBe('x');
    expect(process.env.OPENAI_API_KEY).toBe('y');
  });

  it('does not overwrite keys already set in process.env', async () => {
    process.env.AWS_SECRETS_ID = 'prod/grogu';
    process.env.DATABASE_URL = 'local';
    const fetchSecret = vi.fn().mockResolvedValue('{"DATABASE_URL":"x","OPENAI_API_KEY":"y"}');
    await loadSecrets({ fetchSecret });
    expect(process.env.DATABASE_URL).toBe('local');
    expect(process.env.OPENAI_API_KEY).toBe('y');
  });

  it('is a no-op when the secret is undefined', async () => {
    process.env.AWS_SECRETS_ID = 'prod/grogu';
    const fetchSecret = vi.fn().mockResolvedValue(undefined);
    await expect(loadSecrets({ fetchSecret })).resolves.toBeUndefined();
    expect(process.env.DATABASE_URL).toBeUndefined();
  });

  it('skips null values', async () => {
    process.env.AWS_SECRETS_ID = 'prod/grogu';
    const fetchSecret = vi.fn().mockResolvedValue('{"NULLY":null,"DATABASE_URL":"x"}');
    await loadSecrets({ fetchSecret });
    expect(process.env.NULLY).toBeUndefined();
    expect(process.env.DATABASE_URL).toBe('x');
  });

  it('propagates fetch errors', async () => {
    process.env.AWS_SECRETS_ID = 'prod/grogu';
    const fetchSecret = vi.fn().mockRejectedValue(new Error('boom'));
    await expect(loadSecrets({ fetchSecret })).rejects.toThrow('boom');
  });
});
