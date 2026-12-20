import { describe, expect, it } from 'vitest';
import {
  amountHint,
  compareOffers,
  diyPreview,
  emptyPosition,
  fieldsPayload,
  isoDate,
  lineAmount,
  offerTaxRate,
  positionMatches,
  positionOverview,
  positionsPayload,
  positionsValid,
  positionTotals,
  readMoney,
  recalculate,
  reconcile,
  summarize,
  type Offer,
  type OfferPosition,
} from './offer-model';

const offer = (values: Partial<Offer>) =>
  ({ status: 'Angebot', vendor: '', number: null, ...values }) as Offer;
const position = (values: Partial<OfferPosition>): OfferPosition => ({
  ...emptyPosition('1'),
  description: 'Leistung',
  ...values,
});

describe('offer amounts', () => {
  it('recalculates gross, net and VAT in cents like the classic editor', () => {
    const base = { gross: '', net: '', vat: '', amount_tax_rate: '19' as const };
    expect(recalculate({ ...base, gross: '1.190' }, 'gross')).toMatchObject({
      net: 1000,
      vat: 190,
    });
    expect(recalculate({ ...base, net: 1000, amount_tax_rate: '7' }, 'net')).toMatchObject({
      gross: 1070,
      vat: 70,
    });
    expect(recalculate({ ...base, net: 1000, amount_tax_rate: '0' }, 'net')).toMatchObject({
      gross: 1000,
      vat: 0,
    });
    expect(recalculate({ ...base, net: '0,03' }, 'net')).toMatchObject({ gross: 0.04, vat: 0.01 });
    expect(
      recalculate({ gross: '', net: 5, vat: 1, amount_tax_rate: '19' }, 'gross'),
    ).toMatchObject({ net: '', vat: '' });
    expect(recalculate({ ...base, vat: 3 }, 'vat').amount_tax_rate).toBe('manual');
  });

  it('keeps manual amounts in the review and derives them on the offer page', () => {
    const manual = { gross: 1234, net: 1, vat: 34, amount_tax_rate: 'manual' as const };
    expect(recalculate(manual, 'gross')).toEqual(manual);
    expect(recalculate(manual, 'gross', true).net).toBe(1200);
    expect(recalculate({ ...manual, net: 1000 }, 'net', true).gross).toBe(1034);
    expect(recalculate({ ...manual, net: 1000, vat: 50 }, 'vat', true)).toMatchObject({
      net: 1000,
      gross: 1050,
      amount_tax_rate: 'manual',
    });
  });

  it('infers the tax rate from stored totals', () => {
    expect(offerTaxRate({ net: 1000, gross: 1190, vat: 190, tax_rate: null })).toBe('19');
    expect(offerTaxRate({ net: 1000, gross: 1070, vat: 70, tax_rate: null })).toBe('7');
    expect(offerTaxRate({ net: 1000, gross: 1050, vat: 50, tax_rate: null })).toBe('manual');
    expect(offerTaxRate({ net: 1000, gross: 1000, vat: 0, tax_rate: null })).toBe('0');
    expect(offerTaxRate({ net: 0.01, gross: 0.01, vat: 0, tax_rate: 0 })).toBe('0');
    expect(offerTaxRate({ net: null, gross: 100, vat: 10, tax_rate: null })).toBe('manual');
    expect(offerTaxRate({ net: null, gross: null, vat: null, tax_rate: null })).toBe('19');
  });

  it('reads German amounts and dates strictly', () => {
    expect(readMoney('1.234,56')).toBe(1234.56);
    expect(readMoney('1.500')).toBe(1500);
    expect(readMoney('1.5')).toBe(1.5);
    expect(readMoney('')).toBeNull();
    expect(readMoney('-3')).toBeNaN();
    expect(isoDate('3.4.2026')).toBe('2026-04-03');
    expect(isoDate('2026-02-30')).toBeNull();
    expect(isoDate('')).toBe('');
    expect(() => fieldsPayload({ issued: 'bald' })).toThrow('das Angebot');
    expect(fieldsPayload({ gross: '1.190,00', issued: '01.02.2026', notes: 'x' })).toEqual({
      gross: '1190',
      issued: '2026-02-01',
      notes: 'x',
    });
  });
});

describe('offer positions', () => {
  it('totals included positions and validates rows', () => {
    const rows = [
      position({ net_amount: '100' }),
      position({ net_amount: 50.5 }),
      position({ optional: true, optional_amount: 20 }),
    ];
    expect(positionTotals(rows, '19', '')).toEqual({ net: 150.5, vat: 28.6, gross: 179.1 });
    expect(positionTotals(rows, 'manual', '10')).toEqual({ net: 150.5, vat: 10, gross: 160.5 });
    expect(positionsValid(rows, '19', '').valid).toBe(true);
    const broken = positionsValid([position({ description: ' ', net_amount: '' })], '19', '');
    expect(broken.valid).toBe(false);
    expect(broken.problems[0].messages).toEqual([
      'Leistungsbeschreibung fehlt.',
      'Nettobetrag fehlt oder ist ungültig.',
    ]);
    expect(positionsValid([position({ optional: true })], '19', '').message).toContain(
      'nicht optionale',
    );
    expect(
      positionsValid([position({ net_amount: 1, quantity: '1,1234567' })], '19', '').problems[0]
        .fields,
    ).toEqual(['quantity']);
    expect(lineAmount({ quantity: '2,5', unit_price: '10,01' })).toBe(25.03);
    expect(lineAmount({ quantity: '', unit_price: 3 })).toBeNull();
  });

  it('compares the position sum with the offer net and plans own work', () => {
    const rows = [position({ net_amount: 100, own_work: true }), position({ net_amount: 100 })];
    expect(reconcile(rows, { net: 200, gross: 238, vat: 38 })).toMatchObject({
      matching: true,
      warning: false,
    });
    expect(reconcile(rows, { net: 210, gross: '', vat: '' }).difference).toBe(-10);
    expect(reconcile(rows, { net: '', gross: '', vat: '' }).noTarget).toBe(true);
    expect(diyPreview({ net: 200, gross: 238 }, rows)).toMatchObject({
      selected_gross: 119,
      remaining_gross: 119,
    });
    expect(diyPreview({ net: 50, gross: 59.5 }, rows).reason).toContain('übersteigen');
    expect(positionOverview(rows, 238, 200)).toMatchObject({
      own: { amount: 100, count: 1 },
      remaining: 119,
    });
    expect(positionMatches(rows[0], 'external', '')).toBe(false);
    expect(positionMatches(rows[1], 'all', 'leist')).toBe(true);
  });

  it('sends amounts as plain decimals and keeps stored ids', () => {
    expect(
      positionsPayload([position({ id: 4, net_amount: '1.234,50', unit_price: '' })])[0],
    ).toMatchObject({
      id: 4,
      net_amount: '1234.5',
      unit_price: '',
    });
    expect(() => positionsPayload([position({ net_amount: 'abc' })])).toThrow();
  });

  it('describes a total that differs from its positions', () => {
    const o = offer({
      positions: [position({ net_amount: 60, quantity: 2 }), position({ net_amount: 40 })],
    });
    expect(amountHint(o, 100)).toMatchObject({ subtotal: 100, difference: null, warning: false });
    expect(amountHint(o, 110)).toMatchObject({ difference: 10, warning: true });
    expect(amountHint(offer({ positions: [position({ net_amount: 5 })] }), 9)).toBeNull();
  });
});

describe('offer lists', () => {
  it('sums a selection in cents without double counting, like offer-selection.js', () => {
    const offers = [
      offer({ id: 1, status: 'Angenommen', gross: 999, agreed_gross: 119.1 }),
      offer({ id: 2, gross: 200.2 }),
      offer({ id: 3, status: 'Beauftragt', gross: 10.3 }),
      offer({ id: 4, status: 'Abgelehnt', gross: 25.4 }),
      offer({ id: 5, status: 'Entwurf', gross: 1000 }),
      offer({ id: 6, gross: null }),
    ];
    expect(summarize(offers, [1, 2, 2, 5, 987])).toEqual({
      count: 2,
      selected: 319.3,
      accepted: 129.4,
      projected: 329.6,
      missingSelected: 0,
      missingProjected: 0,
    });
    expect(summarize(offers, [4]).projected).toBe(154.8);
    expect(summarize(offers, [6]).missingProjected).toBe(1);
  });

  it('sorts by category, status and amount by default', () => {
    const rows = [
      offer({ id: 1, category: 'B', gross: 5 }),
      offer({ id: 2, category: 'A', status: 'Angenommen', gross: 1 }),
      offer({ id: 3, category: 'A', gross: 9 }),
      offer({ id: 4, category: 'A', gross: null }),
    ];
    expect([...rows].sort(compareOffers('default')).map((o) => o.id)).toEqual([3, 4, 2, 1]);
    expect([...rows].sort(compareOffers('amount-desc')).map((o) => o.id)).toEqual([3, 1, 2, 4]);
  });
});
