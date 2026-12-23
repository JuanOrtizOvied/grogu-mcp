import { describe, it, expect } from 'vitest';
import { segundosDeEspera, claveLimite, MAX_INTENTOS, VENTANA_MS } from './rateLimit.js';

describe('segundosDeEspera', () => {
  const ahora = Date.UTC(2027, 0, 1, 12, 0, 0);
  const estado = (intentos: number, msAtras: number) => ({
    intentos,
    ventanaInicio: new Date(ahora - msAtras).toISOString(),
  });

  it('is 0 with no state or below the threshold', () => {
    expect(segundosDeEspera(null, ahora)).toBe(0);
    expect(segundosDeEspera(estado(MAX_INTENTOS - 1, 0), ahora)).toBe(0);
  });

  it('blocks for the rest of the window once the threshold is hit', () => {
    // Window started 5 minutes ago; 10 remain of a 15-minute window.
    const r = segundosDeEspera(estado(MAX_INTENTOS, 5 * 60 * 1000), ahora);
    expect(r).toBe((VENTANA_MS - 5 * 60 * 1000) / 1000);
  });

  it('is 0 again once the window has fully elapsed', () => {
    expect(segundosDeEspera(estado(MAX_INTENTOS + 3, VENTANA_MS + 1000), ahora)).toBe(0);
  });
});

describe('claveLimite', () => {
  it('combines ip and a normalized (trimmed, lowercased) identifier', () => {
    expect(claveLimite('1.2.3.4', '  Ana@X.com ')).toBe('1.2.3.4|ana@x.com');
  });
  it('falls back to a placeholder when the ip is missing', () => {
    expect(claveLimite('', 'ana')).toBe('sin-ip|ana');
  });
});
