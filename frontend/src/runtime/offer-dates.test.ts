import { describe, expect, it } from 'vitest';
import { expiringOffers, isoDate } from './offer-dates';

describe('offer expiry dates', () => {
  it('accepts ISO and German dates and rejects impossible ones', () => {
    expect(isoDate('2026-02-28')).toBe('2026-02-28');
    expect(isoDate('1.3.2026')).toBe('2026-03-01');
    expect(isoDate('31.02.2026')).toBeNull();
    expect(isoDate('')).toBe('');
  });
  it('lists open offers expiring within seven days, soonest first', () => {
    const now = new Date(2026, 11, 21);
    const rows = [
      { id: 1, status: 'Angebot', expires: '2026-12-28' },
      { id: 2, status: 'Angebot', expires: '22.12.2026' },
      { id: 3, status: 'Beauftragt', expires: '2026-12-22' },
      { id: 4, status: 'Angebot', expires: '2026-12-29' },
      { id: 5, status: 'Angebot', expires: '2026-12-20' },
    ];
    expect(expiringOffers(rows, now).map((row) => [row.id, row.expiryDays])).toEqual([
      [2, 1],
      [1, 7],
    ]);
  });
});
