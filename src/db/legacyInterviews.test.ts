import { describe, it, expect, vi } from 'vitest';
import { guardarRecuperados, importLegacyInterviews, reconstruirDesdeLog, type LogRow } from './legacyInterviews.js';

const log = (id: number, tool: string, args: unknown, user_id = 'u1'): LogRow => ({
  id: String(id), user_id, tool, args, created_at: `2026-12-0${id}`,
});
const paso = (id: number, args: unknown, user?: string) => log(id, 'entrevista_manifiesto', args, user);

describe('reconstruirDesdeLog', () => {
  it('rebuilds a closed interview from the log, redacted, with stable refs and original dates', () => {
    const r = reconstruirDesdeLog([
      paso(1, { siguiente_pregunta: '¿Uno?', seccion: 'me_formo' }),
      paso(2, { respuesta: 'perdí 200 mil dólares', siguiente_pregunta: '¿Dos?', seccion: 'principios' }),
      paso(3, { respuesta: 'sin deuda' }),
      log(4, 'guardar_manifiesto', {}),
    ]);
    expect(r).toEqual([
      { userId: 'u1', pregunta: '¿Uno?', respuesta: 'perdí [monto]', ref: 'log:2', createdAt: '2026-12-02' },
      { userId: 'u1', pregunta: '¿Dos?', respuesta: 'sin deuda', ref: 'log:3', createdAt: '2026-12-03' },
    ]);
  });

  it('skips interviews still open (they live in manifesto_interview) and keeps users apart', () => {
    const r = reconstruirDesdeLog([
      paso(1, { siguiente_pregunta: '¿Uno?', seccion: 'me_formo' }, 'u1'),
      paso(2, { siguiente_pregunta: '¿Dos?', seccion: 'me_formo' }, 'u2'),
      paso(3, { respuesta: 'a' }, 'u1'),
      paso(4, { respuesta: 'b' }, 'u2'),
      log(5, 'guardar_manifiesto', {}, 'u2'),
    ]);
    expect(r.map((t) => [t.userId, t.pregunta, t.respuesta])).toEqual([['u2', '¿Dos?', 'b']]);
  });

  it('ignores calls the old gate rejected', () => {
    const r = reconstruirDesdeLog([
      paso(1, { respuesta: 'sin pregunta' }),
      paso(2, { siguiente_pregunta: '¿Uno?', seccion: 'me_formo' }),
      paso(3, { siguiente_pregunta: '¿Otra?', seccion: 'me_formo' }),
      paso(4, { respuesta: 'a', siguiente_pregunta: '¿Sin sección?' }),
      paso(5, { respuesta: 'b' }),
      log(6, 'guardar_manifiesto', {}),
    ]);
    expect(r.map((t) => [t.pregunta, t.respuesta])).toEqual([['¿Uno?', 'b']]);
  });
});

describe('reconstruirDesdeLog: first interviews, with the fixed script', () => {
  it('pairs each answer with the script question of that position', () => {
    const r = reconstruirDesdeLog([
      paso(1, {}),
      paso(2, { respuesta: 'a' }),
      paso(3, { respuesta: 'b' }),
      log(4, 'guardar_manifiesto', {}),
    ]);
    expect(r.map((t) => t.respuesta)).toEqual(['a', 'b']);
    expect(r[0].pregunta).toMatch(/^Para empezar/);
    expect(r[1].pregunta).toMatch(/portafolio que crees tener/);
  });
});

describe('importLegacyInterviews', () => {
  it('copies answers and the pending question, redacted and re-runnable, without touching the source', async () => {
    const exec = vi.fn(async (sql: string, _params: unknown[]) => ({
      rows: sql.startsWith('SELECT')
        ? [{
            user_id: 'u1', name: 'default', updated_at: '2026-12-01',
            answers: [{ seccion: 'me_formo', pregunta: '¿Uno?', respuesta: 'gané 50k' }, { questionId: 'x', respuesta: 'vieja' }],
            pending: { seccion: 'principios', pregunta: '¿Dos?' },
          }]
        : [{ id: 1 }],
    }));
    expect(await importLegacyInterviews(exec)).toBe(3);
    const inserts = exec.mock.calls.slice(1);
    for (const [sql] of inserts) expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(exec.mock.calls.map((c) => c[0]).join()).not.toMatch(/DELETE|UPDATE/);
    expect(inserts[0][1]).toEqual(['u1', 'default', '¿Uno?', 'gané [monto]', 'respondida', 'entrevista_previa', 'interview:u1:default:0', '2026-12-01']);
    expect(inserts[1][1][2]).toBeNull();
    expect(inserts[2][1].slice(2, 5)).toEqual(['¿Dos?', null, 'pendiente']);
  });
});

describe('guardarRecuperados', () => {
  it('skips turns already imported from manifesto_interview (a logged save that had failed)', async () => {
    const exec = vi.fn(async (_sql: string, _params: unknown[]) => ({ rows: [] }));
    const t = { userId: 'u1', pregunta: '¿?', respuesta: 'a', ref: 'log:1', createdAt: 't' };
    expect(await guardarRecuperados(exec, [t])).toBe(0);
    expect(exec.mock.calls[0][0]).toMatch(/NOT EXISTS[\s\S]*entrevista_previa/);
  });
});

describe('after a philosophy reset', () => {
  it('older interviews are not imported again, and recovered turns go to the archive', async () => {
    const exec = vi.fn(async (_sql: string, _params: unknown[]) => ({ rows: [] }));
    await importLegacyInterviews(exec);
    expect(exec.mock.calls[0][0]).toMatch(/NOT EXISTS[\s\S]*archivos[\s\S]*'filosofia'[\s\S]*created_at > i\.updated_at/);
    await guardarRecuperados(exec, [{ userId: 'u1', pregunta: '¿?', respuesta: 'a', ref: 'log:1', createdAt: 't' }]);
    expect(exec.mock.calls[1][0]).toMatch(/COALESCE\(\(SELECT a\.name FROM archivos[\s\S]*'default'\)/);
  });
});
