// Pure offer rules shared by the offer list and the offer page, ported from the removed classic scripts
// offers.js and offer-selection.js, plus static/offer-dates.js. Money is summed in integer cents.

export type OfferPosition = {
  id?: number;
  number: string | null;
  section: string | null;
  description: string | null;
  quantity: number | string | null;
  unit: string | null;
  unit_price: number | string | null;
  net_amount: number | string | null;
  optional_amount: number | string | null;
  optional: boolean;
  page: number | string | null;
  own_work: boolean;
};

export type OfferInvoice = {
  id: number;
  number?: string | null;
  filename?: string | null;
  supplier?: string | null;
  date?: string | null;
  status?: string | null;
  kind?: string | null;
  billing_type?: string | null;
  gross: number | null;
  counted: number | null;
  paid: number | null;
  advance_deduction?: number | null;
};

export type OfferBilling = {
  agreed: number | null;
  billed: number | null;
  paid: number | null;
  remaining: number | null;
  percent: number;
  stage: 'ok' | 'warning' | 'fully_billed' | 'overrun' | string;
  invoices: OfferInvoice[];
  linked_invoices?: OfferInvoice[];
};

export type OfferAttachment = {
  id: number;
  filename: string;
  view_url: string | null;
  download_url: string;
};

export type DiyEstimate = {
  selected_count: number;
  selected_gross: number | null;
  remaining_gross: number | null;
  complete: boolean;
  reason: string;
};

export type Offer = {
  id: number;
  status: string;
  vendor: string;
  number: string | null;
  filename: string | null;
  issued: string | null;
  expires: string | null;
  net: number | null;
  vat: number | null;
  gross: number | null;
  category: string | null;
  budget_line_id: number | null;
  notes: string | null;
  tax_rate: number | null;
  warnings: string[];
  document_id: number | null;
  contractor_id: number | null;
  billing: OfferBilling | null;
  current_version: number;
  versions: { version: number; state: string }[];
  positions: OfferPosition[];
  positions_token: string;
  diy_estimate?: DiyEstimate;
  attachments: OfferAttachment[];
  acceptance: { mode: string; agreed_gross: number } | null;
  agreed_gross: number | null;
  payment_completed: boolean;
  can_delete: boolean;
  deletion_reason?: string | null;
  created_at: string;
};

export type VersionDraft = Offer & {
  offer_id: number;
  version: number;
  current_vendor: string;
};

export type TaxMode = '19' | '7' | '0' | 'manual';

export const TAX_OPTIONS: { value: TaxMode; label: string }[] = [
  { value: '19', label: '19 %' },
  { value: '7', label: '7 %' },
  { value: '0', label: '0 % / keine Umsatzsteuer' },
  { value: 'manual', label: 'Manuell / gemischt' },
];

export const isAccepted = (o: { status: string }) =>
  ['Angenommen', 'Beauftragt'].includes(o.status);

/** A non-negative amount from German or plain input; null when empty, NaN when invalid. */
export function readMoney(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? raw : NaN;
  const text = String(raw ?? '')
    .trim()
    .replace(/\s/g, '');
  if (!text) return null;
  if (!/^[0-9.,]+$/.test(text)) return NaN;
  const normalized = text.includes(',')
    ? text.replace(/\./g, '').replace(',', '.')
    : /^\d{1,3}(?:\.\d{3})+$/.test(text)
      ? text.replace(/\./g, '')
      : text;
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}
const finite = (value: number | null): value is number => value !== null && Number.isFinite(value);
const cents = (value: number) => Math.round(value * 100);

/** ISO date from YYYY-MM-DD or DD.MM.YYYY; '' when empty, null when unreadable. */
export function isoDate(value: unknown): string | null {
  const text = String(value || '').trim();
  if (!text) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const local = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(text);
  if (!match && !local) return null;
  const [y, m, d] = match
    ? match.slice(1).map(Number)
    : [Number(local![3]), Number(local![2]), Number(local![1])];
  const parsed = new Date(0);
  parsed.setUTCFullYear(y, m - 1, d);
  return y >= 1000 &&
    parsed.getUTCFullYear() === y &&
    parsed.getUTCMonth() === m - 1 &&
    parsed.getUTCDate() === d
    ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    : null;
}

export const SORT_OPTIONS = [
  { value: 'default', label: 'Gewerk & Status' },
  { value: 'az', label: 'A–Z' },
  { value: 'za', label: 'Z–A' },
  { value: 'newest', label: 'Neueste zuerst' },
  { value: 'oldest', label: 'Älteste zuerst' },
  { value: 'amount-desc', label: 'Höchster Betrag' },
  { value: 'amount-asc', label: 'Niedrigster Betrag' },
  { value: 'status', label: 'Status' },
];

export function compareOffers(mode: string) {
  const text = (x: unknown, y: unknown) =>
    String(x || '').localeCompare(String(y || ''), 'de', { numeric: true, sensitivity: 'base' });
  const rank: Record<string, number> = { Angebot: 0, Angenommen: 1, Beauftragt: 1, Abgelehnt: 2 };
  const status = (o: Offer) => rank[o.status] ?? 9;
  const amount = (a: Offer, b: Offer, descending: boolean) => {
    const first = a.agreed_gross ?? a.gross,
      second = b.agreed_gross ?? b.gross;
    if (first == null) return second == null ? 0 : 1;
    if (second == null) return -1;
    return (Number(first) - Number(second)) * (descending ? -1 : 1);
  };
  return (a: Offer, b: Offer) => {
    const name = text(a.vendor, b.vendor) || text(a.number, b.number);
    switch (mode) {
      case 'az':
        return name || a.id - b.id;
      case 'za':
        return -name || a.id - b.id;
      case 'newest':
        return b.id - a.id;
      case 'oldest':
        return a.id - b.id;
      case 'amount-desc':
        return amount(a, b, true) || name || a.id - b.id;
      case 'amount-asc':
        return amount(a, b, false) || name || a.id - b.id;
      case 'status':
        return status(a) - status(b) || name || a.id - b.id;
      default:
        return (
          text(a.category, b.category) ||
          status(a) - status(b) ||
          amount(a, b, false) ||
          a.id - b.id
        );
    }
  };
}

export function stage(o: { status: string }) {
  const known: Record<string, [string, string]> = {
    Entwurf: ['Noch prüfen', 'gray'],
    Angebot: ['Zum Vergleich', 'blue'],
    Angenommen: ['Angenommen', 'green'],
    Beauftragt: ['Angenommen', 'green'],
    Abgelehnt: ['Abgelehnt', 'red'],
  };
  const [label, color] = known[o.status] || [o.status, 'blue'];
  return { label, color };
}

/** The tax rate that explains the stored totals, else 'manual'. */
export function offerTaxRate(o: Pick<Offer, 'tax_rate' | 'net' | 'gross' | 'vat'>): TaxMode {
  const fits = (rate: number) =>
    o.net != null &&
    o.gross != null &&
    Math.abs(
      Math.round(Number(o.net) * 100 * (1 + rate / 100)) - Math.round(Number(o.gross) * 100),
    ) <= 1;
  const stored = Number(o.tax_rate);
  if (o.tax_rate != null && [19, 7, 0].includes(stored) && fits(stored))
    return String(stored) as TaxMode;
  if (o.net != null && o.net > 0 && o.gross != null) {
    const rate = [19, 7, 0].find(fits);
    return rate === undefined ? 'manual' : (String(rate) as TaxMode);
  }
  return o.gross != null && o.net == null && o.vat != null ? 'manual' : '19';
}

export type Amounts = {
  gross: number | string;
  net: number | string;
  vat: number | string;
  amount_tax_rate: TaxMode;
};

/**
 * Recalculates the other two amounts after `source` changed. With a fixed rate the
 * entered amount wins. In manual mode the offer page keeps the VAT entered: a new gross
 * moves net, a new net or VAT moves gross (`manualFollows`); the draft review leaves manual
 * amounts alone.
 */
export function recalculate(
  values: Amounts,
  source: 'gross' | 'net' | 'vat',
  manualFollows = false,
): Amounts {
  const read = (name: 'gross' | 'net' | 'vat') => readMoney(values[name]);
  if (values.amount_tax_rate === 'manual') {
    if (!manualFollows) return values;
    const vat = read('vat'),
      base = read(source === 'vat' ? 'net' : source);
    if (!finite(vat) || !finite(base)) return values;
    if (source === 'gross') {
      const net = cents(base) - cents(vat);
      return net >= 0 ? { ...values, net: net / 100 } : values;
    }
    return { ...values, gross: (cents(base) + cents(vat)) / 100 };
  }
  if (source === 'vat') return { ...values, amount_tax_rate: 'manual' };
  const base = read(source);
  if (base === null) {
    const cleared: Amounts = { ...values, gross: '', net: '', vat: '' };
    cleared[source] = values[source];
    return cleared;
  }
  if (!finite(base)) return values;
  const amount = cents(base),
    factor = 1 + Number(values.amount_tax_rate) / 100;
  const gross = source === 'net' ? Math.round(amount * factor) : amount,
    net = source === 'net' ? amount : Math.round(amount / factor);
  return { ...values, gross: gross / 100, net: net / 100, vat: (gross - net) / 100 };
}

export const emptyPosition = (number: string): OfferPosition => ({
  number,
  section: '',
  description: '',
  quantity: '',
  unit: '',
  unit_price: '',
  net_amount: '',
  optional_amount: '',
  optional: false,
  page: '',
  own_work: false,
});

/** Quantity × unit price, rounded to cents; null when either is missing or invalid. */
export function lineAmount(p: Pick<OfferPosition, 'quantity' | 'unit_price'>) {
  const quantity = readMoney(p.quantity),
    price = readMoney(p.unit_price);
  if (!finite(quantity) || !finite(price)) return null;
  return Math.round((quantity * price + Number.EPSILON) * 100) / 100;
}

const MAX = 99999999.99;
const twoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

/** Per-row problems of the position editor, as the server would refuse them. */
export function positionProblems(positions: OfferPosition[]) {
  return positions.map((p) => {
    const messages: string[] = [],
      fields: string[] = [];
    if (!String(p.description ?? '').trim()) {
      messages.push('Leistungsbeschreibung fehlt.');
      fields.push('description');
    }
    for (const name of ['unit_price', 'net_amount', 'optional_amount'] as const) {
      const value = readMoney(p[name]),
        required = name === 'net_amount' && !p.optional;
      const invalid =
        (required && value === null) ||
        (value !== null && (!Number.isFinite(value) || value > MAX || !twoDecimals(value)));
      if (invalid) {
        fields.push(name);
        messages.push(
          name === 'net_amount'
            ? 'Nettobetrag fehlt oder ist ungültig.'
            : 'Positionsbetrag ist ungültig.',
        );
      }
    }
    const quantity = String(p.quantity ?? '').trim();
    if (
      quantity &&
      (!/^\d+(?:[.,]\d{1,6})?$/.test(quantity) || Number(quantity.replace(',', '.')) > 99999999)
    ) {
      fields.push('quantity');
      messages.push('Menge ist ungültig.');
    }
    return { messages: [...new Set(messages)], fields };
  });
}

/** Net, VAT and gross of the included positions for the positions dialog. */
export function positionTotals(
  positions: OfferPosition[],
  mode: TaxMode,
  manualVat: number | string,
) {
  let sum = 0,
    missing = false;
  for (const p of positions) {
    if (p.optional) continue;
    const value = readMoney(p.net_amount);
    if (!finite(value)) missing = true;
    else sum += cents(value);
  }
  if (missing)
    return { net: null, vat: mode === 'manual' ? readMoney(manualVat) : null, gross: null };
  const vat =
    mode === 'manual' ? readMoney(manualVat) : Math.round((sum * Number(mode)) / 100) / 100;
  return { net: sum / 100, vat, gross: finite(vat) ? (sum + cents(vat)) / 100 : null };
}

export function positionsValid(
  positions: OfferPosition[],
  mode: TaxMode,
  manualVat: number | string,
) {
  const problems = positionProblems(positions),
    invalid = problems.filter((p) => p.messages.length).length;
  const included = positions.some((p) => !p.optional);
  const totals = positionTotals(positions, mode, manualVat);
  const amountsOk =
    finite(totals.vat) &&
    twoDecimals(totals.vat) &&
    totals.vat <= MAX &&
    finite(totals.gross) &&
    totals.gross <= MAX;
  return {
    problems,
    valid: positions.length > 0 && included && !invalid && amountsOk,
    message: invalid
      ? invalid + ' fehlerhafte Position(en) – Speichern gesperrt'
      : !positions.length || !included
        ? 'Mindestens eine nicht optionale Position ist erforderlich.'
        : !amountsOk
          ? 'Umsatzsteuer oder Gesamtsumme ist ungültig (maximal 99.999.999,99 € und zwei Nachkommastellen).'
          : '',
  };
}

/** Planned own work: its share of the offer, scaled from net to gross. */
export function diyPreview(
  o: { gross: number | null; net: number | null },
  positions: OfferPosition[],
): DiyEstimate {
  const selected = positions.filter((p) => p.own_work && !p.optional);
  const values = selected.map((p) => readMoney(p.net_amount));
  const total = values.reduce<number>((sum, v) => sum + (finite(v) ? v : 0), 0);
  let reason = '';
  if (values.some((v) => !finite(v))) reason = 'Bei ausgewählten Positionen fehlen Nettobeträge.';
  else if (selected.length && (o.net == null || Number(o.net) <= 0 || o.gross == null))
    reason = 'Für den Bruttopreis müssen Angebotsnetto und Angebotsbrutto bekannt sein.';
  else if (selected.length && total > Number(o.net) + 0.000001)
    reason =
      'Die ausgewählten Positionen übersteigen die Angebotsnettosumme. Bitte Beträge prüfen.';
  const deduction = reason
    ? null
    : selected.length
      ? Math.round(((total * Number(o.gross)) / Number(o.net) + Number.EPSILON) * 100) / 100
      : 0;
  return {
    selected_count: selected.length,
    selected_gross: deduction,
    remaining_gross: reason || deduction === null ? null : Number(o.gross) - deduction,
    complete: !reason,
    reason,
  };
}

/** The four figures above the position list. `null` sums mean nothing to add; `open` flags gaps. */
export function positionOverview(
  positions: OfferPosition[],
  gross: number | null,
  net: number | null,
) {
  const sum = (rows: OfferPosition[], optional = false) => {
    const values = rows.map((p) =>
      readMoney(optional ? (p.optional_amount ?? p.net_amount) : p.net_amount),
    );
    return {
      amount: values.reduce<number>((n, v) => n + (finite(v) ? cents(v) : 0), 0) / 100,
      open: values.some((v) => !finite(v)),
    };
  };
  const included = positions.filter((p) => !p.optional),
    optional = positions.filter((p) => p.optional),
    own = included.filter((p) => p.own_work);
  const scenario = diyPreview({ gross, net }, positions);
  return {
    included: { ...sum(included), count: included.length },
    optional: { ...sum(optional, true), count: optional.length },
    own: { ...sum(own), count: own.length },
    remaining: scenario.complete && gross != null ? scenario.remaining_gross : null,
  };
}

/** Comparison of the position sum with the offer's net total. */
export function reconcile(
  positions: OfferPosition[],
  values: { net: unknown; gross: unknown; vat: unknown },
) {
  const included = positions.filter((p) => !p.optional);
  const subtotal = included.reduce((sum, p) => sum + (readMoney(p.net_amount) || 0), 0);
  const missing = included.filter((p) => !finite(readMoney(p.net_amount))).length;
  const net = readMoney(values.net),
    gross = readMoney(values.gross),
    vat = readMoney(values.vat);
  const target = net == null && finite(gross) && finite(vat) ? gross - vat : net;
  const comparable =
    target != null && Number.isFinite(target) && included.length > 0 && missing === 0;
  const different = comparable && Math.abs(subtotal - target!) > 0.025;
  return {
    count: positions.length,
    optionalCount: positions.length - included.length,
    subtotal,
    missing,
    difference: different ? subtotal - target! : null,
    matching: comparable && !different,
    noTarget: target == null,
    warning: different || missing > 0,
  };
}

export const POSITION_FILTERS = [
  { value: 'all', label: 'Alle Positionen' },
  { value: 'included', label: 'In Angebotssumme' },
  { value: 'optional', label: 'Optional' },
  { value: 'own', label: 'Eigenleistung' },
  { value: 'external', label: 'Ohne Eigenleistung' },
];

export function positionMatches(p: OfferPosition, mode: string, query: string) {
  const text = query.trim().toLocaleLowerCase('de');
  const hit =
    !text || [p.number, p.description, p.section].join(' ').toLocaleLowerCase('de').includes(text);
  return (
    hit &&
    (mode === 'all' ||
      (mode === 'included' && !p.optional) ||
      (mode === 'optional' && p.optional) ||
      (mode === 'own' && p.own_work) ||
      (mode === 'external' && !p.own_work))
  );
}

const amountText = (value: unknown) => {
  if (value === '' || value == null) return '';
  const n = readMoney(value);
  if (!finite(n)) throw Error('Ungültiger Positionsbetrag.');
  return String(n);
};

/** Positions as the API takes them: amounts as plain decimal strings, ids only for stored rows. */
export function positionsPayload(positions: OfferPosition[]) {
  return positions.map((p) => ({
    id: p.id,
    number: String(p.number ?? ''),
    description: String(p.description ?? ''),
    section: String(p.section ?? ''),
    quantity: String(p.quantity ?? ''),
    unit: String(p.unit ?? ''),
    unit_price: amountText(p.unit_price),
    net_amount: amountText(p.net_amount),
    optional_amount: amountText(p.optional_amount),
    page: String(p.page ?? ''),
    optional: !!p.optional,
    own_work: !!p.own_work,
  }));
}

export type OfferFieldValues = {
  contractor_id: string;
  category: string;
  budget_line_id?: string;
  number: string;
  issued: string;
  expires: string;
  gross: number | string;
  net: number | string;
  vat: number | string;
  amount_tax_rate: TaxMode;
  notes: string;
};

export function offerValues(o: Offer): OfferFieldValues {
  const date = (value: string | null) => {
    const iso = isoDate(value);
    return iso === null ? String(value) : iso;
  };
  return {
    contractor_id: o.contractor_id ? String(o.contractor_id) : '',
    category: o.category || '',
    budget_line_id: o.budget_line_id ? String(o.budget_line_id) : '',
    number: o.number || '',
    issued: date(o.issued),
    expires: date(o.expires),
    gross: o.gross ?? '',
    net: o.net ?? '',
    vat: o.vat ?? '',
    amount_tax_rate: offerTaxRate(o),
    notes: o.notes || '',
  };
}

/** Field values as the API takes them; throws a German message for unreadable dates or amounts. */
export function fieldsPayload(values: Partial<OfferFieldValues>) {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(values))
    result[key] = value == null ? '' : String(value);
  for (const key of ['issued', 'expires'] as const) {
    if (!(key in values)) continue;
    const iso = isoDate(values[key]);
    if (iso === null)
      throw Error(
        'Bitte ein gültiges Datum für ' +
          (key === 'issued' ? 'das Angebot' : '„Gültig bis“') +
          ' eingeben.',
      );
    result[key] = iso;
  }
  for (const key of ['gross', 'net', 'vat'] as const) {
    if (!(key in values) || values[key] === '' || values[key] == null) continue;
    const value = readMoney(values[key]);
    if (!finite(value)) throw Error('Bitte einen gültigen Euro-Betrag eingeben: ' + key);
    result[key] = String(value);
  }
  return result;
}

/** True when a single, unit-quantity position carries the total, so the total is editable directly. */
export function editableTotal(o: Pick<Offer, 'positions'>) {
  const included = (o.positions || []).filter((p) => !p.optional);
  return included.length === 1 && Number(included[0].quantity || 1) === 1;
}

/** Hint below the amounts when the positions are kept apart from a corrected total. */
export function amountHint(o: Offer, net: unknown) {
  if (editableTotal(o)) return null;
  const included = (o.positions || []).filter((p) => !p.optional);
  if (included.some((p) => p.net_amount == null))
    return {
      text: 'Einzelpositionen unvollständig · Gesamtbetrag separat korrigierbar.',
      warning: true,
    };
  const subtotal =
    included.reduce((sum, p) => sum + Math.round(Number(p.net_amount || 0) * 100), 0) / 100;
  const value = readMoney(net);
  const different = finite(value) && cents(value) !== cents(subtotal);
  return { subtotal, difference: different ? value - subtotal : null, warning: different };
}

export const eligibleForSum = (o: { status: string }) =>
  ['Angebot', 'Angenommen', 'Beauftragt', 'Abgelehnt'].includes(o.status);

/** Non-binding scenario: the selected offers plus everything already accepted. */
export function summarize(offers: Offer[], ids: Iterable<number>) {
  const selected = new Set([...ids].map(Number)),
    seen = new Set<number>();
  const result = {
    count: 0,
    selected: 0,
    accepted: 0,
    projected: 0,
    missingSelected: 0,
    missingProjected: 0,
  };
  for (const offer of offers) {
    if (!eligibleForSum(offer) || seen.has(Number(offer.id))) continue;
    seen.add(Number(offer.id));
    const included = selected.has(Number(offer.id)),
      committed = isAccepted(offer);
    const value = committed ? (offer.agreed_gross ?? offer.gross) : offer.gross;
    const amount =
      value == null || (value as unknown) === '' || !Number.isFinite(Number(value))
        ? null
        : Math.round((Number(value) + Number.EPSILON) * 100);
    if (included) {
      result.count++;
      if (amount == null) result.missingSelected++;
      else result.selected += amount;
    }
    if (committed && amount != null) result.accepted += amount;
    if (committed || included) {
      if (amount == null) result.missingProjected++;
      else result.projected += amount;
    }
  }
  result.selected /= 100;
  result.accepted /= 100;
  result.projected /= 100;
  return result;
}

/** Paid share of an accepted offer for its tile; null when there is nothing to show. */
export function paidShare(o: Offer) {
  if (!isAccepted(o) || !o.billing) return null;
  const agreed = Number(o.billing.agreed),
    paid = Number(o.billing.paid) || 0;
  if (!Number.isFinite(agreed) || agreed <= 0) return null;
  const percent = Math.max(0, (paid / agreed) * 100);
  return { percent, width: Math.min(100, percent), paid, agreed };
}

export function billingFlag(stageName: string) {
  return stageName === 'overrun'
    ? 'Überziehung'
    : stageName === 'fully_billed'
      ? 'Vollständig abgerechnet'
      : stageName === 'warning'
        ? 'Über 80 % abgerechnet'
        : 'Im Rahmen';
}

export function paymentCompletionText(o: Offer, money: (n: number | null) => string) {
  if (o.payment_completed)
    return 'Zahlungsabschluss zurücknehmen? Der offene Betrag wird wieder aus Auftragssumme und erfassten Rechnungszahlungen berechnet.';
  const unpaid = (o.billing?.invoices || []).filter(
    (r) => Number(r.counted) - Number(r.paid) > 0.01,
  ).length;
  return (
    'Angebot als vollständig bezahlt markieren? Auftragssumme: ' +
    money(o.agreed_gross ?? o.gross) +
    '. Erfasste Zahlungen: ' +
    money(o.billing?.paid ?? 0) +
    '. Der rechnerische Rest dieses Angebots wird auf 0 gesetzt. Rechnungen und Finanzierungsbuchungen bleiben unverändert.' +
    (unpaid
      ? ' Achtung: ' + unpaid + ' zugeordnete Rechnungen sind noch nicht vollständig bezahlt.'
      : '')
  );
}
