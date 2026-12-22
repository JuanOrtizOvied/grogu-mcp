import { describe, it, expect, vi } from 'vitest';
import { getConversation, applyTurnPlan, GuardadoParcialError } from './manifestoConversation.js';

const queueExec = (...responses: unknown[][]) => {
  const fn = vi.fn();
  for (const rows of responses) fn.mockResolvedValueOnce({ rows });
  fn.mockResolvedValue({ rows: [] });
  return fn;
};

describe('getConversation', () => {
  it('maps turns and the latest version of each topic', async () => {
    const exec = queueExec(
      [{ id: 7, pregunta: '¿?', respuesta: 'r', temas: ['riesgo'], estado: 'respondida', reemplaza_a: 3, created_at: 't' }],
      [{ tema: 'riesgo', estado: 'parcial', resumen: 'x', falta: null, version: 2 }],
      [{ eleccion: 'mas_adelante' }],
    );
    expect(await getConversation(exec, 'u-1')).toEqual({
      turnos: [{ id: '7', pregunta: '¿?', respuesta: 'r', temas: ['riesgo'], estado: 'respondida', reemplazaA: '3', createdAt: 't' }],
      temas: [{ tema: 'riesgo', estado: 'parcial', resumen: 'x', falta: null, version: 2 }],
      eleccionPortafolio: 'mas_adelante',
    });
    expect(exec.mock.calls[1][0]).toContain('DISTINCT ON (tema)');
  });

  it('has no portfolio choice until the person answers the invitation', async () => {
    expect((await getConversation(queueExec(), 'u-1')).eleccionPortafolio).toBeNull();
  });

  it('requires a userId', async () => {
    await expect(getConversation(queueExec(), ' ')).rejects.toThrow('userId es obligatorio');
  });
});

describe('applyTurnPlan', () => {
  it('fails loudly when the question was closed meanwhile, so an answer is never lost in silence', async () => {
    const plan = { responder: { id: '9', respuesta: 'r', temas: [] }, temas: [], nuevaPregunta: '¿Y luego?' };
    const exec = queueExec([]);
    await expect(applyTurnPlan(exec, 'u-1', plan)).rejects.toThrow('ya no estaba pendiente');
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it('closes the pending turn before registering the next question', async () => {
    const exec = queueExec([{ id: 9 }]);
    await applyTurnPlan(exec, 'u-1', {
      responder: { id: '9', respuesta: 'r', temas: ['riesgo'] },
      temas: [{ tema: 'riesgo', estado: 'parcial', resumen: 'x', falta: null }],
      nuevaPregunta: '¿Y luego?',
    });
    const sqls = exec.mock.calls.map((c) => c[0] as string);
    expect(sqls).toHaveLength(3);
    expect(sqls[0]).toContain('UPDATE manifesto_turns');
    expect(sqls[0]).toContain("estado = 'pendiente'"); // an answered turn can never be overwritten
    expect(sqls[1]).toContain('INSERT INTO manifesto_topics');
    expect(sqls[2]).toContain('INSERT INTO manifesto_turns');
    expect(exec.mock.calls[2][1]).toEqual(['u-1', 'default', '¿Y luego?']);
  });

  it('does not report a skip that did not happen', async () => {
    await expect(applyTurnPlan(queueExec([]), 'u-1', { omitir: '9', temas: [] })).rejects.toThrow('ya no estaba pendiente');
  });

  it('says the answer IS stored when only a later step fails', async () => {
    const exec = vi.fn(async (sql: string) => {
      if (sql.includes('manifesto_topics')) throw new Error('db down');
      return { rows: [{ id: 9 }] };
    });
    const plan = {
      responder: { id: '9', respuesta: 'r', temas: [] },
      temas: [{ tema: 'riesgo' as const, estado: 'parcial' as const, resumen: 'x', falta: null }],
    };
    await expect(applyTurnPlan(exec, 'u-1', plan)).rejects.toBeInstanceOf(GuardadoParcialError);
  });

  it('retries when another save took the same topic version', async () => {
    let n = 0;
    const exec = vi.fn(async () => {
      if (n++ === 0) throw Object.assign(new Error('dup'), { code: '23505' });
      return { rows: [] };
    });
    await applyTurnPlan(exec, 'u-1', { temas: [{ tema: 'riesgo', estado: 'parcial', resumen: 'x', falta: null }] });
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it('appends the answer to the portfolio invitation', async () => {
    const exec = queueExec();
    await applyTurnPlan(exec, 'u-1', { temas: [], portafolio: 'prefiere_no_compartir' });
    expect(exec.mock.calls).toHaveLength(1);
    expect(exec.mock.calls[0][0]).toContain('INSERT INTO manifesto_portfolio_choices');
    expect(exec.mock.calls[0][1]).toEqual(['u-1', 'default', 'prefiere_no_compartir']);
  });

  it('inserts corrections and never deletes', async () => {
    const exec = queueExec([], [{ id: 9 }]);
    await applyTurnPlan(exec, 'u-1', {
      insertar: { pregunta: '¿?', respuesta: 'nueva', temas: [], reemplazaA: '3' },
      omitir: '9',
      temas: [],
    });
    const sqls = exec.mock.calls.map((c) => c[0] as string);
    expect(sqls.join('\n')).not.toMatch(/DELETE/i);
    expect(exec.mock.calls.some((c) => (c[1] as unknown[]).includes('3'))).toBe(true);
  });
});
