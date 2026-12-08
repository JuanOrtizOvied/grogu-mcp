import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import type { AccessTokenIdentity, AccessTokenRow } from '../db/accessTokens.js';

/**
 * ADMIN-ONLY token provisioning UI, served on /admin — completely separate from
 * the MCP endpoint (/mcp). Claude and ChatGPT only speak MCP over /mcp and never
 * reach this route. An admin logs in with a shared secret (ADMIN_SECRET), mints a
 * per-person connector URL, and can deactivate tokens. The raw token is shown once
 * and never stored (only its hash/subject lands in the DB, via registerAccessToken).
 *
 * Everything external is injected, so the route is unit-testable without the DB.
 */
export interface AdminDeps {
  /** The admin login secret. When absent, /admin is disabled (503). */
  adminSecret?: string;
  publicUrl: string;
  registerAccessToken: (rawToken: string, identity: AccessTokenIdentity) => Promise<string>;
  listAccessTokens: () => Promise<AccessTokenRow[]>;
  deactivateAccessToken: (subject: string) => Promise<void>;
  /** Injectable for tests; defaults to a random UUID. */
  generateToken?: () => string;
}

const COOKIE = 'grogu_admin';
const COOKIE_ATTRS = 'HttpOnly; Secure; SameSite=Strict; Path=/admin';

function sha256(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

/** Constant-time compare, length-safe (both sides hashed to a fixed width first). */
function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

/** The opaque cookie value for a secret — never the raw secret itself. */
function cookieValue(secret: string): string {
  return createHash('sha256').update('grogu-admin-cookie:' + secret).digest('hex');
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function isAuthed(request: Request, secret: string): boolean {
  const c = parseCookies(request.headers.get('Cookie'))[COOKIE];
  return typeof c === 'string' && c.length > 0 && safeEqual(c, cookieValue(secret));
}

function esc(v: unknown): string {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const defaultGenerateToken = (): string => randomUUID() + '-' + randomUUID();

function page(title: string, body: string, status = 200, headers: Record<string, string> = {}): Response {
  const doc = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, sans-serif; max-width: 860px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; }
  h1 { font-size: 1.4rem; } label { display:block; margin:.6rem 0 .2rem; font-weight:600; font-size:.9rem; }
  input, textarea { width:100%; padding:.5rem; box-sizing:border-box; font:inherit; }
  button { margin-top:1rem; padding:.55rem 1rem; font:inherit; cursor:pointer; }
  table { width:100%; border-collapse:collapse; margin-top:1.5rem; font-size:.9rem; }
  th,td { text-align:left; padding:.4rem .5rem; border-bottom:1px solid #8884; }
  .banner { padding:.8rem 1rem; border-radius:.4rem; margin:1rem 0; }
  .ok { background:#1f8b4c22; border:1px solid #1f8b4c88; }
  .err { background:#c0392b22; border:1px solid #c0392b88; }
  .url { font-family:ui-monospace,monospace; word-break:break-all; user-select:all; }
  .off { opacity:.5; }
</style></head><body>${body}</body></html>`;
  return new Response(doc, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers },
  });
}

function loginPage(error?: string): string {
  return `<h1>Administración de accesos</h1>
${error ? `<div class="banner err">${esc(error)}</div>` : ''}
<form method="post" action="/admin/login">
  <label for="secret">Secreto de administrador</label>
  <input id="secret" name="secret" type="password" autocomplete="current-password" autofocus>
  <button type="submit">Ingresar</button>
</form>`;
}

function adminPage(
  tokens: AccessTokenRow[],
  notice?: { createdUrl?: string; createdFor?: string; error?: string },
): string {
  const created = notice?.createdUrl
    ? `<div class="banner ok">
         <strong>URL creada para ${esc(notice.createdFor)}.</strong> Se muestra UNA sola vez —
         copiala y enviála por un canal seguro. No queda guardada.
         <div class="url">${esc(notice.createdUrl)}</div>
       </div>`
    : '';
  const err = notice?.error ? `<div class="banner err">${esc(notice.error)}</div>` : '';

  const rows =
    tokens.length === 0
      ? `<tr><td colspan="6">Sin accesos emitidos todavía.</td></tr>`
      : tokens
          .map((t) => {
            const estado = t.activo
              ? `<form method="post" action="/admin/tokens/deactivate" onsubmit="return confirm('¿Desactivar este acceso?')">
                   <input type="hidden" name="subject" value="${esc(t.subject)}">
                   <button type="submit">Desactivar</button>
                 </form>`
              : '<span class="off">desactivado</span>';
            return `<tr class="${t.activo ? '' : 'off'}">
              <td>${esc(t.nombre)} ${esc(t.apellidos)}</td>
              <td>${esc(t.email)}</td>
              <td>${esc(t.empresa ?? '')}</td>
              <td>${esc(t.created_at ?? '')}</td>
              <td><code>${esc(t.subject)}</code></td>
              <td>${estado}</td>
            </tr>`;
          })
          .join('');

  return `<h1>Administración de accesos</h1>
<form method="post" action="/admin/logout" style="float:right;margin:0"><button type="submit">Salir</button></form>
${created}${err}
<h2>Emitir nueva URL de acceso</h2>
<form method="post" action="/admin/tokens">
  <label for="nombre">Nombre *</label><input id="nombre" name="nombre" required>
  <label for="apellidos">Apellidos *</label><input id="apellidos" name="apellidos" required>
  <label for="email">Email *</label><input id="email" name="email" type="email" required>
  <label for="empresa">Empresa</label><input id="empresa" name="empresa">
  <label for="notas">Notas</label><textarea id="notas" name="notas" rows="2"></textarea>
  <button type="submit">Crear URL</button>
</form>
<h2>Accesos emitidos</h2>
<table>
  <thead><tr><th>Persona</th><th>Email</th><th>Empresa</th><th>Creado</th><th>Subject</th><th>Estado</th></tr></thead>
  <tbody>${rows}</tbody>
</table>`;
}

const redirect = (location: string, extra: Record<string, string> = {}): Response =>
  new Response(null, { status: 303, headers: { Location: location, ...extra } });

export async function handleAdmin(request: Request, deps: AdminDeps): Promise<Response> {
  const secret = deps.adminSecret;
  if (!secret) {
    return page('Admin deshabilitado', '<h1>Administración deshabilitada</h1><p>Falta configurar <code>ADMIN_SECRET</code>.</p>', 503);
  }

  const { pathname } = new URL(request.url);
  const method = request.method;

  if (pathname === '/admin/login' && method === 'POST') {
    const provided = String((await request.formData()).get('secret') ?? '');
    if (!safeEqual(provided, secret)) return page('Administración de accesos', loginPage('Secreto incorrecto.'), 401);
    return redirect('/admin', { 'Set-Cookie': `${COOKIE}=${cookieValue(secret)}; ${COOKIE_ATTRS}; Max-Age=28800` });
  }

  if (pathname === '/admin/logout' && method === 'POST') {
    return redirect('/admin', { 'Set-Cookie': `${COOKIE}=; ${COOKIE_ATTRS}; Max-Age=0` });
  }

  // Every route below requires a valid session cookie.
  if (!isAuthed(request, secret)) {
    if (pathname === '/admin' && method === 'GET') return page('Administración de accesos', loginPage());
    return page('Administración de accesos', loginPage('Iniciá sesión para continuar.'), 401);
  }

  if (pathname === '/admin' && method === 'GET') {
    return page('Administración de accesos', adminPage(await deps.listAccessTokens()));
  }

  if (pathname === '/admin/tokens' && method === 'POST') {
    const f = await request.formData();
    const nombre = String(f.get('nombre') ?? '').trim();
    const apellidos = String(f.get('apellidos') ?? '').trim();
    const email = String(f.get('email') ?? '').trim();
    const empresa = String(f.get('empresa') ?? '').trim() || null;
    const notas = String(f.get('notas') ?? '').trim() || null;
    if (!nombre || !apellidos || !email) {
      return page(
        'Administración de accesos',
        adminPage(await deps.listAccessTokens(), { error: 'Nombre, apellidos y email son obligatorios.' }),
        400,
      );
    }
    const rawToken = (deps.generateToken ?? defaultGenerateToken)();
    await deps.registerAccessToken(rawToken, { nombre, apellidos, email, empresa, notas });
    const createdUrl = `${deps.publicUrl}/mcp/${encodeURIComponent(rawToken)}`;
    return page(
      'Administración de accesos',
      adminPage(await deps.listAccessTokens(), { createdUrl, createdFor: `${nombre} ${apellidos}` }),
    );
  }

  if (pathname === '/admin/tokens/deactivate' && method === 'POST') {
    const subject = String((await request.formData()).get('subject') ?? '').trim();
    if (subject) await deps.deactivateAccessToken(subject);
    return redirect('/admin');
  }

  return page('Administración de accesos', loginPage('Ruta no encontrada.'), 404);
}
