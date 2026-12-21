/** Canonical offer expiry dates for the expiry notifications. */
export type OfferDateRow = { id: number; status?: string; expires?: unknown };
export type ExpiringOffer<T extends OfferDateRow> = T & { expiryDate: string; expiryDays: number };

/** ISO date for `YYYY-MM-DD` or `D.M.YYYY` / `D/M/YYYY`; '' for empty, null for invalid. */
export function isoDate(value: unknown): string | null {
  const text = String(value || '').trim();
  if (!text) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const local = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(text);
  let y: number, m: number, d: number;
  if (match) [y, m, d] = match.slice(1).map(Number);
  else if (local) [y, m, d] = [Number(local[3]), Number(local[2]), Number(local[1])];
  else return null;
  const parsed = new Date(0);
  parsed.setUTCFullYear(y, m - 1, d);
  parsed.setUTCHours(0, 0, 0, 0);
  return y >= 1000 &&
    parsed.getUTCFullYear() === y &&
    parsed.getUTCMonth() === m - 1 &&
    parsed.getUTCDate() === d
    ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    : null;
}

/** Open offers that expire today or within the next seven days, soonest first. */
export function expiringOffers<T extends OfferDateRow>(
  rows: T[],
  now = new Date(),
): ExpiringOffer<T>[] {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return rows
    .filter((row) => row.status === 'Angebot')
    .flatMap((row) => {
      const end = isoDate(row.expires);
      if (!end) return [];
      const days = Math.round((Date.parse(end + 'T00:00:00Z') - today) / 86400000);
      return days >= 0 && days <= 7 ? [{ ...row, expiryDate: end, expiryDays: days }] : [];
    })
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.id - b.id);
}
