import { describe, it, expect } from 'vitest';
import { parseRoster } from './roster.js';

describe('parseRoster', () => {
  it('parses TAB-separated nombre/apellidos, keeping spaces inside each', () => {
    const r = parseRoster('Geraldo\tArosemena Hague\nDerek Francis\tMichell Lopez de Romaña');
    expect(r.rows).toEqual([
      { nombre: 'Geraldo', apellidos: 'Arosemena Hague', email: null, empresa: null },
      { nombre: 'Derek Francis', apellidos: 'Michell Lopez de Romaña', email: null, empresa: null },
    ]);
    expect(r.skipped).toEqual([]);
  });

  it('skips a header row and blank lines', () => {
    const r = parseRoster('Nombre\tApellidos\n\nJuan\tMoreyra\n   \n');
    expect(r.rows).toEqual([{ nombre: 'Juan', apellidos: 'Moreyra', email: null, empresa: null }]);
    expect(r.skipped).toEqual([]);
  });

  it('accepts 2+ spaces as a column separator too', () => {
    const r = parseRoster('Jose    Benavides Ratto');
    expect(r.rows).toEqual([{ nombre: 'Jose', apellidos: 'Benavides Ratto', email: null, empresa: null }]);
  });

  it('reads optional email and empresa columns', () => {
    const r = parseRoster('Ana\tLopez\tana@x.io\tAcme');
    expect(r.rows[0]).toEqual({ nombre: 'Ana', apellidos: 'Lopez', email: 'ana@x.io', empresa: 'Acme' });
  });

  it('skips rows missing nombre or apellidos, with a reason', () => {
    const r = parseRoster('SoloNombre\nMario\tVilla Portillo');
    expect(r.rows).toEqual([{ nombre: 'Mario', apellidos: 'Villa Portillo', email: null, empresa: null }]);
    expect(r.skipped).toHaveLength(1);
    expect(r.skipped[0].line).toBe('SoloNombre');
  });

  it('returns empty for empty input', () => {
    expect(parseRoster('   \n  ')).toEqual({ rows: [], skipped: [] });
  });
});
