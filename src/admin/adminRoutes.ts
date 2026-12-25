import { claveLimite, sinFallar } from '../api/rateLimit.js';
import { randomUUID } from 'node:crypto';
import type { AccessTokenIdentity, AccessTokenRow } from '../db/accessTokens.js';
import type { InvestorSummary } from '../db/investors.js';
import { TEMAS } from '../domain/manifiestoConversacion.js';
import {
  TEMAS_INTERACCION,
  describirInteraccion,
  temaDeHerramienta,
  type TemaInteraccion,
} from '../domain/interacciones.js';
import type { ConteoInteracciones, InteractionRow } from '../db/interactions.js';
import { TIPOS_ARCHIVO, type Archivo, type TipoArchivo } from '../db/archivos.js';
import type { ArchivoDetail, InteractionsPage, InvestorDetail } from './investorData.js';
import type { ResultadoMasivo } from './acceso.js';
import { NAVEGACION_SCRIPT } from './navegacion.js';
import { parseRoster } from './roster.js';

/**
 * ADMIN-ONLY console, served on /admin — completely separate from the MCP endpoint
 * (/mcp). Claude and ChatGPT only speak MCP over /mcp and never reach this route. An
 * admin logs in with a username and password (the global admin comes from the env);
 * only accounts with the 'admin' role get in. From here the admin mints connector
 * URLs, resets portfolios/philosophies, and manages login access for each investor.
 *
 * Everything external is injected, so the route is unit-testable without the DB.
 */
export interface AdminDeps {
  /** Validate admin credentials; returns a raw session token on success, null otherwise. Absent → /admin 503. */
  login?: (identificador: string, password: string) => Promise<string | null>;
  /** Resolve a session token to the signed-in admin, or null. Required with `login`. */
  sesion?: (rawToken: string) => Promise<{ username: string } | null>;
  /** Counts this login attempt and returns the seconds to wait (0 = go on). Absent → no limit. */
  loginGate?: (clave: string) => Promise<number>;
  /** Clear the attempts after a successful login. */
  loginOk?: (clave: string) => Promise<void>;
  /** Revoke a session token on logout. */
  logout?: (rawToken: string) => Promise<void>;
  /** Create an investor's login access; returns the username and the one-time password. */
  crearAcceso?: (userId: string, input: { username: string; password?: string }) => Promise<{ username: string; password: string }>;
  /** Create access for every investor that lacks one; returns the created credentials and what was skipped. */
  crearAccesosFaltantes?: () => Promise<ResultadoMasivo>;
  /** Reset an investor's password; returns the new one-time password, or null when there is no account. */
  resetearAcceso?: (userId: string) => Promise<{ username: string; password: string } | null>;
  /** Deactivate an investor's login access (kept, never deleted). */
  desactivarAcceso?: (userId: string) => Promise<void>;
  /** All admin accounts, for the management section. */
  listarAdmins?: () => Promise<Array<{ id: string; username: string; email: string | null; activo: boolean; createdAt: string }>>;
  /** Create another admin account. */
  crearAdmin?: (input: { username: string; email?: string | null; password: string }) => Promise<void>;
  /** Deactivate an admin account by id. */
  desactivarAdmin?: (cuentaId: string) => Promise<void>;
  publicUrl: string;
  registerAccessToken: (rawToken: string, identity: AccessTokenIdentity) => Promise<string>;
  listAccessTokens: () => Promise<AccessTokenRow[]>;
  deactivateAccessToken: (subject: string) => Promise<void>;
  /** Update an issued access's identity by subject. Absent → the edit route is 404. */
  updateAccessToken?: (subject: string, identity: AccessTokenIdentity) => Promise<AccessTokenRow | null>;
  /** Investor console (read-only). Absent → the console links/pages are hidden/404. */
  listInvestors?: () => Promise<InvestorSummary[]>;
  getInvestor?: (userId: string) => Promise<InvestorDetail | null>;
  /** Make the active portfolio or philosophy inactive, deleting nothing. Absent → 404. */
  resetear?: (userId: string, tipo: TipoArchivo) => Promise<boolean>;
  /** Read one inactive portfolio or philosophy. Absent → 404. */
  getArchivo?: (userId: string, archivoId: string) => Promise<ArchivoDetail | null>;
  /** One page of a person's tool calls, optionally for one topic. Absent → 404. */
  getInteractions?: (
    userId: string,
    opts: { tema?: TemaInteraccion; pagina: number },
  ) => Promise<InteractionsPage | null>;
  /**
   * Build the SABBI dashboard Excel for one investor from their stored portfolio
   * (look-through homologation into the existing template). null when the investor
   * has no saved portfolio. `unresolved` lists classifications that could not be
   * mapped (surfaced, never forced into a wrong row). Absent → the download is 404.
   */
  descargarExcelInversionista?: (
    userId: string,
  ) => Promise<{ bytes: Uint8Array; filename: string; unresolved: string[] } | null>;
  /**
   * Recompute and PERSIST the template classification for one investor's stored portfolio
   * (only products that are missing it or were left unresolved). Returns how many products
   * were (re)classified. Absent → the "Clasificar y guardar" button/route is disabled.
   */
  clasificarInversionista?: (userId: string) => Promise<{ candidatos: number; sinResolver: number } | null>;
  /** Decrypt a stored token blob to its raw token (for "copy URL"); null if unrecoverable. Absent → no per-row copy. */
  decryptToken?: (enc: string | null) => string | null;
  /** Injectable for tests; defaults to a random UUID. */
  generateToken?: () => string;
}

const COOKIE = 'grogu_admin';
/**
 * Safari drops Secure cookies on http://localhost, so a valid login would come back to
 * the form. Only plain http on the local machine goes without it.
 */
function cookieAttrs(url: URL): string {
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return `HttpOnly;${local ? '' : ' Secure;'} SameSite=Strict; Path=/admin`;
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


function esc(v: unknown): string {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const defaultGenerateToken = (): string => randomUUID() + '-' + randomUUID();

/** A search box that filters the rows of the table with the given id (client-side). */
function campoBusqueda(tablaId: string): string {
  return `<input type="search" class="buscar" data-filtro="${esc(tablaId)}" placeholder="Buscar en la tabla…" aria-label="Buscar en la tabla">`;
}

/** The lowercased, searchable text of a row (its attributes, no action labels). */
function textoBuscable(...vals: Array<string | null | undefined>): string {
  return esc(vals.filter(Boolean).join(' ').toLowerCase());
}

/** A hidden row shown by the filter when nothing matches the query. */
function filaVacia(colspan: number): string {
  return `<tr data-vacio hidden><td colspan="${colspan}">Sin resultados para la búsqueda.</td></tr>`;
}

/** Read the shared identity fields from a form; empty optionals become null. */
function parseIdentityForm(f: FormData): { nombre: string; apellidos: string; identity: AccessTokenIdentity } {
  const nombre = String(f.get('nombre') ?? '').trim();
  const apellidos = String(f.get('apellidos') ?? '').trim();
  return {
    nombre,
    apellidos,
    identity: {
      nombre,
      apellidos,
      email: String(f.get('email') ?? '').trim() || null,
      empresa: String(f.get('empresa') ?? '').trim() || null,
      notas: String(f.get('notas') ?? '').trim() || null,
    },
  };
}

function page(title: string, body: string, status = 200, headers: Record<string, string> = {}): Response {
  const doc = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  /* SABBI brand palette — SABBI green accent over a neutral surface, light + dark. */
  :root{
    color-scheme: light dark;
    --surface-page:#f5f6f3; --surface-card:#ffffff; --surface-sunken:#eef0ea; --surface-hover:#f3f5ef;
    --text-strong:#1b2a12; --text-body:#3a4433; --text-muted:#6d7668;
    --text-brand:#2e4a1c; --border-subtle:#e7e9e2; --border-default:#d8dbd1;
    --action-primary:#2e4a1c; --action-primary-hover:#263f16; --action-primary-fg:#f6f8f2;
    --accent:#c3ed74; --accent-hover:#b6e65f; --accent-fg:#1b2a12;
    --status-success:#4f8a1f; --status-success-bg:#e9f4d7;
    --status-danger:#bd4329; --status-danger-bg:#f8e5df;
    --focus-ring:rgba(46,74,28,.26);
    --radius-sm:8px; --radius-md:11px; --radius-lg:16px; --radius-pill:999px;
    --shadow-sm:0 1px 2px rgba(27,42,18,.06), 0 2px 8px rgba(27,42,18,.05);
    --shadow-md:0 10px 30px rgba(27,42,18,.10);
  }
  @media (prefers-color-scheme: dark){
    :root{
      --surface-page:#0f130c; --surface-card:#171d12; --surface-sunken:#1e2616; --surface-hover:#202a17;
      --text-strong:#f1f4ea; --text-body:#d7dfcb; --text-muted:#9dae8b;
      --text-brand:#c3ed74; --border-subtle:rgba(244,244,237,.09); --border-default:rgba(244,244,237,.16);
      --action-primary:#c3ed74; --action-primary-hover:#b6e65f; --action-primary-fg:#16210b;
      --status-success:#8fcf52; --status-success-bg:#28391a;
      --status-danger:#ec8d76; --status-danger-bg:#44211a;
      --focus-ring:rgba(195,237,116,.30);
      --shadow-sm:0 1px 2px rgba(0,0,0,.4); --shadow-md:0 12px 34px rgba(0,0,0,.45);
    }
  }
  *{box-sizing:border-box}
  html{-webkit-text-size-adjust:100%}
  body{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Inter,sans-serif;
    background:var(--surface-page); color:var(--text-body); line-height:1.55; margin:0; font-size:15.5px;
    -webkit-font-smoothing:antialiased; text-rendering:optimizeLegibility;}
  /* Header */
  .topbar{position:sticky; top:0; z-index:10; background:var(--surface-card);
    border-bottom:1px solid var(--border-subtle); box-shadow:var(--shadow-sm);}
  .topbar .topbar-inner{max-width:1040px; margin:0 auto; display:flex; align-items:center; gap:.6rem;
    padding:.85rem clamp(1rem,4vw,2rem);}
  .topbar .mark{display:inline-flex; align-items:center; gap:.5rem; font-weight:700; font-size:1.02rem;
    letter-spacing:.04em; color:var(--text-strong); text-transform:uppercase;}
  .topbar .mark::before{content:""; width:.7rem; height:.7rem; border-radius:3px;
    background:var(--action-primary); box-shadow:0 0 0 3px color-mix(in srgb, var(--action-primary) 22%, transparent);}
  .topbar .mark b{color:var(--text-brand); font-weight:700;}
  .topbar a.mark{text-decoration:none;}
  .topbar a.mark:hover{opacity:.82;}
  /* Console shell: a side menu next to the content. It lives inside <main>, so the
     single-page navigation swaps it too and the active section stays in step. */
  .shell{display:flex; gap:clamp(1rem,3vw,1.8rem); align-items:flex-start;}
  .side{flex:0 0 190px; position:sticky; top:72px; display:flex; flex-direction:column; gap:.2rem;
    background:var(--surface-card); border:1px solid var(--border-subtle); border-radius:var(--radius-md);
    padding:.55rem; box-shadow:var(--shadow-sm);}
  .side a{display:block; padding:.6rem .8rem; border-radius:var(--radius-sm); color:var(--text-body);
    text-decoration:none; font-weight:600; font-size:.95rem;}
  .side a:hover{background:var(--surface-hover);}
  .side a[aria-current]{background:var(--surface-sunken); color:var(--text-brand);}
  .side .salir{margin-top:.35rem; padding-top:.5rem; border-top:1px solid var(--border-subtle);}
  .side .salir button{width:100%;}
  .content{flex:1 1 auto; min-width:0;}
  .toolbar{display:flex; flex-wrap:wrap; gap:.6rem; margin:1.1rem 0 0;}
  input.buscar{display:block; width:100%; max-width:340px; margin:0 0 .7rem; padding:.55rem .75rem;
    border:1px solid var(--border-default); border-radius:var(--radius-md); background:var(--surface-card);
    color:var(--text-body); font-size:.95rem;}
  dialog.modal{width:min(560px,92vw); border:1px solid var(--border-default); border-radius:var(--radius-lg);
    padding:1.2rem 1.3rem 1.4rem; background:var(--surface-card); color:var(--text-body); box-shadow:var(--shadow-md);}
  dialog.modal::backdrop{background:color-mix(in srgb, #0c1208 50%, transparent);}
  .modal-head{display:flex; align-items:center; justify-content:space-between; gap:1rem; margin:0 0 .6rem;}
  .modal-head h2{margin:0;}
  button.icon{background:none; border:0; font-size:1.05rem; line-height:1; padding:.3rem .5rem; min-height:auto;
    color:var(--text-muted); cursor:pointer;}
  button.icon:hover{color:var(--text-strong);}
  dialog.modal .card{border:0; padding:0; box-shadow:none; background:none; margin:0;}
  .fila-acciones{display:flex; flex-wrap:wrap; gap:.4rem;}
  td.acciones{white-space:nowrap;}
  main:focus{outline:none;}
  .wrap{max-width:1040px; margin:0 auto; padding:clamp(1.4rem,4vw,2.4rem) clamp(1rem,4vw,2rem) 4rem;}
  h1{font-size:1.7rem; line-height:1.2; color:var(--text-strong); margin:.1rem 0 1.1rem; font-weight:700; letter-spacing:-.01em;}
  h2{font-size:1.12rem; color:var(--text-strong); margin:2.2rem 0 .7rem; font-weight:650; letter-spacing:-.005em;}
  a{color:var(--text-brand); text-decoration:none; font-weight:600;}
  a:hover{text-decoration:underline; text-underline-offset:2px;}
  p{color:var(--text-muted); margin:.5rem 0;}
  label{display:block; margin:.85rem 0 .3rem; font-weight:600; font-size:.82rem; color:var(--text-strong);}
  input,textarea{width:100%; padding:.68rem .8rem; font:inherit; font-size:.95rem; color:var(--text-body);
    background:var(--surface-card); border:1px solid var(--border-default); border-radius:var(--radius-sm);
    transition:border-color .15s, box-shadow .15s;}
  input::placeholder,textarea::placeholder{color:var(--text-muted); opacity:.7;}
  input:focus,textarea:focus{outline:none; border-color:var(--action-primary); box-shadow:0 0 0 3px var(--focus-ring);}
  /* Cards & sections */
  form.card,.card{background:var(--surface-card); border:1px solid var(--border-subtle);
    border-radius:var(--radius-lg); padding:1.4rem 1.5rem; box-shadow:var(--shadow-sm); margin:1.1rem 0; max-width:560px;}
  section{margin:1.4rem 0;}
  /* Buttons */
  button{margin-top:1.1rem; padding:.62rem 1.15rem; font:inherit; font-size:.92rem; font-weight:600; cursor:pointer;
    border:1px solid transparent; border-radius:var(--radius-md); background:var(--action-primary);
    color:var(--action-primary-fg); transition:background .15s, box-shadow .15s, transform .04s; line-height:1.1;}
  button:hover{background:var(--action-primary-hover);}
  button:active{transform:translateY(1px);}
  button:focus-visible{outline:none; box-shadow:0 0 0 3px var(--focus-ring);}
  button.block{width:100%; margin-top:1.3rem; padding:.72rem 1rem;}
  button.copy{background:var(--accent); color:var(--accent-fg); margin:0;}
  button.copy:hover{background:var(--accent-hover);}
  button.secondary{background:transparent; color:var(--text-brand); border-color:var(--border-default); margin:0;}
  button.secondary:hover{background:var(--surface-sunken);}
  button.danger{background:transparent; color:var(--status-danger); border-color:var(--status-danger);
    margin:0; padding:.4rem .75rem; font-size:.85rem;}
  button.danger:hover{background:var(--status-danger-bg);}
  /* Tables */
  table{width:100%; border-collapse:separate; border-spacing:0; margin-top:.7rem; font-size:.9rem;
    background:var(--surface-card); border:1px solid var(--border-subtle); border-radius:var(--radius-md); overflow:hidden;}
  th,td{text-align:left; padding:.7rem .85rem; border-bottom:1px solid var(--border-subtle); vertical-align:top;}
  thead th{background:var(--surface-sunken); color:var(--text-muted); font-size:.7rem; font-weight:700;
    text-transform:uppercase; letter-spacing:.06em; position:sticky; top:0;}
  tbody tr:last-child td{border-bottom:none;}
  tbody tr{transition:background .12s;}
  tbody tr:hover{background:var(--surface-hover);}
  /* Inline code & copyable URL */
  code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:.82em; color:var(--text-body);
    background:var(--surface-sunken); padding:.12rem .4rem; border-radius:5px; word-break:break-all;}
  .url{font-family:ui-monospace,SFMono-Regular,Menlo,monospace; word-break:break-all; user-select:all;
    background:var(--surface-sunken); border:1px solid var(--border-subtle); border-radius:var(--radius-sm);
    padding:.6rem .75rem; margin:.5rem 0; font-size:.85rem; color:var(--text-body); display:block;}
  /* Banners */
  .banner{padding:.9rem 1.05rem; border-radius:var(--radius-md); margin:1.1rem 0; border:1px solid transparent;
    display:flex; flex-direction:column; gap:.5rem; box-shadow:var(--shadow-sm);}
  .banner.ok{background:var(--status-success-bg); border-color:color-mix(in srgb,var(--status-success) 45%,transparent); color:var(--text-strong);}
  .banner.err{background:var(--status-danger-bg); border-color:color-mix(in srgb,var(--status-danger) 50%,transparent); color:var(--text-strong);}
  .off{opacity:.5;}
  dl{margin:.6rem 0; display:grid; grid-template-columns:minmax(130px,auto) 1fr; gap:.45rem 1.4rem;}
  dt{color:var(--text-muted); font-weight:600; font-size:.82rem;}
  dd{margin:0; color:var(--text-body); word-break:break-word;}
  ul{margin:.4rem 0 .4rem 1.1rem; color:var(--text-body);}
  li{margin:.3rem 0;}
  em{color:var(--text-muted);}
  strong{color:var(--text-strong);}
  /* Login */
  .auth{min-height:calc(100vh - 160px); display:grid; place-items:center;}
  .auth-card{background:var(--surface-card); border:1px solid var(--border-subtle); border-radius:var(--radius-lg);
    box-shadow:var(--shadow-md); padding:2rem 2rem 2.2rem; width:100%; max-width:390px;}
  .auth-card h1{font-size:1.5rem; margin:.2rem 0 .4rem;}
  .auth-sub{margin:0 0 1.2rem; color:var(--text-muted); font-size:.95rem;}
  /* Mobile: a wide table becomes its own horizontal scroll area instead of pushing the
     whole page sideways; key/value lists stack; tap targets grow. */
  @media (max-width:640px){
    .wrap{padding:1.2rem 1rem 3rem;}
    h1{font-size:1.4rem;}
    h2{font-size:1.05rem;}
    form.card,.card{max-width:none; padding:1.2rem 1.15rem;}
    table{display:block; overflow-x:auto; -webkit-overflow-scrolling:touch;}
    thead th{white-space:nowrap; position:static;}
    dl{grid-template-columns:1fr; gap:.05rem 0;}
    dt{margin-top:.6rem;}
    button{min-height:44px;}
    button.danger{min-height:40px;}
    .auth{min-height:auto; margin-top:1rem;}
    .auth-card{padding:1.5rem 1.3rem;}
    .shell{flex-direction:column;}
    .side{position:static; flex-basis:auto; width:100%; flex-direction:row; overflow-x:auto;
      align-items:center; gap:.3rem;}
    .side a{white-space:nowrap;}
    .side .salir{margin:0 0 0 auto; padding:0; border:0;}
    .side .salir button{width:auto; min-height:40px;}
  }
</style></head><body>
<header class="topbar"><div class="topbar-inner"><a class="mark" href="/admin">SABBI <b>Admin</b></a></div></header>
<main class="wrap" tabindex="-1">${body}</main><script>${NAVEGACION_SCRIPT}</script></body></html>`;
  return new Response(doc, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers },
  });
}

type Seccion = 'accesos' | 'inversionistas' | 'admins';
const SECCIONES: Array<{ id: Seccion; href: string; label: string }> = [
  { id: 'accesos', href: '/admin', label: 'Accesos' },
  { id: 'inversionistas', href: '/admin/investors', label: 'Inversionistas' },
  { id: 'admins', href: '/admin/admins', label: 'Administradores' },
];

/** Wraps a console page with the side menu. The active section is highlighted. */
function shell(activo: Seccion, cuerpo: string): string {
  const items = SECCIONES.map(
    (s) => `<a href="${s.href}"${s.id === activo ? ' aria-current="page"' : ''}>${esc(s.label)}</a>`,
  ).join('\n    ');
  return `<div class="shell">
  <nav class="side" aria-label="Secciones">
    ${items}
    <form class="salir" method="post" action="/admin/logout"><button type="submit" class="secondary">Salir</button></form>
  </nav>
  <div class="content">${cuerpo}</div>
</div>`;
}

function loginPage(error?: string, usuario = ''): string {
  return `<div class="auth">
  <div class="auth-card">
    <h1>Iniciar sesión</h1>
    <p class="auth-sub">Panel de administración de SABBI.</p>
    ${error ? `<div class="banner err" role="alert">${esc(error)}</div>` : ''}
    <form method="post" action="/admin/login" data-falla="No se pudo iniciar sesión. Inténtalo de nuevo.">
      <label for="usuario">Usuario o email</label>
      <input id="usuario" name="usuario" type="text" autocomplete="username" value="${esc(usuario)}"${usuario ? '' : ' autofocus'}>
      <label for="password">Contraseña</label>
      <input id="password" name="password" type="password" autocomplete="current-password"${usuario ? ' autofocus' : ''}>
      <button class="block" type="submit">Ingresar</button>
    </form>
  </div>
</div>`;
}

interface AdminPageCtx {
  publicUrl: string;
  /** Whether identity editing is wired (updateAccessToken present). */
  editable?: boolean;
  decryptToken?: (enc: string | null) => string | null;
  createdUrl?: string;
  createdFor?: string;
  error?: string;
}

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
      ? `<tr data-buscar=""><td colspan="8">Sin accesos emitidos todavía.</td></tr>`
      : tokens
          .map((t) => {
            const estado = t.activo
              ? `<form method="post" action="/admin/tokens/deactivate" onsubmit="return confirm('¿Desactivar este acceso?')">
                   <input type="hidden" name="subject" value="${esc(t.subject)}">
                   <button type="submit" class="danger">Desactivar</button>
                 </form>`
              : '<span class="off">desactivado</span>';
            const url = rowUrl(ctx, t);
            const urlCell = url
              ? copyButton(url)
              : t.activo
                ? '<span class="off">no recuperable</span>'
                : '';
            return `<tr class="${t.activo ? '' : 'off'}" data-buscar="${textoBuscable(t.nombre, t.apellidos, t.email, t.empresa, t.subject, t.activo ? 'activo' : 'desactivado')}">
              <td>${esc(t.nombre)} ${esc(t.apellidos)}</td>
              <td>${esc(t.email)}</td>
              <td>${esc(t.empresa ?? '')}</td>
              <td>${esc(t.created_at ?? '')}</td>
              <td><code>${esc(t.subject)}</code></td>
              <td>${urlCell}</td>
              <td>${estado}</td>
              <td>${ctx.editable ? `<button type="button" data-open="dlg-editar-${esc(t.subject)}">Editar</button>` : ''}</td>
            </tr>`;
          })
          .join('');

  const editar = ctx.editable ? tokens.map(editDialog).join('\n') : '';
  return `<h1>Accesos</h1>
${created}${err}
<h2>Accesos emitidos</h2>
${campoBusqueda('tabla-accesos')}
<table id="tabla-accesos">
  <thead><tr><th>Persona</th><th>Email</th><th>Empresa</th><th>Creado</th><th>Subject</th><th>URL</th><th>Estado</th><th>Acciones</th></tr></thead>
  <tbody>${rows}${filaVacia(8)}</tbody>
</table>
<div class="toolbar">
  <button type="button" data-open="dlg-crear-url">Emitir nueva URL</button>
  <button type="button" class="secondary" data-open="dlg-carga-masiva">Carga masiva</button>
</div>
${modal('dlg-crear-url', 'Emitir nueva URL de acceso', `<form class="card" method="post" action="/admin/tokens">
  <label for="nombre">Nombre *</label><input id="nombre" name="nombre" required>
  <label for="apellidos">Apellidos *</label><input id="apellidos" name="apellidos" required>
  <label for="email">Email</label><input id="email" name="email" type="email">
  <label for="empresa">Empresa</label><input id="empresa" name="empresa">
  <label for="notas">Notas</label><textarea id="notas" name="notas" rows="2"></textarea>
  <button type="submit">Crear URL</button>
</form>`)}
${modal('dlg-carga-masiva', 'Carga masiva', `<form class="card" method="post" action="/admin/tokens/bulk">
  <label for="roster">Una persona por línea — <code>Nombre</code> &lt;TAB&gt; <code>Apellidos</code> (opcional: &lt;TAB&gt;email&lt;TAB&gt;empresa). También sirve con 2+ espacios entre columnas.</label>
  <textarea id="roster" name="roster" rows="8" placeholder="Geraldo&#9;Arosemena Hague&#10;Jose&#9;Benavides Ratto"></textarea>
  <button type="submit">Crear URLs en bloque</button>
</form>`)}
${editar}`;
}

/** A modal dialog with a titled header and a close button. */
function modal(id: string, titulo: string, inner: string): string {
  return `<dialog id="${esc(id)}" class="modal">
  <div class="modal-head"><h2>${esc(titulo)}</h2><button type="button" class="icon" data-close aria-label="Cerrar">✕</button></div>
  ${inner}
</dialog>`;
}

/** Per-row modal to edit an issued access's identity (same fields as a new one). */
function editDialog(t: AccessTokenRow): string {
  return modal(
    `dlg-editar-${t.subject}`,
    'Editar acceso',
    `<form class="card" method="post" action="/admin/tokens/edit">
  <input type="hidden" name="subject" value="${esc(t.subject)}">
  <label>Nombre *<input name="nombre" required value="${esc(t.nombre)}"></label>
  <label>Apellidos *<input name="apellidos" required value="${esc(t.apellidos)}"></label>
  <label>Email<input name="email" type="email" value="${esc(t.email)}"></label>
  <label>Empresa<input name="empresa" value="${esc(t.empresa ?? '')}"></label>
  <label>Notas<textarea name="notas" rows="2">${esc(t.notas ?? '')}</textarea></label>
  <button type="submit">Guardar cambios</button>
</form>`,
  );
}

interface BulkCreated {
  nombre: string;
  apellidos: string;
  url: string;
}

function bulkResultPage(created: BulkCreated[], skipped: Array<{ line: string; reason: string }>): string {
  const allText = created.map((c) => `${c.nombre} ${c.apellidos}\t${c.url}`).join('\n');
  const rows = created
    .map(
      (c) => `<tr>
        <td>${esc(c.nombre)} ${esc(c.apellidos)}</td>
        <td><div class="url">${esc(c.url)}</div></td>
        <td>${copyButton(c.url)}</td>
      </tr>`,
    )
    .join('');
  const skippedBlock =
    skipped.length === 0
      ? ''
      : `<h2>Líneas omitidas (${skipped.length})</h2>
         <ul>${skipped.map((s) => `<li><code>${esc(s.line)}</code> — ${esc(s.reason)}</li>`).join('')}</ul>`;
  const createdBlock =
    created.length === 0
      ? '<p>No se creó ninguna URL.</p>'
      : `<div class="banner ok"><strong>${created.length} URL(s) creada(s).</strong> Enviá cada una por un canal seguro; no se vuelven a mostrar completas.</div>
         <p><button type="button" class="copy" data-url="${esc(allText)}">Copiar todas (Nombre + URL)</button></p>
         <table>
           <thead><tr><th>Persona</th><th>URL del conector</th><th></th></tr></thead>
           <tbody>${rows}</tbody>
         </table>`;
  return `<h1>Carga masiva de accesos</h1>
<p><a href="/admin">← Volver a accesos</a></p>
${createdBlock}
${skippedBlock}`;
}

function tokenStatus(activo: boolean | null): string {
  if (activo === null) return '<span class="off">sin token</span>';
  return activo ? 'activo' : '<span class="off">desactivado</span>';
}

function personName(i: InvestorSummary): string {
  const full = `${i.nombre ?? ''} ${i.apellidos ?? ''}`.trim();
  return full || i.display_name || '—';
}

function investorsPage(list: InvestorSummary[], reseteo: string | null = null, error: string | null = null, editable = false): string {
  const rows =
    list.length === 0
      ? `<tr data-buscar=""><td colspan="7">Sin inversionistas todavía.</td></tr>`
      : list
          .map((i) => {
            const id = encodeURIComponent(i.userId);
            return `<tr class="${i.activo === false ? 'off' : ''}" data-buscar="${textoBuscable(personName(i), i.tokenEmail ?? i.email, i.empresa, i.created_at, i.activo == null ? 'sin token' : i.activo ? 'activo' : 'desactivado')}">
              <td><a href="/admin/investors/${id}">${esc(personName(i))}</a></td>
              <td>${esc(i.tokenEmail ?? i.email ?? '')}</td>
              <td>${esc(i.empresa ?? '')}</td>
              <td>${esc(i.created_at)}</td>
              <td>${tokenStatus(i.activo)}</td>
              <td><a href="/admin/investors/${id}/excel">Excel ↓</a></td>
              <td class="acciones">${investorRowActions(i, editable)}</td>
            </tr>`;
          })
          .join('');
  const editar = editable ? list.filter((i) => i.activo !== null).map((i) => investorEditDialog(i)).join('\n') : '';
  return `<h1>Inversionistas</h1>
${error ? `<div class="banner err" role="alert">${esc(error)}</div>` : ''}
${mensajeReseteo(reseteo)}
<form method="post" action="/admin/investors/acceso-masivo" onsubmit="return confirm('Se creará usuario y contraseña para cada inversionista que todavía no tenga acceso (los que ya tienen no se tocan). Verás las contraseñas una sola vez. ¿Continuar?')" style="margin:0 0 1.2rem">
  <button type="submit">Crear acceso para los inversionistas que faltan</button>
</form>
${campoBusqueda('tabla-inversionistas')}
<table id="tabla-inversionistas">
  <thead><tr><th>Persona</th><th>Email</th><th>Empresa</th><th>Primer uso</th><th>Token</th><th>Portafolio</th><th>Acciones</th></tr></thead>
  <tbody>${rows}${filaVacia(7)}</tbody>
</table>
${editar}`;
}

/** Per-row actions on the investors table: edit identity, reset portfolio, reset manifesto. */
function investorRowActions(i: InvestorSummary, editable: boolean): string {
  const id = encodeURIComponent(i.userId);
  const editar = editable && i.activo !== null ? `<button type="button" data-open="dlg-editar-inv-${esc(i.userId)}">Editar</button>` : '';
  const reset = (tipo: TipoArchivo) =>
    `<form method="post" action="/admin/investors/${id}/resetear/${tipo}" onsubmit="return confirm('${esc(RESET[tipo].confirmar)}')" style="display:inline">
  <input type="hidden" name="volver" value="investors">
  <button type="submit" class="danger">${RESET[tipo].boton}</button>
</form>`;
  return `<div class="fila-acciones">${editar}${reset('portafolio')}${reset('filosofia')}</div>`;
}

/** Per-row modal to edit an investor's identity (the same access-token fields). */
function investorEditDialog(i: InvestorSummary, volver?: string): string {
  return modal(
    `dlg-editar-inv-${i.userId}`,
    `Editar ${personName(i)}`,
    `<form class="card" method="post" action="/admin/investors/${encodeURIComponent(i.userId)}/editar">
  ${volver ? `<input type="hidden" name="volver" value="${esc(volver)}">` : ''}
  <label>Nombre *<input name="nombre" required value="${esc(i.nombre ?? '')}"></label>
  <label>Apellidos *<input name="apellidos" required value="${esc(i.apellidos ?? '')}"></label>
  <label>Email<input name="email" type="email" value="${esc(i.tokenEmail ?? '')}"></label>
  <label>Empresa<input name="empresa" value="${esc(i.empresa ?? '')}"></label>
  <label>Notas<textarea name="notas" rows="2">${esc(i.notas ?? '')}</textarea></label>
  <button type="submit">Guardar cambios</button>
</form>`,
  );
}

/** One-time page listing the credentials created by the bulk action (passwords shown once). */
function accesosMasivoPage(r: ResultadoMasivo): string {
  const creados =
    r.creados.length === 0
      ? '<p>No se creó ningún acceso nuevo.</p>'
      : `<div class="banner ok" role="status">Entrega estas credenciales a cada persona o sistema. Las contraseñas no se guardan y no se volverán a mostrar.</div>
<table><thead><tr><th>Persona</th><th>Usuario</th><th>Contraseña</th></tr></thead><tbody>${r.creados
          .map(
            (c) => `<tr><td>${esc(c.nombre)}</td><td><code>${esc(c.username)}</code></td><td><code class="url">${esc(c.password)}</code></td></tr>`,
          )
          .join('')}</tbody></table>`;
  const omitidos =
    r.omitidos.length === 0
      ? ''
      : section(
          'Omitidos',
          `<table><thead><tr><th>Persona</th><th>Motivo</th></tr></thead><tbody>${r.omitidos
            .map((o) => `<tr><td>${esc(o.nombre)}</td><td>${esc(o.motivo)}</td></tr>`)
            .join('')}</tbody></table>`,
        );
  return `<h1>Accesos creados</h1>
<p><a href="/admin/investors">← Volver a inversionistas</a></p>
${section(`Creados (${r.creados.length})`, creados)}
${omitidos}`;
}

function section(title: string, inner: string): string {
  return `<h2>${esc(title)}</h2>${inner}`;
}

function portfolioTable(d: Pick<InvestorDetail, 'posiciones'>): string {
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

function pct1(fraction: number): string {
  const r = Math.round(fraction * 1000) / 10;
  return (Number.isInteger(r) ? String(r) : r.toFixed(1)) + '%';
}

/** How each product maps into the existing Excel template (categoría › rubro › subcategoría). */
function classificationTable(d: InvestorDetail): string {
  const cls = d.clasificacion ?? [];
  if (cls.length === 0) return '';
  const rows = cls
    .map((c) => {
      const mapeo =
        c.leaves.length === 0
          ? '<span class="off">sin clasificar</span>'
          : c.leaves
              .map(
                (l) =>
                  `${esc(l.categoria)} › ${esc(l.rubro)} › ${esc(l.sub)} <strong>${pct1(l.portion)}</strong>`,
              )
              .join('<br>');
      const pend = c.unresolved.length
        ? `<br><span class="off">sin clasificar: ${c.unresolved.map(esc).join(', ')}</span>`
        : '';
      return `<tr>
        <td>${esc(c.nombre)}</td>
        <td>${pct1(c.peso / 100)}</td>
        <td>${mapeo}${pend}</td>
      </tr>`;
    })
    .join('');
  return `<p><em>Cómo se acomodó cada producto a las categorías/subcategorías del template (% dentro del producto).</em></p>
<table><thead><tr><th>Producto</th><th>Ponderación</th><th>Mapeo al template (Categoría › Rubro › Subcategoría)</th></tr></thead>
<tbody>${rows}</tbody></table>`;
}

const NOMBRE_TEMA: Record<TemaInteraccion, string> = {
  portafolio: 'Portafolio',
  canon: 'Canon',
  manifiesto: 'Manifiesto',
  otros: 'Otros',
};

function urlInteracciones(userId: string, tema?: TemaInteraccion, pagina?: number): string {
  const q = [tema && `tema=${tema}`, pagina && `pagina=${pagina}`].filter(Boolean).join('&');
  return `/admin/investors/${encodeURIComponent(userId)}/interacciones${q ? `?${q}` : ''}`;
}

/** Links to each topic with its count. `actual` is null outside the history page. */
function temasNav(userId: string, conteo: ConteoInteracciones, actual: TemaInteraccion | undefined | null): string {
  const total = TEMAS_INTERACCION.reduce((s, t) => s + conteo[t], 0);
  const item = (texto: string, tema?: TemaInteraccion) =>
    tema === actual && actual !== null
      ? `<strong aria-current="page">${esc(texto)}</strong>`
      : `<a href="${esc(urlInteracciones(userId, tema))}">${esc(texto)}</a>`;
  const temas = TEMAS_INTERACCION.filter((t) => t !== 'otros' || conteo.otros > 0);
  return `<p>${[
    actual === null ? item(`Ver todo el historial (${total})`) : item(`Todas (${total})`),
    ...temas.map((t) => item(`${NOMBRE_TEMA[t]} (${conteo[t]})`, t)),
  ].join(' · ')}</p>`;
}

/** The fichas a canon question returned, collapsed. Nothing for calls that did not record it. */
function resultadoBlock(resultado: unknown): string {
  if (!resultado || typeof resultado !== 'object') return '';
  const r = resultado as { error?: unknown; fichas?: unknown };
  if (r.error) return '<br><span class="off">La búsqueda falló</span>';
  if (!Array.isArray(r.fichas)) return '';
  const n = r.fichas.length;
  if (n === 0) return '<br><span class="off">Sin fichas</span>';
  const filas = (r.fichas as Array<{ estado?: unknown; score?: unknown; texto?: unknown }>)
    .map((f) => `<li><strong>${esc(f?.estado)}</strong> (${pct1(Number(f?.score) || 0)}): ${esc(f?.texto)}</li>`)
    .join('');
  return `<details><summary>${n} ${n === 1 ? 'ficha' : 'fichas'}</summary><ul>${filas}</ul></details>`;
}

const FECHA_PERU = new Intl.DateTimeFormat('es-PE', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'America/Lima',
});

function fechaPeru(v: string): string {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : FECHA_PERU.format(d);
}

function interactionsTable(interactions: InteractionRow[]): string {
  if (interactions.length === 0) return '<p>Sin interacciones registradas.</p>';
  const rows = interactions
    .map(
      (it) => `<tr>
  <td>${esc(fechaPeru(it.created_at))}</td>
  <td>${NOMBRE_TEMA[temaDeHerramienta(it.tool)]}</td>
  <td>${esc(describirInteraccion(it.tool, it.args))}${resultadoBlock(it.resultado)}
    <details><summary>Detalle técnico</summary><code>${esc(it.tool)} ${esc(JSON.stringify(it.args) ?? '')}</code></details></td>
</tr>`,
    )
    .join('');
  return `<table><thead><tr><th>Fecha (Perú)</th><th>Tema</th><th>Qué hizo</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function interactionsPage(d: InteractionsPage): string {
  const { userId } = d.investor;
  const ir = (pagina: number, texto: string) =>
    `<a href="${esc(urlInteracciones(userId, d.tema, pagina))}">${texto}</a>`;
  const paginas =
    d.paginas > 1
      ? `<p>${[
          d.pagina > 1 && ir(d.pagina - 1, '← Más recientes'),
          `Página ${d.pagina} de ${d.paginas}`,
          d.pagina < d.paginas && ir(d.pagina + 1, 'Más antiguas →'),
        ]
          .filter(Boolean)
          .join(' · ')}</p>`
      : '';
  return `<h1>Interacciones de ${esc(personName(d.investor))}</h1>
<p><a href="/admin/investors/${encodeURIComponent(userId)}">← Volver a la ficha</a></p>
${temasNav(userId, d.conteo, d.tema)}
${interactionsTable(d.interactions)}
${paginas}`;
}

function manifestoBlock(d: Pick<InvestorDetail, 'manifesto' | 'manifestoVersions'>): string {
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

const ESTADO_TURNO = { pendiente: 'sin responder', omitida: 'prefirió no contestar', respondida: '' } as const;

/** Topics understood so far, then every exchange. Superseded answers stay visible as history. */
function conversationBlock(d: Pick<InvestorDetail, 'conversacion'>): string {
  const { turnos, temas } = d.conversacion;
  if (turnos.length === 0 && temas.length === 0) return '<p>Sin conversación registrada.</p>';
  const corregidas = new Set(turnos.map((t) => t.reemplazaA).filter(Boolean));
  const filasTemas = TEMAS.map((def) => {
    const t = temas.find((x) => x.tema === def.id);
    return `<tr><td>${esc(def.titulo)}</td><td>${esc(t?.estado.replaceAll('_', ' ') ?? 'sin tocar')}</td><td>${esc(t?.resumen ?? '')}</td><td>${esc(t?.falta ?? '')}</td></tr>`;
  }).join('');
  const filasTurnos = turnos
    .map((t) => {
      const nota = corregidas.has(t.id) ? 'corregida después' : t.reemplazaA ? 'corrección' : ESTADO_TURNO[t.estado];
      return `<tr><td>${esc(t.createdAt)}</td><td>${esc(t.pregunta ?? '(por iniciativa propia)')}</td><td>${esc(t.respuesta ?? '')}</td><td>${esc(nota)}</td></tr>`;
    })
    .join('');
  return `<table><thead><tr><th>Tema</th><th>Estado</th><th>Lo que se sabe</th><th>Falta</th></tr></thead><tbody>${filasTemas}</tbody></table>
<table><thead><tr><th>Fecha</th><th>Pregunta</th><th>Respuesta</th><th>Nota</th></tr></thead><tbody>${filasTurnos}</tbody></table>`;
}

/** "Clasificar y guardar" — shown only when something is still unsaved or unresolved. */
function clasificarButton(d: InvestorDetail): string {
  if (!d.clasificacionPendiente) return '';
  const id = encodeURIComponent(d.investor.userId);
  return `<form method="post" action="/admin/investors/${id}/clasificar" style="margin:.4rem 0 0">
  <button type="submit">Clasificar y guardar</button>
  <em style="margin-left:.7rem">Hay productos sin clasificación guardada o sin resolver.</em>
</form>`;
}

const RESET: Record<TipoArchivo, { boton: string; confirmar: string; inactivo: string }> = {
  portafolio: {
    boton: 'Resetear portafolio',
    confirmar: 'El portafolio actual quedará inactivo y la persona tendrá que compartirlo de nuevo. No se borra nada. ¿Continuar?',
    inactivo: 'Portafolio inactivo',
  },
  filosofia: {
    boton: 'Resetear filosofía',
    confirmar:
      'El manifiesto, sus versiones y toda la conversación quedarán inactivos, y las preguntas empezarán de nuevo. No se borra nada. ¿Continuar?',
    inactivo: 'Filosofía inactiva',
  },
};

/** What the admin reads after a reset; the outcome travels in `?reseteo=`. */
const MENSAJE_RESETEO = new Map<string | null, { clase: 'ok' | 'err'; texto: string }>([
  [
    'portafolio',
    { clase: 'ok', texto: 'El portafolio se desactivó correctamente. No se borró nada: puedes verlo en «Información inactiva».' },
  ],
  [
    'filosofia',
    {
      clase: 'ok',
      texto:
        'El manifiesto y su conversación se desactivaron correctamente. Las preguntas empezarán de nuevo en un chat nuevo. No se borró nada: puedes verlo en «Información inactiva».',
    },
  ],
  ['nada', { clase: 'err', texto: 'No había nada activo que desactivar. No se cambió nada.' }],
  ['error', { clase: 'err', texto: 'No se pudo desactivar. No se cambió nada: vuelve a intentarlo.' }],
]);

/** The script drops the parameter, so reloading later does not repeat an old message. */
function mensajeReseteo(reseteo: string | null): string {
  const m = MENSAJE_RESETEO.get(reseteo);
  if (!m) return '';
  return `<div class="banner ${m.clase}" role="status">${m.texto}</div>
<script>history.replaceState(null, '', location.pathname)</script>`;
}

function resetButton(userId: string, tipo: TipoArchivo): string {
  const { boton, confirmar } = RESET[tipo];
  return `<form method="post" action="/admin/investors/${encodeURIComponent(userId)}/resetear/${tipo}" onsubmit="return confirm('${esc(confirmar)}')" style="margin:.6rem 0">
  <button type="submit">${boton}</button>
</form>`;
}

function archivosList(userId: string, archivos: Archivo[]): string {
  const filas = archivos
    .map(
      (a) =>
        `<li><a href="/admin/investors/${encodeURIComponent(userId)}/inactivo/${encodeURIComponent(a.id)}">${RESET[a.tipo].inactivo}</a> — reseteado el ${esc(fechaPeru(a.createdAt))} (Perú)</li>`,
    )
    .join('');
  return `<p>Lo que esta persona tenía antes de cada reseteo. Se conserva completo, pero el asistente ya no lo usa.</p><ul>${filas}</ul>`;
}

function archivoPage(d: ArchivoDetail): string {
  const { archivo, investor } = d;
  const contenido =
    archivo.tipo === 'portafolio'
      ? section('Portafolio', portfolioTable(d))
      : section('Manifiesto', manifestoBlock(d)) + section('Conversación del manifiesto', conversationBlock(d));
  return `<h1>${RESET[archivo.tipo].inactivo} de ${esc(personName(investor))}</h1>
<p><a href="/admin/investors/${encodeURIComponent(investor.userId)}">← Volver a la ficha</a></p>
<p>Reseteado el ${esc(fechaPeru(archivo.createdAt))} (Perú). Solo lectura: el asistente ya no lo usa.</p>
${contenido}`;
}

const MENSAJE_ACCESO = new Map<string | null, { clase: 'ok' | 'err'; texto: string }>([
  ['desactivado', { clase: 'ok', texto: 'El acceso del inversionista quedó desactivado. No se borró nada.' }],
  ['sin-cuenta', { clase: 'err', texto: 'Este inversionista no tiene un acceso que resetear.' }],
]);

function mensajeAcceso(acceso: string | null): string {
  const m = MENSAJE_ACCESO.get(acceso);
  if (!m) return '';
  return `<div class="banner ${m.clase}" role="status">${m.texto}</div>
<script>history.replaceState(null, '', location.pathname)</script>`;
}

/** The investor's login access: current state plus create / reset / deactivate forms. */
function accesoSection(userId: string, acceso: InvestorDetail['acceso']): string {
  const id = encodeURIComponent(userId);
  if (acceso) {
    const estado = acceso.activo
      ? 'activo'
      : '<span class="off">desactivado</span>';
    const reset = `<form method="post" action="/admin/investors/${id}/acceso/reset" style="display:inline">
  <button type="submit">Resetear contraseña</button>
</form>`;
    const baja = acceso.activo
      ? `<form method="post" action="/admin/investors/${id}/acceso/desactivar" onsubmit="return confirm('El inversionista ya no podrá iniciar sesión ni usar la API. No se borra nada. ¿Continuar?')" style="display:inline; margin-left:.5rem">
  <button type="submit" class="danger">Desactivar acceso</button>
</form>`
      : '';
    return `<dl>
  <dt>Usuario</dt><dd><code>${esc(acceso.username)}</code></dd>
  <dt>Email</dt><dd>${esc(acceso.email ?? '')}</dd>
  <dt>Estado</dt><dd>${estado}</dd>
</dl>
<p>${reset}${baja}</p>`;
  }
  return `<p>Este inversionista todavía no tiene acceso. Crea uno para que pueda autenticarse y para que otro sistema lea su portafolio por la API.</p>
<form class="card" method="post" action="/admin/investors/${id}/acceso/crear">
  <label for="acc-usuario">Usuario (por defecto, su email)</label>
  <input id="acc-usuario" name="usuario" type="text" autocomplete="off">
  <label for="acc-password">Contraseña (en blanco, se genera una)</label>
  <input id="acc-password" name="password" type="text" autocomplete="off">
  <button type="submit">Crear acceso</button>
</form>`;
}

/** One-time page showing a freshly created or reset password. It is not stored and won't be shown again. */
function accesoCredencialPage(investor: InvestorSummary, username: string, password: string, esReset: boolean): string {
  return `<h1>${esReset ? 'Contraseña restablecida' : 'Acceso creado'} para ${esc(personName(investor))}</h1>
<p><a href="/admin/investors/${encodeURIComponent(investor.userId)}">← Volver a la ficha</a></p>
<div class="banner ok" role="status">Entrega estas credenciales a la persona o al sistema. La contraseña no se guarda y no se volverá a mostrar.</div>
<dl>
  <dt>Usuario</dt><dd><code>${esc(username)}</code></dd>
  <dt>Contraseña</dt><dd><code class="url">${esc(password)}</code></dd>
</dl>`;
}

/** Admin accounts: list plus a form to create another one. */
function adminsPage(
  admins: Array<{ id: string; username: string; email: string | null; activo: boolean; createdAt: string }>,
  disponible: boolean,
): string {
  if (!disponible) return `<h1>Administradores</h1><p>La gestión de administradores no está disponible.</p>`;
  const filas = admins
    .map(
      (a) => `<tr data-buscar="${textoBuscable(a.username, a.email, a.activo ? 'activo' : 'desactivado')}">
  <td><code>${esc(a.username)}</code></td>
  <td>${esc(a.email ?? '')}</td>
  <td>${a.activo ? 'activo' : '<span class="off">desactivado</span>'}</td>
  <td>${
    a.activo
      ? `<form method="post" action="/admin/admins/desactivar" onsubmit="return confirm('¿Desactivar a ${esc(a.username)}?')" style="display:inline">
  <input type="hidden" name="id" value="${esc(a.id)}">
  <button type="submit" class="danger">Desactivar</button>
</form>`
      : ''
  }</td>
</tr>`,
    )
    .join('');
  return `<h1>Administradores</h1>
<p>Solo las cuentas de administrador entran a esta plataforma.</p>
${campoBusqueda('tabla-admins')}
<table id="tabla-admins"><thead><tr><th>Usuario</th><th>Email</th><th>Estado</th><th></th></tr></thead><tbody>${filas}${filaVacia(4)}</tbody></table>
<h2>Crear administrador</h2>
<form class="card" method="post" action="/admin/admins/crear">
  <label for="adm-usuario">Usuario</label>
  <input id="adm-usuario" name="usuario" type="text" autocomplete="off">
  <label for="adm-email">Email (opcional)</label>
  <input id="adm-email" name="email" type="email" autocomplete="off">
  <label for="adm-password">Contraseña</label>
  <input id="adm-password" name="password" type="password" autocomplete="new-password">
  <button type="submit">Crear administrador</button>
</form>`;
}

function investorDetailPage(d: InvestorDetail, reseteo: string | null, acceso: string | null, editable = false): string {
  const i = d.investor;
  const puedeEditar = editable && i.activo !== null;
  const hayFilosofia = !!d.manifesto || d.conversacion.turnos.length > 0 || d.conversacion.temas.length > 0;
  return `<h1>${esc(personName(i))}</h1>
<p><a href="/admin/investors">← Volver a inversionistas</a></p>
${mensajeReseteo(reseteo)}
${mensajeAcceso(acceso)}
${section('Identidad', `<dl>
  <dt>Email</dt><dd>${esc(i.tokenEmail ?? i.email ?? '')}</dd>
  <dt>Empresa</dt><dd>${esc(i.empresa ?? '')}</dd>
  <dt>Subject</dt><dd><code>${esc(i.oauth_sub)}</code></dd>
  <dt>Primer uso</dt><dd>${esc(i.created_at)}</dd>
  <dt>Token</dt><dd>${tokenStatus(i.activo)}</dd>
</dl>${puedeEditar ? `<p><button type="button" data-open="dlg-editar-inv-${esc(i.userId)}">Editar</button></p>${investorEditDialog(i, 'detalle')}` : ''}`)}
${section('Acceso del inversionista', accesoSection(i.userId, d.acceso))}
${section(
  'Portafolio',
  `${d.posiciones.length > 0 ? `<p><a href="/admin/investors/${encodeURIComponent(i.userId)}/excel">Descargar Excel ↓</a></p>${clasificarButton(d)}` : ''}${portfolioTable(d)}${d.posiciones.length > 0 ? resetButton(i.userId, 'portafolio') : ''}`,
)}
${(d.clasificacion ?? []).length > 0 ? section('Clasificación según el template', classificationTable(d)) : ''}
${section(
  'Interacciones recientes',
  temasNav(i.userId, d.conteoInteracciones, null) + interactionsTable(d.interactions),
)}
${section('Manifiesto', manifestoBlock(d))}
${section('Conversación del manifiesto', conversationBlock(d))}
${hayFilosofia ? resetButton(i.userId, 'filosofia') : ''}
${d.archivos.length > 0 ? section('Información inactiva', archivosList(i.userId, d.archivos)) : ''}`;
}

const redirect = (location: string, extra: Record<string, string> = {}): Response =>
  new Response(null, { status: 303, headers: { Location: location, ...extra } });

export async function handleAdmin(request: Request, deps: AdminDeps): Promise<Response> {
  if (!deps.login || !deps.sesion) {
    return page(
      'Admin deshabilitado',
      '<h1>Administración deshabilitada</h1><p>El login de administración no está configurado.</p>',
      503,
    );
  }

  const url = new URL(request.url);
  const { pathname, searchParams } = url;
  const attrs = cookieAttrs(url);
  const method = request.method;
  const cookieToken = (): string => parseCookies(request.headers.get('Cookie'))[COOKIE] ?? '';

  if (pathname === '/admin/login' && method === 'POST') {
    const f = await request.formData();
    const usuario = String(f.get('usuario') ?? '').trim();
    const password = String(f.get('password') ?? '');
    // The console's script asks for JSON; a plain form post gets the page or a redirect.
    const json = (request.headers.get('Accept') ?? '').includes('application/json');
    const negar = (mensaje: string, status: number, headers: Record<string, string> = {}) =>
      json
        ? Response.json({ ok: false, error: mensaje }, { status, headers })
        : page('Administración de accesos', loginPage(mensaje, usuario), status, headers);
    const rechazo = () => negar('Usuario o contraseña incorrectos.', 401);
    if (!usuario || !password) return rechazo();
    const clave = claveLimite(request.headers.get('CF-Connecting-IP') ?? '', usuario);
    const espera = (await sinFallar('admin login throttle', async () => deps.loginGate?.(clave))) ?? 0;
    if (espera > 0) {
      const min = Math.ceil(espera / 60);
      const aviso = `Demasiados intentos. Inténtalo de nuevo en ${min} ${min === 1 ? 'minuto' : 'minutos'}.`;
      return negar(aviso, 429, { 'Retry-After': String(espera) });
    }
    const token = await deps.login(usuario, password);
    if (!token) return rechazo();
    await sinFallar('clear admin login attempts', async () => deps.loginOk?.(clave));
    const cookie = { 'Set-Cookie': `${COOKIE}=${token}; ${attrs}; Max-Age=28800` };
    return json ? Response.json({ ok: true, redirect: '/admin' }, { headers: cookie }) : redirect('/admin', cookie);
  }

  if (pathname === '/admin/logout' && method === 'POST') {
    const t = cookieToken();
    if (t && deps.logout) await deps.logout(t);
    return redirect('/admin', { 'Set-Cookie': `${COOKIE}=; ${attrs}; Max-Age=0` });
  }

  // Every route below requires a valid admin session.
  const sesion = await deps.sesion(cookieToken());
  if (!sesion) {
    if (pathname === '/admin' && method === 'GET') return page('Administración de accesos', loginPage());
    return page('Administración de accesos', loginPage('Inicia sesión para continuar.'), 401);
  }

  const pageCtx = (): AdminPageCtx => ({ publicUrl: deps.publicUrl, decryptToken: deps.decryptToken, editable: !!deps.updateAccessToken });

  const activo: Seccion = pathname.startsWith('/admin/investors')
    ? 'inversionistas'
    : pathname.startsWith('/admin/admins')
      ? 'admins'
      : 'accesos';
  // Every page below the session guard wears the console shell.
  const vista = (title: string, body: string, status = 200, headers: Record<string, string> = {}): Response =>
    page(title, shell(activo, body), status, headers);

  if (pathname === '/admin' && method === 'GET') {
    return vista('Accesos', adminPage(await deps.listAccessTokens(), pageCtx()));
  }

  if (pathname === '/admin/admins' && method === 'GET') {
    const admins = deps.listarAdmins ? await deps.listarAdmins() : [];
    return vista('Administradores', adminsPage(admins, !!deps.listarAdmins));
  }

  if (pathname === '/admin/admins/crear' && method === 'POST' && deps.crearAdmin) {
    const f = await request.formData();
    const usuario = String(f.get('usuario') ?? '').trim();
    const email = String(f.get('email') ?? '').trim() || null;
    const password = String(f.get('password') ?? '');
    if (usuario && password) await deps.crearAdmin({ username: usuario, email, password });
    return redirect('/admin/admins');
  }

  if (pathname === '/admin/admins/desactivar' && method === 'POST' && deps.desactivarAdmin) {
    const id = String((await request.formData()).get('id') ?? '').trim();
    if (id) await deps.desactivarAdmin(id);
    return redirect('/admin/admins');
  }

  if (pathname === '/admin/investors' && method === 'GET') {
    const investors = deps.listInvestors ? await deps.listInvestors() : [];
    return vista('Inversionistas', investorsPage(investors, searchParams.get('reseteo'), null, !!deps.updateAccessToken));
  }

  if (pathname === '/admin/investors/acceso-masivo' && method === 'POST' && deps.crearAccesosFaltantes) {
    const resultado = await deps.crearAccesosFaltantes();
    return vista('Accesos creados', accesosMasivoPage(resultado));
  }

  const excelMatch = /^\/admin\/investors\/([^/]+)\/excel$/.exec(pathname);
  if (excelMatch && method === 'GET') {
    const userId = decodeURIComponent(excelMatch[1]);
    const file = deps.descargarExcelInversionista
      ? await deps.descargarExcelInversionista(userId)
      : null;
    if (!file) {
      return vista(
        'Inversionista',
        '<h1>Portafolio</h1><p>Sin portafolio para exportar.</p><p><a href="/admin/investors">← Volver</a></p>',
        404,
      );
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${file.filename}"`,
    };
    if (file.unresolved.length > 0) headers['X-Grogu-Unresolved'] = String(file.unresolved.length);
    // Hand a concrete ArrayBuffer to Response (sidesteps the TS 5.7 Uint8Array<ArrayBufferLike> / BodyInit friction).
    const body = file.bytes.buffer.slice(
      file.bytes.byteOffset,
      file.bytes.byteOffset + file.bytes.byteLength,
    ) as ArrayBuffer;
    return new Response(body, { status: 200, headers });
  }

  const clasMatch = /^\/admin\/investors\/([^/]+)\/clasificar$/.exec(pathname);
  if (clasMatch && method === 'POST') {
    const userId = decodeURIComponent(clasMatch[1]);
    if (deps.clasificarInversionista) await deps.clasificarInversionista(userId);
    // Back to the detail page; its button vanishes once everything is saved and resolved.
    return redirect(`/admin/investors/${encodeURIComponent(userId)}`);
  }

  const editInvMatch = /^\/admin\/investors\/([^/]+)\/editar$/.exec(pathname);
  if (editInvMatch && method === 'POST' && deps.updateAccessToken && deps.getInvestor) {
    const userId = decodeURIComponent(editInvMatch[1]);
    const f = await request.formData();
    const { nombre, apellidos, identity } = parseIdentityForm(f);
    const errorPage = async (mensaje: string, status: number) =>
      vista(
        'Inversionistas',
        investorsPage(deps.listInvestors ? await deps.listInvestors() : [], null, mensaje, !!deps.updateAccessToken),
        status,
      );
    if (!nombre || !apellidos) return errorPage('Nombre y apellidos son obligatorios.', 400);
    const inv = await deps.getInvestor(userId);
    if (!inv) return errorPage('No se encontró el inversionista a editar.', 404);
    const actualizado = await deps.updateAccessToken(inv.investor.oauth_sub, identity);
    if (!actualizado) return errorPage('Este inversionista no tiene un acceso que editar.', 404);
    const volver = String(f.get('volver') ?? '');
    return redirect(volver === 'detalle' ? `/admin/investors/${encodeURIComponent(userId)}` : '/admin/investors');
  }

  const resetMatch = /^\/admin\/investors\/([^/]+)\/resetear\/([^/]+)$/.exec(pathname);
  if (resetMatch && method === 'POST') {
    const tipo = TIPOS_ARCHIVO.find((t) => t === resetMatch[2]);
    if (tipo && deps.resetear) {
      const userId = decodeURIComponent(resetMatch[1]);
      let volver = '';
      try {
        volver = String((await request.formData()).get('volver') ?? '');
      } catch {
        // A bodyless POST (e.g. from the detail page's button) has no form data.
      }
      let reseteo: string;
      try {
        reseteo = (await deps.resetear(userId, tipo)) ? tipo : 'nada';
      } catch (e) {
        console.error('resetear error:', e instanceof Error ? e.message : e);
        reseteo = 'error';
      }
      const destino = volver === 'investors' ? '/admin/investors' : `/admin/investors/${encodeURIComponent(userId)}`;
      return redirect(`${destino}?reseteo=${reseteo}`);
    }
  }

  const accesoMatch = /^\/admin\/investors\/([^/]+)\/acceso\/(crear|reset|desactivar)$/.exec(pathname);
  if (accesoMatch && method === 'POST') {
    const userId = decodeURIComponent(accesoMatch[1]);
    const accion = accesoMatch[2];
    const investor = deps.getInvestor ? await deps.getInvestor(userId) : null;
    if (investor) {
      if (accion === 'crear' && deps.crearAcceso) {
        const f = await request.formData();
        const usuario = String(f.get('usuario') ?? '').trim() || (investor.investor.tokenEmail ?? investor.investor.email ?? '');
        const password = String(f.get('password') ?? '').trim();
        const cred = await deps.crearAcceso(userId, { username: usuario, password: password || undefined });
        return vista('Acceso creado', accesoCredencialPage(investor.investor, cred.username, cred.password, false));
      }
      if (accion === 'reset' && deps.resetearAcceso) {
        const cred = await deps.resetearAcceso(userId);
        if (!cred) return redirect(`/admin/investors/${encodeURIComponent(userId)}?acceso=sin-cuenta`);
        return vista('Contraseña restablecida', accesoCredencialPage(investor.investor, cred.username, cred.password, true));
      }
      if (accion === 'desactivar' && deps.desactivarAcceso) {
        await deps.desactivarAcceso(userId);
        return redirect(`/admin/investors/${encodeURIComponent(userId)}?acceso=desactivado`);
      }
    }
  }

  const archivoMatch = /^\/admin\/investors\/([^/]+)\/inactivo\/([^/]+)$/.exec(pathname);
  if (archivoMatch && method === 'GET') {
    const archivo = deps.getArchivo
      ? await deps.getArchivo(decodeURIComponent(archivoMatch[1]), decodeURIComponent(archivoMatch[2]))
      : null;
    if (!archivo) {
      return vista(
        'Información inactiva',
        '<h1>Información inactiva</h1><p>No encontrada.</p><p><a href="/admin/investors">← Volver</a></p>',
        404,
      );
    }
    return vista('Información inactiva', archivoPage(archivo));
  }

  const interMatch = /^\/admin\/investors\/([^/]+)\/interacciones$/.exec(pathname);
  if (interMatch && method === 'GET') {
    const tema = TEMAS_INTERACCION.find((t) => t === searchParams.get('tema'));
    const pagina = Math.max(1, Number.parseInt(searchParams.get('pagina') ?? '', 10) || 1);
    const datos = deps.getInteractions
      ? await deps.getInteractions(decodeURIComponent(interMatch[1]), { tema, pagina })
      : null;
    if (!datos) {
      return vista(
        'Interacciones',
        '<h1>Interacciones</h1><p>No encontrado.</p><p><a href="/admin/investors">← Volver</a></p>',
        404,
      );
    }
    return vista('Interacciones', interactionsPage(datos));
  }

  if (pathname.startsWith('/admin/investors/') && method === 'GET') {
    const userId = decodeURIComponent(pathname.slice('/admin/investors/'.length));
    const detail = deps.getInvestor ? await deps.getInvestor(userId) : null;
    if (!detail) {
      return vista(
        'Inversionista',
        '<h1>Inversionista</h1><p>No encontrado.</p><p><a href="/admin/investors">← Volver</a></p>',
        404,
      );
    }
    return vista('Inversionista', investorDetailPage(detail, searchParams.get('reseteo'), searchParams.get('acceso'), !!deps.updateAccessToken));
  }

  if (pathname === '/admin/tokens' && method === 'POST') {
    const f = await request.formData();
    const nombre = String(f.get('nombre') ?? '').trim();
    const apellidos = String(f.get('apellidos') ?? '').trim();
    const email = String(f.get('email') ?? '').trim();
    const empresa = String(f.get('empresa') ?? '').trim() || null;
    const notas = String(f.get('notas') ?? '').trim() || null;
    if (!nombre || !apellidos) {
      return vista(
        'Administración de accesos',
        adminPage(await deps.listAccessTokens(), {
          ...pageCtx(),
          error: 'Nombre y apellidos son obligatorios.',
        }),
        400,
      );
    }
    const rawToken = (deps.generateToken ?? defaultGenerateToken)();
    await deps.registerAccessToken(rawToken, { nombre, apellidos, email: email || null, empresa, notas });
    const createdUrl = `${deps.publicUrl}/mcp/${encodeURIComponent(rawToken)}`;
    return vista(
      'Administración de accesos',
      adminPage(await deps.listAccessTokens(), {
        ...pageCtx(),
        createdUrl,
        createdFor: `${nombre} ${apellidos}`,
      }),
    );
  }

  if (pathname === '/admin/tokens/bulk' && method === 'POST') {
    const roster = String((await request.formData()).get('roster') ?? '');
    const { rows, skipped } = parseRoster(roster);
    if (rows.length === 0) {
      return vista(
        'Administración de accesos',
        adminPage(await deps.listAccessTokens(), {
          ...pageCtx(),
          error: 'No se encontró ninguna fila válida (se requiere al menos Nombre y Apellidos por línea).',
        }),
        400,
      );
    }
    const gen = deps.generateToken ?? defaultGenerateToken;
    const created: BulkCreated[] = [];
    for (const r of rows) {
      const raw = gen();
      await deps.registerAccessToken(raw, {
        nombre: r.nombre,
        apellidos: r.apellidos,
        email: r.email,
        empresa: r.empresa,
      });
      created.push({ nombre: r.nombre, apellidos: r.apellidos, url: `${deps.publicUrl}/mcp/${encodeURIComponent(raw)}` });
    }
    return vista('Carga masiva', bulkResultPage(created, skipped));
  }

  if (pathname === '/admin/tokens/edit' && method === 'POST' && deps.updateAccessToken) {
    const f = await request.formData();
    const subject = String(f.get('subject') ?? '').trim();
    const { nombre, apellidos, identity } = parseIdentityForm(f);
    const errorPage = (mensaje: string, status: number) =>
      deps.updateAccessToken
        ? vista('Accesos', adminPage([], { ...pageCtx(), error: mensaje }), status)
        : redirect('/admin');
    if (!subject) return errorPage('No se pudo identificar el acceso a editar.', 400);
    if (!nombre || !apellidos) return errorPage('Nombre y apellidos son obligatorios.', 400);
    const actualizado = await deps.updateAccessToken(subject, identity);
    if (!actualizado) return errorPage('No se encontró el acceso a editar.', 404);
    return redirect('/admin');
  }

  if (pathname === '/admin/tokens/deactivate' && method === 'POST') {
    const subject = String((await request.formData()).get('subject') ?? '').trim();
    if (subject) await deps.deactivateAccessToken(subject);
    return redirect('/admin');
  }

  return page('Administración de accesos', loginPage('Ruta no encontrada.'), 404);
}
