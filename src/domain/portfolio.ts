export interface PositionInput {
  etiqueta: string;
  categoria: string;
  monto: number;
}

export interface PortfolioInput {
  posiciones: PositionInput[];
  moneda?: string;
  titulo?: string;
}

export interface PositionView extends PositionInput {
  porcentaje: number;
}

export interface CategoryView {
  categoria: string;
  monto: number;
  porcentaje: number;
}

export interface PortfolioView {
  titulo: string;
  moneda: string;
  total: number;
  cantidad: number;
  porCategoria: CategoryView[];
  posiciones: PositionView[];
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function buildPortfolioView(input: PortfolioInput): PortfolioView {
  const { posiciones } = input;
  if (posiciones.length === 0) {
    throw new Error('El portafolio debe tener al menos una posición.');
  }
  for (const p of posiciones) {
    if (!Number.isFinite(p.monto) || p.monto <= 0) {
      throw new Error(`Monto inválido para "${p.etiqueta}": debe ser un número positivo.`);
    }
  }

  const total = posiciones.reduce((sum, p) => sum + p.monto, 0);
  const pct = (monto: number): number => round2((monto / total) * 100);

  const byCategory = new Map<string, number>();
  for (const p of posiciones) {
    byCategory.set(p.categoria, (byCategory.get(p.categoria) ?? 0) + p.monto);
  }

  const porCategoria: CategoryView[] = [...byCategory]
    .map(([categoria, monto]) => ({ categoria, monto, porcentaje: pct(monto) }))
    .sort((a, b) => b.monto - a.monto);

  const views: PositionView[] = posiciones
    .map((p) => ({ ...p, porcentaje: pct(p.monto) }))
    .sort((a, b) => b.monto - a.monto);

  return {
    titulo: input.titulo ?? 'Mi portafolio',
    moneda: input.moneda ?? 'USD',
    total,
    cantidad: posiciones.length,
    porCategoria,
    posiciones: views,
  };
}
