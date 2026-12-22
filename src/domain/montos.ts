// ---------------------------------------------------------------------------
// Confidentiality: absolute amounts are never stored. Free text written by the
// person (or summarized by the host LLM) goes through here before persistence.
// Pattern-based, so an unusual wording can slip through. Percentages, years,
// durations and small plain counts are kept on purpose: they are not amounts.
// ---------------------------------------------------------------------------

export const MONTO_REDACTADO = '[monto]';

const START = '(?<![\\p{L}\\d.,])';
const END = '(?![\\p{L}\\d])';

const NUM = '(?:\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?)';
/** "100 y 200 mil": the first figure belongs to the same amount. */
const RANGE = `(?:${NUM}\\s*(?:y|a|o|-|–)\\s*)?`;
const PRE = '(?:US\\$|USD|EUR|PEN|S/\\.?|\\$|€)';
const POST = `(?:\\s*(?:de\\s+)?(?:(?:d[oó]lares|d[oó]lar|soles|euros|usd|eur|pen)${END}|[$€]))`;
const MAGNITUDE = `(?:\\s*(?:mil\\s+millones|millones|mill[oó]n|mil)${END}(?:\\s+y\\s+medi[oa]${END})?)`;

const UNITS =
  'un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|' +
  'diecis[eé]is|diecisiete|dieciocho|diecinueve|veinte|veinti\\p{L}+|treinta|cuarenta|cincuenta|sesenta|' +
  'setenta|ochenta|noventa|cien|ciento|\\p{L}+cient[oa]s|quinient[oa]s|medio|media|mil';
const LOOSE = 'un\\s+par\\s+de|varios|unos|algunos|cientos\\s+de|miles\\s+de';
const WORD_NUM = `(?:(?:${LOOSE}|${UNITS})${END}(?:\\s+y(?=\\s))?\\s+)`;
/** Bounded on purpose: an open-ended run of number words makes the match time explode. */
const WORDS_NUM = `${WORD_NUM}{1,8}`;
const MILLION = `mill[oó]n(?:es)?${END}`;
const AND_HALF = `\\s+y\\s+medi[oa]${END}`;

/** Amounts with an explicit currency or magnitude word. */
const EXPLICITOS: RegExp[] = [
  // US$ 1,500,000 · S/ 50 mil · USD 2M
  new RegExp(`${START}${RANGE}${PRE}\\s*${NUM}(?:${MAGNITUDE}|\\s?(?:k|mm?)${END})?${POST}?`, 'giu'),
  // 200 mil dólares · 2 millones
  new RegExp(`${START}${RANGE}${NUM}${MAGNITUDE}${POST}?`, 'giu'),
  // 300 euros
  new RegExp(`${START}${RANGE}${NUM}${POST}`, 'giu'),
  // dos millones de dólares · medio millón · millón y medio
  new RegExp(
    `${START}(?:${WORDS_NUM}${MILLION}(?:${AND_HALF})?${POST}?|${MILLION}(?:${AND_HALF}${POST}?|${POST}))`,
    'giu',
  ),
  // doscientos cincuenta mil soles · mil dólares
  new RegExp(`${START}${WORDS_NUM}(?:de\\s+)?(?:d[oó]lares|soles|euros)${END}`, 'giu'),
  // doscientos mil (not "dos mil veinte", a year)
  new RegExp(`${START}${WORDS_NUM}mil${END}(?!\\s+(?:${UNITS})${END})`, 'giu'),
];

/** Bare figures: amounts in prose, but terms or rates in a product name ("24M", "5.526"). */
const CIFRAS_SUELTAS: RegExp[] = [
  // 50k · 2.5 MM (case-sensitive: "2 m" is meters; 401k is a pension plan)
  new RegExp(`${START}(?!401\\s?k)${RANGE}${NUM}\\s?(?:[kK]|MM?)${END}`, 'gu'),
  // 1.200.000 · 350000
  new RegExp(`${START}(?:\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d+)?|\\d{5,}(?:[.,]\\d+)?)${END}(?!\\s*%)`, 'gu'),
];

const reemplazar = (texto: string, patrones: RegExp[]): string =>
  patrones.reduce((t, re) => t.replace(re, MONTO_REDACTADO), texto);

/** Replace absolute amounts in free text with `[monto]`; everything else is untouched. */
export function redactarMontos(texto: string): string {
  return reemplazar(texto, [...EXPLICITOS, ...CIFRAS_SUELTAS]);
}

/** Same for a short label (product name, theme, custodian), keeping terms, rates and years. */
export function redactarEtiqueta(texto: string): string {
  return reemplazar(texto, EXPLICITOS);
}

const ETIQUETAS = ['n', 't', 'mk', 'cust'] as const;

/**
 * Clean every free-text field of a position. Codes and minimum tickets are public
 * product data and stay exact.
 */
export function redactarPosicion<T>(posicion: T): T {
  if (!posicion || typeof posicion !== 'object') return posicion;
  const out = { ...posicion } as Record<string, unknown>;
  if (typeof out.d === 'string') out.d = redactarMontos(out.d);
  for (const k of ETIQUETAS) if (typeof out[k] === 'string') out[k] = redactarEtiqueta(out[k] as string);
  return out as T;
}
