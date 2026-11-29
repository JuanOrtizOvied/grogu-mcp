import { describe, it, expect, vi } from 'vitest';
import { embed } from './openai.js';

const okFetch = (body: unknown) =>
  vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body, text: async () => '' });

describe('embed', () => {
  it('builds the correct request and parses the vector', async () => {
    const fetchFn = okFetch({ data: [{ embedding: [0.1, 0.2, 0.3] }] });
    const v = await embed('hola', { fetchFn, apiKey: 'sk-test' });
    expect(v).toEqual([0.1, 0.2, 0.3]);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/embeddings');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer sk-test');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ model: 'text-embedding-3-small', input: 'hola' });
  });

  it('throws when the API key is missing', async () => {
    const saved = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      await expect(embed('x', { fetchFn: okFetch({}) })).rejects.toThrow('OPENAI_API_KEY');
    } finally {
      if (saved !== undefined) process.env.OPENAI_API_KEY = saved;
    }
  });

  it('throws on a non-ok response', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: false, status: 401, text: async () => 'bad key' });
    await expect(embed('x', { fetchFn, apiKey: 'k' })).rejects.toThrow(/401/);
  });

  it('throws on an unexpected response shape', async () => {
    await expect(embed('x', { fetchFn: okFetch({ data: [] }), apiKey: 'k' })).rejects.toThrow(/inesperad|unexpected/i);
  });
});
