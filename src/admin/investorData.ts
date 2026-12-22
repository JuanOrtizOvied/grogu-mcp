import type { InvestorSummary } from '../db/investors.js';
import type { InteractionRow } from '../db/interactions.js';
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
  interactions: InteractionRow[];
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
  listInteractions: (userId: string) => Promise<InteractionRow[]>;
  getManifesto: (userId: string) => Promise<ManifestoSnapshot | null>;
  listManifestoVersions: (userId: string) => Promise<ManifestoVersionSummary[]>;
  getConversation: (userId: string) => Promise<Conversacion>;
  /** Optional: homologate the reconstructed positions into template leaves (LLM-backed). */
  classifyPositions?: (posiciones: Posicion[]) => Promise<PositionClassification[]>;
}

export async function loadInvestorDetail(
  deps: InvestorDataDeps,
  userId: string,
): Promise<InvestorDetail | null> {
  const investor = await deps.getInvestor(userId);
  if (!investor) return null;

  const [portfolio, interactions, manifesto, manifestoVersions, conversacion] = await Promise.all([
    deps.getPortfolio(userId),
    deps.listInteractions(userId),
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
    manifesto,
    manifestoVersions,
    conversacion,
    clasificacion,
    // Visibility reflects the STORED state (not the on-the-fly recompute above).
    clasificacionPendiente: hayClasificacionPendiente(posiciones),
  };
}
