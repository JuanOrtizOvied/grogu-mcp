import { describe, it, expect, vi } from 'vitest';
import {
  getInterview,
  saveInterview,
  resetInterview,
  type InterviewTurn,
  type PendingQuestion,
} from './manifestoInterview.js';

const queueExec = (...responses: unknown[][]) => {
  const fn = vi.fn();
  for (const rows of responses) fn.mockResolvedValueOnce({ rows });
  return fn;
};

const TURN: InterviewTurn = { seccion: 'filosofia', pregunta: '¿Tu filosofía?', respuesta: 'Preservar capital.' };
const PENDING: PendingQuestion = { seccion: 'me_formo', pregunta: '¿Qué te marcó?' };

describe('getInterview', () => {
  it('returns null when the user has no interview in progress', async () => {
    const exec = queueExec([]);
    expect(await getInterview(exec, 'u-1')).toBeNull();
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default']);
  });

  it('maps a row with answers and a pending question', async () => {
    const exec = queueExec([{ answers: [TURN], pending: PENDING, updated_at: 't' }]);
    const state = await getInterview(exec, 'u-1');
    expect(state).toEqual({ answers: [TURN], pending: PENDING, updatedAt: 't' });
  });

  it('maps a null pending column to null', async () => {
    const exec = queueExec([{ answers: [TURN], pending: null, updated_at: 't' }]);
    const state = await getInterview(exec, 'u-1');
    expect(state?.pending).toBeNull();
  });

  it('tolerates answers and pending stored as json strings', async () => {
    const exec = queueExec([{ answers: JSON.stringify([TURN]), pending: JSON.stringify(PENDING), updated_at: 't' }]);
    const state = await getInterview(exec, 'u-1');
    expect(state?.answers).toEqual([TURN]);
    expect(state?.pending).toEqual(PENDING);
  });

  it('tolerates legacy answers that lack a pregunta field', async () => {
    const legacy = { questionId: 'filosofia', seccion: 'filosofia', respuesta: 'algo' };
    const exec = queueExec([{ answers: [legacy], pending: null, updated_at: 't' }]);
    const state = await getInterview(exec, 'u-1');
    expect(state?.answers[0]).toEqual({ seccion: 'filosofia', pregunta: '', respuesta: 'algo' });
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

describe('saveInterview', () => {
  it('upserts the whole state (answers + pending)', async () => {
    const exec = queueExec([{ answers: [TURN], pending: PENDING, updated_at: 't' }]);
    const state = await saveInterview(exec, 'u-1', { answers: [TURN], pending: PENDING });
    expect(state).toEqual({ answers: [TURN], pending: PENDING, updatedAt: 't' });
    const sql = exec.mock.calls[0][0] as string;
    expect(sql).toContain('INSERT INTO manifesto_interview');
    expect(sql).toContain('ON CONFLICT');
    expect(sql).toContain('pending');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default', JSON.stringify([TURN]), JSON.stringify(PENDING)]);
  });

  it('passes SQL NULL (not the string "null") when pending is null', async () => {
    const exec = queueExec([{ answers: [TURN], pending: null, updated_at: 't' }]);
    await saveInterview(exec, 'u-1', { answers: [TURN], pending: null });
    expect(exec.mock.calls[0][1][3]).toBeNull();
  });

  it('accepts a custom name', async () => {
    const exec = queueExec([{ answers: [], pending: null, updated_at: 't' }]);
    await saveInterview(exec, 'u-1', { answers: [], pending: null }, 'alt');
    expect(exec.mock.calls[0][1][1]).toBe('alt');
  });

  it('throws on empty userId', async () => {
    await expect(saveInterview(queueExec(), '', { answers: [], pending: null })).rejects.toThrow(
      'userId es obligatorio',
    );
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
