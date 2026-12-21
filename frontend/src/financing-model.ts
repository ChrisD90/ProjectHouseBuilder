// Pure projections over the financing API. No writes, no inferred fund allocation.
import { fitWidth } from './runtime/pdf-preview';
import { projectID } from './project-context';

export type Balance = Record<string, number>;
export type LoanDocument = {
  id: number;
  filename: string;
  document_type: string;
  notes?: string;
  uploaded_at?: string;
};
export type Loan = {
  id: number;
  name: string;
  bank?: string;
  reference?: string;
  principal: number;
  balance: Balance;
  documents?: LoanDocument[];
  drawdown_profile?: Record<string, string>;
  [field: string]: unknown;
};
export type Equity = {
  id: number;
  name: string;
  opening_balance: number;
  reserve: number;
  notes?: string;
  balance: Balance;
};
export type FileRef = { filename: string; download_url: string };
export type FinanceEvent = {
  id: number;
  kind: string;
  loan_id?: number | null;
  equity_id?: number | null;
  amount: number;
  event_date: string;
  notes?: string;
  document?: FileRef | null;
};
export type Payment = {
  id: number;
  receipt_id: number;
  receipt_name: string;
  source: string;
  loan_id?: number | null;
  equity_id?: number | null;
  amount: number;
  payment_date?: string;
  notes?: string;
};
export type Usage = {
  id: number;
  loan_id: number;
  receipt_id?: number | null;
  receipt_name?: string;
  payment_ids?: number[];
  kind: string;
  amount: number;
  usage_date?: string;
  purpose?: string;
  notes?: string;
  status: string;
  document?: FileRef | null;
};
export type FinanceReceipt = {
  id: number;
  name: string;
  invoice_number?: string;
  gross: number;
  paid: number;
  open: number;
  unassigned: number;
};
export type Application = {
  receipt_id: number;
  receipt_name: string;
  invoice_number?: string;
  kind: string;
  amount: number;
  payment_ids?: number[];
};
export type Position = {
  receipt_id: number;
  amount: number;
  supplier?: string;
  invoice_number?: string;
  document_date?: string;
  filename?: string;
};
export type Drawdown = {
  id: number;
  loan_id: number;
  status: string;
  requested_amount: number;
  requested_date: string;
  paid_amount?: number;
  remaining_amount?: number;
  remaining_positions?: Position[];
  positions?: Position[];
  payout_type?: string;
  receipt_count?: number;
  rejection_reason?: string;
  event_id?: number | null;
  payouts?: { event_id?: number | null }[];
  applications?: Application[];
  download_url?: string | null;
  preview_url?: string | null;
  created_at?: string;
  updated_at?: string;
  submitted_at?: string;
  confirmed_at?: string;
  rejected_at?: string;
  data?: { warnings?: string[] };
  [field: string]: unknown;
};
export type Finance = {
  loans: Loan[];
  equity: Equity[];
  events: FinanceEvent[];
  payments: Payment[];
  usages: Usage[];
  receipts: FinanceReceipt[];
  summary: Record<string, any> & { warnings: string[] };
  drawdowns: Drawdown[];
};

const cents = (value: unknown) => Math.round(Number(value || 0) * 100);
const PAID_OUT = ['Ausgezahlt', 'Bestätigt', 'Teilweise ausgezahlt'];
const OPEN = ['Eingereicht', 'Teilweise ausgezahlt'];
export const ACTIVE_DRAWDOWN = ['Eingereicht', 'Teilweise ausgezahlt', 'Ausgezahlt', 'Bestätigt'];
export const UNASSIGNED_WARNING =
  'Es bestehen bezahlte Rechnungsbeträge ohne Finanzierungszuordnung.';

/** File link for a plain (non-fetch) request: project in the query, PDFs inline. */
export function fileLink(url: string, filename = '') {
  const pdf = /\.pdf$/i.test(filename);
  const link =
    url + (url.includes('?') ? '&' : '?') + 'project_id=' + projectID + (pdf ? '&inline=1' : '');
  return pdf ? fitWidth(link) : link;
}

export type HistoryRow = {
  key: string;
  type: 'drawdown' | 'payout' | 'usage' | 'payment';
  loan_id: number;
  date?: string;
  data: any;
  applications?: Application[];
};
/** One row per bank drawdown, manual payout, usage and otherwise unclaimed loan payment. */
export function creditActivity(
  finance: Pick<Finance, 'drawdowns' | 'events' | 'usages' | 'payments'>,
) {
  const drawdowns = finance.drawdowns || [];
  const linkedEvents = new Set(
    drawdowns
      .flatMap((d) => [d.event_id, ...(d.payouts || []).map((part) => part.event_id)])
      .filter((id) => id != null),
  );
  const claimed = new Set<number>();
  const counts = new Map<number, number>();
  const rows: HistoryRow[] = drawdowns.map((d) => {
    const applications = PAID_OUT.includes(d.status) ? d.applications || [] : [];
    for (const application of applications)
      for (const id of application.payment_ids || []) claimed.add(id);
    if (ACTIVE_DRAWDOWN.includes(d.status)) counts.set(d.loan_id, (counts.get(d.loan_id) || 0) + 1);
    return {
      key: 'drawdown:' + d.id,
      type: 'drawdown',
      loan_id: d.loan_id,
      date: d.requested_date,
      data: d,
      applications,
    };
  });
  for (const e of finance.events || [])
    if (e.kind === 'loan_drawdown' && !linkedEvents.has(e.id)) {
      counts.set(e.loan_id!, (counts.get(e.loan_id!) || 0) + 1);
      rows.push({
        key: 'event:' + e.id,
        type: 'payout',
        loan_id: e.loan_id!,
        date: e.event_date,
        data: e,
      });
    }
  for (const usage of finance.usages || []) {
    if (usage.status === 'Aktiv') for (const id of usage.payment_ids || []) claimed.add(id);
    rows.push({
      key: 'usage:' + usage.id,
      type: 'usage',
      loan_id: usage.loan_id,
      date: usage.usage_date,
      data: usage,
    });
  }
  for (const payment of finance.payments || [])
    if (payment.source === 'loan' && !claimed.has(payment.id))
      rows.push({
        key: 'payment:' + payment.id,
        type: 'payment',
        loan_id: payment.loan_id!,
        date: payment.payment_date,
        data: payment,
      });
  rows.sort(
    (a, b) =>
      String(b.date || '').localeCompare(String(a.date || '')) ||
      b.data.id - a.data.id ||
      a.key.localeCompare(b.key),
  );
  return { rows, counts };
}

/** Applications summed per receipt and kind, as listed under a drawdown. */
export function groupApplications(applications: Application[]) {
  const grouped = new Map<string, Application>();
  for (const a of applications) {
    const key = a.receipt_id + ':' + a.kind,
      previous = grouped.get(key);
    if (previous) previous.amount = (cents(previous.amount) + cents(a.amount)) / 100;
    else grouped.set(key, { ...a, amount: Number(a.amount) });
  }
  return [...grouped.values()];
}

/** Receipt amounts paid from one loan or equity account. */
export function fundedReceipts(finance: Finance, source: 'loan' | 'equity', id: number) {
  const ids = new Set(finance.receipts.map((r) => r.id)),
    amounts = new Map<number, number>();
  for (const p of finance.payments) {
    const account = source === 'loan' ? p.loan_id : p.equity_id;
    if (
      p.source !== source ||
      Number(account) !== id ||
      !ids.has(p.receipt_id) ||
      Number(p.amount) <= 0
    )
      continue;
    amounts.set(p.receipt_id, (cents(amounts.get(p.receipt_id)) + cents(p.amount)) / 100);
  }
  return amounts;
}

/** Paid receipt amounts that no loan or equity account covers yet. */
export function unassignedReceipts(finance: Pick<Finance, 'payments' | 'receipts'>) {
  const funded = new Map<number, number>();
  for (const p of finance.payments || [])
    if (p.source === 'loan' || p.source === 'equity')
      funded.set(p.receipt_id, (funded.get(p.receipt_id) || 0) + cents(p.amount));
  return new Map(
    (finance.receipts || [])
      .map(
        (r) =>
          [r.id, Math.max(0, cents(r.paid) - (funded.get(r.id) || 0)) / 100] as [number, number],
      )
      .filter(([, amount]) => amount > 0.004),
  );
}

/** Tile values: equity-paid invoices and total spending; null when the API lacks a value. */
export function expenseTotals(finance: Pick<Finance, 'equity' | 'loans' | 'summary'>) {
  const valid = (value: unknown) => {
    if (
      !['number', 'string'].includes(typeof value) ||
      (typeof value === 'string' && !value.trim())
    )
      return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 && Number.isSafeInteger(Math.round(n * 100))
      ? Math.round(n * 100)
      : null;
  };
  const sum = (rows: { balance?: Balance }[] | undefined, field: string, fallbacks: unknown[]) => {
    if (Array.isArray(rows)) {
      const amounts = rows.map((row) => valid(row.balance?.[field]));
      if (amounts.every((value) => value !== null))
        return amounts.reduce((a, b) => a! + b!, 0) as number;
    }
    for (const value of fallbacks) {
      const amount = valid(value);
      if (amount !== null) return amount;
    }
    return null;
  };
  const s = finance.summary || {};
  const equity = sum(finance.equity, 'paid_for_project', [s.paid_equity, s.equity_receipt_spent]);
  const credit = sum(finance.loans, 'drawn', [s.loan_drawn]);
  return {
    equity: equity === null ? null : equity / 100,
    total: equity === null || credit === null ? null : (equity + credit) / 100,
  };
}

export const openDrawdownAmount = (d: Drawdown) => Number(d.remaining_amount ?? d.requested_amount);
/** Submitted drawdowns still waiting for (the rest of) their payout. */
export function pendingDrawdowns(drawdowns: Drawdown[], loanId?: number) {
  const rows = drawdowns.filter(
    (d) =>
      OPEN.includes(d.status) &&
      openDrawdownAmount(d) > 0.004 &&
      (loanId == null || d.loan_id === loanId),
  );
  return {
    count: rows.length,
    amount: rows.reduce((sum, d) => sum + cents(openDrawdownAmount(d)), 0) / 100,
  };
}

export type UsageAction = 'pay' | 'reimburse' | 'manual';
/** Receipts a loan can pay (open amount) or reimburse (equity-funded or unassigned). */
export function usageReceipts(finance: Finance, action: Exclude<UsageAction, 'manual'>) {
  return finance.receipts
    .map((receipt) => {
      const equity = finance.payments
        .filter((p) => p.receipt_id === receipt.id && p.source === 'equity')
        .reduce((sum, p) => sum + cents(p.amount), 0);
      const amount = action === 'pay' ? cents(receipt.open) : equity + cents(receipt.unassigned);
      return { receipt, amount: amount / 100 };
    })
    .filter((row) => row.amount > 0.004);
}

export function drawdownActions(d: Drawdown) {
  return {
    edit: d.status === 'Entwurf',
    confirm: OPEN.includes(d.status),
    reject: d.status === 'Eingereicht',
    undo: ['Entwurf', ...ACTIVE_DRAWDOWN].includes(d.status),
    booked: PAID_OUT.includes(d.status),
  };
}
export function drawdownMilestone(d: Drawdown) {
  const [label, value] = PAID_OUT.includes(d.status)
    ? ['ausgezahlt', d.confirmed_at]
    : d.status === 'Eingereicht'
      ? ['eingereicht', d.submitted_at]
      : d.status === 'Abgelehnt'
        ? ['abgelehnt', d.rejected_at]
        : [
            d.status === 'Zurückgenommen' ? 'zurückgenommen' : 'erstellt',
            d.updated_at || d.created_at,
          ];
  return value ? label + ' ' + String(value).slice(0, 10) : '';
}

/** Default receipt shares for a payout: the open amounts, filled up in order. */
export function payoutShares(positions: Position[], amount: number) {
  let left = cents(amount);
  return positions
    .filter((p) => Number(p.amount) > 0)
    .map((p) => {
      const value = Math.min(left, cents(p.amount));
      left -= value;
      return { receipt_id: p.receipt_id, open: Number(p.amount), amount: value / 100 };
    });
}
/** Error text, or null when the shares exactly add up to a positive payout. */
export function payoutProblem(
  amount: number,
  open: number,
  shares: { open: number; amount: number }[],
) {
  if (!Number.isFinite(amount) || amount <= 0) return 'Bitte einen positiven Betrag angeben.';
  if (cents(amount) > cents(open)) return 'Der Betrag übersteigt den offenen Abrufbetrag.';
  if (
    shares.some(
      (s) => !Number.isFinite(s.amount) || s.amount < 0 || cents(s.amount) > cents(s.open),
    )
  )
    return 'Ungültiger Rechnungsanteil.';
  if (shares.reduce((sum, s) => sum + cents(s.amount), 0) !== cents(amount))
    return 'Rechnungsanteile müssen genau dem ausgezahlten Betrag entsprechen.';
  return null;
}

/**
 * AI contract fields merged into the loan form: empty fields always, filled ones only with
 * `overwrite`. A new loan's zero amounts count as empty.
 */
export function mergeLoanAnalysis<V extends Record<string, unknown>>(
  values: V,
  fields: Record<string, unknown>,
  existing: boolean,
  overwrite: boolean,
) {
  const next: Record<string, unknown> = { ...values };
  let applied = 0,
    skipped = 0;
  for (const [key, value] of Object.entries(fields || {})) {
    if (!(key in values) || value === null || value === '') continue;
    const current = String(values[key] ?? '').trim();
    const empty = current === '' || (!existing && Number(current) === 0);
    if (!overwrite && !empty) {
      skipped++;
      continue;
    }
    next[key] = value;
    applied++;
  }
  return { values: next as V, applied, skipped };
}
