import type { ManifestoSections } from '../db/manifestos.js';
import { redactarMontos } from './montos.js';

// ---------------------------------------------------------------------------
// Open manifesto conversation (pure). The host LLM leads it: which topic to
// open, how to ask, when to go deeper. The server only keeps the memory (what was
// asked, what was answered, what is understood per topic) and a few guard rails.
// No I/O here. Everything in this file can reach the person's screen, because
// clients show tool inputs and outputs.
// ---------------------------------------------------------------------------

type Seccion = keyof ManifestoSections;

export const TEMA_IDS = [
  'origen_trayectoria',
  'proposito_horizonte',
  'logica_portafolio',
  'liquidez_limites',
  'riesgo',
  'errores_aprendizajes',
  'forma_decidir',
] as const;
export type TemaId = (typeof TEMA_IDS)[number];

export const TEMA_ESTADOS = ['parcial', 'cubierto', 'prefiere_no_hablar'] as const;
export type TemaEstado = (typeof TEMA_ESTADOS)[number];

export interface TemaDef {
  id: TemaId;
  titulo: string;
  /** What is worth understanding (not questions to read aloud). */
  comprender: string;
  /** Manifesto sections this topic feeds. */
  secciones: Seccion[];
}

export const TEMAS: readonly TemaDef[] = Object.freeze([
  {
    id: 'origen_trayectoria',
    titulo: 'Origen y trayectoria',
    comprender:
      'De dónde viene su patrimonio, desde cuándo invierte, qué momentos de mercado vivió con dinero propio y quién influyó en su forma de pensar.',
    secciones: ['me_formo'],
  },
  {
    id: 'proposito_horizonte',
    titulo: 'Propósito y horizonte',
    comprender: 'Para qué es este capital, para quién y en qué plazos lo piensa.',
    secciones: ['filosofia', 'principios'],
  },
  {
    id: 'logica_portafolio',
    titulo: 'Lógica del portafolio',
    comprender:
      'Por qué está armado así, qué papel cumple cada bloque, quién toma las decisiones y con qué criterio, y cómo sería su portafolio ideal frente al actual.',
    secciones: ['digo_vs_tengo'],
  },
  {
    id: 'liquidez_limites',
    titulo: 'Liquidez y límites',
    comprender:
      'Cuánto necesita tener disponible, qué acepta inmovilizar y por qué, qué topes no cruzaría y cómo considera costos e impuestos.',
    secciones: ['principios'],
  },
  {
    id: 'riesgo',
    titulo: 'Relación con el riesgo',
    comprender:
      'Qué hizo y qué sintió en una caída que vivió, qué le preocupa de su propio portafolio y qué haría si ocurre.',
    secciones: ['puntos_ciegos', 'principios'],
  },
  {
    id: 'errores_aprendizajes',
    titulo: 'Errores y aprendizajes',
    comprender: 'Una decisión que lo marcó, cómo la tomó y qué cambió después en su forma de invertir.',
    secciones: ['me_formo', 'puntos_ciegos'],
  },
  {
    id: 'forma_decidir',
    titulo: 'Forma de decidir',
    comprender:
      'Cómo decide cuánto poner en una oportunidad, qué le haría reconocer que se equivocó y dónde siente que ve algo que otros no.',
    secciones: ['filosofia', 'principios'],
  },
]);

export type TurnoEstado = 'pendiente' | 'respondida' | 'omitida';

/** One exchange. `pregunta` is null when the person volunteered something. */
export interface Turno {
  id: string;
  pregunta: string | null;
  respuesta: string | null;
  temas: TemaId[];
  estado: TurnoEstado;
  /** Id of the answer this one corrects; the original stays as history. */
  reemplazaA: string | null;
  createdAt: string;
}

export interface TemaCambio {
  tema: TemaId;
  estado: TemaEstado;
  resumen: string;
  falta: string | null;
}

export interface TemaActual extends TemaCambio {
  version: number;
}

/** What the person said when invited to share their portfolio. It is optional. */
export const ELECCIONES_PORTAFOLIO = ['mas_adelante', 'prefiere_no_compartir'] as const;
export type EleccionPortafolio = (typeof ELECCIONES_PORTAFOLIO)[number];

export interface Conversacion {
  /** Every turn, oldest first, including superseded ones. */
  turnos: Turno[];
  /** Current version of each touched topic. */
  temas: TemaActual[];
  /** Latest answer to the portfolio invitation; null/absent = not invited yet. */
  eleccionPortafolio?: EleccionPortafolio | null;
}

export interface TurnoInput {
  respuesta?: string;
  omitir?: boolean;
  temas?: Array<{ tema: TemaId; estado: TemaEstado; resumen: string; falta?: string }>;
  corrigeRespuestaId?: string;
  siguientePregunta?: string;
  repreguntar?: boolean;
  portafolio?: EleccionPortafolio;
}

/** Writes to perform for one turn, already validated and redacted. */
export interface TurnoPlan {
  responder?: { id: string; respuesta: string; temas: TemaId[] };
  omitir?: string;
  insertar?: { pregunta: string | null; respuesta: string; temas: TemaId[]; reemplazaA: string | null };
  temas: TemaCambio[];
  nuevaPregunta?: string;
  /** The same answer was already stored (usually a client retry), so it is not added again. */
  yaGuardada?: boolean;
  portafolio?: EleccionPortafolio;
}

export type PlanResult = { ok: true; plan: TurnoPlan } | { ok: false; error: string };

/** Turns still in force: superseded answers are history, not current knowledge. */
export function turnosVigentes(turnos: Turno[]): Turno[] {
  const reemplazados = new Set(turnos.map((t) => t.reemplazaA).filter(Boolean));
  return turnos.filter((t) => !reemplazados.has(t.id));
}

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim();
}

function limpiar(texto: string | undefined): string {
  return redactarMontos(texto?.trim() ?? '');
}

/** A retry arrives right after the original; further back, the same words are a new answer. */
const TURNOS_REINTENTO = 3;

/** Validate one turn against the current memory and return the writes it needs. */
export function planTurno(actual: Conversacion, input: TurnoInput): PlanResult {
  const fallo = (error: string): PlanResult => ({ ok: false, error });
  const respuesta = limpiar(input.respuesta);
  const siguiente = limpiar(input.siguientePregunta);
  const corrige = input.corrigeRespuestaId?.trim();
  const pendiente = actual.turnos.find((t) => t.estado === 'pendiente');
  const temasTocados = [...new Set((input.temas ?? []).map((t) => t.tema))];
  const plan: TurnoPlan = { temas: [] };

  if (input.omitir) {
    if (!pendiente) return fallo('No hay una pregunta pendiente que omitir.');
    if (respuesta && !corrige) {
      return fallo('Envía "respuesta" si la persona contestó, u "omitir" si prefirió no hacerlo, pero no ambas.');
    }
    plan.omitir = pendiente.id;
  }

  if (corrige) {
    if (!respuesta) return fallo('Para corregir una respuesta, envía el nuevo contenido en "respuesta".');
    if (actual.turnos.some((t) => t.reemplazaA === corrige && t.respuesta === respuesta)) {
      plan.yaGuardada = true;
    } else {
      const original = turnosVigentes(actual.turnos).find((t) => t.id === corrige && t.estado === 'respondida');
      if (!original) {
        return fallo(
          `La respuesta ${corrige} no existe o ya fue corregida. Usa el id de una respuesta vigente (contexto_manifiesto).`,
        );
      }
      plan.insertar = {
        pregunta: original.pregunta,
        respuesta,
        temas: temasTocados.length > 0 ? temasTocados : original.temas,
        reemplazaA: original.id,
      };
    }
  } else if (respuesta) {
    if (pendiente) {
      plan.responder = { id: pendiente.id, respuesta, temas: temasTocados };
    } else if (actual.turnos.slice(-TURNOS_REINTENTO).some((t) => t.respuesta === respuesta)) {
      plan.yaGuardada = true;
    } else {
      plan.insertar = { pregunta: null, respuesta, temas: temasTocados, reemplazaA: null };
    }
  }

  if (siguiente) {
    if (pendiente && !plan.responder && !plan.omitir) {
      return fallo(
        `Hay una pregunta sin responder: "${pendiente.pregunta}". Registra lo que dijo la persona en "respuesta", u "omitir" si prefirió no contestarla, antes de hacer otra.`,
      );
    }
    const clave = normalizar(siguiente);
    const repetida = actual.turnos.some((t) => t.pregunta && normalizar(t.pregunta) === clave);
    if (repetida && !input.repreguntar) {
      return fallo(
        'Esa pregunta ya se hizo. Parte de lo que la persona respondió, o usa "repreguntar" solo si pidió volver sobre ella.',
      );
    }
    plan.nuevaPregunta = siguiente;
  }

  for (const t of input.temas ?? []) {
    const cambio: TemaCambio = {
      tema: t.tema,
      estado: t.estado,
      resumen: limpiar(t.resumen),
      falta: limpiar(t.falta) || null,
    };
    const previo = actual.temas.find((x) => x.tema === t.tema);
    const igual =
      previo?.estado === cambio.estado && previo.resumen === cambio.resumen && previo.falta === cambio.falta;
    if (!igual) plan.temas.push(cambio);
  }

  if (input.portafolio && input.portafolio !== actual.eleccionPortafolio) plan.portafolio = input.portafolio;

  return { ok: true, plan };
}

/** Topics with material from which offering a first draft makes sense (a hint, never a gate). */
const TEMAS_PARA_BORRADOR = 4;
/** Older answers are represented by the topic summaries, to keep the payload bounded. */
const RESPUESTAS_COMPLETAS = 40;

/** The saved portfolio as the conversation needs it. */
export interface PortafolioGuardado {
  existe: boolean;
  /** Whether the person said it is their whole portfolio; null = not said. */
  completo: boolean | null;
  /** True when it was saved or changed after the current manifesto. */
  nuevo: boolean;
}

export type EstadoPortafolio = EleccionPortafolio | 'sin_invitar' | 'parcial' | 'completo' | 'sin_confirmar';

const SIN_PORTAFOLIO: PortafolioGuardado = { existe: false, completo: null, nuevo: false };

function estadoPortafolio(p: PortafolioGuardado, eleccion: EleccionPortafolio | null | undefined): EstadoPortafolio {
  if (!p.existe) return eleccion ?? 'sin_invitar';
  if (p.completo === null) return 'sin_confirmar';
  return p.completo ? 'completo' : 'parcial';
}

export interface VistaConversacion {
  temas: Array<{
    tema: TemaId;
    titulo: string;
    estado: TemaEstado | 'sin_tocar';
    resumen: string | null;
    falta: string | null;
    comprender: string;
    secciones: Seccion[];
  }>;
  pendiente: { id: string; pregunta: string | null } | null;
  preguntas_hechas: string[];
  respuestas: Array<{ id: string; pregunta: string | null; respuesta: string; temas: TemaId[] }>;
  listo_para_borrador: boolean;
  portafolio: EstadoPortafolio;
  siguiente_paso: string;
}

const INVITAR_PORTAFOLIO =
  'Todavía no la has invitado a compartir su portafolio. Hazlo una vez, antes de seguir con las preguntas (si pidió otra cosa, atiéndela primero): ' +
  'cuéntale que así podrás preguntarle por sus decisiones reales, que es opcional y que bastan los bloques principales con % aproximados, sin montos. ' +
  'Si lo comparte, usa guardar_portafolio. Si prefiere otro momento o no compartirlo, regístralo en "portafolio" y sigue conversando con normalidad.';

function siguientePaso(
  pendiente: Turno | undefined,
  listo: boolean,
  version: number | null,
  estado: EstadoPortafolio,
  portafolioNuevo: boolean,
): string {
  if (pendiente) {
    return `Haz esta pregunta (o espera su respuesta si ya la hiciste) y detente: "${pendiente.pregunta}"`;
  }
  if (version !== null) {
    const base = `Ya existe un manifiesto (versión ${version}). Si la persona quiere cambiar una sección o una respuesta, trabaja solo esa parte. `;
    if (portafolioNuevo) {
      return (
        base +
        'Su portafolio es más reciente que ese manifiesto: dile qué confirma o contradice de lo que contó y, si aporta algo, ' +
        'propón refinar solo lo afectado (en general, digo_vs_tengo).'
      );
    }
    const invitacion =
      estado === 'sin_invitar' || estado === 'mas_adelante'
        ? 'Esa invitación puede ser compartir su portafolio, si es lo que más le aportaría. '
        : '';
    return (
      base +
      'Si no pidió nada concreto, ofrece una sola invitación basada en un vacío o una tensión real de lo que contó. ' +
      invitacion +
      'Si dice que no, respétalo.'
    );
  }
  if (estado === 'sin_invitar') return INVITAR_PORTAFOLIO;
  if (listo) {
    return 'Ya hay material para un primer borrador: ofrécelo. Lo que falte queda como pregunta abierta, sin inventarlo.';
  }
  return (
    'Sigue el hilo de lo que contó la persona y elige tú el tema que mejor continúe. Puede pedir su borrador cuando quiera.' +
    (estado === 'mas_adelante'
      ? ' Solo si la charla llega a cómo invierte, puedes volver a proponer que comparta su portafolio.'
      : '')
  );
}

/** What the host LLM needs to continue without repeating itself. */
export function vistaConversacion(
  c: Conversacion,
  versionManifiesto: number | null,
  guardado: PortafolioGuardado = SIN_PORTAFOLIO,
): VistaConversacion {
  const vigentes = turnosVigentes(c.turnos);
  const pendiente = c.turnos.find((t) => t.estado === 'pendiente');
  const listo = c.temas.filter((t) => t.estado !== 'prefiere_no_hablar').length >= TEMAS_PARA_BORRADOR;
  const portafolio = estadoPortafolio(guardado, c.eleccionPortafolio);
  return {
    temas: TEMAS.map((d) => {
      const t = c.temas.find((x) => x.tema === d.id);
      return {
        tema: d.id,
        titulo: d.titulo,
        estado: t?.estado ?? 'sin_tocar',
        resumen: t?.resumen ?? null,
        falta: t?.falta ?? null,
        comprender: d.comprender,
        secciones: d.secciones,
      };
    }),
    pendiente: pendiente ? { id: pendiente.id, pregunta: pendiente.pregunta } : null,
    preguntas_hechas: [...new Set(c.turnos.map((t) => t.pregunta).filter((p): p is string => !!p))],
    respuestas: vigentes
      .filter((t) => t.estado === 'respondida' && t.respuesta)
      .slice(-RESPUESTAS_COMPLETAS)
      .map((t) => ({ id: t.id, pregunta: t.pregunta, respuesta: t.respuesta!, temas: t.temas })),
    listo_para_borrador: listo,
    portafolio,
    siguiente_paso: siguientePaso(pendiente, listo, versionManifiesto, portafolio, guardado.nuevo),
  };
}
