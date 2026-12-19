import { describe, expect, it } from 'vitest';
import {
  creditActivity,
  expenseTotals,
  groupApplications,
  mergeLoanAnalysis,
  payoutProblem,
  payoutShares,
  pendingDrawdowns,
  unassignedReceipts,
  usageReceipts,
  type Finance,
} from './financing-model';

const history = {
  drawdowns: [
    {
      id: 1,
      loan_id: 1,
      event_id: 10,
      status: 'Ausgezahlt',
      requested_date: '2026-11-01',
      applications: [{ receipt_id: 1, amount: 40, payment_ids: [30] }],
    },
    { id: 2, loan_id: 1, event_id: null, status: 'Eingereicht', requested_date: '2026-11-02' },
    { id: 3, loan_id: 1, event_id: null, status: 'Entwurf' },
    { id: 4, loan_id: 1, event_id: null, status: 'Abgelehnt' },
    { id: 5, loan_id: 2, event_id: 12, status: 'Bestätigt' },
    {
      id: 6,
      loan_id: 1,
      event_id: null,
      status: 'Zurückgenommen',
      applications: [{ payment_ids: [99] }],
    },
  ],
  events: [
    { id: 10, loan_id: 1, kind: 'loan_drawdown' },
    { id: 11, loan_id: 1, kind: 'loan_drawdown', event_date: '2026-11-03' },
    { id: 12, loan_id: 2, kind: 'loan_drawdown' },
    { id: 13, loan_id: 1, kind: 'loan_interest' },
  ],
  usages: [
    { id: 1, loan_id: 1, status: 'Aktiv', payment_ids: [31] },
    { id: 2, loan_id: 1, status: 'Zurückgenommen', payment_ids: [32] },
  ],
  payments: [
    { id: 30, loan_id: 1, source: 'loan' },
    { id: 31, loan_id: 1, source: 'loan' },
    { id: 32, loan_id: 1, source: 'loan' },
    { id: 33, loan_id: null, source: 'equity' },
  ],
} as any;

describe('credit activity', () => {
  it('counts each drawdown and manual payout once and never mutates input', () => {
    const before = JSON.stringify(history),
      result = creditActivity(history);
    expect(result.counts.get(1)).toBe(3);
    expect(result.counts.get(2)).toBe(1);
    expect(result.rows.filter((row) => row.type === 'payout')).toHaveLength(1);
    expect(result.rows.filter((row) => row.type === 'payment').map((row) => row.data.id)).toEqual([
      32,
    ]);
    expect(result.rows.find((row) => row.key === 'drawdown:1')!.applications).toHaveLength(1);
    expect(result.rows.find((row) => row.key === 'drawdown:6')!.applications).toHaveLength(0);
    expect(result.rows.filter((row) => row.type === 'usage')).toHaveLength(2);
    expect(JSON.stringify(history)).toBe(before);
    expect(creditActivity({} as any).rows).toHaveLength(0);
  });
  it('keeps several partial payouts as one drawdown', () => {
    const partial = creditActivity({
      drawdowns: [
        {
          id: 7,
          loan_id: 1,
          status: 'Teilweise ausgezahlt',
          event_id: 20,
          payouts: [{ event_id: 20 }, { event_id: 21 }],
          applications: [{ payment_ids: [30] }],
        },
      ],
      events: [
        { id: 20, loan_id: 1, kind: 'loan_drawdown' },
        { id: 21, loan_id: 1, kind: 'loan_drawdown' },
      ],
      payments: [{ id: 30, loan_id: 1, source: 'loan' }],
      usages: [],
    } as any);
    expect(partial.counts.get(1)).toBe(1);
    expect(partial.rows).toHaveLength(1);
  });
  it('groups applications per receipt and kind in cents', () => {
    const rows = groupApplications([
      { receipt_id: 1, receipt_name: 'A', kind: 'receipt_payment', amount: 0.1 },
      { receipt_id: 1, receipt_name: 'A', kind: 'receipt_payment', amount: 0.2 },
      { receipt_id: 1, receipt_name: 'A', kind: 'reimbursement', amount: 5 },
    ]);
    expect(rows.map((r) => r.amount)).toEqual([0.3, 5]);
  });
});

const finance = {
  loans: [{ id: 1, name: 'K', principal: 1000, balance: { drawn: 300 } }],
  equity: [
    { id: 2, name: 'E', opening_balance: 500, reserve: 0, balance: { paid_for_project: 120.5 } },
  ],
  events: [],
  usages: [],
  drawdowns: [],
  payments: [
    { id: 1, receipt_id: 10, source: 'equity', equity_id: 2, amount: 30, receipt_name: '' },
    { id: 2, receipt_id: 10, source: 'unassigned', amount: 20, receipt_name: '' },
    { id: 3, receipt_id: 11, source: 'loan', loan_id: 1, amount: 40, receipt_name: '' },
  ],
  receipts: [
    { id: 10, name: 'A', gross: 100, paid: 50, open: 50, unassigned: 0 },
    { id: 11, name: 'B', gross: 40, paid: 40, open: 0, unassigned: 0 },
    { id: 12, name: 'C', gross: 60, paid: 60, open: 0, unassigned: 60 },
  ],
  summary: { warnings: [] },
} as unknown as Finance;

describe('financing projections', () => {
  it('finds paid amounts without loan or equity source', () => {
    expect([...unassignedReceipts(finance)]).toEqual([
      [10, 20],
      [12, 60],
    ]);
  });
  it('sums card values and reports missing ones as unavailable', () => {
    expect(expenseTotals(finance)).toEqual({ equity: 120.5, total: 420.5 });
    expect(
      expenseTotals({ ...finance, loans: [{ balance: {} }] as any, summary: { warnings: [] } }),
    ).toEqual({
      equity: 120.5,
      total: null,
    });
  });
  it('lists pay and reimbursement candidates', () => {
    expect(usageReceipts(finance, 'pay').map((r) => [r.receipt.id, r.amount])).toEqual([[10, 50]]);
    expect(usageReceipts(finance, 'reimburse').map((r) => [r.receipt.id, r.amount])).toEqual([
      [10, 30],
      [12, 60],
    ]);
  });
  it('sums only open drawdowns', () => {
    expect(
      pendingDrawdowns([
        { id: 1, loan_id: 1, status: 'Eingereicht', requested_amount: 100, requested_date: '' },
        {
          id: 2,
          loan_id: 1,
          status: 'Teilweise ausgezahlt',
          requested_amount: 100,
          remaining_amount: 25.5,
          requested_date: '',
        },
        { id: 3, loan_id: 1, status: 'Ausgezahlt', requested_amount: 100, requested_date: '' },
      ]),
    ).toEqual({ count: 2, amount: 125.5 });
  });
});

describe('payout confirmation', () => {
  const positions = [
    { receipt_id: 1, amount: 60 },
    { receipt_id: 2, amount: 0 },
    { receipt_id: 3, amount: 40 },
  ];
  it('fills shares in order and checks the exact sum', () => {
    const shares = payoutShares(positions, 70);
    expect(shares).toEqual([
      { receipt_id: 1, open: 60, amount: 60 },
      { receipt_id: 3, open: 40, amount: 10 },
    ]);
    expect(payoutProblem(70, 100, shares)).toBeNull();
    expect(payoutProblem(0, 100, shares)).toMatch(/positiven/);
    expect(payoutProblem(101, 100, shares)).toMatch(/übersteigt/);
    expect(
      payoutProblem(70, 100, [
        { open: 60, amount: 61 },
        { open: 40, amount: 9 },
      ]),
    ).toMatch(/Ungültiger/);
    expect(payoutProblem(70, 100, [{ open: 60, amount: 60 }])).toMatch(/genau/);
  });
});

describe('loan analysis merge', () => {
  const values = { name: 'Kredit', bank: '', principal: 0, interest_rate: 3 };
  it('fills empty fields and keeps filled ones unless overwrite is chosen', () => {
    const fields = {
      name: 'KI',
      bank: 'Bank',
      principal: 5000,
      interest_rate: 4,
      unknown: 'x',
      reference: null,
    };
    expect(mergeLoanAnalysis(values, fields, false, false)).toEqual({
      values: { name: 'Kredit', bank: 'Bank', principal: 5000, interest_rate: 3 },
      applied: 2,
      skipped: 2,
    });
    expect(mergeLoanAnalysis(values, fields, true, false).values.principal).toBe(0);
    expect(mergeLoanAnalysis(values, fields, true, true).applied).toBe(4);
  });
});
