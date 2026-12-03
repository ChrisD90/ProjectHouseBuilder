/* Canonical dates for both the retained editor and React expiry notifications. */
(() => {
  const iso = value => {
    const text = String(value || '').trim();
    if (!text) return '';
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    const local = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(text);
    if (!match && !local) return null;
    const [y, m, d] = match ? match.slice(1).map(Number) : [Number(local[3]), Number(local[2]), Number(local[1])];
    const parsed = new Date(0); parsed.setUTCFullYear(y, m - 1, d); parsed.setUTCHours(0, 0, 0, 0);
    return y >= 1000 && parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d
      ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
  };
  const expiring = (rows, now = new Date()) => {
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    return rows.filter(row => row.status === 'Angebot').flatMap(row => {
      const end = iso(row.expires);
      if (!end) return [];
      const days = Math.round((Date.parse(end + 'T00:00:00Z') - today) / 86400000);
      return days >= 0 && days <= 7 ? [{ ...row, expiryDate: end, expiryDays: days }] : [];
    }).sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.id - b.id);
  };
  window.PHBOfferDates = { iso, expiring };
})();
