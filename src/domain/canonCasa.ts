// ---------------------------------------------------------------------------
// Conflict of interest in the canon. Some fichas are about the house's own
// products (Core, Edifica): they are published under their own status, without
// return figures. Every ficha flagged in the canon (`conflicto_flag`, labelled
// "CONFLICTO — REQUIERE DISCLOSURE" there) carries a notice.
//
// This lives here, by ficha id, and not in the canon database: that database is
// shared and its CHECK constraint rejects a new status. Once the canon itself is
// rewritten, the wording overrides below can go.
// ---------------------------------------------------------------------------

export const CASA_PRODUCTO = 'CASA_PRODUCTO';

/** Fichas about the house's own products. Curated by hand: "Core" is also a generic term. */
export const FICHAS_CASA = ['RD-002', 'RE-001', 'RE-002', 'RE-004', 'RE-007', 'RE-008', 'RE-009'] as const;

const NO_ES_RECOMENDACION = 'Es información educativa, no una recomendación de invertir.';
const AVISO_CASA = `Conflicto de interés: esta ficha habla de productos o de la experiencia de la propia casa (Sabbi, Core o Edifica). ${NO_ES_RECOMENDACION}`;
const AVISO_GENERAL = `Conflicto de interés: Sabbi puede tener un interés comercial en el tema de esta ficha. ${NO_ES_RECOMENDACION}`;
const AVISO_POR_FICHA: Record<string, string> = {
  'RD-002': `Conflicto de interés: Edifica desarrolla el tipo de departamento que esta ficha describe como el de mayor renta. ${NO_ES_RECOMENDACION}`,
};

interface Textos {
  content: string;
  contraargumento: unknown;
  aplicabilidad_peru: unknown;
}

/** Wording that replaces the stored text where it quoted the house's own returns. */
const SIN_CIFRAS: Record<string, Partial<Textos>> = {
  'RE-002': {
    aplicabilidad_peru:
      'Dentro de un mismo fondo local, los resultados variaron mucho según la etapa de entrada. La etapa explica más que el proyecto.',
  },
  'RE-007': {
    content:
      'Equity escalonado y con parte del riesgo ya resuelto frente a deuda concentrada de terreno: puede haber una diferencia de precio, con límites. ' +
      'En escenarios normales o buenos, el equity diversificado en el tiempo tiende a superar al bono; en el peor escenario, bajo las condiciones ' +
      'actuales del fondo, esa ventaja casi se borra. La elección depende del peso de cada escenario y de la tolerancia del inversionista.',
    contraargumento:
      'Con la ventaja casi borrada en el mal escenario bajo los términos actuales, elegir entre equity y bono es legítimamente personal ' +
      '(tolerancia, necesidad de liquidez, peso de los escenarios): no hay dominancia objetiva.',
    aplicabilidad_peru: 'La comparación honesta usa los términos actuales de Core, no el historial con términos anteriores.',
  },
  'RE-009': {
    aplicabilidad_peru:
      'Estructura concreta de Core: 20% subordinado de Edifica como primera pérdida, upside fuertemente compartido. ' +
      'Parte del resultado en los años más débiles puede deberse a esa subordinación.',
  },
};

export interface FichaGuardada extends Textos {
  id: string | null;
  estado: string;
  conflicto_flag: boolean;
}

export interface FichaPublicada extends Textos {
  estado: string;
  conflicto_flag: boolean;
  /** Conflict-of-interest notice to show with the ficha. Absent when there is none. */
  aviso?: string;
}

/** What may be shown of a stored ficha: its published status, safe wording and notice. */
export function publicarFicha({ id, ...ficha }: FichaGuardada): FichaPublicada {
  const deCasa = ficha.estado === CASA_PRODUCTO || (FICHAS_CASA as readonly string[]).includes(id ?? '');
  if (!deCasa) return ficha.conflicto_flag ? { ...ficha, aviso: AVISO_GENERAL } : ficha;
  return {
    ...ficha,
    ...SIN_CIFRAS[id ?? ''],
    estado: CASA_PRODUCTO,
    conflicto_flag: true,
    aviso: AVISO_POR_FICHA[id ?? ''] ?? AVISO_CASA,
  };
}
