import { describe, it, expect, vi } from 'vitest';
import { makeLlmLeafClassifier, composeLeafClassifier } from './leafClassifier.js';
import type { LeafClassifier } from './lookThrough.js';

function okResponse(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('makeLlmLeafClassifier', () => {
  it('returns the leaf id the model picks when it is a valid leaf', async () => {
    const fetchFn = vi.fn(async () => okResponse('pub-rv-us-large'));
    const classify = makeLlmLeafClassifier({ fetchFn: fetchFn as unknown as typeof fetch, apiKey: 'k' });
    const leaf = await classify({ slug: 'sp500-etf', nombre: 'ETF S&P 500', clase: 'Renta variable' });
    expect(leaf).toBe('pub-rv-us-large');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('returns null when the model answers with an unknown / NONE value', async () => {
    const fetchFn = vi.fn(async () => okResponse('NONE'));
    const classify = makeLlmLeafClassifier({ fetchFn: fetchFn as unknown as typeof fetch, apiKey: 'k' });
    expect(await classify({ nombre: 'Algo raro' })).toBeNull();
  });

  it('returns null when the model returns an id that is not a real leaf', async () => {
    const fetchFn = vi.fn(async () => okResponse('not-a-leaf-id'));
    const classify = makeLlmLeafClassifier({ fetchFn: fetchFn as unknown as typeof fetch, apiKey: 'k' });
    expect(await classify({ nombre: 'X' })).toBeNull();
  });

  it('caches by input so the same slug is not classified twice', async () => {
    const fetchFn = vi.fn(async () => okResponse('cash-depositos-mm'));
    const classify = makeLlmLeafClassifier({ fetchFn: fetchFn as unknown as typeof fetch, apiKey: 'k' });
    const a = await classify({ slug: 'money-market', nombre: 'MM Fund' });
    const b = await classify({ slug: 'money-market', nombre: 'MM Fund' });
    expect(a).toBe('cash-depositos-mm');
    expect(b).toBe('cash-depositos-mm');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('sends the slug and name to the model and constrains to leaf ids', async () => {
    let body = '';
    const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
      body = String(init?.body ?? '');
      return okResponse('otros-cripto-btc');
    });
    const classify = makeLlmLeafClassifier({ fetchFn: fetchFn as unknown as typeof fetch, apiKey: 'k' });
    await classify({ slug: 'btc', nombre: 'Bitcoin ETF' });
    expect(body).toContain('btc');
    expect(body).toContain('Bitcoin ETF');
    expect(body).toContain('otros-cripto-btc'); // allowed-set appears in the prompt
  });

  it('instructs the model to always pick the closest leaf for a real holding (NONE is not the easy out)', async () => {
    let body = '';
    const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
      body = String(init?.body ?? '');
      return okResponse('cash-depositos-mm');
    });
    const classify = makeLlmLeafClassifier({ fetchFn: fetchFn as unknown as typeof fetch, apiKey: 'k' });
    await classify({ nombre: 'AFP Profuturo (Fondo 2)' });
    expect(body.toLowerCase()).toContain('más cercana');
  });

  it('returns null (degrades) when the API responds with an error', async () => {
    const fetchFn = vi.fn(async () => new Response('boom', { status: 500 }));
    const classify = makeLlmLeafClassifier({ fetchFn: fetchFn as unknown as typeof fetch, apiKey: 'k' });
    expect(await classify({ nombre: 'X' })).toBeNull();
  });

  it('returns null without calling the API when no key is configured', async () => {
    const fetchFn = vi.fn(async () => okResponse('cash-depositos-mm'));
    const classify = makeLlmLeafClassifier({ fetchFn: fetchFn as unknown as typeof fetch, apiKey: '' });
    expect(await classify({ nombre: 'X' })).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('composeLeafClassifier', () => {
  it('uses the by-name resolver (catalog) when it returns a valid leaf; LLM not called', async () => {
    const byName = vi.fn(async () => 'pub-rv-us-large');
    const fallback = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    const classify = composeLeafClassifier(byName, fallback);
    expect(await classify({ nombre: 'VOO' })).toBe('pub-rv-us-large');
    expect(byName).toHaveBeenCalledWith('VOO');
    expect(fallback).not.toHaveBeenCalled();
  });

  it('falls back to the LLM when the by-name resolver returns null', async () => {
    const byName = vi.fn(async () => null);
    const fallback = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    const classify = composeLeafClassifier(byName, fallback);
    expect(await classify({ slug: 's', nombre: 'X', clase: 'c' })).toBe('cash-depositos-mm');
    expect(fallback).toHaveBeenCalledWith({ slug: 's', nombre: 'X', clase: 'c' });
  });

  it('falls back when the by-name resolver returns an invalid leaf id', async () => {
    const byName = vi.fn(async () => 'not-a-leaf');
    const fallback = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    const classify = composeLeafClassifier(byName, fallback);
    expect(await classify({ nombre: 'X' })).toBe('cash-depositos-mm');
  });

  it('falls back (does not throw) when the by-name resolver throws', async () => {
    const byName = vi.fn(async () => { throw new Error('db down'); });
    const fallback = vi.fn<LeafClassifier>(async () => 'cash-depositos-mm');
    const classify = composeLeafClassifier(byName, fallback);
    expect(await classify({ nombre: 'X' })).toBe('cash-depositos-mm');
  });
});
