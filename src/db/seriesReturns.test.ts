import { describe, it, expect, vi } from 'vitest';
import { getSeriesReturnByName } from './seriesReturns.js';

const fakeExec = (rows: unknown[]) => vi.fn().mockResolvedValue({ rows });

describe('getSeriesReturnByName', () => {
  it('returns the parsed series return on a confident match, querying with the trimmed name', async () => {
    const exec = fakeExec([{ return_min: '0.10', return_max: '0.12', score: 0.9 }]);
    const r = await getSeriesReturnByName(exec, '  Fondo Alpha  ');
    expect(r).toEqual({ return_min: 0.1, return_max: 0.12, score: 0.9 });
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0][1]).toEqual(['Fondo Alpha']);
  });

  it('returns null when the score is below the threshold', async () => {
    const exec = fakeExec([{ return_min: 0.1, return_max: 0.12, score: 0.3 }]);
    expect(await getSeriesReturnByName(exec, 'Fondo Alpha')).toBeNull();
  });

  it('returns null when there are no rows', async () => {
    expect(await getSeriesReturnByName(fakeExec([]), 'Fondo Alpha')).toBeNull();
  });

  it('returns null when the returns are null', async () => {
    const exec = fakeExec([{ return_min: null, return_max: null, score: 0.9 }]);
    expect(await getSeriesReturnByName(exec, 'Fondo Alpha')).toBeNull();
  });

  it('returns null without querying for an empty or whitespace name', async () => {
    const exec = fakeExec([]);
    expect(await getSeriesReturnByName(exec, '   ')).toBeNull();
    expect(exec).not.toHaveBeenCalled();
  });
});
