import type { EstadoIntentos } from '../db/intentosLogin.js';

// ---------------------------------------------------------------------------
// Login rate-limit policy (pure). A key (ip|usuario) gets MAX_INTENTOS attempts per
// VENTANA_MS; further ones are blocked until the window ends. A
// successful login clears the key, so a legitimate user is never stuck, and the
// block is temporary (no permanent lockout, so a third party cannot lock someone
// out by spamming their username).
// ---------------------------------------------------------------------------

export const MAX_INTENTOS = 5;
export const VENTANA_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Seconds to wait, or 0 when this attempt may go on. `estado` already counts it.
 * Never 0 while over the limit: the database, not this clock, ends the window.
 */
export function segundosDeEspera(estado: EstadoIntentos, ahora: number = Date.now()): number {
  if (estado.intentos <= MAX_INTENTOS) return 0;
  const fin = new Date(estado.ventanaInicio).getTime() + VENTANA_MS;
  return Math.max(1, Math.ceil((fin - ahora) / 1000));
}

/** Build the throttle key. The identifier is attacker-controlled, so its length is capped. */
export function claveLimite(ip: string, identificador: string): string {
  return `${ip || 'sin-ip'}|${identificador.trim().toLowerCase().slice(0, 200)}`;
}

/** Run a secondary step whose failure is logged but must not fail the request. */
export async function sinFallar<T>(que: string, paso: () => Promise<T>): Promise<T | undefined> {
  try {
    return await paso();
  } catch (e) {
    console.error(`${que} (ignored):`, e instanceof Error ? e.message : e);
    return undefined;
  }
}
