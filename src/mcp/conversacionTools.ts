import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MANIFESTO_SECTION_KEYS, type ManifestoSnapshot } from '../db/manifestos.js';
import { GuardadoParcialError } from '../db/manifestoConversation.js';
import type { PortfolioItem } from '../db/portfolios.js';
import {
  TEMA_ESTADOS,
  TEMA_IDS,
  planTurno,
  vistaConversacion,
  type VistaConversacion,
} from '../domain/manifiestoConversacion.js';
import { itemsToPosiciones, recordToolCall, type PersistenceDeps } from './userContext.js';

// ---------------------------------------------------------------------------
// Open manifesto conversation: one tool to remember, one tool to record.
// The guidance travels in the tool RESULTS as well as in the prompt, because not
// every client surfaces MCP prompts. The person can read all of it.
// ---------------------------------------------------------------------------

/** Tools that only read. Clients such as ChatGPT treat unmarked tools as writes and ask to confirm. */
export const SOLO_LECTURA = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
/** Tools that save something. Nothing here is destructive: every save adds a version. */
export const GUARDA = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

export const SIN_IDENTIDAD = 'No hay identidad disponible: el usuario no está autenticado.';

/** How to lead the conversation. Shared by the prompt and contexto_manifiesto. */
export const REGLAS_CONVERSACION = `Cómo conversar:
- Es una charla abierta, no un cuestionario. Tú eliges el tema, el orden y las palabras según esta persona y su portafolio. Los temas son un mapa de lo que conviene comprender: no los recites ni los presentes como una lista por completar.
- Haz una sola pregunta por mensaje y espera la respuesta. Que nazca de lo último que contó o de algo concreto de su portafolio.
- No preguntes lo que ya se sabe: revisa antes las respuestas, los resúmenes y las preguntas hechas. Si una respuesta cubre varios temas, actualízalos todos.
- Pregunta de forma abierta. No expliques el concepto ni sugieras la respuesta antes de que la persona hable.
- Si algo quedó vago y es importante, profundiza una vez. Si prefiere no hablar de un tema, respétalo.
- Guarda sus palabras textuales, sin resumirlas ni mejorarlas.
- Ofrece un borrador en cuanto haya material para un texto honesto, o cuando la persona lo pida. Lo que falte va como pregunta abierta; nunca lo inventes.
- Un manifiesto nunca está terminado: se puede refinar una sección, corregir una respuesta o sumar un tema en cualquier momento, sin rehacer el resto.
- Usa porcentajes, no montos. Señala las tensiones entre lo que dice y lo que tiene sin juzgar. No recomiendes productos ni des asesoría financiera.
- Si pregunta qué hace Sabbi con sus respuestas, sé transparente: Sabbi las guarda y puede analizarlas. No lo niegues.`;

/** Asked after every saved version. */
export const INVITACION_A_REFINAR =
  'Hazle una sola invitación a seguir, breve y concreta: nombra un vacío o una tensión real de lo que contó y qué ganaría su manifiesto al aclararlo. ' +
  'Si prefiere dejarlo ahí, respétalo y recuérdale que puede volver cuando quiera a cambiar una sección, corregir una respuesta o sumar un tema.';

type ToolText = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };
const text = (t: string, isError = false): ToolText => ({
  content: [{ type: 'text' as const, text: t }],
  ...(isError ? { isError } : {}),
});

interface PosicionResumen {
  producto: string;
  clase: string;
  geografia: string;
  liquidez: string;
  peso: number;
}

/** Weights only: the saved portfolio carries no amounts. */
function resumirPortafolio(items: PortfolioItem[]): PosicionResumen[] {
  return itemsToPosiciones(items)
    .map((p) => ({ producto: p.n, clase: p.c, geografia: p.g, liquidez: p.liq, peso: Math.round(p.a * 10) / 10 }))
    .sort((a, b) => b.peso - a.peso);
}

function serializarTemas(v: VistaConversacion, conGuia: boolean): string {
  return v.temas
    .map((t) => {
      const partes = [`- ${t.titulo} [${t.tema}] — ${t.estado}`];
      if (t.resumen) partes.push(`  Se sabe: ${t.resumen}`);
      if (t.falta) partes.push(`  Falta: ${t.falta}`);
      if (conGuia && t.estado !== 'cubierto' && t.estado !== 'prefiere_no_hablar') {
        partes.push(`  Comprender: ${t.comprender}`);
      }
      return partes.join('\n');
    })
    .join('\n');
}

const lista = (xs: string[]): string => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : '(ninguna)');

function serializarContexto(
  v: VistaConversacion,
  portafolio: PosicionResumen[],
  manifiesto: ManifestoSnapshot | null,
): string {
  const bloques = [
    `Siguiente paso: ${v.siguiente_paso}`,
    REGLAS_CONVERSACION,
    `Temas:\n${serializarTemas(v, true)}`,
    `Respuestas vigentes (id · pregunta → respuesta):\n${lista(
      v.respuestas.map((r) => `${r.id} · ${r.pregunta ?? '(lo contó por iniciativa propia)'} → ${r.respuesta}`),
    )}`,
    `Preguntas ya hechas (no las repitas):\n${lista(v.preguntas_hechas)}`,
    portafolio.length
      ? `Portafolio guardado (pesos en %):\n${lista(
          portafolio.map((p) => `${p.producto}: ${p.peso}% · ${p.clase} · ${p.geografia} · liquidez ${p.liquidez}`),
        )}`
      : 'Portafolio: todavía no hay uno guardado. Invita a compartirlo y guárdalo con guardar_portafolio; si prefiere conversar primero, está bien.',
    manifiesto
      ? `Manifiesto actual (versión ${manifiesto.version}):\n${MANIFESTO_SECTION_KEYS.map((k) => `[${k}] ${manifiesto.secciones[k]}`).join('\n')}`
      : 'Manifiesto: todavía no existe.',
  ];
  return bloques.join('\n\n');
}

export function registerConversacionTools(server: McpServer, persistence: PersistenceDeps): void {
  server.registerTool(
    'contexto_manifiesto',
    {
      title: 'Retomar la conversación del manifiesto',
      description:
        'Devuelve todo lo que ya se conversó con esta persona sobre su filosofía de inversión: temas y lo que se sabe de cada uno, ' +
        'preguntas ya hechas, respuestas vigentes (con su id), pesos de su portafolio, manifiesto actual y cómo seguir. ' +
        'Llámala SIEMPRE al empezar o retomar el manifiesto, también en un chat nuevo, para no repetir preguntas. Solo lee.',
      inputSchema: {},
      annotations: SOLO_LECTURA,
    },
    async (_input, extra) => {
      const user = await recordToolCall(persistence, extra, 'contexto_manifiesto', {});
      if (!user) return text(SIN_IDENTIDAD);
      try {
        const [conversacion, manifiesto, guardado] = await Promise.all([
          persistence.getConversation(user.id),
          persistence.getManifesto(user.id),
          persistence.getPortfolio(user.id),
        ]);
        const vista = vistaConversacion(conversacion, manifiesto?.version ?? null);
        const portafolio = resumirPortafolio(guardado?.items ?? []);
        return {
          ...text(serializarContexto(vista, portafolio, manifiesto)),
          structuredContent: { ...vista, portafolio, manifiesto },
        };
      } catch (e) {
        return text(`No se pudo leer la conversación: ${e instanceof Error ? e.message : String(e)}`, true);
      }
    },
  );

  server.registerTool(
    'registrar_conversacion',
    {
      title: 'Guardar lo conversado',
      description:
        'Guarda lo que la persona acaba de decir y la próxima pregunta que le vas a hacer, en una sola llamada por turno. ' +
        'Nada se borra: una corrección se agrega y la respuesta original queda en el historial. ' +
        'Devuelve los temas actualizados y las preguntas ya hechas. Solo puede haber una pregunta sin responder a la vez.',
      inputSchema: {
        respuesta: z
          .string()
          .optional()
          .describe(
            'Las palabras TEXTUALES de la persona, sin resumir. Responde a la pregunta pendiente; si no hay ninguna, se guarda como algo que contó por iniciativa propia.',
          ),
        omitir: z.boolean().optional().describe('true si prefirió no contestar la pregunta pendiente o cambió de tema.'),
        temas: z
          .array(
            z.object({
              tema: z.enum(TEMA_IDS),
              estado: z.enum(TEMA_ESTADOS).describe('parcial, cubierto, o prefiere_no_hablar si no quiere tratarlo'),
              resumen: z.string().min(1).describe('Todo lo que se sabe del tema hasta ahora, en una o dos frases'),
              falta: z.string().optional().describe('Lo que aún convendría aclarar, si algo'),
            }),
          )
          .optional()
          .describe('Temas que avanzaron con lo que dijo la persona. Una respuesta puede tocar varios.'),
        corrige_respuesta_id: z.coerce
          .string()
          .optional()
          .describe('Id de la respuesta anterior que la persona quiere corregir; la nueva va en "respuesta".'),
        siguiente_pregunta: z
          .string()
          .optional()
          .describe('La próxima pregunta, con las palabras exactas que vas a usar. Una sola. Omítela si vas a mostrar un borrador.'),
        repreguntar: z
          .boolean()
          .optional()
          .describe('true solo si la persona pidió volver sobre una pregunta que ya se hizo.'),
      },
      annotations: GUARDA,
    },
    async (input, extra) => {
      const user = await recordToolCall(persistence, extra, 'registrar_conversacion', input);
      if (!user) return text(SIN_IDENTIDAD);
      if (!input.respuesta?.trim() && !input.omitir && !input.temas?.length && !input.siguiente_pregunta?.trim()) {
        return text('No hay nada que guardar: envía "respuesta", "omitir", "temas" o "siguiente_pregunta".', true);
      }
      let guardado = 'Guardado.';
      try {
        const r = planTurno(await persistence.getConversation(user.id), {
          respuesta: input.respuesta,
          omitir: input.omitir,
          temas: input.temas,
          corrigeRespuestaId: input.corrige_respuesta_id,
          siguientePregunta: input.siguiente_pregunta,
          repreguntar: input.repreguntar,
        });
        if (!r.ok) return text(`No se guardó nada. ${r.error}`, true);
        if (r.plan.yaGuardada) guardado = 'Esa respuesta ya estaba guardada; no se duplicó.';
        await persistence.applyTurnPlan(user.id, r.plan);
      } catch (e) {
        if (e instanceof GuardadoParcialError) return text(e.message, true);
        return text(`No se pudo guardar lo conversado: ${e instanceof Error ? e.message : String(e)}`, true);
      }

      // From here on everything is stored: a failed read must not be reported as a failed save.
      try {
        const [conversacion, manifiesto] = await Promise.all([
          persistence.getConversation(user.id),
          persistence.getManifesto(user.id),
        ]);
        const v = vistaConversacion(conversacion, manifiesto?.version ?? null);
        return {
          ...text(
            `${guardado} ${v.siguiente_paso}\n\nTemas:\n${serializarTemas(v, false)}\n\n` +
              `Preguntas ya hechas (no las repitas):\n${lista(v.preguntas_hechas)}`,
          ),
          structuredContent: {
            temas: v.temas.map(({ tema, estado, resumen, falta }) => ({ tema, estado, resumen, falta })),
            pendiente: v.pendiente,
            preguntas_hechas: v.preguntas_hechas,
            listo_para_borrador: v.listo_para_borrador,
            siguiente_paso: v.siguiente_paso,
          },
        };
      } catch (e) {
        console.error('conversation read-back error (ignored):', e instanceof Error ? e.message : e);
        return text(`${guardado} No se pudo leer el estado actualizado: llama a contexto_manifiesto antes de seguir.`);
      }
    },
  );
}
