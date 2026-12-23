// ---------------------------------------------------------------------------
// What the canon answers when it should NOT return fichas: a question asking for
// personal advice, or a topic it does not cover.
//
// The detector is a set of phrase rules, not a classifier. It targets questions
// that ask for a decision ("¿debo invertir en…?") and lets the educational ones
// through ("¿por qué debería diversificar?"). It will miss unusual wordings: the
// server instructions and the conflict-of-interest notice still apply to those.
// ---------------------------------------------------------------------------

/**
 * Minimum cosine similarity for a ficha to count as being about the question.
 * Calibrated on 2026-12-23 with 42 queries (text-embedding-3-small): off-topic ones
 * peaked at 0.357 and covered topics started at 0.417. Recalibrate if the embedding
 * model or the canon changes.
 */
export const SCORE_MINIMO = 0.4;

export const NOTA_ASESORIA =
  'Esto no es asesoría financiera: no puedo decirte si te conviene comprar, vender o invertir en algo, ni recomendarte un producto. ' +
  'Esa decisión depende de tu situación y conviene verla con un asesor. ' +
  'Lo que sí puedo mostrarte es qué piensa Sabbi sobre un concepto, por ejemplo liquidez, diversificación o plazo.';

export const NOTA_SIN_FICHAS = 'El canon de Sabbi no trata este tema.';

const INFINITIVO = '(?:invertir|comprar|vender|poner|meter|colocar|rescatar|retirar|mantener|entrar|salir)(?:me|lo|la|los|las)?';
const PRIMERA_PERSONA = '(?:invierto|compro|vendo|pongo|meto|coloco|rescato|retiro)';
const MONTO =
  '(?:(?:\\$|\\bs/\\.?|\\b(?:usd|us\\$|pen))\\s*\\d|\\b(?:\\d[\\d.,\\s]*(?:k|mil|millon(?:es)?)?|mil|(?:un )?millon(?:es)?)\\s*(?:de )?(?:dolares|soles|usd|pen)\\b)';

/** Longest text examined: keeps the cost of the rules bounded on any input. */
const MAX_TEXTO = 500;

/** Rules tested on the whole question. */
const REGLAS = [
  // "¿debo invertir…?", "¿cuánto debería poner…?"; "¿por qué debería…?" asks for a reason, not for advice.
  `(?<!por que )\\b(?:debo|deberia|deberiamos|debemos)\\s+(?:\\w+\\s+)?${INFINITIVO}\\b`,
  '\\b(?:me|nos) conviene\\b',
  '\\bconviene invertir\\b',
  '\\b(?:es|seria) (?:bueno|buena idea|recomendable|aconsejable) (?:invertir|comprar|vender)\\b',
  '\\bque (?:hago|puedo hacer) con (?:mi|mis|este|estos)\\b',
  '\\b(?:me|nos) (?:recomiend|recomendar|aconsej|sugier|suger)\\w*',
  '\\b(?:recomiend[ao]me|aconsejame|sugiereme|recomiendas|recomendarias|aconsejas|sugieres)\\b',
  `\\b(?:buen momento (?:para|de)|vale la pena) ${INFINITIVO}\\b`,
  `\\b(?:en que|donde) (?:puedo |podria |deberia )?invertir\\b`,
  '\\b(?:cual|cuales|que) (?:es|son|seria|serian) (?:el|la|los|las) mejor(?:es)? (?:fondo|inversion|accion|etf|bono|producto)\\w*',
  // An amount next to a decision or to the person's own money.
  `(?:\\btengo\\b|\\bque (?:hago|puedo hacer)\\b|\\b${INFINITIVO}\\b|\\b${PRIMERA_PERSONA}\\b).*${MONTO}`,
].map((r) => new RegExp(r));

/** Rules tested on each clause, from its first word. */
const REGLAS_POR_FRASE = [
  // Short form of the same question about a house product; "riesgos de invertir en Edifica" is not one.
  '^(?:quiero |quisiera |me gustaria )?invertir en (?:el fondo |los fondos |los proyectos )?(?:de )?(?:edifica|core|sabbi)\\b',
  // "¿vendo mis acciones?"; "impuestos si vendo" is not a question about whether to sell.
  `^(?:(?:y|o|entonces) )?${PRIMERA_PERSONA}\\b`,
  `^(?:y )?(?:en |a )?(?:que|cual|cuales|cuanto|donde|cuando)(?: (?!si |cuando |al |por )\\w+){0,2} ${PRIMERA_PERSONA}\\b`,
  '^(?!que es )(?:(?!que es )\\w+ ){0,5}(?:es|son|seria) (?:una )?buena inversion\\b',
].map((r) => new RegExp(r));

/** True when the question asks what to do with the person's money instead of about a concept. */
export function esPreguntaDeAsesoria(consulta: string): boolean {
  const texto = consulta
    .slice(0, MAX_TEXTO)
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
  if (REGLAS.some((r) => r.test(texto))) return true;
  return texto
    .split(/[¿?¡!.,;:\n]+/)
    .map((f) => f.trim())
    .some((f) => REGLAS_POR_FRASE.some((r) => r.test(f)));
}
