import { describe, it, expect, vi } from 'vitest';
import { handleAdmin, type AdminDeps } from './adminRoutes.js';
import { NAVEGACION_SCRIPT } from './navegacion.js';
import type { AccessTokenRow } from '../db/accessTokens.js';

const PUBLIC_URL = 'https://grogu.example.workers.dev';
const GENERATED = 'generated-token-1234567890-abcdef';
const SESSION = 'session-token-abc';

function fakeDeps(over: Partial<AdminDeps> = {}) {
  const state = {
    list: [] as AccessTokenRow[],
    registered: [] as Array<{ raw: string; id: unknown }>,
    deactivated: [] as string[],
  };
  const deps: AdminDeps = {
    login: async (ident, password) => (ident === 'root' && password === 'pw' ? SESSION : null),
    sesion: async (raw) => (raw === SESSION ? { username: 'root' } : null),
    logout: async () => {},
    publicUrl: PUBLIC_URL,
    generateToken: () => GENERATED,
    registerAccessToken: async (raw, id) => {
      const subject = 'tok_' + raw.slice(0, 8);
      state.registered.push({ raw, id });
      state.list.push({ subject, ...id, empresa: id.empresa ?? null, notas: id.notas ?? null, activo: true });
      return subject;
    },
    listAccessTokens: async () => state.list,
    deactivateAccessToken: async (s) => {
      state.deactivated.push(s);
    },
    ...over,
  };
  return { deps, state };
}

const form = (url: string, fields: Record<string, string>, cookie?: string) =>
  new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) },
    body: new URLSearchParams(fields).toString(),
  });

async function login(deps: AdminDeps): Promise<string> {
  const res = await handleAdmin(form('https://x/admin/login', { usuario: 'root', password: 'pw' }), deps);
  const setCookie = res.headers.get('Set-Cookie') ?? '';
  return setCookie.split(';')[0]; // "grogu_admin=<value>"
}

describe('handleAdmin', () => {
  it('returns 503 when no admin login is configured', async () => {
    const { deps } = fakeDeps({ login: undefined, sesion: undefined });
    const res = await handleAdmin(new Request('https://x/admin'), deps);
    expect(res.status).toBe(503);
  });

  describe('session cookie', () => {
    const cookie = async (url: string) =>
      (await handleAdmin(form(url, { usuario: 'root', password: 'pw' }), fakeDeps().deps)).headers.get('Set-Cookie');

    // Safari drops Secure cookies on http://localhost, so a valid login came back to the form.
    it('drops Secure only for http on the local machine', async () => {
      for (const host of ['localhost:8787', '127.0.0.1:8787', '[::1]:8787']) {
        expect(await cookie(`http://${host}/admin/login`)).toBe(
          `grogu_admin=${SESSION}; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=28800`,
        );
      }
      for (const url of ['https://x/admin/login', 'https://localhost/admin/login', 'http://x/admin/login', 'http://localhost.x.com/admin/login']) {
        expect(await cookie(url)).toContain('; Secure;');
      }
    });

    it('clears the cookie with the same attributes on logout', async () => {
      const res = await handleAdmin(form('http://localhost:8787/admin/logout', {}, `grogu_admin=${SESSION}`), fakeDeps().deps);
      expect(res.headers.get('Set-Cookie')).toBe('grogu_admin=; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=0');
    });
  });

  describe('login in JSON', () => {
    const intento = (deps: AdminDeps, password: string) => {
      const req = form('https://x/admin/login', { usuario: 'root', password });
      req.headers.set('Accept', 'application/json, text/html');
      return handleAdmin(req, deps);
    };

    it('answers a valid login with the next page and the session cookie', async () => {
      const res = await intento(fakeDeps().deps, 'pw');
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toContain('application/json');
      expect(await res.json()).toEqual({ ok: true, redirect: '/admin' });
      expect(res.headers.get('Set-Cookie')).toContain(`grogu_admin=${SESSION}; HttpOnly; Secure;`);
    });

    it('answers a rejected login with the message', async () => {
      const res = await intento(fakeDeps().deps, 'nope');
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ ok: false, error: 'Usuario o contraseña incorrectos.' });
      expect(res.headers.get('Set-Cookie')).toBeNull();
    });

    it('answers a blocked login with the wait', async () => {
      const res = await intento(fakeDeps({ loginGate: async () => 125 }).deps, 'pw');
      expect(res.status).toBe(429);
      expect(res.headers.get('Retry-After')).toBe('125');
      expect(await res.json()).toEqual({ ok: false, error: 'Demasiados intentos. Inténtalo de nuevo en 3 minutos.' });
    });
  });

  it('keeps the typed username (escaped) after a rejected login, never the password', async () => {
    const res = await handleAdmin(form('https://x/admin/login', { usuario: '"><b>ana', password: 'clave-mala' }), fakeDeps().deps);
    const html = await res.text();
    expect(html).toContain('value="&quot;&gt;&lt;b&gt;ana"');
    expect(html).not.toContain('clave-mala');
  });

  it('serves the navigation script on every page, with and without a session', async () => {
    const { deps } = fakeDeps();
    for (const c of ['', `grogu_admin=${SESSION}`]) {
      const res = await handleAdmin(new Request('https://x/admin', { headers: { Cookie: c } }), deps);
      expect(await res.text()).toContain(`<script>${NAVEGACION_SCRIPT}</script></body>`);
    }
  });

  describe('login attempt limit', () => {
    const intento = (deps: AdminDeps, password = 'pw', usuario = 'root') => {
      const req = form('https://x/admin/login', { usuario, password });
      req.headers.set('CF-Connecting-IP', '9.9.9.9');
      return handleAdmin(req, deps);
    };

    it('blocks with 429 and never checks the password, even a correct one', async () => {
      let verificada = false;
      const { deps } = fakeDeps({
        loginGate: async () => 125,
        login: async () => {
          verificada = true;
          return SESSION;
        },
      });
      const res = await intento(deps);
      expect(res.status).toBe(429);
      expect(res.headers.get('Retry-After')).toBe('125');
      expect(res.headers.get('Set-Cookie')).toBeNull();
      expect(verificada).toBe(false);
      const html = await res.text();
      expect(html).toContain('Demasiados intentos');
      expect(html).toContain('3 minutos'); // rounded up
      expect(html).toContain('action="/admin/login"');
    });

    it('counts the attempt before checking and clears it only on success', async () => {
      const pasos: string[] = [];
      const { deps } = fakeDeps({
        loginGate: async (k) => (pasos.push(`reserva ${k}`), 0),
        loginOk: async (k) => void pasos.push(`limpia ${k}`),
      });
      expect((await intento(deps, 'mala', ' Root ')).status).toBe(401);
      expect(pasos).toEqual(['reserva 9.9.9.9|root']);
      expect((await intento(deps)).status).toBe(303);
      expect(pasos).toEqual(['reserva 9.9.9.9|root', 'reserva 9.9.9.9|root', 'limpia 9.9.9.9|root']);
    });

    it('does not spend an attempt when a field is missing', async () => {
      let reservas = 0;
      const { deps } = fakeDeps({ loginGate: async () => (reservas++, 0) });
      expect((await intento(deps, '')).status).toBe(401);
      expect(reservas).toBe(0);
    });

    it('still lets the admin in when the attempt store is down', async () => {
      const original = console.error;
      console.error = () => {};
      const falla = async () => {
        throw new Error('db');
      };
      try {
        const { deps } = fakeDeps({ loginGate: falla, loginOk: falla });
        expect((await intento(deps)).headers.get('Set-Cookie')).toContain(SESSION);
      } finally {
        console.error = original;
      }
    });
  });

  it('serves the login page (not the admin form) when unauthenticated', async () => {
    const { deps } = fakeDeps();
    const res = await handleAdmin(new Request('https://x/admin'), deps);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('/admin/login');
    expect(body).not.toContain('/admin/tokens');
  });

  it('rejects wrong credentials with 401 and no cookie', async () => {
    const { deps } = fakeDeps();
    const res = await handleAdmin(form('https://x/admin/login', { usuario: 'root', password: 'nope' }), deps);
    expect(res.status).toBe(401);
    expect(res.headers.get('Set-Cookie')).toBeNull();
  });

  it('sets an httpOnly Secure cookie on correct login', async () => {
    const { deps } = fakeDeps();
    const res = await handleAdmin(form('https://x/admin/login', { usuario: 'root', password: 'pw' }), deps);
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin');
    const cookie = res.headers.get('Set-Cookie') ?? '';
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
  });

  it('shows the admin page with the create form once authenticated', async () => {
    const { deps } = fakeDeps();
    const cookie = await login(deps);
    const res = await handleAdmin(new Request('https://x/admin', { headers: { Cookie: cookie } }), deps);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('/admin/tokens');
  });

  it('refuses to create a token without a valid cookie (401)', async () => {
    const { deps, state } = fakeDeps();
    const res = await handleAdmin(
      form('https://x/admin/tokens', { nombre: 'Juan', apellidos: 'Pérez', email: 'j@x.io' }),
      deps,
    );
    expect(res.status).toBe(401);
    expect(state.registered).toHaveLength(0);
  });

  it('creates a token and shows the connector URL once', async () => {
    const { deps, state } = fakeDeps();
    const cookie = await login(deps);
    const req = new Request('https://x/admin/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
      body: new URLSearchParams({ nombre: 'Juan', apellidos: 'Pérez', email: 'j@x.io', empresa: 'SABBI' }).toString(),
    });
    const res = await handleAdmin(req, deps);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain(`${PUBLIC_URL}/mcp/${GENERATED}`);
    expect(state.registered).toHaveLength(1);
    expect(state.registered[0]).toMatchObject({
      raw: GENERATED,
      id: { nombre: 'Juan', apellidos: 'Pérez', email: 'j@x.io', empresa: 'SABBI' },
    });
  });

  it('creates a token WITHOUT an email (email is optional)', async () => {
    const { deps, state } = fakeDeps();
    const cookie = await login(deps);
    const req = new Request('https://x/admin/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
      body: new URLSearchParams({ nombre: 'Geraldo', apellidos: 'Arosemena Hague' }).toString(),
    });
    const res = await handleAdmin(req, deps);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`${PUBLIC_URL}/mcp/${GENERATED}`);
    expect(state.registered[0]).toMatchObject({
      id: { nombre: 'Geraldo', apellidos: 'Arosemena Hague', email: null },
    });
  });

  it('still requires nombre and apellidos (400 otherwise)', async () => {
    const { deps } = fakeDeps();
    const cookie = await login(deps);
    const req = new Request('https://x/admin/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
      body: new URLSearchParams({ nombre: 'Solo' }).toString(),
    });
    const res = await handleAdmin(req, deps);
    expect(res.status).toBe(400);
  });

  it('bulk-creates one token per roster line and lists every URL', async () => {
    let n = 0;
    const { deps, state } = fakeDeps({ generateToken: () => `tok-${++n}-aaaaaaaaaaaaaaaaaaaa` });
    const cookie = await login(deps);
    const roster = 'Nombre\tApellidos\nGeraldo\tArosemena Hague\nJose\tBenavides Ratto\nBAD';
    const req = new Request('https://x/admin/tokens/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
      body: new URLSearchParams({ roster }).toString(),
    });
    const res = await handleAdmin(req, deps);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(state.registered).toHaveLength(2);
    expect(state.registered[0].id).toMatchObject({ nombre: 'Geraldo', apellidos: 'Arosemena Hague', email: null });
    expect(body).toContain(`${PUBLIC_URL}/mcp/tok-1-aaaaaaaaaaaaaaaaaaaa`);
    expect(body).toContain(`${PUBLIC_URL}/mcp/tok-2-aaaaaaaaaaaaaaaaaaaa`);
    expect(body).toContain('omitidas'); // the BAD line is reported as skipped
  });

  it('bulk with no valid rows returns 400', async () => {
    const { deps } = fakeDeps();
    const cookie = await login(deps);
    const req = new Request('https://x/admin/tokens/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
      body: new URLSearchParams({ roster: 'Nombre\tApellidos\n\n' }).toString(),
    });
    const res = await handleAdmin(req, deps);
    expect(res.status).toBe(400);
  });

  it('refuses bulk creation without a valid cookie (401)', async () => {
    const { deps, state } = fakeDeps();
    const res = await handleAdmin(
      form('https://x/admin/tokens/bulk', { roster: 'Juan\tMoreyra' }),
      deps,
    );
    expect(res.status).toBe(401);
    expect(state.registered).toHaveLength(0);
  });

  it('shows a copy-URL button with the full connector URL for a recoverable active token', async () => {
    const { deps } = fakeDeps({
      decryptToken: (enc) => (enc === 'ENC' ? 'raw-token-xyz' : null),
      listAccessTokens: async () => [
        {
          subject: 'tok_a',
          nombre: 'Juan',
          apellidos: 'Pérez',
          email: 'j@x.io',
          empresa: null,
          notas: null,
          activo: true,
          token_enc: 'ENC',
        },
      ],
    });
    const cookie = await login(deps);
    const res = await handleAdmin(new Request('https://x/admin', { headers: { Cookie: cookie } }), deps);
    const body = await res.text();
    expect(body).toContain(`${PUBLIC_URL}/mcp/raw-token-xyz`);
    expect(body).toContain('class="copy"');
  });

  it('does not leak a URL when there is no decrypt key', async () => {
    const { deps } = fakeDeps({
      decryptToken: undefined,
      listAccessTokens: async () => [
        {
          subject: 'tok_a',
          nombre: 'Juan',
          apellidos: 'Pérez',
          email: 'j@x.io',
          empresa: null,
          notas: null,
          activo: true,
          token_enc: 'ENC',
        },
      ],
    });
    const cookie = await login(deps);
    const res = await handleAdmin(new Request('https://x/admin', { headers: { Cookie: cookie } }), deps);
    const body = await res.text();
    expect(body).toContain('no recuperable');
    expect(body).not.toContain('/mcp/');
  });

  it('rejects creation with missing required fields (400, nothing stored)', async () => {
    const { deps, state } = fakeDeps();
    const cookie = await login(deps);
    const req = new Request('https://x/admin/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
      body: new URLSearchParams({ nombre: 'Juan', apellidos: '', email: '' }).toString(),
    });
    const res = await handleAdmin(req, deps);
    expect(res.status).toBe(400);
    expect(state.registered).toHaveLength(0);
  });

  it('deactivates a token and redirects', async () => {
    const { deps, state } = fakeDeps();
    const cookie = await login(deps);
    const req = new Request('https://x/admin/tokens/deactivate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
      body: new URLSearchParams({ subject: 'tok_abc' }).toString(),
    });
    const res = await handleAdmin(req, deps);
    expect(res.status).toBe(303);
    expect(state.deactivated).toEqual(['tok_abc']);
  });

  it('lists investors (authed) with links to each detail', async () => {
    const { deps } = fakeDeps({
      listInvestors: async () => [
        {
          userId: 'u1',
          oauth_sub: 'tok_aaa',
          email: 'u1@mcp',
          display_name: null,
          created_at: '2026-02-01',
          nombre: 'Juan',
          apellidos: 'Pérez',
          tokenEmail: 'juan@sabbi.io',
          empresa: 'SABBI',
          activo: true,
        },
      ],
    });
    const cookie = await login(deps);
    const res = await handleAdmin(new Request('https://x/admin/investors', { headers: { Cookie: cookie } }), deps);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('/admin/investors/u1');
    expect(body).toContain('Juan Pérez');
  });

  it('requires auth to view investors (401)', async () => {
    const { deps } = fakeDeps({ listInvestors: async () => [] });
    const res = await handleAdmin(new Request('https://x/admin/investors'), deps);
    expect(res.status).toBe(401);
  });

  it('shows an investor detail with portfolio weights and no montos', async () => {
    const { deps } = fakeDeps({
      getInvestor: async () => ({
        investor: {
          userId: 'u1',
          oauth_sub: 'tok_aaa',
          email: 'u1@mcp',
          display_name: null,
          created_at: '2026-02-01',
          nombre: 'Juan',
          apellidos: 'Pérez',
          tokenEmail: 'juan@sabbi.io',
          empresa: 'SABBI',
          activo: true,
        },
        posiciones: [
          { n: 'A', c: 'Renta variable', a: 60, g: 'EEUU', liq: 'Alta' },
          { n: 'B', c: 'Renta fija', a: 40, g: 'Perú', liq: 'Media' },
        ],
        interactions: [{ id: '1', tool: 'consultar_canon', args: { q: 'x' }, resultado: null, created_at: '2026-03-02' }],
        archivos: [],
        conteoInteracciones: { portafolio: 0, canon: 1, manifiesto: 0, otros: 0 },
        manifesto: null,
        manifestoVersions: [],
        conversacion: { turnos: [], temas: [] },
      }),
    });
    const cookie = await login(deps);
    const res = await handleAdmin(
      new Request('https://x/admin/investors/u1', { headers: { Cookie: cookie } }),
      deps,
    );
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('60%');
    expect(body).toContain('consultar_canon');
    expect(body).toMatch(/Montos no disponibles/i);
    expect(body).not.toContain('monto');
  });

  it('shows the manifesto conversation: topics, answers and superseded answers, escaped', async () => {
    const turno = { temas: [], estado: 'respondida' as const, reemplazaA: null, createdAt: '2026-12-22' };
    const { deps } = fakeDeps({
      getInvestor: async () => ({
        investor: investorOne,
        posiciones: [],
        interactions: [],
        archivos: [],
        conteoInteracciones: { portafolio: 0, canon: 1, manifiesto: 0, otros: 0 },
        manifesto: null,
        manifestoVersions: [],
        conversacion: {
          turnos: [
            { ...turno, id: '1', pregunta: '¿Qué hiciste en 2020?', respuesta: 'Vendí todo' },
            { ...turno, id: '2', pregunta: '¿Qué hiciste en 2020?', respuesta: '<b>Vendí la mitad</b>', reemplazaA: '1' },
            { ...turno, id: '3', pregunta: null, respuesta: 'Nunca uso deuda' },
            { ...turno, id: '4', pregunta: '¿Y tu horizonte?', respuesta: null, estado: 'pendiente' as const },
          ],
          temas: [{ tema: 'riesgo', estado: 'parcial', resumen: 'Vendió la mitad', falta: 'si recompró', version: 2 }],
        },
      }),
    });
    const cookie = await login(deps);
    const res = await handleAdmin(new Request('https://x/admin/investors/u1', { headers: { Cookie: cookie } }), deps);
    const body = await res.text();
    expect(body).toContain('Vendí todo');
    expect(body).toMatch(/Vendí todo[\s\S]*?corregida después/);
    expect(body).toContain('&lt;b&gt;Vendí la mitad&lt;/b&gt;');
    expect(body).toContain('Nunca uso deuda');
    expect(body).toContain('Relación con el riesgo');
    expect(body).toContain('si recompró');
    expect(body).toContain('sin responder');
  });

  it('404s an unknown investor', async () => {
    const { deps } = fakeDeps({ getInvestor: async () => null });
    const cookie = await login(deps);
    const res = await handleAdmin(
      new Request('https://x/admin/investors/nope', { headers: { Cookie: cookie } }),
      deps,
    );
    expect(res.status).toBe(404);
  });

  const investorOne = {
    userId: 'u1',
    oauth_sub: 'tok_aaa',
    email: 'u1@mcp',
    display_name: null,
    created_at: '2026-02-01',
    nombre: 'Juan',
    apellidos: 'Pérez',
    tokenEmail: 'juan@sabbi.io',
    empresa: 'SABBI',
    activo: true,
  };

  it('downloads the look-through Excel for an investor (xlsx attachment)', async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]); // "PK.." (zip/xlsx magic)
    const { deps } = fakeDeps({
      descargarExcelInversionista: async (id) =>
        id === 'u1' ? { bytes, filename: 'portafolio-sabbi.xlsx', unresolved: [] } : null,
    });
    const cookie = await login(deps);
    const res = await handleAdmin(
      new Request('https://x/admin/investors/u1/excel', { headers: { Cookie: cookie } }),
      deps,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('spreadsheetml.sheet');
    expect(res.headers.get('Content-Disposition')).toContain('attachment');
    const buf = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(buf.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });

  it('requires auth to download the Excel (401)', async () => {
    const { deps } = fakeDeps({
      descargarExcelInversionista: async () => ({
        bytes: new Uint8Array([1]),
        filename: 'x.xlsx',
        unresolved: [],
      }),
    });
    const res = await handleAdmin(new Request('https://x/admin/investors/u1/excel'), deps);
    expect(res.status).toBe(401);
  });

  it('404s the Excel for an investor without a saved portfolio', async () => {
    const { deps } = fakeDeps({ descargarExcelInversionista: async () => null });
    const cookie = await login(deps);
    const res = await handleAdmin(
      new Request('https://x/admin/investors/none/excel', { headers: { Cookie: cookie } }),
      deps,
    );
    expect(res.status).toBe(404);
  });

  it('flags unresolved classifications via a header (download still succeeds)', async () => {
    const { deps } = fakeDeps({
      descargarExcelInversionista: async () => ({
        bytes: new Uint8Array([1]),
        filename: 'p.xlsx',
        unresolved: ['mystery'],
      }),
    });
    const cookie = await login(deps);
    const res = await handleAdmin(
      new Request('https://x/admin/investors/u1/excel', { headers: { Cookie: cookie } }),
      deps,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Grogu-Unresolved')).toBe('1');
  });

  it('offers an Excel download link in the investors list', async () => {
    const { deps } = fakeDeps({ listInvestors: async () => [investorOne] });
    const cookie = await login(deps);
    const res = await handleAdmin(
      new Request('https://x/admin/investors', { headers: { Cookie: cookie } }),
      deps,
    );
    expect(await res.text()).toContain('/admin/investors/u1/excel');
  });

  it('shows how each product was classified against the Excel template', async () => {
    const { deps } = fakeDeps({
      getInvestor: async () => ({
        investor: investorOne,
        posiciones: [{ n: 'Fondo Mixto', c: 'Mixto', a: 10, g: 'EEUU', liq: 'Media' }],
        interactions: [],
        archivos: [],
        conteoInteracciones: { portafolio: 0, canon: 1, manifiesto: 0, otros: 0 },
        manifesto: null,
        manifestoVersions: [],
        conversacion: { turnos: [], temas: [] },
        clasificacion: [
          {
            nombre: 'Fondo Mixto',
            peso: 10,
            leaves: [
              {
                dRow: 28,
                leafId: 'mp-deuda-privada',
                categoria: 'Mercados Privados',
                rubro: 'Deuda Privada',
                sub: 'Private Debt',
                portion: 0.8,
              },
              {
                dRow: 45,
                leafId: 'cd-real-estate-peru',
                categoria: 'Club Deals',
                rubro: 'Real Estate',
                sub: 'Perú',
                portion: 0.2,
              },
            ],
            unresolved: ['algo-raro'],
          },
        ],
      }),
    });
    const cookie = await login(deps);
    const res = await handleAdmin(
      new Request('https://x/admin/investors/u1', { headers: { Cookie: cookie } }),
      deps,
    );
    const body = await res.text();
    expect(body).toContain('Private Debt');
    expect(body).toContain('Mercados Privados');
    expect(body).toContain('80%'); // within-product portion
    expect(body).toContain('algo-raro'); // unresolved surfaced
  });

  it('offers an Excel download link on the investor detail', async () => {
    const { deps } = fakeDeps({
      getInvestor: async () => ({
        investor: investorOne,
        posiciones: [{ n: 'A', c: 'Renta variable', a: 100, g: 'EEUU', liq: 'Alta' }],
        interactions: [],
        archivos: [],
        conteoInteracciones: { portafolio: 0, canon: 1, manifiesto: 0, otros: 0 },
        manifesto: null,
        manifestoVersions: [],
        conversacion: { turnos: [], temas: [] },
      }),
    });
    const cookie = await login(deps);
    const res = await handleAdmin(
      new Request('https://x/admin/investors/u1', { headers: { Cookie: cookie } }),
      deps,
    );
    expect(await res.text()).toContain('/admin/investors/u1/excel');
  });

  it('escapes identity values in the listing (no HTML injection)', async () => {
    const { deps } = fakeDeps({
      listAccessTokens: async () => [
        {
          subject: 'tok_x',
          nombre: '<script>alert(1)</script>',
          apellidos: 'X',
          email: 'x@x.io',
          empresa: null,
          notas: null,
          activo: true,
        },
      ],
    });
    const cookie = await login(deps);
    const res = await handleAdmin(new Request('https://x/admin', { headers: { Cookie: cookie } }), deps);
    const body = await res.text();
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('&lt;script&gt;');
  });
});

describe('investor classification button + persist route', () => {
  const investor = {
    userId: 'u1',
    oauth_sub: 'tok_aaa',
    email: 'u1@mcp',
    display_name: null,
    created_at: '2026-02-01',
    nombre: 'Juan',
    apellidos: 'Pérez',
    tokenEmail: 'juan@sabbi.io',
    empresa: 'SABBI',
    activo: true,
  };
  const detail = (over: Record<string, unknown> = {}) => ({
    investor,
    posiciones: [{ n: 'Apple', c: 'RV', g: 'EEUU', liq: 'Alta', a: 100 }],
    interactions: [],
    archivos: [],
        conteoInteracciones: { portafolio: 0, canon: 1, manifiesto: 0, otros: 0 },
    manifesto: null,
    manifestoVersions: [],
    conversacion: { turnos: [], temas: [] },
    clasificacion: [],
    ...over,
  });
  const authed = (url: string, cookie: string, method = 'GET') =>
    new Request(url, { method, headers: { Cookie: cookie } });

  it('shows the "Clasificar y guardar" button when classification is pending', async () => {
    const { deps } = fakeDeps({ getInvestor: async () => detail({ clasificacionPendiente: true }) as never });
    const cookie = await login(deps);
    const res = await handleAdmin(authed('https://x/admin/investors/u1', cookie), deps);
    const body = await res.text();
    expect(body).toContain('/admin/investors/u1/clasificar');
    expect(body).toContain('Clasificar y guardar');
  });

  it('hides the button when nothing is pending', async () => {
    const { deps } = fakeDeps({ getInvestor: async () => detail({ clasificacionPendiente: false }) as never });
    const cookie = await login(deps);
    const res = await handleAdmin(authed('https://x/admin/investors/u1', cookie), deps);
    const body = await res.text();
    expect(body).not.toContain('/clasificar');
    expect(body).not.toContain('Clasificar y guardar');
  });

  it('POST /admin/investors/<id>/clasificar calls the dep and redirects back', async () => {
    const calls: string[] = [];
    const { deps } = fakeDeps({
      getInvestor: async () => detail({ clasificacionPendiente: true }) as never,
      clasificarInversionista: async (id) => {
        calls.push(id);
        return { candidatos: 1, sinResolver: 0 };
      },
    });
    const cookie = await login(deps);
    const res = await handleAdmin(authed('https://x/admin/investors/u1/clasificar', cookie, 'POST'), deps);
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/investors/u1');
    expect(calls).toEqual(['u1']);
  });

  it('the persist route requires authentication', async () => {
    const { deps } = fakeDeps({ clasificarInversionista: async () => ({ candidatos: 0, sinResolver: 0 }) });
    const res = await handleAdmin(new Request('https://x/admin/investors/u1/clasificar', { method: 'POST' }), deps);
    expect(res.status).toBe(401);
  });
});

describe('interactions by topic', () => {
  const investor = {
    userId: 'u1', oauth_sub: 'tok_a', email: null, display_name: null, created_at: '2026-02-01',
    nombre: 'Ana', apellidos: 'Paz', tokenEmail: null, empresa: null, activo: true,
  };
  const setup = () => {
    const getInteractions = vi.fn(async (_id: string, o: { tema?: string; pagina: number }) => ({
      investor,
      tema: o.tema as 'canon' | undefined,
      pagina: 2,
      paginas: 3,
      conteo: { portafolio: 4, canon: 120, manifiesto: 7, otros: 0 },
      interactions: [
        {
          id: '1', tool: 'consultar_canon', args: { consulta: '<b>oro</b>' }, created_at: '2026-03-02',
          resultado: { fichas: [{ estado: 'TESIS_SABBI', score: 0.91, texto: 'El oro <i>protege</i>' }] },
        },
        { id: '2', tool: 'mostrar_canon', args: { consulta: 'z' }, created_at: 'Tue Dec 22 2026 16:16:47 GMT+0100 (Central European Standard Time)', resultado: { error: true } },
      ],
    }));
    return { getInteractions, deps: fakeDeps({ getInteractions }).deps };
  };
  const ver = async (deps: AdminDeps, url: string) => {
    const Cookie = await login(deps);
    return handleAdmin(new Request(url, { headers: { Cookie } }), deps);
  };

  it('shows topic, readable description, returned fichas, counts and pages, escaped', async () => {
    const { deps, getInteractions } = setup();
    const res = await ver(deps, 'https://x/admin/investors/u1/interacciones?tema=canon&pagina=2');
    expect(res.status).toBe(200);
    expect(getInteractions).toHaveBeenCalledWith('u1', { tema: 'canon', pagina: 2 });
    const body = await res.text();
    expect(body).toContain('Preguntó al canon: «&lt;b&gt;oro&lt;/b&gt;»');
    expect(body).toMatch(/22 dic\.? 2026, 10:16/); // Peru time
    expect(body).toContain('1 ficha');
    expect(body).toContain('El oro &lt;i&gt;protege&lt;/i&gt;');
    expect(body).toContain('La búsqueda falló');
    expect(body).toContain('Todas (131)');
    expect(body).toContain('Canon (120)');
    expect(body).not.toContain('Otros (');
    expect(body).toContain('/admin/investors/u1/interacciones?tema=canon&amp;pagina=1');
    expect(body).toContain('/admin/investors/u1/interacciones?tema=canon&amp;pagina=3');
  });

  it('ignores an unknown topic or page', async () => {
    const { deps, getInteractions } = setup();
    await ver(deps, 'https://x/admin/investors/u1/interacciones?tema=zzz&pagina=abc');
    expect(getInteractions).toHaveBeenCalledWith('u1', { tema: undefined, pagina: 1 });
  });

  it('requires a session, and 404s an unknown investor', async () => {
    const { deps, getInteractions } = setup();
    const url = 'https://x/admin/investors/u1/interacciones';
    expect((await handleAdmin(new Request(url), deps)).status).toBe(401);
    expect(getInteractions).not.toHaveBeenCalled();
    getInteractions.mockResolvedValueOnce(null as never);
    expect((await ver(deps, url)).status).toBe(404);
  });
});

describe('reset portfolio / philosophy', () => {
  const investor = {
    userId: 'u1', oauth_sub: 'tok_a', email: null, display_name: null, created_at: '2026-02-01',
    nombre: 'Ana', apellidos: 'Paz', tokenEmail: null, empresa: null, activo: true,
  };
  const detalle = (over = {}) => ({
    investor,
    posiciones: [{ n: 'A', c: 'Renta variable', a: 100, g: 'EEUU', liq: 'Alta' as const }],
    interactions: [],
    conteoInteracciones: { portafolio: 0, canon: 0, manifiesto: 0, otros: 0 },
    manifesto: { titulo: 'T', version: 1, createdAt: 'x', secciones: { filosofia: 'f', digo_vs_tengo: '', me_formo: '', principios: '', puntos_ciegos: '' } },
    manifestoVersions: [],
    conversacion: { turnos: [], temas: [] },
    archivos: [{ id: '4', tipo: 'filosofia' as const, name: 'archivo-x', createdAt: '2026-12-22T15:00:00Z' }],
    ...over,
  });
  const ver = async (deps: AdminDeps, url: string, method = 'GET') =>
    handleAdmin(new Request(url, { method, headers: { Cookie: await login(deps) } }), deps);

  it('offers an Editar modal on the detail page that returns to the ficha', async () => {
    const { deps } = fakeDeps({ getInvestor: async () => detalle(), updateAccessToken: vi.fn(async () => null) });
    const body = await (await ver(deps, 'https://x/admin/investors/u1')).text();
    expect(body).toContain('data-open="dlg-editar-inv-u1"');
    expect(body).toContain('id="dlg-editar-inv-u1"');
    expect(body).toContain('name="volver" value="detalle"');
  });

  it('hides the detail Editar when editing is not wired', async () => {
    const { deps } = fakeDeps({ getInvestor: async () => detalle() });
    const body = await (await ver(deps, 'https://x/admin/investors/u1')).text();
    expect(body).not.toContain('data-open="dlg-editar-inv-u1"');
  });

  it('offers both resets, each with a confirmation, and lists what is inactive', async () => {
    const { deps } = fakeDeps({ getInvestor: async () => detalle() });
    const body = await (await ver(deps, 'https://x/admin/investors/u1')).text();
    expect(body).toContain('action="/admin/investors/u1/resetear/portafolio"');
    expect(body).toContain('action="/admin/investors/u1/resetear/filosofia"');
    expect(body.match(/return confirm\(/g)).toHaveLength(2);
    expect(body).toContain('Información inactiva');
    expect(body).toContain('/admin/investors/u1/inactivo/4');
  });

  it('hides each button when there is nothing to reset', async () => {
    const { deps } = fakeDeps({ getInvestor: async () => detalle({ posiciones: [], manifesto: null, archivos: [] }) });
    const body = await (await ver(deps, 'https://x/admin/investors/u1')).text();
    expect(body).not.toContain('/resetear/');
    expect(body).not.toContain('Información inactiva');
  });

  it('POST archives the chosen part and goes back to the person', async () => {
    const resetear = vi.fn(async () => true);
    const { deps } = fakeDeps({ resetear });
    const res = await ver(deps, 'https://x/admin/investors/u1/resetear/filosofia', 'POST');
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/investors/u1?reseteo=filosofia');
    expect(resetear).toHaveBeenCalledWith('u1', 'filosofia');
  });

  it('reports when nothing was active, and when it failed', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const url = 'https://x/admin/investors/u1/resetear/portafolio';
    const nada = await ver(fakeDeps({ resetear: async () => false }).deps, url, 'POST');
    expect(nada.headers.get('Location')).toBe('/admin/investors/u1?reseteo=nada');
    const falla = await ver(fakeDeps({ resetear: async () => { throw new Error('db'); } }).deps, url, 'POST');
    expect(falla.headers.get('Location')).toBe('/admin/investors/u1?reseteo=error');
    err.mockRestore();
  });

  it.each([
    ['portafolio', 'El portafolio se desactivó correctamente'],
    ['filosofia', 'El manifiesto y su conversación se desactivaron correctamente'],
    ['nada', 'No había nada activo que desactivar'],
    ['error', 'No se pudo desactivar'],
  ])('shows the message for %s', async (reseteo, texto) => {
    const { deps } = fakeDeps({ getInvestor: async () => detalle() });
    expect(await (await ver(deps, `https://x/admin/investors/u1?reseteo=${reseteo}`)).text()).toContain(texto);
  });

  it('shows no message on a normal visit or for an unknown value', async () => {
    const { deps } = fakeDeps({ getInvestor: async () => detalle() });
    for (const q of ['', '?reseteo=<b>x', '?reseteo=toString']) {
      expect(await (await ver(deps, `https://x/admin/investors/u1${q}`)).text()).not.toContain('role="status"');
    }
  });

  it('never resets without a session, on GET, or for an unknown part', async () => {
    const resetear = vi.fn(async () => true);
    const { deps } = fakeDeps({ resetear });
    const url = 'https://x/admin/investors/u1/resetear/portafolio';
    expect((await handleAdmin(new Request(url, { method: 'POST' }), deps)).status).toBe(401);
    await ver(deps, url);
    await ver(deps, 'https://x/admin/investors/u1/resetear/todo', 'POST');
    expect(resetear).not.toHaveBeenCalled();
  });

  it('shows an inactive philosophy read-only', async () => {
    const d = detalle();
    const getArchivo = vi.fn(async () => ({
      investor, archivo: d.archivos[0], posiciones: [], manifesto: d.manifesto, manifestoVersions: [], conversacion: d.conversacion,
    }));
    const { deps } = fakeDeps({ getArchivo });
    const res = await ver(deps, 'https://x/admin/investors/u1/inactivo/4');
    expect(getArchivo).toHaveBeenCalledWith('u1', '4');
    const body = await res.text();
    expect(body).toMatch(/inactiva/i);
    expect(body).toContain('<dd>f</dd>');
    expect(body).not.toContain('/resetear/');
    getArchivo.mockResolvedValueOnce(null as never);
    expect((await ver(deps, 'https://x/admin/investors/u1/inactivo/9')).status).toBe(404);
  });
});

describe('investor access management', () => {
  const investor = { userId: 'u1', oauth_sub: 'tok_x', tokenEmail: 'ana@x', email: null, empresa: null, activo: true, created_at: '' };
  const detail = (acceso: any) => ({ investor, acceso }) as any;

  it('creates an investor access and shows the one-time password', async () => {
    const crearAcceso = vi.fn(async () => ({ username: 'ana@x', password: 'GEN-PWD' }));
    const { deps } = fakeDeps({ getInvestor: async () => detail(null), crearAcceso });
    const cookie = await login(deps);
    const res = await handleAdmin(form('https://x/admin/investors/u1/acceso/crear', { usuario: 'ana@x' }, cookie), deps);
    expect(res.status).toBe(200);
    expect(crearAcceso).toHaveBeenCalledWith('u1', { username: 'ana@x', password: undefined });
    const body = await res.text();
    expect(body).toContain('GEN-PWD');
    expect(body).toContain('ana@x');
  });

  it('resets a password, and reports when there is no account', async () => {
    const resetearAcceso = vi.fn(async () => ({ username: 'ana@x', password: 'NEW-PWD' }));
    const { deps } = fakeDeps({ getInvestor: async () => detail({ username: 'ana@x', email: 'ana@x', activo: true }), resetearAcceso });
    const cookie = await login(deps);
    const ok = await handleAdmin(form('https://x/admin/investors/u1/acceso/reset', {}, cookie), deps);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain('NEW-PWD');

    const { deps: deps2 } = fakeDeps({ getInvestor: async () => detail(null), resetearAcceso: async () => null });
    const cookie2 = await login(deps2);
    const none = await handleAdmin(form('https://x/admin/investors/u1/acceso/reset', {}, cookie2), deps2);
    expect(none.status).toBe(303);
    expect(none.headers.get('Location')).toContain('acceso=sin-cuenta');
  });

  it('deactivates an access and redirects with a confirmation flag', async () => {
    const desactivarAcceso = vi.fn(async () => {});
    const { deps } = fakeDeps({ getInvestor: async () => detail({ username: 'ana@x', email: 'ana@x', activo: true }), desactivarAcceso });
    const cookie = await login(deps);
    const res = await handleAdmin(form('https://x/admin/investors/u1/acceso/desactivar', {}, cookie), deps);
    expect(desactivarAcceso).toHaveBeenCalledWith('u1');
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toContain('acceso=desactivado');
  });

  it('requires a valid session for the access routes (401)', async () => {
    const crearAcceso = vi.fn();
    const { deps } = fakeDeps({ getInvestor: async () => detail(null), crearAcceso });
    const res = await handleAdmin(form('https://x/admin/investors/u1/acceso/crear', { usuario: 'ana@x' }), deps);
    expect(res.status).toBe(401);
    expect(crearAcceso).not.toHaveBeenCalled();
  });
});

describe('admin management', () => {
  it('lists admins and creates another admin', async () => {
    const crearAdmin = vi.fn(async () => {});
    const listarAdmins = vi.fn(async () => [{ id: 'a1', username: 'root', email: null, activo: true, createdAt: '' }]);
    const { deps } = fakeDeps({ listarAdmins, crearAdmin });
    const cookie = await login(deps);
    const home = await handleAdmin(new Request('https://x/admin/admins', { headers: { Cookie: cookie } }), deps);
    expect(await home.text()).toContain('root');
    const res = await handleAdmin(form('https://x/admin/admins/crear', { usuario: 'nuevo', email: 'n@x', password: 'pw' }, cookie), deps);
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/admins');
    expect(crearAdmin).toHaveBeenCalledWith({ username: 'nuevo', email: 'n@x', password: 'pw' });
  });

  it('deactivates an admin by id', async () => {
    const desactivarAdmin = vi.fn(async () => {});
    const { deps } = fakeDeps({ listarAdmins: async () => [], desactivarAdmin });
    const cookie = await login(deps);
    const res = await handleAdmin(form('https://x/admin/admins/desactivar', { id: 'a9' }, cookie), deps);
    expect(res.status).toBe(303);
    expect(desactivarAdmin).toHaveBeenCalledWith('a9');
  });
});

describe('console shell and sections', () => {
  const ADMIN = { id: 'a1', username: 'root', email: null, activo: true, createdAt: '' };
  const consola = (over = {}) => fakeDeps({ listInvestors: async () => [], listarAdmins: async () => [ADMIN], ...over });

  it('links the logo to the home and marks the active section on each page', async () => {
    const { deps } = consola();
    const cookie = await login(deps);
    const casos: Array<[string, string]> = [
      ['/admin', '/admin'],
      ['/admin/investors', '/admin/investors'],
      ['/admin/admins', '/admin/admins'],
    ];
    for (const [path, activo] of casos) {
      const body = await (await handleAdmin(new Request('https://x' + path, { headers: { Cookie: cookie } }), deps)).text();
      expect(body).toContain('<a class="mark" href="/admin">');
      expect(body).toContain('<nav class="side"');
      for (const href of ['/admin', '/admin/investors', '/admin/admins']) expect(body).toContain(`href="${href}"`);
      expect(body).toMatch(new RegExp(`href="${activo.replace(/\//g, '\\/')}"[^>]*aria-current="page"`));
      expect(body).toContain('action="/admin/logout"');
    }
  });

  it('shows no sidebar on the login page', async () => {
    const body = await (await handleAdmin(new Request('https://x/admin'), fakeDeps().deps)).text();
    expect(body).not.toContain('nav class="side"');
    expect(body).toContain('/admin/login');
  });

  it('keeps access creation on the home and moves administrators out of it', async () => {
    const { deps } = consola();
    const cookie = await login(deps);
    const home = await (await handleAdmin(new Request('https://x/admin', { headers: { Cookie: cookie } }), deps)).text();
    expect(home).toContain('/admin/tokens');
    expect(home).toContain('/admin/tokens/bulk');
    expect(home).toContain('Accesos emitidos');
    expect(home).not.toContain('Crear administrador');
  });

  it('serves the administrators section with its list and create form', async () => {
    const { deps } = consola();
    const cookie = await login(deps);
    const res = await handleAdmin(new Request('https://x/admin/admins', { headers: { Cookie: cookie } }), deps);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('root');
    expect(body).toContain('action="/admin/admins/crear"');
    expect(body).toContain('Crear administrador');
  });

  it('requires a session for the administrators section', async () => {
    const res = await handleAdmin(new Request('https://x/admin/admins'), consola().deps);
    expect(res.status).toBe(401);
  });

  it('returns to the administrators section after deactivating one', async () => {
    const { deps } = consola({ desactivarAdmin: vi.fn(async () => {}) });
    const cookie = await login(deps);
    const res = await handleAdmin(form('https://x/admin/admins/desactivar', { id: 'a9' }, cookie), deps);
    expect(res.headers.get('Location')).toBe('/admin/admins');
  });
});

describe('accesos: table first, modals and edit', () => {
  const TOK = { subject: 'tok_abc', nombre: 'Ana', apellidos: 'Díaz', email: 'a@x.io', empresa: 'ACME', notas: 'vip', activo: true, token_enc: null };
  const conTokens = (over = {}) => fakeDeps({ listAccessTokens: async () => [TOK], updateAccessToken: vi.fn(async () => ({ ...TOK })), ...over });
  const home = async (deps: AdminDeps, cookie: string) =>
    (await handleAdmin(new Request('https://x/admin', { headers: { Cookie: cookie } }), deps)).text();

  it('renders the issued-accesses table before the create controls', async () => {
    const { deps } = conTokens();
    const body = await home(deps, await login(deps));
    expect(body).toContain('<table');
    expect(body.indexOf('<table')).toBeLessThan(body.indexOf('data-open="dlg-crear-url"'));
  });

  it('puts the create and bulk forms inside modals opened by buttons', async () => {
    const { deps } = conTokens();
    const body = await home(deps, await login(deps));
    for (const id of ['dlg-crear-url', 'dlg-carga-masiva']) {
      expect(body).toContain(`data-open="${id}"`);
      expect(body).toContain(`<dialog id="${id}"`);
    }
    expect(body.indexOf('<dialog id="dlg-crear-url"')).toBeLessThan(body.indexOf('action="/admin/tokens"'));
  });

  it('offers a prefilled edit modal on each row', async () => {
    const { deps } = conTokens();
    const body = await home(deps, await login(deps));
    expect(body).toContain('data-open="dlg-editar-tok_abc"');
    expect(body).toContain('<dialog id="dlg-editar-tok_abc"');
    expect(body).toContain('action="/admin/tokens/edit"');
    expect(body).toContain('name="subject" value="tok_abc"');
    expect(body).toContain('value="Ana"');
    expect(body).toContain('value="a@x.io"');
  });

  it('updates an access identity and returns to the accesos home', async () => {
    const update = vi.fn(async () => ({ ...TOK, nombre: 'Ana María' }));
    const { deps } = conTokens({ updateAccessToken: update });
    const cookie = await login(deps);
    const res = await handleAdmin(form('https://x/admin/tokens/edit', { subject: 'tok_abc', nombre: 'Ana María', apellidos: 'Díaz', email: 'am@x.io', empresa: '', notas: '' }, cookie), deps);
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin');
    expect(update).toHaveBeenCalledWith('tok_abc', { nombre: 'Ana María', apellidos: 'Díaz', email: 'am@x.io', empresa: null, notas: null });
  });

  it('rejects an edit without name or subject and does not update', async () => {
    const update = vi.fn(async () => null);
    const { deps } = conTokens({ updateAccessToken: update });
    const cookie = await login(deps);
    const sinNombre = await handleAdmin(form('https://x/admin/tokens/edit', { subject: 'tok_abc', nombre: '', apellidos: 'Díaz' }, cookie), deps);
    expect(sinNombre.status).toBe(400);
    const sinSubject = await handleAdmin(form('https://x/admin/tokens/edit', { subject: '', nombre: 'Ana', apellidos: 'Díaz' }, cookie), deps);
    expect(sinSubject.status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it('requires a session for the edit route', async () => {
    const res = await handleAdmin(form('https://x/admin/tokens/edit', { subject: 'tok_abc', nombre: 'A', apellidos: 'B' }), conTokens().deps);
    expect(res.status).toBe(401);
  });

  it('explains when the subject is missing instead of blaming the name', async () => {
    const { deps } = conTokens();
    const res = await handleAdmin(form('https://x/admin/tokens/edit', { subject: '', nombre: 'A', apellidos: 'B' }, await login(deps)), deps);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('No se pudo identificar el acceso');
  });

  it('shows an error and does not redirect when the access no longer exists', async () => {
    const { deps } = conTokens({ updateAccessToken: vi.fn(async () => null) });
    const res = await handleAdmin(form('https://x/admin/tokens/edit', { subject: 'tok_x', nombre: 'A', apellidos: 'B' }, await login(deps)), deps);
    expect(res.status).toBe(404);
    expect(res.headers.get('Location')).toBeNull();
    expect(await res.text()).toContain('No se encontró el acceso');
  });

  it('hides the edit action when editing is not wired', async () => {
    const { deps } = fakeDeps({ listAccessTokens: async () => [TOK] });
    const body = await home(deps, await login(deps));
    expect(body).not.toContain('data-open="dlg-editar-tok_abc"');
    expect(body).not.toContain('<dialog id="dlg-editar-tok_abc"');
  });
});

describe('inversionistas: edit and per-row resets', () => {
  const INV = { userId: 'u1', oauth_sub: 'tok_aaa', email: 'u1@mcp', display_name: null, created_at: '2026-02-01', nombre: 'Juan', apellidos: 'Pérez', tokenEmail: 'juan@sabbi.io', empresa: 'SABBI', notas: 'nota', activo: true };
  const base = (over = {}) => fakeDeps({ listInvestors: async () => [INV], getInvestor: async () => ({ investor: INV }) as never, updateAccessToken: vi.fn(async () => null), resetear: vi.fn(async () => true), ...over });
  const lista = async (deps: AdminDeps, cookie: string, q = '') =>
    (await handleAdmin(new Request('https://x/admin/investors' + q, { headers: { Cookie: cookie } }), deps)).text();

  it('offers a prefilled edit modal per investor', async () => {
    const { deps } = base();
    const body = await lista(deps, await login(deps));
    expect(body).toContain('data-open="dlg-editar-inv-u1"');
    expect(body).toContain('<dialog id="dlg-editar-inv-u1"');
    expect(body).toContain('action="/admin/investors/u1/editar"');
    expect(body).toContain('value="Juan"');
    expect(body).toContain('value="juan@sabbi.io"');
    expect(body).toContain('value="SABBI"');
  });

  it('edits an investor by updating the access identity via oauth_sub', async () => {
    const update = vi.fn(async () => ({ subject: 'tok_aaa', nombre: 'Juan Carlos', apellidos: 'Pérez', email: 'jc@sabbi.io', empresa: 'SABBI', notas: null, activo: true, token_enc: null }));
    const { deps } = base({ updateAccessToken: update });
    const cookie = await login(deps);
    const res = await handleAdmin(form('https://x/admin/investors/u1/editar', { nombre: 'Juan Carlos', apellidos: 'Pérez', email: 'jc@sabbi.io', empresa: 'SABBI', notas: '' }, cookie), deps);
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/investors');
    expect(update).toHaveBeenCalledWith('tok_aaa', { nombre: 'Juan Carlos', apellidos: 'Pérez', email: 'jc@sabbi.io', empresa: 'SABBI', notas: null });
  });

  it('returns to the ficha when the edit came from the detail page', async () => {
    const update = vi.fn(async () => ({ subject: 'tok_aaa', nombre: 'X', apellidos: 'Y', email: null, empresa: null, notas: null, activo: true, token_enc: null }));
    const { deps } = base({ updateAccessToken: update });
    const res = await handleAdmin(form('https://x/admin/investors/u1/editar', { nombre: 'X', apellidos: 'Y', volver: 'detalle' }, await login(deps)), deps);
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/investors/u1');
  });

  it('rejects an investor edit without name and does not update', async () => {
    const update = vi.fn();
    const { deps } = base({ updateAccessToken: update });
    const res = await handleAdmin(form('https://x/admin/investors/u1/editar', { nombre: '', apellidos: 'Pérez' }, await login(deps)), deps);
    expect(res.status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it('requires a session for the investor edit route', async () => {
    const res = await handleAdmin(form('https://x/admin/investors/u1/editar', { nombre: 'A', apellidos: 'B' }), base().deps);
    expect(res.status).toBe(401);
  });

  it('offers reset portfolio and reset manifesto on each row, returning to the list', async () => {
    const { deps } = base();
    const body = await lista(deps, await login(deps));
    expect(body).toContain('action="/admin/investors/u1/resetear/portafolio"');
    expect(body).toContain('action="/admin/investors/u1/resetear/filosofia"');
    expect(body).toContain('name="volver" value="investors"');
  });

  it('resets from the table and returns to the list with a confirmation', async () => {
    const resetear = vi.fn(async () => true);
    const { deps } = base({ resetear });
    const cookie = await login(deps);
    const res = await handleAdmin(form('https://x/admin/investors/u1/resetear/portafolio', { volver: 'investors' }, cookie), deps);
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/investors?reseteo=portafolio');
    expect(resetear).toHaveBeenCalledWith('u1', 'portafolio');
    const body = await lista(deps, cookie, '?reseteo=portafolio');
    expect(body).toContain('El portafolio se desactivó correctamente');
  });

  it('still returns to the detail when the reset did not come from the list', async () => {
    const { deps } = base();
    const res = await handleAdmin(form('https://x/admin/investors/u1/resetear/filosofia', {}, await login(deps)), deps);
    expect(res.headers.get('Location')).toBe('/admin/investors/u1?reseteo=filosofia');
  });

  it('shows an error when the investor has no access to edit', async () => {
    const { deps } = base({ updateAccessToken: vi.fn(async () => null) });
    const res = await handleAdmin(form('https://x/admin/investors/u1/editar', { nombre: 'A', apellidos: 'B' }, await login(deps)), deps);
    expect(res.status).toBe(404);
    expect(res.headers.get('Location')).toBeNull();
    expect(await res.text()).toContain('no tiene un acceso');
  });

  it('shows an error when the investor does not exist', async () => {
    const { deps } = base({ getInvestor: async () => null });
    const res = await handleAdmin(form('https://x/admin/investors/u1/editar', { nombre: 'A', apellidos: 'B' }, await login(deps)), deps);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('No se encontró el inversionista');
  });

  it('hides the edit action when editing is not wired', async () => {
    const { deps } = fakeDeps({ listInvestors: async () => [INV] });
    const body = await lista(deps, await login(deps));
    expect(body).not.toContain('data-open="dlg-editar-inv-u1"');
  });
});

describe('table search', () => {
  const TOK = { subject: 'tok_abc', nombre: 'Ana', apellidos: 'Díaz', email: 'ana@x.io', empresa: 'ACME', notas: '', activo: true, token_enc: null };
  const INV = { userId: 'u1', oauth_sub: 'tok_aaa', email: 'u1@mcp', display_name: null, created_at: '2026-02-01', nombre: 'Juan', apellidos: 'Pérez', tokenEmail: 'juan@sabbi.io', empresa: 'SABBI', notas: null, activo: true };
  const ADMIN = { id: 'a1', username: 'root', email: 'root@sabbi.io', activo: true, createdAt: '' };

  it('makes the Accesos table searchable by any attribute', async () => {
    const { deps } = fakeDeps({ listAccessTokens: async () => [TOK] });
    const body = await (await handleAdmin(new Request('https://x/admin', { headers: { Cookie: await login(deps) } }), deps)).text();
    expect(body).toContain('id="tabla-accesos"');
    expect(body).toContain('data-filtro="tabla-accesos"');
    expect(body).toMatch(/<tr[^>]*data-buscar="[^"]*ana[^"]*acme[^"]*tok_abc[^"]*"/i);
    expect(body).toContain('data-vacio');
  });

  it('makes the Inversionistas table searchable by any attribute', async () => {
    const { deps } = fakeDeps({ listInvestors: async () => [INV] });
    const body = await (await handleAdmin(new Request('https://x/admin/investors', { headers: { Cookie: await login(deps) } }), deps)).text();
    expect(body).toContain('id="tabla-inversionistas"');
    expect(body).toContain('data-filtro="tabla-inversionistas"');
    expect(body).toMatch(/<tr[^>]*data-buscar="[^"]*juan[^"]*sabbi[^"]*"/i);
    expect(body).toContain('data-vacio');
  });

  it('makes the Administradores table searchable by any attribute', async () => {
    const { deps } = fakeDeps({ listarAdmins: async () => [ADMIN] });
    const body = await (await handleAdmin(new Request('https://x/admin/admins', { headers: { Cookie: await login(deps) } }), deps)).text();
    expect(body).toContain('id="tabla-admins"');
    expect(body).toContain('data-filtro="tabla-admins"');
    expect(body).toMatch(/<tr[^>]*data-buscar="[^"]*root[^"]*"/i);
    expect(body).toContain('data-vacio');
  });
});

describe('bulk investor access', () => {
  it('POST /admin/investors/acceso-masivo runs the bulk action and shows credentials once', async () => {
    const crearAccesosFaltantes = vi.fn(async () => ({
      creados: [{ userId: 'u1', nombre: 'Ana', username: 'ana@x', password: 'GEN-PWD' }],
      omitidos: [{ userId: 'u2', nombre: 'Beto', motivo: 'ya tiene acceso' }],
    }));
    const { deps } = fakeDeps({ crearAccesosFaltantes });
    const cookie = await login(deps);
    const res = await handleAdmin(form('https://x/admin/investors/acceso-masivo', {}, cookie), deps);
    expect(res.status).toBe(200);
    expect(crearAccesosFaltantes).toHaveBeenCalledTimes(1);
    const body = await res.text();
    expect(body).toContain('ana@x');
    expect(body).toContain('GEN-PWD');
    expect(body).toContain('ya tiene acceso');
  });

  it('shows the bulk button on the investors list', async () => {
    const { deps } = fakeDeps({ listInvestors: async () => [] });
    const cookie = await login(deps);
    const res = await handleAdmin(new Request('https://x/admin/investors', { headers: { Cookie: cookie } }), deps);
    expect(await res.text()).toContain('/admin/investors/acceso-masivo');
  });

  it('requires a valid session for the bulk route (401)', async () => {
    const crearAccesosFaltantes = vi.fn();
    const { deps } = fakeDeps({ crearAccesosFaltantes });
    const res = await handleAdmin(form('https://x/admin/investors/acceso-masivo', {}), deps);
    expect(res.status).toBe(401);
    expect(crearAccesosFaltantes).not.toHaveBeenCalled();
  });
});

describe('responsive admin UI', () => {
  it('every page ships the mobile viewport and a small-screen media query', async () => {
    const { deps } = fakeDeps();
    const res = await handleAdmin(new Request('https://x/admin'), deps); // login page
    const body = await res.text();
    expect(body).toContain('name="viewport"');
    expect(body).toContain('width=device-width');
    expect(body).toContain('@media (max-width:640px)');
    // Wide tables must be able to scroll on small screens instead of breaking the layout.
    expect(body).toMatch(/@media \(max-width:640px\)[\s\S]*table\{[^}]*overflow-x:auto/);
  });
});
