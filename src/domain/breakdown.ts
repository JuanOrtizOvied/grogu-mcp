/**
 * Format a boba breakdown (asset_class / underlying) into a human string like
 * "Mercados Privados 80.2%, Club Deals 19.8%". The raw value is an array of
 * { name?, slugs?, percentage? } (or a JSON string of one), as stored in
 * catalog_product. Entries are sorted by percentage desc; percentages show at
 * most one decimal (trailing .0 trimmed). Returns null when there is nothing
 * usable, so callers can fall back to the single class/theme.
 */
interface BreakdownEntry {
  name?: unknown;
  slugs?: unknown;
  percentage?: unknown;
}

function label(e: BreakdownEntry): string | null {
  if (typeof e.name === 'string' && e.name.trim()) return e.name.trim();
  if (Array.isArray(e.slugs) && typeof e.slugs[0] === 'string' && e.slugs[0].trim()) {
    return e.slugs[0].trim();
  }
  return null;
}

function pctText(p: number): string {
  const r = Math.round(p * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

export function formatBreakdown(raw: unknown): string | null {
  let arr: unknown = raw;
  if (typeof arr === 'string') {
    try {
      arr = JSON.parse(arr);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(arr) || arr.length === 0) return null;

  const parts = (arr as BreakdownEntry[])
    .map((e) => {
      const name = e && typeof e === 'object' ? label(e) : null;
      const pct = Number(e?.percentage);
      return name ? { name, pct: Number.isFinite(pct) ? pct : 0 } : null;
    })
    .filter((x): x is { name: string; pct: number } => x !== null)
    .sort((a, b) => b.pct - a.pct)
    .map((x) => `${x.name} ${pctText(x.pct)}%`);

  return parts.length ? parts.join(', ') : null;
}
