// Domain model for the SABBI portfolio panel.
// A position (POS) is the single source of truth the panel renders from.
// The tool receives raw positions, this module validates and normalizes them
// (filling optional fields with safe defaults so the panel never sees undefined).

import { isValidLeafId } from './taxonomy.js';

export type Liquidez = 'Alta' | 'Media' | 'Baja' | 'Sin dato';

/** A single portfolio position as the panel consumes it. */
export interface Posicion {
  /** Stable id; generated from the index when omitted. */
  id?: string;
  /** Display name. */
  n: string;
  /** Asset class (clase). */
  c: string;
  /** Amount in USD millions (> 0). */
  a: number;
  /** Geography. */
  g: string;
  /** Liquidity / horizon bucket. */
  liq: Liquidez;
  /** Market (only meaningful for Renta variable). */
  mk?: string | null;
  /** Theme (tema). */
  t?: string | null;
  /** Expected annual return range [min, max], or null for market-priced.
   * Typed as number[] (not a 2-tuple) so the tool input schema stays a plain array
   * — ChatGPT's Apps SDK rejects tuple-form `items`. Length 2 is enforced at runtime below. */
  ret?: number[] | null;
  /** Management fee (fraction, e.g. 0.0059). Missing/null = unknown, which is not 0. */
  ter?: number | null;
  /** Custody fee per year (fraction). Missing/null = unknown. */
  cus?: number | null;
  /** Custodian name. */
  cust?: string;
  /** Minimum ticket (USD), or null. */
  min?: number | null;
  /** Lock-up in months. Missing/null = unknown; 0 = confirmed none. */
  lock?: number | null;
  /** Internal product code. */
  cod?: string;
  /** Description. */
  d?: string;
  /** Classification into the taxonomy (a leaf id), or null when unclassified. */
  sub?: string | null;
  /** Raw boba asset_class breakdown (array of {name, percentage}) the model copies from
   * buscar_producto. Used to derive claseDetalle; never rendered directly, not persisted to the view. */
  asset_class?: unknown;
  /** Raw boba underlying breakdown (array of {name, percentage}) the model copies from
   * buscar_producto. Used to derive temaDetalle; never rendered directly, not persisted to the view. */
  underlying?: unknown;
  /** boba asset_class breakdown formatted as "Name pct%, …", or null when absent. Derived, not user input. */
  claseDetalle?: string | null;
  /** boba underlying breakdown formatted as "Name pct%, …", or null when absent. Derived, not user input. */
  temaDetalle?: string | null;
  /** Persisted Excel-template homologation (array of leaf shares), set at save time. Not user input. */
  clasificacionTemplate?: unknown;
  /** Persisted unresolved slugs/names from the homologation. Not user input. */
  sinClasificar?: unknown;
}

export interface PortfolioInput {
  titulo?: string;
  posiciones: Posicion[];
  /** True when `a` carries a weight (%) of the whole portfolio instead of an amount. */
  proporciones?: boolean;
}

/** A position as a client sends it: with an amount (`a`) or with a weight (`peso_pct`). */
export type PosicionEntrada = Omit<Posicion, 'a'> & { a?: number; peso_pct?: number };

/** Weights are often rounded by hand, so allow a little over 100. */
const TOLERANCIA_PESO = 0.5;

/**
 * Accept either amounts or weights (never a mix) and carry both in `a`. Weights are
 * kept exactly as given: 60 + 30 means 10% was not shared, not 67 / 33.
 */
export function resolverPonderacion(entradas: PosicionEntrada[]): { posiciones: Posicion[]; proporciones: boolean } {
  const conPeso = entradas.filter((p) => p.peso_pct !== undefined).length;
  if (conPeso === 0) {
    const falta = entradas.find((p) => p.a === undefined);
    if (falta) throw new Error(`"${falta.n}" necesita peso_pct (% del portafolio) o a (monto en USD millones).`);
    return { posiciones: entradas as Posicion[], proporciones: false };
  }
  if (conPeso < entradas.length || entradas.some((p) => p.a !== undefined)) {
    throw new Error('Usa lo mismo en todas las posiciones: solo peso_pct (%) o solo a (monto).');
  }
  const total = round2(entradas.reduce((s, p) => s + p.peso_pct!, 0));
  if (total > 100 + TOLERANCIA_PESO) {
    throw new Error(`Los pesos suman ${total}% y no pueden pasar de 100%. Revísalos con la persona.`);
  }
  return {
    posiciones: entradas.map(({ peso_pct, a: _a, ...p }) => ({ ...p, a: peso_pct! })),
    proporciones: true,
  };
}

/** A position with every optional field present; unknown figures stay null. */
export type PosicionNormalizada = Required<
  Omit<Posicion, 'sub' | 'asset_class' | 'underlying' | 'clasificacionTemplate' | 'sinClasificar'>
> & {
  sub: string | null;
};

export interface ClasePrincipal {
  clase: string;
  monto: number;
  porcentaje: number;
}

export interface PortfolioView {
  titulo: string;
  total: number;
  cantidad: number;
  clasePrincipal: ClasePrincipal;
  posiciones: PosicionNormalizada[];
}

export const LIQUIDEZ_VALIDA: ReadonlySet<string> = new Set<Liquidez>(['Alta', 'Media', 'Baja', 'Sin dato']);

/** Unknown stays null: a 0 would be read as "no fee" or "no lock-up". */
const numeroONull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * A position's relative weight (%) within its portfolio. Single source of truth
 * for the `peso` we persist instead of the confidential amount. Returns 0 when
 * the total is 0 or the amount is not a positive finite number.
 */
export function relativeWeight(a: unknown, total: number): number {
  if (!(total > 0) || !(typeof a === 'number' && Number.isFinite(a) && a > 0)) return 0;
  return Math.round((a / total) * 100 * 10000) / 10000;
}

function normalizar(p: Posicion, i: number): PosicionNormalizada {
  const donde = `posiciones[${i}]`;
  if (typeof p !== 'object' || p === null) throw new Error(`${donde}: debe ser un objeto`);
  if (typeof p.n !== 'string' || p.n.trim() === '') throw new Error(`${donde}.n (nombre) es obligatorio`);
  if (typeof p.c !== 'string' || p.c.trim() === '') throw new Error(`${donde}.c (clase) es obligatorio`);
  if (typeof p.g !== 'string' || p.g.trim() === '') throw new Error(`${donde}.g (geografía) es obligatorio`);
  if (typeof p.a !== 'number' || !Number.isFinite(p.a) || p.a <= 0) {
    throw new Error(`${donde}.a (monto) debe ser un número mayor a 0`);
  }
  if (!LIQUIDEZ_VALIDA.has(p.liq)) {
    throw new Error(`${donde}.liq debe ser "Alta", "Media", "Baja" o "Sin dato"`);
  }
  if (p.ret != null && (!Array.isArray(p.ret) || p.ret.length !== 2)) {
    throw new Error(`${donde}.ret debe ser [min, max] o null`);
  }
  if (p.sub != null && (typeof p.sub !== 'string' || !isValidLeafId(p.sub))) {
    throw new Error(`${donde}.sub: subcategoría desconocida "${String(p.sub)}"`);
  }
  return {
    id: typeof p.id === 'string' && p.id ? p.id : `p${String(i + 1).padStart(2, '0')}`,
    n: p.n,
    c: p.c,
    a: p.a,
    g: p.g,
    liq: p.liq,
    mk: p.mk ?? null,
    t: p.t ?? null,
    ret: p.ret ?? null,
    ter: numeroONull(p.ter),
    cus: numeroONull(p.cus),
    cust: p.cust ?? '',
    min: p.min ?? null,
    lock: numeroONull(p.lock),
    cod: p.cod ?? '',
    d: p.d ?? '',
    sub: p.sub ?? null,
    claseDetalle: p.claseDetalle ?? null,
    temaDetalle: p.temaDetalle ?? null,
  };
}

/**
 * Validate and normalize a portfolio for the panel.
 * Throws on an empty portfolio or an invalid position.
 */
export function buildPortfolioView(input: PortfolioInput): PortfolioView {
  if (!input || !Array.isArray(input.posiciones) || input.posiciones.length === 0) {
    throw new Error('El portafolio necesita al menos una posición');
  }
  const posiciones = input.posiciones.map(normalizar);
  const total = posiciones.reduce((s, p) => s + p.a, 0);
  // Weights are shares of the whole: a partial portfolio is not scaled up to 100%.
  const base = input.proporciones ? Math.max(total, 100) : total;

  const porClase = new Map<string, number>();
  for (const p of posiciones) porClase.set(p.c, (porClase.get(p.c) ?? 0) + p.a);
  let clasePrincipal: ClasePrincipal = { clase: posiciones[0].c, monto: 0, porcentaje: 0 };
  for (const [clase, monto] of porClase) {
    if (monto > clasePrincipal.monto) {
      clasePrincipal = { clase, monto, porcentaje: round2((monto / base) * 100) };
    }
  }

  return {
    titulo: (input.titulo ?? '').trim() || 'Portafolio',
    total,
    cantidad: posiciones.length,
    clasePrincipal,
    posiciones,
  };
}
