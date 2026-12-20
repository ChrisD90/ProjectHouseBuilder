/** Pure rules of the receipt detail page: tax, visibility, booking checks and payloads. */
import { displayDate, displayMoney } from './presentation';

export type Receipt = {
  id: number;
  status: 'Entwurf' | 'Gebucht' | 'Storniert';
  kind: string;
  filename: string;
  original_name?: string;
  created_at: string;
  supplier: string;
  invoice_number: string;
  document_date: string;
  due_date: string;
  category: string;
  trade: string;
  billing_type: string;
  assignment_type: string;
  cost_item_id: number | null;
  contractor_id: number | null;
  budget_line_id: number | null;
  self_work_id?: number | null;
  gross_amount: number | null;
  net_amount: number | null;
  vat_amount: number | null;
  labor_amount: number | null;
  labor_source: string;
  advance_deduction: number;
  paid_amount: number;
  counted_amount: number;
  unassigned_amount?: number;
  notes: string;
  ocr_text?: string;
  warnings?: string[];
  cancellation?: { date: string; previous_paid: number; reason: string } | null;
  cancellation_reversal?: { date: string; restored_paid: number; reason: string } | null;
};
export type EditorContext = {
  items: {
    id: number;
    title: string;
    offer_id: number | null;
    selected: boolean;
    category: string;
  }[];
  contractors: { id: number; name: string; trade: string }[];
  offers: {
    id: number;
    vendor: string;
    number: string;
    status: string;
    contractor_id: number | null;
    gross: number;
    agreed_gross: number | null;
  }[];
  budget_lines: {
    id: number;
    title: string;
    category: string;
    active: boolean;
    is_group: boolean;
  }[];
};
export type Editor = {
  receipt: Receipt;
  categories: string[];
  trades: string[];
  self_work_plans: { id: number; title: string }[];
  context: EditorContext;
};
export type ReceiptValues = {
  kind: string;
  billing_type: string;
  advance_deduction: number | string;
  assignment_type: string;
  cost_item_id: string;
  contractor_id: string;
  self_work_id: string;
  trade: string;
  supplier: string;
  category: string;
  budget_line_id: string;
  invoice_number: string;
  document_date: string;
  due_date: string;
  gross_amount: number | string;
  tax_rate: string;
  net_amount: number | string;
  vat_amount: number | string;
  labor_amount: number | string;
  notes: string;
};

const id = (value: unknown) => (value == null ? '' : String(value));
const amount = (value: number | null | undefined) => (value == null ? '' : Number(value));
const cents = (value: unknown) => Math.round(Number(value) * 100);

/** Net and VAT from a gross amount at 0, 7 or 19 %; null for anything else. */
export function grossToTaxParts(gross: number | string, rate: string) {
  if (gross === '' || gross == null) return null;
  const total = cents(gross),
    tax = Number(rate);
  if (!Number.isSafeInteger(total) || total < 0 || ![0, 7, 19].includes(tax)) return null;
  const net = Math.round((total * 100) / (100 + tax));
  return { net: net / 100, vat: (total - net) / 100 };
}

/** The rate whose split matches the stored amounts within a cent, else "manual". */
export function detectTaxRate(
  r: Pick<Receipt, 'gross_amount' | 'net_amount' | 'vat_amount'>,
): string {
  if (r.net_amount == null || r.vat_amount == null) return '19';
  const gross = cents(r.gross_amount),
    net = cents(r.net_amount),
    vat = cents(r.vat_amount);
  if (![gross, net, vat].every(Number.isSafeInteger) || Math.abs(gross - (net + vat)) > 1)
    return 'manual';
  for (const rate of [19, 7, 0])
    if (Math.abs(vat - (gross - Math.round((gross * 100) / (100 + rate)))) <= 1)
      return String(rate);
  return 'manual';
}

export function toValues(r: Receipt): ReceiptValues {
  return {
    kind: r.kind || 'Rechnung',
    billing_type: r.billing_type || 'Normal',
    advance_deduction: Number(r.advance_deduction) || 0,
    assignment_type: r.assignment_type || '',
    cost_item_id: id(r.cost_item_id),
    contractor_id: id(r.contractor_id),
    self_work_id: id(r.self_work_id),
    trade: r.trade || '',
    supplier: r.supplier || '',
    category: r.category || '',
    budget_line_id: id(r.budget_line_id),
    invoice_number: r.invoice_number || '',
    document_date: r.document_date || '',
    due_date: r.due_date || '',
    gross_amount: amount(r.gross_amount),
    tax_rate: detectTaxRate(r),
    net_amount: amount(r.net_amount),
    vat_amount: amount(r.vat_amount),
    labor_amount: amount(r.labor_amount),
    notes: r.notes || '',
  };
}

const ACCEPTED = ['Angenommen', 'Beauftragt'];
/** Selected cost items of accepted offers: the choices for an offer invoice. */
export function offerChoices(context: EditorContext) {
  const accepted = new Map(
    context.offers.filter((o) => ACCEPTED.includes(o.status)).map((o) => [o.id, o]),
  );
  return context.items
    .filter((item) => item.offer_id && item.selected && accepted.has(item.offer_id))
    .map((item) => ({ item, offer: accepted.get(item.offer_id!)! }));
}
export function acceptedOffer(context: EditorContext, values: ReceiptValues) {
  if (values.assignment_type !== 'Angebot') return null;
  const item = context.items.find((x) => String(x.id) === values.cost_item_id);
  const offer = context.offers.find((o) => o.id === item?.offer_id);
  return offer && ACCEPTED.includes(offer.status) ? offer : null;
}
const normalized = (value: unknown) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('de-DE')
    .trim();
/** The company select of a till purchase only names the supplier; elsewhere it is the contractor. */
export function companyValue(context: EditorContext, values: ReceiptValues) {
  const offer = acceptedOffer(context, values);
  if (offer) return id(offer.contractor_id);
  if (values.kind === 'Kassenzettel' && values.assignment_type === 'Eigenleistung')
    return id(
      context.contractors.find((c) => normalized(c.name) === normalized(values.supplier))?.id,
    );
  return values.contractor_id;
}

/** Which assignment and invoice fields the current values show. */
export function layout(values: ReceiptValues, original: Receipt) {
  const mode = values.assignment_type,
    till = values.kind === 'Kassenzettel',
    final = values.billing_type === 'Schlussrechnung';
  return {
    till,
    company: mode === 'Betrieb' || till,
    trade:
      mode === 'Betrieb' ||
      till ||
      (original.assignment_type === 'Eigenleistung' && mode === 'Eigenleistung'),
    supplier: till,
    category: till,
    budget: till,
    offer: mode === 'Angebot' || mode === 'Kostenposition',
    selfWork: mode === 'Eigenleistung',
    createCompany: mode === 'Betrieb' && original.status === 'Entwurf',
    advance: final,
    ownWorkOption: till || original.assignment_type === 'Eigenleistung',
    legacyOption: original.assignment_type === 'Kostenposition',
  };
}

/** Field changes that keep the assignment consistent, applied on top of one user change. */
export function adjust(
  context: EditorContext,
  original: Receipt,
  previous: ReceiptValues,
  next: ReceiptValues,
): ReceiptValues {
  const v = { ...next };
  if (v.assignment_type !== previous.assignment_type) {
    if (v.assignment_type !== 'Eigenleistung') v.self_work_id = '';
    if (v.assignment_type !== 'Angebot' && v.assignment_type !== 'Kostenposition') {
      if (v.cost_item_id) v.budget_line_id = '';
      v.cost_item_id = '';
      v.advance_deduction = 0;
    }
    if (v.assignment_type !== 'Betrieb') v.contractor_id = '';
  }
  if (v.kind !== previous.kind) {
    if (v.kind === 'Kassenzettel') {
      v.billing_type = 'Normal';
      v.advance_deduction = 0;
      v.due_date = '';
      if (!v.assignment_type) v.assignment_type = 'Eigenleistung';
    } else if (
      v.assignment_type === 'Eigenleistung' &&
      (original.kind === 'Kassenzettel' || original.assignment_type !== 'Eigenleistung')
    ) {
      v.assignment_type = '';
      v.self_work_id = '';
    }
  }
  if (v.billing_type !== previous.billing_type && v.billing_type !== 'Schlussrechnung')
    v.advance_deduction = 0;
  if (v.self_work_id && v.self_work_id !== previous.self_work_id) v.budget_line_id = '';
  if (v.cost_item_id && v.cost_item_id !== previous.cost_item_id) {
    const item = context.items.find((x) => String(x.id) === v.cost_item_id);
    const offer = context.offers.find((o) => o.id === item?.offer_id);
    v.trade = context.contractors.find((c) => c.id === offer?.contractor_id)?.trade || '';
  }
  const offer = acceptedOffer(context, v);
  if (offer) {
    const item = context.items.find((x) => String(x.id) === v.cost_item_id)!;
    v.contractor_id = '';
    v.supplier =
      context.contractors.find((c) => c.id === offer.contractor_id)?.name || offer.vendor;
    v.budget_line_id = '';
    v.category = item.category;
  }
  if (
    v.supplier !== previous.supplier &&
    v.assignment_type !== 'Angebot' &&
    v.contractor_id &&
    normalized(context.contractors.find((c) => String(c.id) === v.contractor_id)?.name) !==
      normalized(v.supplier)
  ) {
    v.contractor_id = '';
    if (v.assignment_type === 'Betrieb') v.assignment_type = '';
  }
  if (
    (v.gross_amount !== previous.gross_amount || v.tax_rate !== previous.tax_rate) &&
    v.tax_rate !== 'manual'
  ) {
    const parts = grossToTaxParts(v.gross_amount, v.tax_rate);
    if (parts) {
      v.net_amount = parts.net;
      v.vat_amount = parts.vat;
    }
  }
  return v;
}

/** The company select: a contractor for invoices, only a supplier name for till purchases. */
export function chooseCompany(
  context: EditorContext,
  values: ReceiptValues,
  value: string,
): ReceiptValues {
  const company = context.contractors.find((c) => String(c.id) === value);
  const v = { ...values };
  if (v.kind === 'Kassenzettel' && v.assignment_type === 'Eigenleistung') {
    v.contractor_id = '';
    if (company) v.supplier = company.name;
    return v;
  }
  v.contractor_id = company ? String(company.id) : '';
  if (company) {
    v.supplier = company.name;
    v.assignment_type = 'Betrieb';
  } else if (v.kind !== 'Kassenzettel') v.supplier = '';
  v.trade = company?.trade || '';
  return v;
}

/** A booking needs a complete attribution; the server keeps blank legacy attribution bookable. */
export function bookingProblem(values: ReceiptValues): string | null {
  const mode = values.assignment_type,
    till = values.kind === 'Kassenzettel';
  if (!till && !mode) return 'Bitte zuerst ein Angebot oder einen Betrieb zuordnen.';
  if (mode === 'Angebot' && !values.cost_item_id)
    return 'Bitte ein angenommenes Angebot auswählen.';
  if (mode === 'Betrieb' && !values.contractor_id) return 'Bitte einen Betrieb auswählen.';
  if (till && !values.supplier.trim()) return 'Bitte den Lieferanten eintragen.';
  if (!values.document_date) return 'Bitte das Rechnungsdatum eintragen.';
  if (values.gross_amount === '' || Number(values.gross_amount) <= 0)
    return 'Bitte einen gültigen Bruttobetrag eintragen.';
  return null;
}

export type TillSource = { source: 'unassigned' } | { source: 'equity' | 'loan'; id: number };
/** The PATCH body; `booking` also marks the import as reviewed and adds the till payment source. */
export function payload(
  context: EditorContext,
  values: ReceiptValues,
  booking = false,
  till: string = 'unassigned',
) {
  const mode = values.assignment_type;
  const text = (value: number | string) => (value === '' ? '' : String(value));
  const result: Record<string, unknown> = {
    kind: values.kind,
    billing_type: values.billing_type,
    assignment_type: mode,
    self_work_id: mode === 'Eigenleistung' ? values.self_work_id || null : null,
    cost_item_id: mode === 'Angebot' || mode === 'Kostenposition' ? values.cost_item_id : null,
    contractor_id: mode === 'Betrieb' ? values.contractor_id : null,
    advance_deduction:
      values.billing_type === 'Schlussrechnung' ? text(values.advance_deduction || 0) : '0',
    trade: values.trade,
    supplier: values.supplier,
    category: values.category,
    invoice_number: values.invoice_number,
    document_date: values.document_date,
    due_date: values.due_date,
    gross_amount: text(values.gross_amount),
    net_amount: text(values.net_amount),
    vat_amount: text(values.vat_amount),
    labor_amount: text(values.labor_amount),
    notes: values.notes,
    reviewed: booking,
  };
  if (!acceptedOffer(context, values)) result.budget_line_id = values.budget_line_id;
  if (booking && values.kind === 'Kassenzettel') {
    const [source, ident] = till.split(':');
    result.till_financing =
      source === 'equity'
        ? { source, equity_id: Number(ident) }
        : source === 'loan'
          ? { source, loan_id: Number(ident) }
          : { source: 'unassigned' };
  }
  return result;
}

/** Status shown in the header: draft, cancelled, unpaid, partly paid or paid. */
export function paymentState(r: Receipt) {
  const due = Number(r.counted_amount ?? r.gross_amount ?? 0),
    paid = Number(r.paid_amount || 0);
  if (r.status === 'Storniert') return { state: 'cancelled', label: 'Storniert', color: 'gray' };
  if (r.status === 'Entwurf') return { state: 'draft', label: 'Entwurf', color: 'gray' };
  if (due > 0 && paid + 0.005 < due)
    return { state: 'unpaid', label: paid > 0 ? 'Teilbezahlt' : 'Unbezahlt', color: 'red' };
  return { state: 'paid', label: due <= 0 ? 'Gebucht' : 'Bezahlt', color: 'green' };
}

export function heading(r: Receipt, values: ReceiptValues) {
  const till = values.kind === 'Kassenzettel',
    kind = till ? 'Kassenzettel' : values.kind === 'Gutschrift' ? 'Gutschrift' : 'Rechnung';
  if (r.status === 'Entwurf') return kind + ' prüfen';
  if (till) return r.status === 'Storniert' ? 'Stornierter Kassenzettel' : 'Gebuchter Kassenzettel';
  return (r.status === 'Storniert' ? 'Stornierte ' : 'Gebuchte ') + kind;
}

export function cancellationText(r: Receipt) {
  if (r.cancellation)
    return (
      'Storniert am ' +
      displayDate(r.cancellation.date.slice(0, 10)) +
      ' · zurückgenommene Zahlungsvermerke: ' +
      displayMoney(r.cancellation.previous_paid) +
      (r.cancellation.reason ? ' · Grund: ' + r.cancellation.reason : '')
    );
  if (r.cancellation_reversal)
    return (
      'Storno zurückgenommen am ' +
      displayDate(r.cancellation_reversal.date.slice(0, 10)) +
      ' · wiederhergestellter Zahlungsstand: ' +
      displayMoney(r.cancellation_reversal.restored_paid) +
      (r.cancellation_reversal.reason ? ' · Grund: ' + r.cancellation_reversal.reason : '')
    );
  return '';
}

export const BILLING_HINTS: Record<string, string> = {
  Normal:
    'Eine einzelne Lieferung oder Leistung ohne Verrechnung früherer Teilrechnungen. Für die meisten Rechnungen und Kassenbons passend.',
  Abschlagsrechnung:
    'Eine Teilrechnung während des laufenden Auftrags. Sie zählt zunächst vollständig und kann später in einer Schlussrechnung verrechnet werden.',
  Schlussrechnung:
    'Die letzte Rechnung zu einem Auftrag. Bereits gebuchte Abschläge werden nur verrechnet, wenn sie im Gesamtbetrag dieser Rechnung enthalten sind. Das verhindert doppelte Kosten.',
};

export function assignmentHint(context: EditorContext, values: ReceiptValues) {
  const offer = acceptedOffer(context, values),
    mode = values.assignment_type;
  if (offer)
    return `Mit dem angenommenen Angebot „${offer.vendor}“ verknüpft. Abschläge und Schlussrechnung werden zum Vertragsbetrag von ${displayMoney(offer.agreed_gross ?? offer.gross)} addiert, ohne verrechnete Abschläge doppelt zu zählen.`;
  if (mode === 'Betrieb')
    return 'Direkt einem Betrieb zugeordnet; keine automatische Verknüpfung zu einem Angebot. Die Rechnung wird nur einmal als Ausgabe berücksichtigt.';
  if (mode === 'Eigenleistung')
    return 'Wähle das zugehörige Vorhaben. Gebuchte Belege zählen dort als Ist-Kosten; Entwürfe und stornierte Belege bleiben als Unterlagen sichtbar.';
  if (mode === 'Kostenposition')
    return 'Historische Kostenpositionszuordnung. Für Änderungen kann ein regulärer Zuordnungstyp ausgewählt werden.';
  return 'Firma und Kostenkategorie lassen sich unabhängig zuordnen. Bei einem Angebot wird die Firma automatisch übernommen.';
}

/** Payment rows of one receipt from /api/financing, plus a legacy unrecorded paid amount. */
export type FinancePayment = {
  id: number;
  receipt_id: number;
  source: 'unassigned' | 'loan' | 'equity';
  loan_id: number | null;
  equity_id: number | null;
  amount: number;
  payment_date: string;
  notes: string;
};
export type FinanceAccount = {
  id: number;
  name: string;
  reserve?: number;
  balance?: { available?: number; unallocated_drawn?: number };
};
export type FinanceState = {
  receipts: { id: number; gross: number; paid: number; open: number }[];
  payments: FinancePayment[];
  loans: FinanceAccount[];
  equity: FinanceAccount[];
};
export const accountAvailable = (source: string, account?: FinanceAccount) =>
  Number(source === 'loan' ? account?.balance?.unallocated_drawn : account?.balance?.available) ||
  0;

export function paymentSummary(state: FinanceState, receiptId: number) {
  const receipt = state.receipts.find((r) => r.id === receiptId);
  const rows = state.payments.filter((p) => p.receipt_id === receiptId);
  const recorded = rows.reduce((sum, p) => sum + Number(p.amount), 0);
  const legacy = receipt ? Math.max(0, Number(receipt.paid) - recorded) : 0;
  const unassigned =
    legacy +
    rows.filter((p) => p.source === 'unassigned').reduce((sum, p) => sum + Number(p.amount), 0);
  return { receipt, rows, legacy: legacy > 0.005 ? legacy : 0, unassigned };
}

/** Most that one payment (or one assignment of an existing payment) may book. */
export function paymentMaximum(
  state: FinanceState,
  receiptId: number,
  source: string,
  account: FinanceAccount | undefined,
  assigning: number | 'legacy' | null,
) {
  const summary = paymentSummary(state, receiptId);
  const limit =
    assigning === 'legacy'
      ? summary.legacy
      : assigning
        ? Number(state.payments.find((p) => p.id === assigning)?.amount || 0)
        : Number(summary.receipt?.open || 0);
  return source === 'unassigned' ? limit : Math.min(limit, accountAvailable(source, account));
}
