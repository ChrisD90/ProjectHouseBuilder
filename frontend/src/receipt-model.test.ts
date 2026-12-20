import { describe, expect, it } from 'vitest';
import {
  adjust,
  bookingProblem,
  chooseCompany,
  detectTaxRate,
  grossToTaxParts,
  layout,
  payload,
  paymentMaximum,
  paymentState,
  paymentSummary,
  toValues,
  type EditorContext,
  type FinanceState,
  type Receipt,
} from './receipt-model';

const context: EditorContext = {
  items: [
    { id: 7, title: 'Elektro', offer_id: 3, selected: true, category: 'Elektro' },
    { id: 8, title: 'Alternative', offer_id: 4, selected: true, category: 'Sanitär' },
  ],
  contractors: [
    { id: 1, name: 'Elektro Muster', trade: 'Elektro' },
    { id: 2, name: 'Baumarkt', trade: '' },
  ],
  offers: [
    {
      id: 3,
      vendor: 'Muster',
      number: 'A-1',
      status: 'Angenommen',
      contractor_id: 1,
      gross: 900,
      agreed_gross: 880,
    },
    {
      id: 4,
      vendor: 'Offen',
      number: 'A-2',
      status: 'Offen',
      contractor_id: null,
      gross: 100,
      agreed_gross: null,
    },
  ],
  budget_lines: [],
};
const receipt = (fields: Partial<Receipt> = {}): Receipt => ({
  id: 5,
  status: 'Entwurf',
  kind: 'Rechnung',
  filename: 'rechnung.pdf',
  created_at: '2026-11-01T10:00:00',
  supplier: '',
  invoice_number: '',
  document_date: '',
  due_date: '',
  category: 'Elektro',
  trade: '',
  billing_type: 'Normal',
  assignment_type: '',
  cost_item_id: null,
  contractor_id: null,
  budget_line_id: null,
  gross_amount: null,
  net_amount: null,
  vat_amount: null,
  labor_amount: null,
  labor_source: '',
  advance_deduction: 0,
  paid_amount: 0,
  counted_amount: 0,
  notes: '',
  ...fields,
});

describe('receipt tax', () => {
  it('splits gross amounts in whole cents and detects the stored rate', () => {
    expect(grossToTaxParts(119, '19')).toEqual({ net: 100, vat: 19 });
    expect(grossToTaxParts('10.70', '7')).toEqual({ net: 10, vat: 0.7 });
    expect(grossToTaxParts(50, 'manual')).toBeNull();
    expect(grossToTaxParts('', '19')).toBeNull();
    expect(detectTaxRate({ gross_amount: 107, net_amount: 100, vat_amount: 7 })).toBe('7');
    expect(detectTaxRate({ gross_amount: 100, net_amount: 100, vat_amount: 0 })).toBe('0');
    expect(detectTaxRate({ gross_amount: 100, net_amount: 90, vat_amount: 5 })).toBe('manual');
    expect(detectTaxRate({ gross_amount: 100, net_amount: null, vat_amount: null })).toBe('19');
  });
});

describe('receipt form rules', () => {
  const original = receipt();
  const start = toValues(original);
  it('recalculates net and VAT only for a fixed rate', () => {
    const changed = adjust(context, original, start, { ...start, gross_amount: 238 });
    expect([changed.net_amount, changed.vat_amount]).toEqual([200, 38]);
    const manual = { ...start, tax_rate: 'manual', net_amount: 1, vat_amount: 2 };
    expect(adjust(context, original, manual, { ...manual, gross_amount: 238 }).net_amount).toBe(1);
  });
  it('takes company, trade and category from an accepted offer and clears other links', () => {
    const betrieb = chooseCompany(context, start, '1');
    expect([
      betrieb.assignment_type,
      betrieb.contractor_id,
      betrieb.supplier,
      betrieb.trade,
    ]).toEqual(['Betrieb', '1', 'Elektro Muster', 'Elektro']);
    const offer = adjust(context, original, betrieb, { ...betrieb, assignment_type: 'Angebot' });
    expect(offer.contractor_id).toBe('');
    const linked = adjust(context, original, offer, { ...offer, cost_item_id: '7' });
    expect([linked.supplier, linked.category, linked.trade, linked.budget_line_id]).toEqual([
      'Elektro Muster',
      'Elektro',
      'Elektro',
      '',
    ]);
    const back = adjust(context, original, linked, { ...linked, assignment_type: 'Betrieb' });
    expect([back.cost_item_id, back.advance_deduction]).toEqual(['', 0]);
  });
  it('typing another supplier name detaches the selected company', () => {
    const betrieb = chooseCompany(context, start, '1');
    const typed = adjust(context, original, betrieb, { ...betrieb, supplier: 'Andere GmbH' });
    expect([typed.contractor_id, typed.assignment_type]).toEqual(['', '']);
  });
  it('switching to a till receipt drops invoice-only fields and defaults to own work', () => {
    const invoice = {
      ...start,
      billing_type: 'Schlussrechnung',
      advance_deduction: 50,
      due_date: '2026-12-01',
    };
    const till = adjust(context, original, invoice, { ...invoice, kind: 'Kassenzettel' });
    expect([
      till.billing_type,
      till.advance_deduction,
      till.due_date,
      till.assignment_type,
    ]).toEqual(['Normal', 0, '', 'Eigenleistung']);
    expect(layout(till, original)).toMatchObject({
      till: true,
      supplier: true,
      company: true,
      offer: false,
    });
    const own = chooseCompany(context, till, '2');
    expect([own.contractor_id, own.supplier, own.assignment_type]).toEqual([
      '',
      'Baumarkt',
      'Eigenleistung',
    ]);
    const invoiceAgain = adjust(context, original, till, { ...till, kind: 'Rechnung' });
    expect(invoiceAgain.assignment_type).toBe('');
  });
  it('requires a complete attribution before booking', () => {
    expect(bookingProblem({ ...start, document_date: '2026-11-01', gross_amount: 10 })).toMatch(
      /Angebot oder einen Betrieb/,
    );
    expect(
      bookingProblem({
        ...start,
        assignment_type: 'Betrieb',
        document_date: '2026-11-01',
        gross_amount: 10,
      }),
    ).toMatch(/Betrieb auswählen/);
    const ready = {
      ...chooseCompany(context, start, '1'),
      document_date: '2026-11-01',
      gross_amount: 10,
    };
    expect(bookingProblem(ready)).toBeNull();
    expect(bookingProblem({ ...ready, gross_amount: '' })).toMatch(/Bruttobetrag/);
  });
  it('sends only the fields of the chosen assignment and the till payment source', () => {
    const linked = {
      ...start,
      assignment_type: 'Angebot',
      cost_item_id: '7',
      contractor_id: '1',
      budget_line_id: '9',
    };
    const body = payload(context, linked, true);
    expect([body.cost_item_id, body.contractor_id, body.self_work_id, body.reviewed]).toEqual([
      '7',
      null,
      null,
      true,
    ]);
    expect('budget_line_id' in body).toBe(false);
    expect(body.advance_deduction).toBe('0');
    const till = {
      ...start,
      kind: 'Kassenzettel',
      assignment_type: 'Eigenleistung',
      self_work_id: '4',
    };
    expect(payload(context, till, true, 'equity:3').till_financing).toEqual({
      source: 'equity',
      equity_id: 3,
    });
    expect(payload(context, till, true, 'unassigned').till_financing).toEqual({
      source: 'unassigned',
    });
    expect(payload(context, till, false, 'equity:3').till_financing).toBeUndefined();
    expect(payload(context, till).self_work_id).toBe('4');
  });
});

describe('receipt payments', () => {
  const state: FinanceState = {
    receipts: [{ id: 5, gross: 200, paid: 150, open: 50 }],
    payments: [
      {
        id: 1,
        receipt_id: 5,
        source: 'unassigned',
        loan_id: null,
        equity_id: null,
        amount: 80,
        payment_date: '2026-11-01',
        notes: '',
      },
      {
        id: 2,
        receipt_id: 5,
        source: 'equity',
        loan_id: null,
        equity_id: 3,
        amount: 40,
        payment_date: '2026-11-02',
        notes: '',
      },
    ],
    loans: [{ id: 4, name: 'KfW', balance: { unallocated_drawn: 30 } }],
    equity: [{ id: 3, name: 'Konto', balance: { available: 500 } }],
  };
  it('keeps unrecorded legacy payments visible as unassigned', () => {
    const summary = paymentSummary(state, 5);
    expect(summary.legacy).toBe(30);
    expect(summary.unassigned).toBe(110);
  });
  it('limits a payment by the open amount and the account and an assignment by its payment', () => {
    expect(paymentMaximum(state, 5, 'unassigned', undefined, null)).toBe(50);
    expect(paymentMaximum(state, 5, 'loan', state.loans[0], null)).toBe(30);
    expect(paymentMaximum(state, 5, 'equity', state.equity[0], 1)).toBe(80);
    expect(paymentMaximum(state, 5, 'equity', state.equity[0], 'legacy')).toBe(30);
  });
  it('labels the payment state', () => {
    expect(
      paymentState(receipt({ status: 'Gebucht', counted_amount: 100, paid_amount: 40 })).label,
    ).toBe('Teilbezahlt');
    expect(
      paymentState(receipt({ status: 'Gebucht', counted_amount: 100, paid_amount: 100 })).label,
    ).toBe('Bezahlt');
    expect(paymentState(receipt({ status: 'Storniert' })).label).toBe('Storniert');
  });
});
