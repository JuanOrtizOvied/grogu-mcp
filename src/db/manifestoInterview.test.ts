import { describe, it, expect, vi } from 'vitest';
import {
  getInterview,
  recordInterviewAnswer,
  resetInterview,
  type InterviewAnswer,
} from './manifestoInterview.js';

const queueExec = (...responses: unknown[][]) => {
  const fn = vi.fn();
  for (const rows of responses) fn.mockResolvedValueOnce({ rows });
  return fn;
};

const ANSWER: InterviewAnswer = { questionId: 'q1', seccion: 'filosofia', respuesta: 'Preservar capital.' };

describe('getInterview', () => {
  it('returns null when the user has no interview in progress', async () => {
    const exec = queueExec([]);
    expect(await getInterview(exec, 'u-1')).toBeNull();
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default']);
  });

  it('maps the row into an interview state', async () => {
    const answers = [ANSWER];
    const exec = queueExec([{ answers, cursor: 1, updated_at: '2026-12-03T00:00:00Z' }]);
    const state = await getInterview(exec, 'u-1');
    expect(state).toEqual({ answers, cursor: 1, updatedAt: '2026-12-03T00:00:00Z' });
  });

  it('tolerates answers stored as a json string', async () => {
    const exec = queueExec([{ answers: JSON.stringify([ANSWER]), cursor: 1, updated_at: 't' }]);
    const state = await getInterview(exec, 'u-1');
    expect(state?.answers).toEqual([ANSWER]);
  });

  it('accepts a custom name', async () => {
    const exec = queueExec([]);
    await getInterview(exec, 'u-1', 'alt');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'alt']);
  });

  it('throws on empty userId', async () => {
    await expect(getInterview(queueExec(), ' ')).rejects.toThrow('userId es obligatorio');
  });
});

describe('recordInterviewAnswer', () => {
  it('upserts by appending the answer and advancing the cursor', async () => {
    const exec = queueExec([{ answers: [ANSWER], cursor: 1, updated_at: 't' }]);
    const state = await recordInterviewAnswer(exec, 'u-1', ANSWER);
    expect(state).toEqual({ answers: [ANSWER], cursor: 1, updatedAt: 't' });
    const sql = exec.mock.calls[0][0] as string;
    expect(sql).toContain('INSERT INTO manifesto_interview');
    expect(sql).toContain('ON CONFLICT');
    // The append must concatenate the existing jsonb array with the new one.
    expect(sql).toContain('||');
    // The new answer is passed as a one-element json array.
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default', JSON.stringify([ANSWER])]);
  });

  it('accepts a custom name', async () => {
    const exec = queueExec([{ answers: [ANSWER], cursor: 1, updated_at: 't' }]);
    await recordInterviewAnswer(exec, 'u-1', ANSWER, 'alt');
    expect(exec.mock.calls[0][1][1]).toBe('alt');
  });

  it('throws on empty userId', async () => {
    await expect(recordInterviewAnswer(queueExec(), '', ANSWER)).rejects.toThrow('userId es obligatorio');
  });
});

describe('resetInterview', () => {
  it('deletes the interview row for the user', async () => {
    const exec = queueExec([]);
    await resetInterview(exec, 'u-1');
    const sql = exec.mock.calls[0][0] as string;
    expect(sql).toContain('DELETE FROM manifesto_interview');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default']);
  });

  it('throws on empty userId', async () => {
    await expect(resetInterview(queueExec(), '  ')).rejects.toThrow('userId es obligatorio');
  });
});
