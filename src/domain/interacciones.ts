/**
 * Which part of the service each logged tool call belongs to, and how to say it in
 * plain words. Derived from the tool name, so it also covers calls logged long ago.
 */
export const TEMAS_INTERACCION = ['portafolio', 'canon', 'manifiesto', 'otros'] as const;
export type TemaInteraccion = (typeof TEMAS_INTERACCION)[number];

export const HERRAMIENTAS_POR_TEMA: Record<Exclude<TemaInteraccion, 'otros'>, readonly string[]> = {
  portafolio: ['guardar_portafolio', 'mostrar_dashboard', 'mi_portafolio', 'buscar_producto', 'descargar_excel'],
  canon: ['consultar_canon', 'mostrar_canon'],
  manifiesto: [
    'contexto_manifiesto',
    'registrar_conversacion',
    'guardar_manifiesto',
    'mi_manifiesto',
    'mostrar_manifiesto',
    'historial_manifiesto',
    'ver_version_manifiesto',
    'restaurar_manifiesto', // retired, still present in old logs
    'entrevista_manifiesto', // retired, still present in old logs
  ],
};

export function temaDeHerramienta(tool: string): TemaInteraccion {
  for (const tema of TEMAS_INTERACCION) {
    if (tema !== 'otros' && HERRAMIENTAS_POR_TEMA[tema].includes(tool)) return tema;
  }
  return 'otros';
}

const MAX_CITA = 200;

/** Quote free text, or null when there is none. */
function cita(v: unknown): string | null {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!t) return null;
  return `«${t.length > MAX_CITA ? t.slice(0, MAX_CITA) + '…' : t}»`;
}

const conCita = (frase: string, v: unknown): string => {
  const c = cita(v);
  return c ? `${frase}: ${c}` : frase;
};

const conVersion = (frase: string, sinVersion: string, v: unknown): string =>
  typeof v === 'number' ? `${frase} la versión ${v} de su manifiesto` : sinVersion;

/** One readable sentence for the admin. `args` comes from the log and may be old or malformed. */
export function describirInteraccion(tool: string, args: unknown): string {
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  switch (tool) {
    case 'consultar_canon':
      return conCita('Preguntó al canon', a.consulta);
    case 'mostrar_canon':
      return conCita('Abrió el panel del canon', a.consulta);
    case 'buscar_producto':
      return conCita('Buscó el producto', a.consulta);
    case 'guardar_portafolio': {
      if (!Array.isArray(a.posiciones)) return 'Guardó su portafolio';
      const n = a.posiciones.length;
      return `Guardó su portafolio (${n} ${n === 1 ? 'posición' : 'posiciones'})`;
    }
    case 'mostrar_dashboard':
      return 'Abrió el panel del portafolio';
    case 'mi_portafolio':
      return 'Consultó su portafolio guardado';
    case 'descargar_excel':
      return 'Generó el Excel del portafolio';
    case 'contexto_manifiesto':
      return 'Retomó la conversación del manifiesto';
    case 'registrar_conversacion': {
      const partes: string[] = [];
      if (cita(a.respuesta)) partes.push(conCita('Respondió', a.respuesta));
      else if (a.omitir === true) partes.push('Prefirió no contestar');
      if (cita(a.siguiente_pregunta)) partes.push(conCita('Se le preguntó', a.siguiente_pregunta));
      return partes.join(' · ') || 'Actualizó la conversación del manifiesto';
    }
    case 'guardar_manifiesto':
      return 'Guardó su manifiesto';
    case 'mi_manifiesto':
      return 'Consultó su manifiesto';
    case 'mostrar_manifiesto':
      return 'Abrió el panel del manifiesto';
    case 'historial_manifiesto':
      return 'Consultó las versiones de su manifiesto';
    case 'ver_version_manifiesto':
      return conVersion('Abrió', 'Abrió una versión de su manifiesto', a.version);
    case 'restaurar_manifiesto':
      return conVersion('Restauró', 'Restauró una versión de su manifiesto', a.version);
    case 'entrevista_manifiesto':
      return 'Avanzó en la entrevista del manifiesto (formato anterior)';
    default:
      return tool;
  }
}
