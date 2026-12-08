import type { InvestorSummary } from '../db/investors.js';
import type { InteractionRow } from '../db/interactions.js';
import type { PortfolioItem } from '../db/portfolios.js';
import type { ManifestoSnapshot, ManifestoVersionSummary } from '../db/manifestos.js';
import type { InterviewState } from '../db/manifestoInterview.js';
import type { Posicion } from '../domain/portfolio.js';
import { itemsToPosiciones } from '../mcp/userContext.js';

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
  interview: InterviewState | null;
}

/** Per-user read operations the detail view composes (injectable for tests). */
export interface InvestorDataDeps {
  getInvestor: (userId: string) => Promise<InvestorSummary | null>;
  getPortfolio: (userId: string) => Promise<{ items: PortfolioItem[] } | null>;
  listInteractions: (userId: string) => Promise<InteractionRow[]>;
  getManifesto: (userId: string) => Promise<ManifestoSnapshot | null>;
  listManifestoVersions: (userId: string) => Promise<ManifestoVersionSummary[]>;
  getInterview: (userId: string) => Promise<InterviewState | null>;
}

export async function loadInvestorDetail(
  deps: InvestorDataDeps,
  userId: string,
): Promise<InvestorDetail | null> {
  const investor = await deps.getInvestor(userId);
  if (!investor) return null;

  const [portfolio, interactions, manifesto, manifestoVersions, interview] = await Promise.all([
    deps.getPortfolio(userId),
    deps.listInteractions(userId),
    deps.getManifesto(userId),
    deps.listManifestoVersions(userId),
    deps.getInterview(userId),
  ]);

  return {
    investor,
    // peso (%) -> Posicion.a; legacy montos are ignored by itemsToPosiciones.
    posiciones: portfolio ? itemsToPosiciones(portfolio.items) : [],
    interactions,
    manifesto,
    manifestoVersions,
    interview,
  };
}
