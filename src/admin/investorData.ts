import type { InvestorSummary } from '../db/investors.js';
import type { ConteoInteracciones, InteractionRow, ListInteractionsOpts } from '../db/interactions.js';
import { TEMAS_INTERACCION, type TemaInteraccion } from '../domain/interacciones.js';
import type { PortfolioItem } from '../db/portfolios.js';
import type { ManifestoSnapshot, ManifestoVersionSummary } from '../db/manifestos.js';
import type { Conversacion } from '../domain/manifiestoConversacion.js';
import type { Posicion } from '../domain/portfolio.js';
import type { PositionClassification } from '../domain/lookThrough.js';
import { itemsToPosiciones } from '../mcp/userContext.js';
import { hayClasificacionPendiente } from '../domain/lookThrough.js';

/**
 * Everything the admin console can show for one investor. CONFIDENTIALITY: the
 * portfolio is reconstructed as relative weights (`a` carries the % peso), never
 * absolute montos — amounts are not stored. See no-store-montos.
 */
export interface InvestorDetail {
  investor: InvestorSummary;
  posiciones: Posicion[];
  /** The most recent ones; the full history is in loadInteractionsPage. */
  interactions: InteractionRow[];
  conteoInteracciones: ConteoInteracciones;
  manifesto: ManifestoSnapshot | null;
  manifestoVersions: ManifestoVersionSummary[];
  /** The whole manifesto conversation, including superseded answers. */
  conversacion: Conversacion;
  /** How each product was homologated into the Excel template (empty when not computed). */
  clasificacion?: PositionClassification[];
  /**
   * True when at least one product still lacks a persisted, fully-resolved classification
   * (never saved, or saved but unresolved). Drives the "Clasificar y guardar" button.
   */
  clasificacionPendiente?: boolean;
}

/** Per-user read operations the detail view composes (injectable for tests). */
export interface InvestorDataDeps {
  getInvestor: (userId: string) => Promise<InvestorSummary | null>;
  getPortfolio: (userId: string) => Promise<{ items: PortfolioItem[] } | null>;
  listInteractions: (userId: string, opts?: ListInteractionsOpts) => Promise<InteractionRow[]>;
  countInteractions: (userId: string) => Promise<ConteoInteracciones>;
  getManifesto: (userId: string) => Promise<ManifestoSnapshot | null>;
  listManifestoVersions: (userId: string) => Promise<ManifestoVersionSummary[]>;
  getConversation: (userId: string) => Promise<Conversacion>;
  /** Optional: homologate the reconstructed positions into template leaves (LLM-backed). */
  classifyPositions?: (posiciones: Posicion[]) => Promise<PositionClassification[]>;
}

const RECIENTES = 20;
const POR_PAGINA = 50;

/** One page of a person's full history, optionally for a single topic. */
export interface InteractionsPage {
  investor: InvestorSummary;
  interactions: InteractionRow[];
  conteo: ConteoInteracciones;
  tema?: TemaInteraccion;
  pagina: number;
  paginas: number;
}

/** Kept apart from the detail view, which may re-classify the portfolio on every load. */
export async function loadInteractionsPage(
  deps: Pick<InvestorDataDeps, 'getInvestor' | 'listInteractions' | 'countInteractions'>,
  userId: string,
  opts: { tema?: TemaInteraccion; pagina: number },
): Promise<InteractionsPage | null> {
  const investor = await deps.getInvestor(userId);
  if (!investor) return null;
  const { tema } = opts;
  const conteo = await deps.countInteractions(userId);
  const total = tema ? conteo[tema] : TEMAS_INTERACCION.reduce((s, t) => s + conteo[t], 0);
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const pagina = Math.min(Math.max(1, opts.pagina), paginas);
  const interactions = await deps.listInteractions(userId, { tema, limit: POR_PAGINA, offset: (pagina - 1) * POR_PAGINA });
  return { investor, interactions, conteo, tema, pagina, paginas };
}

export async function loadInvestorDetail(
  deps: InvestorDataDeps,
  userId: string,
): Promise<InvestorDetail | null> {
  const investor = await deps.getInvestor(userId);
  if (!investor) return null;

  const [portfolio, interactions, conteoInteracciones, manifesto, manifestoVersions, conversacion] = await Promise.all([
    deps.getPortfolio(userId),
    deps.listInteractions(userId, { limit: RECIENTES }),
    deps.countInteractions(userId),
    deps.getManifesto(userId),
    deps.listManifestoVersions(userId),
    deps.getConversation(userId),
  ]);

  // peso (%) -> Posicion.a; legacy montos are ignored by itemsToPosiciones.
  const posiciones = portfolio ? itemsToPosiciones(portfolio.items) : [];

  // Best-effort homologation for display; an LLM failure must not break the detail page.
  let clasificacion: PositionClassification[] = [];
  if (deps.classifyPositions && posiciones.length > 0) {
    try {
      clasificacion = await deps.classifyPositions(posiciones);
    } catch (e) {
      console.error('classifyPositions error (ignored):', e instanceof Error ? e.message : e);
    }
  }

  return {
    investor,
    posiciones,
    interactions,
    conteoInteracciones,
    manifesto,
    manifestoVersions,
    conversacion,
    clasificacion,
    // Visibility reflects the STORED state (not the on-the-fly recompute above).
    clasificacionPendiente: hayClasificacionPendiente(posiciones),
  };
}
