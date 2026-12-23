import type { EstadoIntentos } from '../db/intentosLogin.js';

// ---------------------------------------------------------------------------
// Login rate-limit policy (pure). After MAX_INTENTOS failed attempts for a key
// (ip|usuario) within VENTANA_MS, the key is blocked until the window ends. A
// successful login clears the key, so a legitimate user is never stuck, and the
// block is temporary (no permanent lockout, so a third party cannot lock someone
// out by spamming their username).
// ---------------------------------------------------------------------------

export const MAX_INTENTOS = 5;
export const VENTANA_MS = 15 * 60 * 1000; // 15 minutes

/** Seconds the key must wait before trying again, or 0 when it may attempt now. */
export function segundosDeEspera(estado: EstadoIntentos | null, ahora: number = Date.now()): number {
  if (!estado || estado.intentos < MAX_INTENTOS) return 0;
  const fin = new Date(estado.ventanaInicio).getTime() + VENTANA_MS;
  return Math.max(0, Math.ceil((fin - ahora) / 1000));
}

/** Build the throttle key from the caller IP and the submitted identifier. */
export function claveLimite(ip: string, identificador: string): string {
  return `${ip || 'sin-ip'}|${identificador.trim().toLowerCase()}`;
}
