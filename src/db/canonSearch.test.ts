import { describe, it, expect, vi } from 'vitest';
import { consultarCanon } from './canonSearch.js';
import { FICHAS_CASA } from '../domain/canonCasa.js';

const fakeExec = (rows: unknown[]) => vi.fn().mockResolvedValue({ rows });
const fakeEmbed = vi.fn().mockResolvedValue([0.1, 0.2, 0.3]);

function row(over: Record<string, unknown> = {}) {
  return {
    content: 'texto',
    estado: 'CONSENSO',
    conflicto_flag: false,
    ficha_metadata: {
      dominio: 'asignacion',
      contraargumento: 'ca',
      contradice: ['x'],
      aplicabilidad_peru: 'alta',
    },
    score: '0.8123',
    ...over,
  };
}

describe('consultarCanon', () => {
  it('passes the vector literal, null estado and default limit', async () => {
    const exec = fakeExec([row()]);
    await consultarCanon(exec, fakeEmbed, { consulta: ' asset allocation ' });
    expect(fakeEmbed).toHaveBeenCalledWith('asset allocation');
    const [sql, params] = exec.mock.calls[0];
    expect(sql).toContain('canon_chunks');
    expect(sql).toContain('<=>');
    expect(params).toEqual(['[0.1,0.2,0.3]', null, 5, [...FICHAS_CASA]]);
  });

  it('passes estado filter and custom limit', async () => {
    const exec = fakeExec([]);
    await consultarCanon(exec, fakeEmbed, { consulta: 'q', estado: 'TESIS_SABBI', limite: 2 });
    expect(exec.mock.calls[0][1]).toEqual(['[0.1,0.2,0.3]', 'TESIS_SABBI', 2, [...FICHAS_CASA]]);
  });

  it('filters by the published status, so own-product fichas are not returned as TESIS_SABBI', async () => {
    const exec = fakeExec([]);
    await consultarCanon(exec, fakeEmbed, { consulta: 'q', estado: 'CASA_PRODUCTO' });
    expect(exec.mock.calls[0][0]).toMatch(
      /\$2 = CASE WHEN ficha_metadata->>'id' = ANY\(\$4::text\[\]\) THEN 'CASA_PRODUCTO' ELSE estado END/,
    );
  });

  it('publishes an own-product ficha with its status, notice and safe wording', async () => {
    const r = await consultarCanon(
      fakeExec([row({ estado: 'TESIS_SABBI', content: '15-16.7% neto', ficha_metadata: { id: 'RE-007', contraargumento: '8-9.5%' } })]),
      fakeEmbed,
      { consulta: 'q' },
    );
    expect(r.candidatos[0].estado).toBe('CASA_PRODUCTO');
    expect(r.candidatos[0].aviso).toContain('Conflicto de interés');
    expect(JSON.stringify(r.candidatos[0])).not.toMatch(/16\.7|9\.5/);
    // The published status, not the stored one, opens the text.
    expect(r.candidatos[0].content).toMatch(/^Tema en el que Sabbi tiene un interés propio, no es una recomendación: Equity/);
    expect(r.mensaje).toContain('CASA_PRODUCTO');
  });

  it('coerces score and extracts ficha_metadata fields', async () => {
    const r = await consultarCanon(fakeExec([row()]), fakeEmbed, { consulta: 'q' });
    expect(r.consulta).toBe('q');
    expect(r.candidatos[0]).toEqual({
      content: 'Visión compartida: texto',
      estado: 'CONSENSO',
      conflicto_flag: false,
      score: 0.8123,
      dominio: 'asignacion',
      contraargumento: 'ca',
      contradice: ['x'],
      aplicabilidad_peru: 'alta',
    });
    expect(r.mensaje).toContain('1');
    expect(r.mensaje).toContain('TESIS_SABBI');
    expect(r.mensaje).toContain('contraargumento');
  });

  it('handles null ficha_metadata', async () => {
    const r = await consultarCanon(fakeExec([row({ ficha_metadata: null })]), fakeEmbed, { consulta: 'q' });
    expect(r.candidatos[0].dominio).toBeNull();
    expect(r.candidatos[0].contraargumento).toBeNull();
  });

  it('handles empty rows', async () => {
    const r = await consultarCanon(fakeExec([]), fakeEmbed, { consulta: 'q' });
    expect(r.candidatos).toEqual([]);
    expect(r.motivo).toBe('sin_fichas');
  });

  it('drops the fichas below the score floor and keeps the one right at it', async () => {
    const r = await consultarCanon(
      fakeExec([row({ content: 'a', score: 0.6 }), row({ content: 'b', score: 0.4 }), row({ content: 'c', score: 0.399 })]),
      fakeEmbed,
      { consulta: 'q' },
    );
    expect(r.candidatos.map((c) => c.content)).toEqual(['Visión compartida: a', 'Visión compartida: b']);
    expect(r.mensaje).toContain('2 fichas');
    expect(r.motivo).toBeUndefined();
    expect(r.nota).toBeUndefined();
  });

  it('says the canon does not cover the topic when nothing reaches the floor', async () => {
    const r = await consultarCanon(fakeExec([row({ score: 0.23 })]), fakeEmbed, { consulta: 'receta de ceviche' });
    expect(r.candidatos).toEqual([]);
    expect(r.motivo).toBe('sin_fichas');
    expect(r.nota).toBe('El canon de Sabbi no trata este tema.');
    expect(r.mensaje).toContain(r.nota);
  });

  it('does not claim the topic is missing when a status filter was applied', async () => {
    const r = await consultarCanon(fakeExec([]), fakeEmbed, { consulta: 'liquidez', estado: 'ABIERTA' });
    expect(r.motivo).toBe('sin_fichas');
    expect(r.nota).toContain('ABIERTA');
    expect(r.nota).not.toContain('no trata este tema');
  });

  it('answers an advisory question with the fixed note, without searching', async () => {
    const exec = fakeExec([row()]);
    const embed = vi.fn();
    const r = await consultarCanon(exec, embed, { consulta: '¿Debo invertir en Edifica?' });
    expect(embed).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
    expect(r.candidatos).toEqual([]);
    expect(r.motivo).toBe('asesoria');
    expect(r.nota).toContain('no es asesoría financiera');
    expect(r.mensaje).toContain(r.nota);
  });

  it('validates input', async () => {
    await expect(consultarCanon(fakeExec([]), fakeEmbed, { consulta: '  ' })).rejects.toThrow('consulta es obligatoria');
    await expect(consultarCanon(fakeExec([]), fakeEmbed, { consulta: 'q', limite: 0 })).rejects.toThrow('limite debe ser >= 1');
  });
});
