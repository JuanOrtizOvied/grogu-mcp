import { describe, it, expect, vi } from 'vitest';
import { NAVEGACION_SCRIPT } from './navegacion.js';

// Runs the console's navigation script against a minimal stand-in for the browser.
// The page "HTML" here is "title|content".
const ORIGIN = 'https://x';

interface Pagina {
  html: string;
  status?: number;
  url?: string;
  redirected?: boolean;
  tipo?: string;
}

function navegador(...respuestas: Array<() => Promise<Pagina>>) {
  const oyentes: Record<string, (e: any) => void> = {};
  const avisos: Array<{ textContent: string; className: string }> = [];
  const dialogs: Record<string, { showModal: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; tagName: string }> = {};
  const tablas: Record<string, unknown> = {};
  const main = {
    innerHTML: 'inicial',
    querySelector: () => null,
    querySelectorAll: () => [],
    setAttribute: vi.fn(),
    removeAttribute: vi.fn(),
    focus: vi.fn(),
    prepend: (a: (typeof avisos)[number]) => avisos.push(a),
  };
  const document = {
    title: 'Inicio',
    querySelector: () => main,
    getElementById: (id: string) => dialogs[id] ?? tablas[id] ?? null,
    createElement: () => ({ textContent: '', className: '', setAttribute() {}, scrollIntoView() {} }),
    addEventListener: (t: string, fn: (e: any) => void) => (oyentes[t] = fn),
  };
  const location = { origin: ORIGIN, pathname: '/admin', href: ORIGIN + '/admin' };
  const poner = (_: unknown, __: string, url: string) => {
    location.href = url;
    location.pathname = new URL(url).pathname;
  };
  const history = { pushState: vi.fn(poner), replaceState: vi.fn(poner) };
  const fetch = vi.fn(async (_url: string, _init?: Record<string, unknown>) => {
    const r = await (respuestas.length > 1 ? respuestas.shift()! : respuestas[0])();
    return {
      status: r.status ?? 200,
      url: r.url ?? ORIGIN + '/admin',
      redirected: r.redirected ?? false,
      headers: { get: () => r.tipo ?? 'text/html; charset=utf-8' },
      text: async () => r.html,
      json: async () => JSON.parse(r.html),
    };
  });
  class DOMParser {
    parseFromString(html: string) {
      const [title, contenido] = html.split('|');
      return { title, querySelector: () => (contenido === undefined ? null : { innerHTML: contenido }) };
    }
  }
  class FormData {
    constructor(readonly de: unknown) {}
  }
  class URLSearchParams {
    constructor(readonly datos: FormData) {}
  }
  const window = { addEventListener: (t: string, fn: (e: any) => void) => (oyentes[t] = fn), scrollTo: vi.fn() };
  const deps = { document, window, location, history, fetch, DOMParser, FormData, URLSearchParams, URL };
  new Function(...Object.keys(deps), NAVEGACION_SCRIPT)(...Object.values(deps));

  const boton = { disabled: false };
  const clave = { value: 'pw', focus: vi.fn() };
  const formulario = (action = '/admin/login', falla: string | null = null) => ({
    before: (a: (typeof avisos)[number]) => avisos.push(a),
    querySelector: () => clave,
    getAttribute: (n: string) => (n === 'action' ? action : n === 'data-falla' ? falla : null),
  });
  const enviar = (f = formulario(), defaultPrevented = false) => {
    const e = { target: f, submitter: boton, defaultPrevented, preventDefault: vi.fn() };
    oyentes.submit(e);
    return e;
  };
  const clic = (href: string, extra: Record<string, unknown> = {}) => {
    const a = { href: new URL(href, ORIGIN).href, target: '' };
    const e = {
      target: { closest: (s: string) => (s.startsWith('a') ? a : null) },
      button: 0,
      defaultPrevented: false,
      preventDefault: vi.fn(),
      ...extra,
    };
    oyentes.click(e);
    return e;
  };
  const dialog = (id: string) => (dialogs[id] = { showModal: vi.fn(), close: vi.fn(), tagName: 'DIALOG', closest: () => null, getBoundingClientRect: () => ({ left: 100, right: 500, top: 100, bottom: 400 }) });
  const abrir = (id: string) => {
    const btn = { getAttribute: (n: string) => (n === 'data-open' ? id : null), closest: (s: string) => (s === '[data-open]' ? btn : null) };
    const e = { target: { closest: (s: string) => (s === '[data-open]' ? btn : null) }, preventDefault: vi.fn() };
    oyentes.click(e);
    return e;
  };
  const cerrar = (dlg: { close: ReturnType<typeof vi.fn> }) => {
    const btn = { closest: (s: string) => (s === '[data-close]' ? btn : s === 'dialog' ? dlg : null) };
    const e = { target: { closest: (s: string) => (s === '[data-open]' ? null : s === '[data-close]' ? btn : null) }, preventDefault: vi.fn() };
    oyentes.click(e);
    return e;
  };
  const fondo = (dlg: { close: ReturnType<typeof vi.fn>; tagName: string }, x: number, y: number) => {
    const e = { target: dlg, clientX: x, clientY: y };
    oyentes.click(e);
    return e;
  };
  const tabla = (id: string, buscables: string[]) => {
    const filas = buscables.map((b) => ({ hidden: false, getAttribute: (n: string) => (n === 'data-buscar' ? b : null), hasAttribute: () => false }));
    const vacio = { hidden: true, getAttribute: () => null, hasAttribute: (n: string) => n === 'data-vacio' };
    const all = [...filas, vacio];
    tablas[id] = {
      querySelectorAll: (sel: string) => (sel.indexOf('tbody tr') !== -1 ? all : []),
      querySelector: (sel: string) => (sel === 'tr[data-vacio]' ? vacio : null),
    };
    return { filas, vacio };
  };
  const buscar = (id: string, q: string) => {
    const field: any = { value: q, getAttribute: (n: string) => (n === 'data-filtro' ? id : null) };
    field.closest = (sel: string) => (sel === '[data-filtro]' ? field : null);
    oyentes.input({ target: field });
  };
  const listo = () => new Promise((r) => setTimeout(r, 0));
  return { clave, main, document, location, history, fetch, avisos, boton, formulario, enviar, clic, dialog, abrir, cerrar, fondo, tabla, buscar, listo, oyentes };
}

describe('console navigation without reloads', () => {
  it('sends a form in the background and shows a rejection in place, keeping the address', async () => {
    const n = navegador(async () => ({ html: 'Login|Usuario o contraseña incorrectos.', status: 401, url: ORIGIN + '/admin/login' }));
    const f = n.formulario();
    const e = n.enviar(f);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(n.boton.disabled).toBe(true);
    const [url, init] = n.fetch.mock.calls[0];
    expect(url).toBe('/admin/login');
    expect(init?.method).toBe('POST');
    expect((init?.body as any).datos.de).toBe(f);
    await n.listo();
    expect(n.main.innerHTML).toBe('Usuario o contraseña incorrectos.');
    expect(n.boton.disabled).toBe(false);
    expect(n.location.pathname).toBe('/admin');
    expect(n.history.pushState).not.toHaveBeenCalled();
  });

  it('asks for JSON and shows its error next to the form, leaving the page as it was', async () => {
    const n = navegador(async () => ({ html: '{"ok":false,"error":"Usuario o contraseña incorrectos."}', status: 401, tipo: 'application/json' }));
    n.enviar(n.formulario('/admin/login', 'falla'));
    expect((n.fetch.mock.calls[0][1]?.headers as any).Accept).toBe('application/json, text/html');
    await n.listo();
    expect(n.avisos.map((a) => a.textContent)).toEqual(['Usuario o contraseña incorrectos.']);
    expect(n.main.innerHTML).toBe('inicial');
    expect(n.clave.value).toBe('');
    expect(n.clave.focus).toHaveBeenCalled();
    expect(n.boton.disabled).toBe(false);
  });

  it('opens the page a JSON answer points to', async () => {
    const n = navegador(
      async () => ({ html: '{"ok":true,"redirect":"/admin"}', tipo: 'application/json' }),
      async () => ({ html: 'Administración|panel' }),
    );
    n.enviar();
    await n.listo();
    expect(n.fetch.mock.calls.map((c) => c[0])).toEqual(['/admin/login', '/admin']);
    expect(n.main.innerHTML).toBe('panel');
    expect(n.document.title).toBe('Administración');
    expect(n.boton.disabled).toBe(false);
  });

  it('follows the redirect of a form and takes its address and title', async () => {
    const n = navegador(async () => ({ html: 'Ficha|datos', redirected: true, url: ORIGIN + '/admin/investors/u1' }));
    n.enviar();
    await n.listo();
    expect(n.history.pushState).toHaveBeenCalledWith(null, '', ORIGIN + '/admin/investors/u1');
    expect(n.document.title).toBe('Ficha');
    expect(n.main.innerHTML).toBe('datos');
  });

  it('does not add a history entry when the address stays the same', async () => {
    const n = navegador(async () => ({ html: 'Panel|panel', redirected: true }));
    n.enviar();
    await n.listo();
    expect(n.history.pushState).not.toHaveBeenCalled();
    expect(n.main.innerHTML).toBe('panel');
  });

  it('respects a cancelled confirmation', () => {
    const n = navegador(async () => ({ html: 'a|b' }));
    n.enviar(n.formulario('/admin/tokens/deactivate'), true);
    expect(n.fetch).not.toHaveBeenCalled();
  });

  it('does not send twice or leave while a form is on its way', async () => {
    const n = navegador(async () => ({ html: 'Acceso creado|clave única', url: ORIGIN + '/admin/x' }));
    n.enviar();
    n.enviar();
    expect(n.clic('/admin/investors').preventDefault).toHaveBeenCalled();
    expect(n.fetch).toHaveBeenCalledTimes(1);
    await n.listo();
    expect(n.main.innerHTML).toBe('clave única');
  });

  it('opens console links in place', async () => {
    const n = navegador(async () => ({ html: 'Inversionistas|lista', url: ORIGIN + '/admin/investors' }));
    expect(n.clic('/admin/investors').preventDefault).toHaveBeenCalled();
    await n.listo();
    expect(n.location.pathname).toBe('/admin/investors');
    expect(n.main.innerHTML).toBe('lista');
  });

  it('leaves downloads, other sites, other paths and new-tab clicks to the browser', () => {
    const n = navegador(async () => ({ html: 'a|b' }));
    const eventos = [
      n.clic('/admin/investors/u1/excel'),
      n.clic('https://otro.com/admin'),
      n.clic('/api/docs'),
      n.clic('/administrar'),
      n.clic('/admin/investors', { metaKey: true }),
      n.clic('/admin/investors', { ctrlKey: true }),
      n.clic('/admin/investors', { button: 1 }),
    ];
    for (const e of eventos) expect(e.preventDefault).not.toHaveBeenCalled();
    expect(n.fetch).not.toHaveBeenCalled();
  });

  it('loads the page again on back/forward without adding history', async () => {
    const n = navegador(async () => ({ html: 'Inversionistas|lista', url: ORIGIN + '/admin/investors' }));
    n.location.href = ORIGIN + '/admin/investors';
    n.oyentes.popstate({});
    await n.listo();
    expect(n.fetch.mock.calls[0][0]).toBe(ORIGIN + '/admin/investors');
    expect(n.main.innerHTML).toBe('lista');
    expect(n.history.pushState).not.toHaveBeenCalled();
  });

  it('filters a table by any attribute as you type, with a no-results row', () => {
    const n = navegador(async () => ({ html: 'a|b' }));
    const t = n.tabla('tabla-accesos', ['ana díaz ana@x.io acme activo', 'beto ruiz beto@y.io globex activo']);
    n.buscar('tabla-accesos', 'GLOBEX');
    expect(t.filas[0].hidden).toBe(true);
    expect(t.filas[1].hidden).toBe(false);
    expect(t.vacio.hidden).toBe(true);
    n.buscar('tabla-accesos', 'zzz');
    expect(t.filas.every((f) => f.hidden)).toBe(true);
    expect(t.vacio.hidden).toBe(false);
    n.buscar('tabla-accesos', '');
    expect(t.filas.every((f) => !f.hidden)).toBe(true);
    expect(t.vacio.hidden).toBe(true);
  });

  it('closes on a backdrop click but not on a click inside the modal box', () => {
    const n = navegador(async () => ({ html: 'a|b' }));
    const dlg = n.dialog('dlg-crear-url');
    n.fondo(dlg, 50, 50); // outside the 100..500 / 100..400 box
    expect(dlg.close).toHaveBeenCalledTimes(1);
    n.fondo(dlg, 200, 200); // inside the padding, still on the dialog element
    expect(dlg.close).toHaveBeenCalledTimes(1);
  });

  it('opens a modal from a data-open button and closes it, without navigating', () => {
    const n = navegador(async () => ({ html: 'a|b' }));
    const dlg = n.dialog('dlg-crear-url');
    const abrir = n.abrir('dlg-crear-url');
    expect(abrir.preventDefault).toHaveBeenCalled();
    expect(dlg.showModal).toHaveBeenCalled();
    const cerrar = n.cerrar(dlg);
    expect(cerrar.preventDefault).toHaveBeenCalled();
    expect(dlg.close).toHaveBeenCalled();
    expect(n.fetch).not.toHaveBeenCalled();
  });

  it('keeps the page and explains a failure', async () => {
    const fallas: Array<() => Promise<Pagina>> = [
      async () => Promise.reject(new Error('offline')),
      async () => ({ html: 'Error 1101', status: 500 }),
      async () => ({ html: '{}', tipo: 'application/json' }),
    ];
    for (const falla of fallas) {
      const n = navegador(falla);
      n.enviar(n.formulario('/admin/login', 'No se pudo iniciar sesión. Inténtalo de nuevo.'));
      await n.listo();
      expect(n.avisos.map((a) => a.textContent)).toEqual(['No se pudo iniciar sesión. Inténtalo de nuevo.']);
      expect(n.main.innerHTML).toBe('inicial');
      expect(n.boton.disabled).toBe(false);
    }
    const n = navegador(fallas[0]);
    n.enviar(n.formulario('/admin/tokens'));
    await n.listo();
    expect(n.avisos[0].textContent).toContain('Comprueba si el cambio se aplicó');
  });
});
