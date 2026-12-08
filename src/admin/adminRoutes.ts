import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import type { AccessTokenIdentity, AccessTokenRow } from '../db/accessTokens.js';
import type { InvestorSummary } from '../db/investors.js';
import type { InvestorDetail } from './investorData.js';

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
  /** Investor console (read-only). Absent → the console links/pages are hidden/404. */
  listInvestors?: () => Promise<InvestorSummary[]>;
  getInvestor?: (userId: string) => Promise<InvestorDetail | null>;
  /** Decrypt a stored token blob to its raw token (for "copy URL"); null if unrecoverable. Absent → no per-row copy. */
  decryptToken?: (enc: string | null) => string | null;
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

interface AdminPageCtx {
  publicUrl: string;
  decryptToken?: (enc: string | null) => string | null;
  createdUrl?: string;
  createdFor?: string;
  error?: string;
}

const COPY_SCRIPT = `<script>
document.addEventListener('click', function (e) {
  var b = e.target.closest && e.target.closest('button.copy');
  if (!b) return;
  navigator.clipboard.writeText(b.getAttribute('data-url')).then(function () {
    var prev = b.textContent; b.textContent = '¡Copiado!';
    setTimeout(function () { b.textContent = prev; }, 1500);
  });
});
</script>`;

function copyButton(url: string): string {
  return `<button type="button" class="copy" data-url="${esc(url)}">Copiar URL</button>`;
}

/** The connector URL for a row, or null when the token is not recoverable. */
function rowUrl(ctx: AdminPageCtx, t: AccessTokenRow): string | null {
  if (!t.activo || !ctx.decryptToken || !t.token_enc) return null;
  const raw = ctx.decryptToken(t.token_enc);
  return raw ? `${ctx.publicUrl}/mcp/${encodeURIComponent(raw)}` : null;
}

function adminPage(tokens: AccessTokenRow[], ctx: AdminPageCtx): string {
  const created = ctx.createdUrl
    ? `<div class="banner ok">
         <strong>URL creada para ${esc(ctx.createdFor)}.</strong> Enviála por un canal seguro.
         <div class="url">${esc(ctx.createdUrl)}</div>
         ${copyButton(ctx.createdUrl)}
       </div>`
    : '';
  const err = ctx.error ? `<div class="banner err">${esc(ctx.error)}</div>` : '';

  const rows =
    tokens.length === 0
      ? `<tr><td colspan="7">Sin accesos emitidos todavía.</td></tr>`
      : tokens
          .map((t) => {
            const estado = t.activo
              ? `<form method="post" action="/admin/tokens/deactivate" onsubmit="return confirm('¿Desactivar este acceso?')">
                   <input type="hidden" name="subject" value="${esc(t.subject)}">
                   <button type="submit">Desactivar</button>
                 </form>`
              : '<span class="off">desactivado</span>';
            const url = rowUrl(ctx, t);
            const urlCell = url
              ? copyButton(url)
              : t.activo
                ? '<span class="off">no recuperable</span>'
                : '';
            return `<tr class="${t.activo ? '' : 'off'}">
              <td>${esc(t.nombre)} ${esc(t.apellidos)}</td>
              <td>${esc(t.email)}</td>
              <td>${esc(t.empresa ?? '')}</td>
              <td>${esc(t.created_at ?? '')}</td>
              <td><code>${esc(t.subject)}</code></td>
              <td>${urlCell}</td>
              <td>${estado}</td>
            </tr>`;
          })
          .join('');

  return `<h1>Administración de accesos</h1>
<form method="post" action="/admin/logout" style="float:right;margin:0"><button type="submit">Salir</button></form>
<p><a href="/admin/investors">Ver inversionistas →</a></p>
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
  <thead><tr><th>Persona</th><th>Email</th><th>Empresa</th><th>Creado</th><th>Subject</th><th>URL</th><th>Estado</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
${COPY_SCRIPT}`;
}

function tokenStatus(activo: boolean | null): string {
  if (activo === null) return '<span class="off">sin token</span>';
  return activo ? 'activo' : '<span class="off">desactivado</span>';
}

function personName(i: InvestorSummary): string {
  const full = `${i.nombre ?? ''} ${i.apellidos ?? ''}`.trim();
  return full || i.display_name || '—';
}

function investorsPage(list: InvestorSummary[]): string {
  const rows =
    list.length === 0
      ? `<tr><td colspan="5">Sin inversionistas todavía.</td></tr>`
      : list
          .map(
            (i) => `<tr class="${i.activo === false ? 'off' : ''}">
              <td><a href="/admin/investors/${encodeURIComponent(i.userId)}">${esc(personName(i))}</a></td>
              <td>${esc(i.tokenEmail ?? i.email ?? '')}</td>
              <td>${esc(i.empresa ?? '')}</td>
              <td>${esc(i.created_at)}</td>
              <td>${tokenStatus(i.activo)}</td>
            </tr>`,
          )
          .join('');
  return `<h1>Inversionistas</h1>
<p><a href="/admin">← Volver a accesos</a></p>
<table>
  <thead><tr><th>Persona</th><th>Email</th><th>Empresa</th><th>Primer uso</th><th>Token</th></tr></thead>
  <tbody>${rows}</tbody>
</table>`;
}

function section(title: string, inner: string): string {
  return `<h2>${esc(title)}</h2>${inner}`;
}

function portfolioTable(d: InvestorDetail): string {
  if (d.posiciones.length === 0) return '<p>Sin portafolio guardado.</p>';
  const rows = d.posiciones
    .map(
      (p) => `<tr>
        <td>${esc(p.n)}</td>
        <td>${esc(p.c)}</td>
        <td>${esc(p.g)}</td>
        <td>${esc(p.liq)}</td>
        <td>${esc(p.a)}%</td>
      </tr>`,
    )
    .join('');
  return `<p><em>Montos no disponibles (confidenciales): solo ponderaciones.</em></p>
<table><thead><tr><th>Producto</th><th>Clase</th><th>Geografía</th><th>Liquidez</th><th>Ponderación</th></tr></thead>
<tbody>${rows}</tbody></table>`;
}

function interactionsTable(d: InvestorDetail): string {
  if (d.interactions.length === 0) return '<p>Sin interacciones registradas.</p>';
  const rows = d.interactions
    .map((it) => {
      const args = (() => {
        try {
          const s = JSON.stringify(it.args);
          return s && s.length > 600 ? s.slice(0, 600) + '…' : (s ?? '');
        } catch {
          return '';
        }
      })();
      return `<tr><td>${esc(it.created_at)}</td><td><code>${esc(it.tool)}</code></td><td><code>${esc(args)}</code></td></tr>`;
    })
    .join('');
  return `<table><thead><tr><th>Fecha</th><th>Herramienta</th><th>Argumentos (saneados)</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function manifestoBlock(d: InvestorDetail): string {
  if (!d.manifesto) return '<p>Sin manifiesto.</p>';
  const secs = Object.entries(d.manifesto.secciones)
    .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v) || '<span class="off">(vacío)</span>'}</dd>`)
    .join('');
  const versions = d.manifestoVersions
    .map((v) => `<li>v${esc(v.version)} — ${esc(v.titulo)} (${esc(v.createdAt)})</li>`)
    .join('');
  return `<p><strong>${esc(d.manifesto.titulo)}</strong> (v${esc(d.manifesto.version)}, ${esc(d.manifesto.createdAt)})</p>
<dl>${secs}</dl>
${versions ? `<p>Versiones:</p><ul>${versions}</ul>` : ''}`;
}

function interviewBlock(d: InvestorDetail): string {
  const iv = d.interview;
  if (!iv || (iv.answers.length === 0 && !iv.pending)) return '<p>Sin entrevista en curso.</p>';
  const answers = iv.answers
    .map((a) => `<li><strong>${esc(a.seccion)}</strong>: ${esc(a.pregunta)} → ${esc(a.respuesta)}</li>`)
    .join('');
  const pending = iv.pending
    ? `<p>Pregunta pendiente (${esc(iv.pending.seccion)}): ${esc(iv.pending.pregunta)}</p>`
    : '';
  return `${answers ? `<ul>${answers}</ul>` : ''}${pending}`;
}

function investorDetailPage(d: InvestorDetail): string {
  const i = d.investor;
  return `<h1>${esc(personName(i))}</h1>
<p><a href="/admin/investors">← Volver a inversionistas</a></p>
${section('Identidad', `<dl>
  <dt>Email</dt><dd>${esc(i.tokenEmail ?? i.email ?? '')}</dd>
  <dt>Empresa</dt><dd>${esc(i.empresa ?? '')}</dd>
  <dt>Subject</dt><dd><code>${esc(i.oauth_sub)}</code></dd>
  <dt>Primer uso</dt><dd>${esc(i.created_at)}</dd>
  <dt>Token</dt><dd>${tokenStatus(i.activo)}</dd>
</dl>`)}
${section('Portafolio', portfolioTable(d))}
${section('Interacciones', interactionsTable(d))}
${section('Manifiesto', manifestoBlock(d))}
${section('Entrevista del manifiesto', interviewBlock(d))}`;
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

  const pageCtx = (): AdminPageCtx => ({ publicUrl: deps.publicUrl, decryptToken: deps.decryptToken });

  if (pathname === '/admin' && method === 'GET') {
    return page('Administración de accesos', adminPage(await deps.listAccessTokens(), pageCtx()));
  }

  if (pathname === '/admin/investors' && method === 'GET') {
    const investors = deps.listInvestors ? await deps.listInvestors() : [];
    return page('Inversionistas', investorsPage(investors));
  }

  if (pathname.startsWith('/admin/investors/') && method === 'GET') {
    const userId = decodeURIComponent(pathname.slice('/admin/investors/'.length));
    const detail = deps.getInvestor ? await deps.getInvestor(userId) : null;
    if (!detail) {
      return page(
        'Inversionista',
        '<h1>Inversionista</h1><p>No encontrado.</p><p><a href="/admin/investors">← Volver</a></p>',
        404,
      );
    }
    return page('Inversionista', investorDetailPage(detail));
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
        adminPage(await deps.listAccessTokens(), {
          ...pageCtx(),
          error: 'Nombre, apellidos y email son obligatorios.',
        }),
        400,
      );
    }
    const rawToken = (deps.generateToken ?? defaultGenerateToken)();
    await deps.registerAccessToken(rawToken, { nombre, apellidos, email, empresa, notas });
    const createdUrl = `${deps.publicUrl}/mcp/${encodeURIComponent(rawToken)}`;
    return page(
      'Administración de accesos',
      adminPage(await deps.listAccessTokens(), {
        ...pageCtx(),
        createdUrl,
        createdFor: `${nombre} ${apellidos}`,
      }),
    );
  }

  if (pathname === '/admin/tokens/deactivate' && method === 'POST') {
    const subject = String((await request.formData()).get('subject') ?? '').trim();
    if (subject) await deps.deactivateAccessToken(subject);
    return redirect('/admin');
  }

  return page('Administración de accesos', loginPage('Ruta no encontrada.'), 404);
}
