import { describe, it, expect, beforeEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from './buildServer.js';
import type { PersistenceDeps } from './userContext.js';
import type { Conversacion, TurnoPlan } from '../domain/manifiestoConversacion.js';
import type { ManifestoSections, ManifestoSnapshot } from '../db/manifestos.js';

/** In-memory stand-in for the database, with the same append-only behaviour. */
function memoria() {
  const conv: Conversacion = { turnos: [], temas: [] };
  const manifiestos: ManifestoSnapshot[] = [];
  const base = { respuesta: null, temas: [], reemplazaA: null, createdAt: 't' };
  const deps: PersistenceDeps = {
    upsertUser: async () => ({ id: 'u1' }),
    logInteraction: async () => null,
    saveInteractionResult: async () => undefined,
    savePortfolio: async () => ({}),
    getPortfolio: async () => ({
      items: [{ producto: 'Depto Lima', metadata: { n: 'Depto Lima', c: 'Inmuebles', g: 'Perú', liq: 'Baja', peso: 70 } }],
    }),
    saveManifesto: async (_u, m) => {
      const version = manifiestos.length + 1;
      manifiestos.push({ titulo: m.titulo ?? 'T', secciones: m.secciones, version, createdAt: 't' });
      return { manifestoId: String(version), version };
    },
    getManifesto: async () => manifiestos.at(-1) ?? null,
    listManifestoVersions: async () =>
      [...manifiestos].reverse().map((m) => ({ version: m.version, titulo: m.titulo, createdAt: 't' })),
    getManifestoVersion: async () => null,
    restoreManifesto: async () => ({ version: 1 }),
    getConversation: async () => structuredClone(conv),
    applyTurnPlan: async (_u, p: TurnoPlan) => {
      const id = () => String(conv.turnos.length + 1);
      if (p.insertar) conv.turnos.push({ ...base, ...p.insertar, id: id(), estado: 'respondida' });
      if (p.responder) {
        Object.assign(conv.turnos.find((t) => t.id === p.responder!.id)!, p.responder, { estado: 'respondida' });
      }
      if (p.omitir) conv.turnos.find((t) => t.id === p.omitir)!.estado = 'omitida';
      for (const t of p.temas) {
        conv.temas = [...conv.temas.filter((x) => x.tema !== t.tema), { ...t, version: 1 }];
      }
      if (p.portafolio) conv.eleccionPortafolio = p.portafolio;
      if (p.nuevaPregunta) conv.turnos.push({ ...base, id: id(), pregunta: p.nuevaPregunta, estado: 'pendiente' });
    },
  };
  return { deps, conv, manifiestos };
}

async function connect(deps: PersistenceDeps, autenticado = true) {
  const server = buildServer({ persistence: deps });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  if (autenticado) {
    const send = ct.send.bind(ct);
    ct.send = (m, o) => send(m, { ...o, authInfo: { token: 't', clientId: 'tok_1', scopes: [] } });
  }
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  return client;
}

const texto = (r: unknown) => (r as { content: Array<{ text: string }> }).content[0].text;
const datos = (r: unknown) => (r as { structuredContent: any }).structuredContent;
const SECC: ManifestoSections = { filosofia: 'f', digo_vs_tengo: 'd', me_formo: 'm', principios: 'p', puntos_ciegos: 'c' };

describe('open manifesto conversation (tools)', () => {
  let m: ReturnType<typeof memoria>;
  let c: Client;
  const registrar = (args: Record<string, unknown>) => c.callTool({ name: 'registrar_conversacion', arguments: args });

  beforeEach(async () => {
    m = memoria();
    c = await connect(m.deps);
  });

  it('starts with the topic map, the portfolio weights and the rules, readable as text', async () => {
    const r = await c.callTool({ name: 'contexto_manifiesto', arguments: {} });
    expect(datos(r).temas).toHaveLength(7);
    expect(datos(r).portafolio).toEqual([{ producto: 'Depto Lima', clase: 'Inmuebles', geografia: 'Perú', liquidez: 'Baja', peso: 70 }]);
    expect(texto(r)).toContain('Depto Lima');
    expect(texto(r)).toMatch(/una sola pregunta/i);
  });

  it('a new chat sees the questions, answers and topics of the previous one', async () => {
    await registrar({ siguiente_pregunta: '¿Cómo llegaste a los inmuebles?' });
    await registrar({
      respuesta: 'Por mi padre',
      temas: [{ tema: 'origen_trayectoria', estado: 'parcial', resumen: 'Heredó el gusto por inmuebles', falta: 'desde cuándo' }],
    });
    const otro = await connect(m.deps);
    const r = await otro.callTool({ name: 'contexto_manifiesto', arguments: {} });
    expect(texto(r)).toContain('¿Cómo llegaste a los inmuebles?');
    expect(texto(r)).toContain('Por mi padre');
    expect(texto(r)).toContain('Heredó el gusto por inmuebles');
    expect((await registrar({ siguiente_pregunta: '¿Cómo llegaste a los inmuebles?' })).isError).toBe(true);
  });

  it('returns the question to ask and refuses to queue a second one', async () => {
    const r = await registrar({ siguiente_pregunta: '¿Para qué es este capital?' });
    expect(texto(r)).toContain('¿Para qué es este capital?');
    const dup = await registrar({ siguiente_pregunta: '¿Y tus límites?' });
    expect(dup.isError).toBe(true);
    expect(m.conv.turnos).toHaveLength(1);
  });

  it('accepts a numeric id when correcting an answer and keeps the original', async () => {
    await registrar({ respuesta: 'Vendí todo' });
    const r = await registrar({ respuesta: 'Vendí la mitad', corrige_respuesta_id: 1 });
    expect(r.isError).toBeFalsy();
    expect(m.conv.turnos.map((t) => t.respuesta)).toEqual(['Vendí todo', 'Vendí la mitad']);
  });

  it('rejects an empty call', async () => {
    expect((await registrar({})).isError).toBe(true);
  });

  it('saving keeps the conversation and invites once to go on', async () => {
    await registrar({ respuesta: 'Nunca uso deuda' });
    const r = await c.callTool({ name: 'guardar_manifiesto', arguments: { secciones: SECC } });
    expect(texto(r)).toContain('versión 1');
    expect(texto(r)).toMatch(/una sola invitación/i);
    expect(m.conv.turnos).toHaveLength(1);
  });

  it('refines one section and leaves the other four and the title identical', async () => {
    await c.callTool({ name: 'guardar_manifiesto', arguments: { secciones: SECC, titulo: 'Mío' } });
    await c.callTool({ name: 'guardar_manifiesto', arguments: { secciones: { principios: 'nuevos' } } });
    expect(m.manifiestos[1].secciones).toEqual({ ...SECC, principios: 'nuevos' });
    expect(m.manifiestos[1].titulo).toBe('Mío');
  });

  it('asks for the 5 sections when there is nothing to refine yet', async () => {
    const r = await c.callTool({ name: 'guardar_manifiesto', arguments: { secciones: { principios: 'x' } } });
    expect(r.isError).toBe(true);
    expect(texto(r)).toContain('filosofia');
  });

  it('previews a one-section refinement over the saved text', async () => {
    await c.callTool({ name: 'guardar_manifiesto', arguments: { secciones: SECC } });
    const r = await c.callTool({ name: 'mostrar_manifiesto', arguments: { secciones: { principios: 'nuevos' } } });
    expect(datos(r).manifiesto.secciones).toEqual({ ...SECC, principios: 'nuevos' });
    expect(m.manifiestos).toHaveLength(1);
  });

  it('confirms the save even if reading it back fails', async () => {
    let lecturas = 0;
    const leer = m.deps.getConversation;
    m.deps.getConversation = async (u) => {
      if (++lecturas === 2) throw new Error('db down');
      return leer(u);
    };
    const r = await registrar({ respuesta: 'Nunca uso deuda' });
    expect(r.isError).toBeFalsy();
    expect(texto(r)).toMatch(/^Guardado/);
  });

  it('tells apart a repeated answer from a new one', async () => {
    await registrar({ respuesta: 'Nunca uso deuda' });
    expect(texto(await registrar({ respuesta: 'Nunca uso deuda' }))).toMatch(/ya estaba guardada/);
    expect(m.conv.turnos).toHaveLength(1);
  });

  it('reads the manifesto sections in their canonical order', async () => {
    const { filosofia, ...resto } = SECC;
    await m.deps.saveManifesto('u1', { secciones: { ...resto, filosofia } });
    const t = texto(await c.callTool({ name: 'contexto_manifiesto', arguments: {} }));
    expect(t.indexOf('[filosofia] f')).toBeLessThan(t.indexOf('[digo_vs_tengo] d'));
  });

  it('works from start to save without a portfolio, and a new chat does not invite again', async () => {
    m.deps.getPortfolio = async () => null;
    const inicio = await c.callTool({ name: 'contexto_manifiesto', arguments: {} });
    expect(datos(inicio).estado_portafolio).toBe('sin_invitar');
    expect(texto(inicio)).toMatch(/opcional/i);
    expect((await registrar({ portafolio: 'mas_adelante', siguiente_pregunta: '¿Cómo empezaste a invertir?' })).isError).toBeFalsy();

    const otro = await (await connect(m.deps)).callTool({ name: 'contexto_manifiesto', arguments: {} });
    expect(datos(otro).estado_portafolio).toBe('mas_adelante');
    expect(texto(otro)).toMatch(/no repitas la invitación/i);

    expect((await registrar({ respuesta: 'Con mi primer sueldo' })).isError).toBeFalsy();
    expect((await c.callTool({ name: 'guardar_manifiesto', arguments: { secciones: SECC } })).isError).toBeFalsy();
  });

  it('records the choice without an answer', async () => {
    const r = await registrar({ portafolio: 'prefiere_no_compartir' });
    expect(r.isError).toBeFalsy();
    expect(m.conv.eleccionPortafolio).toBe('prefiere_no_compartir');
  });

  it('flags a portfolio that arrived after the manifesto', async () => {
    await c.callTool({ name: 'guardar_manifiesto', arguments: { secciones: SECC } });
    const previo = await m.deps.getPortfolio('u1');
    m.deps.getPortfolio = async () => ({ ...previo!, completo: false, version: 1 });
    const r = await c.callTool({ name: 'contexto_manifiesto', arguments: {} });
    expect(datos(r).estado_portafolio).toBe('parcial');
    expect(datos(r).siguiente_paso).toMatch(/confirma o contradice/i);
  });

  it('is anonymous-safe', async () => {
    const anon = await connect(m.deps, false);
    for (const name of ['contexto_manifiesto', 'registrar_conversacion']) {
      const r = await anon.callTool({ name, arguments: {} });
      expect(r.isError).toBeFalsy();
      expect(texto(r)).toContain('no está autenticado');
    }
  });
});
