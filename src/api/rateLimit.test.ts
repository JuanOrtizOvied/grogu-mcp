import { describe, it, expect } from 'vitest';
import { segundosDeEspera, claveLimite, MAX_INTENTOS, VENTANA_MS } from './rateLimit.js';

describe('segundosDeEspera', () => {
  const ahora = Date.UTC(2027, 0, 1, 12, 0, 0);
  const estado = (intentos: number, msAtras: number) => ({
    intentos,
    ventanaInicio: new Date(ahora - msAtras).toISOString(),
  });

  it('lets the first MAX_INTENTOS attempts through (the count includes the current one)', () => {
    expect(segundosDeEspera(estado(1, 0), ahora)).toBe(0);
    expect(segundosDeEspera(estado(MAX_INTENTOS, 0), ahora)).toBe(0);
  });

  it('blocks the next one for the rest of the window', () => {
    // Window started 5 minutes ago; 10 remain of a 15-minute window.
    const r = segundosDeEspera(estado(MAX_INTENTOS + 1, 5 * 60 * 1000), ahora);
    expect(r).toBe((VENTANA_MS - 5 * 60 * 1000) / 1000);
  });

  it('never lets a blocked key through because of clock skew with the database', () => {
    // The database decides when a window ends (it resets the count); here the count is still over.
    expect(segundosDeEspera(estado(MAX_INTENTOS + 1, VENTANA_MS + 1000), ahora)).toBe(1);
  });
});

describe('claveLimite', () => {
  it('combines ip and a normalized (trimmed, lowercased) identifier', () => {
    expect(claveLimite('1.2.3.4', '  Ana@X.com ')).toBe('1.2.3.4|ana@x.com');
  });
  it('caps the length: the identifier is attacker-controlled', () => {
    expect(claveLimite('1.2.3.4', 'a'.repeat(10_000)).length).toBeLessThan(300);
  });
  it('falls back to a placeholder when the ip is missing', () => {
    expect(claveLimite('', 'ana')).toBe('sin-ip|ana');
  });
});
