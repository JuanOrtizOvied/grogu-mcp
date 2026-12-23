// ---------------------------------------------------------------------------
// The status of a ficha travels INSIDE its text, so quoting the text cannot drop
// it: many fichas read as facts although they are a house thesis or still open.
//
// Built here, not in the canon database, which is shared (see canonCasa.ts).
// ---------------------------------------------------------------------------

const PREFIJOS: Record<string, string> = {
  CONSENSO: 'Visión compartida:',
  CONSENSO_CONDICIONADO: 'Visión compartida solo bajo ciertas condiciones:',
  TESIS_SABBI: 'Tesis propia de Sabbi, no consenso:',
  CASA_PRODUCTO: 'Tema en el que Sabbi tiene un interés propio, no es una recomendación:',
};

/** The question behind each open ficha, by id. Curated by hand: their stored text states one side as a fact. */
export const PREGUNTAS_ABIERTAS: Record<string, string> = {
  'AA-010': '¿Cuánto del portafolio debería ir en bonos y cuánto en acciones?',
  'COS-009': '¿En qué mercados se justifica la gestión activa?',
  'FX-004': '¿Qué instrumentos en soles tienen sentido, y cuándo su tasa compensa el riesgo de devaluación?',
  'LIQ-001': '¿Qué inversionista puede capturar de verdad la prima de iliquidez?',
  'LIQ-002': '¿La prima de iliquidez viene de esperar o de elegir bien al gestor?',
  'PRI-003': '¿Tienen sentido el private equity, el venture capital y los hedge funds para un inversionista individual?',
  'RIE-001': '¿Qué función cumple la renta fija en un portafolio?',
  'RIE-003': '¿Qué instrumentos de renta fija tienen sentido para un inversionista individual?',
  'RIE-005': '¿El riesgo es perder capital de forma permanente o es la volatilidad?',
};

/** Status labels some fichas already carry, typed by hand. */
const PREFIJO_MANUAL = /^\s*(?:\[TESIS SABBI\]|Postura de la casa:)\s*/i;

/** The text of a ficha, opened by its published status in plain words. */
export function conEstado(id: string | null, estado: string, content: string | null): string {
  const texto = (content ?? '').replace(PREFIJO_MANUAL, '');
  if (!texto) return '';
  if (estado === 'ABIERTA') {
    const pregunta = PREGUNTAS_ABIERTAS[id ?? ''];
    return `Tema abierto, sin posición cerrada de Sabbi. ${pregunta ? `${pregunta} ` : ''}En discusión: ${texto}`;
  }
  const prefijo = PREFIJOS[estado];
  return prefijo ? `${prefijo} ${texto}` : texto;
}
