import { describe, it, expect } from 'vitest';
import { FICHAS_CASA, publicarFicha } from './canonCasa.js';

const ficha = (id: string | null, over = {}) => ({
  id,
  estado: 'TESIS_SABBI',
  conflicto_flag: true,
  content: 'original',
  contraargumento: 'contra 10.5%',
  aplicabilidad_peru: 'peru 32%',
  ...over,
});

describe('publicarFicha', () => {
  it('gives exactly the approved fichas their own status, with a conflict-of-interest notice', () => {
    expect([...FICHAS_CASA].sort()).toEqual(['RD-002', 'RE-001', 'RE-002', 'RE-004', 'RE-007', 'RE-008', 'RE-009']);
    for (const id of FICHAS_CASA) {
      const r = publicarFicha(ficha(id));
      expect(r.estado).toBe('CASA_PRODUCTO');
      expect(r.aviso).toMatch(/^Conflicto de interés:/);
      expect(r.aviso).toContain('no una recomendación');
    }
  });

  it('keeps the notice on an own-product ficha even if the stored flag is off', () => {
    expect(publicarFicha(ficha('RE-009', { conflicto_flag: false }))).toMatchObject({
      conflicto_flag: true,
      aviso: expect.stringContaining('Conflicto de interés'),
    });
  });

  it('declares that Edifica develops the product RD-002 favours', () => {
    expect(publicarFicha(ficha('RD-002')).aviso).toContain('Edifica desarrolla');
  });

  it('publishes no return figures for the fichas that carried them', () => {
    const re7 = publicarFicha(ficha('RE-007'));
    expect(`${re7.content} ${re7.contraargumento} ${re7.aplicabilidad_peru}`).not.toMatch(/\d/);
    expect(publicarFicha(ficha('RE-002')).aplicabilidad_peru).not.toMatch(/\d/);
    // The 20% is the subordinated tranche (structure), not a return.
    expect(String(publicarFicha(ficha('RE-009')).aplicabilidad_peru).replace('20% subordinado', '')).not.toMatch(/\d/);
  });

  it('keeps the epistemic status of other flagged fichas and only adds the notice', () => {
    const r = publicarFicha(ficha('LIQ-001', { estado: 'ABIERTA' }));
    expect(r.estado).toBe('ABIERTA');
    expect(r.content).toBe('original');
    expect(r.aviso).toMatch(/^Conflicto de interés:/);
  });

  it('leaves unflagged fichas, and fichas without an id, untouched', () => {
    for (const f of [ficha('AA-001', { conflicto_flag: false }), ficha(null, { conflicto_flag: false })]) {
      const r = publicarFicha(f);
      expect(r).toMatchObject({ estado: 'TESIS_SABBI', content: 'original', conflicto_flag: false });
      expect(r.aviso).toBeUndefined();
    }
  });
});
