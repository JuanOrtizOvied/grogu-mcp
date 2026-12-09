/**
 * Parse a pasted roster into access-token identities for bulk creation.
 * One person per line, columns separated by a TAB or 2+ spaces:
 *   Nombre<TAB>Apellidos[<TAB>email][<TAB>empresa]
 * Spaces inside a name are preserved ("Arosemena Hague"). A leading
 * "Nombre/Apellidos" header and blank lines are ignored. nombre and apellidos
 * are required; email and empresa are optional (email may be absent entirely).
 */
export interface RosterEntry {
  nombre: string;
  apellidos: string;
  email: string | null;
  empresa: string | null;
}

export interface RosterParse {
  rows: RosterEntry[];
  skipped: Array<{ line: string; reason: string }>;
}

function isHeader(cols: string[]): boolean {
  const a = (cols[0] ?? '').toLowerCase();
  const b = (cols[1] ?? '').toLowerCase();
  return a === 'nombre' && b.startsWith('apellido');
}

export function parseRoster(text: string): RosterParse {
  const rows: RosterEntry[] = [];
  const skipped: Array<{ line: string; reason: string }> = [];

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const cols = line.split(/\t+|\s{2,}/).map((c) => c.trim());
    if (isHeader(cols)) continue;
    const nombre = cols[0] ?? '';
    const apellidos = cols[1] ?? '';
    if (!nombre || !apellidos) {
      skipped.push({ line, reason: 'faltan nombre o apellidos (separá las columnas con TAB o 2+ espacios)' });
      continue;
    }
    rows.push({
      nombre,
      apellidos,
      email: cols[2] || null,
      empresa: cols[3] || null,
    });
  }

  return { rows, skipped };
}
