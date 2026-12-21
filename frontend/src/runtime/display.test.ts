import { beforeAll, describe, expect, it, vi } from 'vitest';

type Display = typeof import('./display');
let display: Display;
beforeAll(async () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
  vi.stubGlobal('window', { dispatchEvent() {} });
  vi.stubGlobal('document', { body: null, documentElement: { dataset: {} } });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  display = await import('./display');
});
const textNode = (data: string, closest: (selector: string) => unknown = () => null) =>
  ({ data, parentElement: { closest } }) as unknown as Text;

describe('display preferences keep canonical project values', () => {
  it('keeps implicit native option values intact when unit labels change', () => {
    const node = textNode('m²', (selector) => (selector === 'option' ? option : null));
    const option = {
      label: 'm²',
      hasAttribute: () => false,
      get value() {
        return node.data;
      },
    };
    display.setSettings({ unitDisplay: 'long' });
    display.presentText(node);
    expect(option.label).toBe('Quadratmeter');
    expect(option.value).toBe('m²');
    expect(node.data).toBe('m²');
    display.setSettings({ unitDisplay: 'short' });
    display.presentText(node);
    expect(option.label).toBe('m²');
    expect(option.value).toBe('m²');
  });
  it('preserves date-like identifiers and filenames in displayed records', () => {
    const nodes = ['RE-2026-12-31', '2026-12-31.pdf', 'file_2026-12-31', '2026-12-31/01'].map(
      (data) => textNode(data),
    );
    display.setSettings({ dateFormat: 'slash' });
    nodes.forEach(display.presentText);
    expect(nodes.map((node) => node.data)).toEqual([
      'RE-2026-12-31',
      '2026-12-31.pdf',
      'file_2026-12-31',
      '2026-12-31/01',
    ]);
    const shown = textNode('Fällig am 2026-12-31');
    display.presentText(shown);
    expect(shown.data).toBe('Fällig am 31/12/2026');
    display.setSettings({ dateFormat: 'de' });
  });
  it('changes date and currency presentation without modifying source values', () => {
    const source = { amount: 1234.56, date: '2026-12-31', unit: 'm²' },
      before = JSON.stringify(source);
    expect(display.formatDate(source.date)).toBe('31.12.2026');
    display.setSettings({ dateFormat: 'iso', currencyDisplay: 'code', unitDisplay: 'long' });
    expect(display.formatDate(source.date)).toBe('2026-12-31');
    expect(display.formatMoney(source.amount)).toContain('EUR');
    expect(display.formatUnit(source.unit)).toBe('Quadratmeter');
    display.setSettings({ dateFormat: 'slash' });
    expect(display.formatDate(source.date)).toBe('31/12/2026');
    expect(JSON.stringify(source)).toBe(before);
  });
  it('orders favorites alphabetically without changing IDs, names or input order', () => {
    const rows = [
        { id: 3, name: 'Alpha', favorite: false },
        { id: 2, name: 'Zulu', favorite: true },
        { id: 1, name: 'Beta', favorite: true },
      ],
      before = JSON.stringify(rows);
    const choices = display.companyOptions(rows);
    expect(choices.map((x) => x.value)).toEqual(['1', '2', '3']);
    expect(choices.map((x) => x.label)).toEqual(['★ Beta', '★ Zulu', 'Alpha']);
    expect(JSON.stringify(rows)).toBe(before);
  });
  it('rejects unsupported preference values and keeps German as the only language', () => {
    display.setSettings({
      language: 'xx',
      dateFormat: 'unknown',
      currencyDisplay: 'XXX',
      unitDisplay: 'bad',
    } as never);
    expect(display.getSettings()).toEqual({
      language: 'de',
      dateFormat: 'de',
      currencyDisplay: 'symbol',
      unitDisplay: 'short',
      density: 'compact',
    });
  });
});
