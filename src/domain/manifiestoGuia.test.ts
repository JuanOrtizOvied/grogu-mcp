import { describe, it, expect } from 'vitest';
import { MANIFIESTO_GUIA, totalPreguntas, preguntaEn } from './manifiestoGuia.js';
import { MANIFESTO_SECTION_KEYS } from '../db/manifestos.js';

describe('manifiestoGuia (question script)', () => {
  it('has at least one question and totalPreguntas matches the script length', () => {
    expect(MANIFIESTO_GUIA.length).toBeGreaterThan(0);
    expect(totalPreguntas()).toBe(MANIFIESTO_GUIA.length);
  });

  it('gives every question a unique id and non-empty text', () => {
    const ids = MANIFIESTO_GUIA.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const q of MANIFIESTO_GUIA) expect(q.texto.trim().length).toBeGreaterThan(0);
  });

  it('covers all five canonical sections', () => {
    const used = new Set(MANIFIESTO_GUIA.map((q) => q.seccion));
    for (const k of MANIFESTO_SECTION_KEYS) expect(used.has(k)).toBe(true);
  });

  it('keeps sections in canonical order (no going backwards)', () => {
    const rank = (s: string) => MANIFESTO_SECTION_KEYS.indexOf(s as never);
    let last = -1;
    for (const q of MANIFIESTO_GUIA) {
      const r = rank(q.seccion);
      expect(r).toBeGreaterThanOrEqual(last);
      last = r;
    }
  });

  it('starts with the filosofia section', () => {
    expect(preguntaEn(0)?.seccion).toBe('filosofia');
  });

  it('returns the question at a cursor, and null past the end', () => {
    expect(preguntaEn(0)).toBe(MANIFIESTO_GUIA[0]);
    const last = totalPreguntas() - 1;
    expect(preguntaEn(last)).toBe(MANIFIESTO_GUIA[last]);
    expect(preguntaEn(totalPreguntas())).toBeNull();
    expect(preguntaEn(-1)).toBeNull();
  });
});
