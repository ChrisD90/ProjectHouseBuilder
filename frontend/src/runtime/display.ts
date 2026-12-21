/**
 * Display preferences (date format, currency, units, density). Only what is shown
 * changes: stored values and submitted form values stay canonical.
 */
export type DisplaySettings = {
  language: 'de';
  density: 'compact' | 'comfortable';
  dateFormat: 'de' | 'iso' | 'slash';
  currencyDisplay: 'symbol' | 'code';
  unitDisplay: 'short' | 'long';
};
export type CompanyRow = { id?: unknown; name?: unknown; title?: unknown; favorite?: unknown };

const KEY = 'phb-display-settings-v1';
const DEFAULTS: DisplaySettings = {
  language: 'de',
  dateFormat: 'de',
  currencyDisplay: 'symbol',
  unitDisplay: 'short',
  density: 'compact',
};
/** Only supported values survive; German is the only language. */
export function normalizeSettings(value: Partial<Record<keyof DisplaySettings, unknown>> | null) {
  const format = value?.dateFormat;
  return {
    language: 'de',
    dateFormat: format === 'iso' || format === 'slash' ? format : 'de',
    currencyDisplay: value?.currencyDisplay === 'code' ? 'code' : 'symbol',
    unitDisplay: value?.unitDisplay === 'long' ? 'long' : 'short',
    density: value?.density === 'comfortable' ? 'comfortable' : 'compact',
  } satisfies DisplaySettings;
}
function stored(): DisplaySettings {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(KEY) || '{}'));
  } catch {
    return DEFAULTS;
  }
}
let settings: DisplaySettings = stored();

export const getSettings = (): DisplaySettings => ({ ...settings });
export const settingsSnapshot = () => JSON.stringify(settings);

const parseDate = (value: unknown) => {
  if (value instanceof Date) return value;
  const text = String(value || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(text + 'T12:00:00') : new Date(text);
};
export function formatDate(value: unknown, options?: Intl.DateTimeFormatOptions): string {
  if (!value) return '';
  const d = parseDate(value);
  if (!Number.isFinite(d.getTime())) return String(value);
  if (options && (options.month === 'long' || options.month === 'short' || options.weekday))
    return new Intl.DateTimeFormat('de-DE', options).format(d);
  const y = d.getFullYear(),
    m = String(d.getMonth() + 1).padStart(2, '0'),
    day = String(d.getDate()).padStart(2, '0');
  return settings.dateFormat === 'iso'
    ? `${y}-${m}-${day}`
    : settings.dateFormat === 'slash'
      ? `${day}/${m}/${y}`
      : `${day}.${m}.${y}`;
}
export function formatDateTime(value: unknown): string {
  const d = parseDate(value);
  return Number.isFinite(d.getTime())
    ? formatDate(d) +
        ' ' +
        new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' }).format(d)
    : String(value || '');
}
export const formatMoney = (value: unknown, currency = 'EUR') =>
  new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency,
    currencyDisplay: settings.currencyDisplay,
  }).format(Number(value) || 0);

const UNITS: Record<string, string> = {
  mm: 'Millimeter',
  cm: 'Zentimeter',
  m: 'Meter',
  km: 'Kilometer',
  'm²': 'Quadratmeter',
  'm³': 'Kubikmeter',
  'cm²': 'Quadratzentimeter',
  'mm²': 'Quadratmillimeter',
  'cm³': 'Kubikzentimeter',
  'mm³': 'Kubikmillimeter',
  m2: 'Quadratmeter',
  m3: 'Kubikmeter',
  kg: 'Kilogramm',
  g: 'Gramm',
  l: 'Liter',
  L: 'Liter',
  'Std.': 'Stunden',
  h: 'Stunden',
  'Stk.': 'Stück',
  Stk: 'Stück',
  lfm: 'laufende Meter',
};
export const formatUnit = (value: string) =>
  settings.unitDisplay === 'long' ? UNITS[value] || value : value;
const UNIT_PATTERN =
  /(?<![\p{L}_])(cm²|mm²|cm³|mm³|m²|m³|m2|m3|Stk\.|Stk|lfm|mm|cm|km|kg|Std\.|m|g|l|L|h)(?![\p{L}\p{N}_])/gu;
const label = (value: unknown) =>
  String(value ?? '')
    .replace(UNIT_PATTERN, (match) => formatUnit(match))
    .replace(/€|\bEUR\b/g, () => (settings.currencyDisplay === 'code' ? 'EUR' : '€'));
const DATE_PATTERN =
  /(?<![\p{L}\p{N}_/\-])(?:(\d{4})-(\d{2})-(\d{2})|(\d{2})[./](\d{2})[./](\d{4}))(?![\p{L}\p{N}_/\-]|\.[\p{L}\p{N}])/gu;
/** Free text with dates, units and currency in the chosen format. */
export function formatText(value: string) {
  return label(
    value.replace(DATE_PATTERN, (match, y, m, d, day, month, year) => {
      const iso = y ? `${y}-${m}-${d}` : `${year}-${month}-${day}`,
        parsed = parseDate(iso);
      return Number.isFinite(parsed.getTime()) &&
        parsed.getFullYear() === Number(y || year) &&
        parsed.getMonth() + 1 === Number(m || month) &&
        parsed.getDate() === Number(d || day)
        ? formatDate(iso)
        : match;
    }),
  );
}

/** Company choices: favorites first (★), then alphabetically; input order and IDs stay. */
export function companyOptions<T extends CompanyRow>(rows: T[], labelFor?: (row: T) => string) {
  const name = (row: T) => String(row.name || row.title);
  return [...rows]
    .sort(
      (a, b) =>
        Number(!!b.favorite) - Number(!!a.favorite) ||
        name(a).localeCompare(name(b), 'de', { sensitivity: 'base' }),
    )
    .map((row) => ({
      value: String(row.id),
      label: (row.favorite ? '★ ' : '') + (labelFor ? labelFor(row) : name(row)),
    }));
}

type TextRecord = { raw: string; last: string };
const originals = new WeakMap<Text, TextRecord>();
/**
 * Shows one text node in the chosen format and remembers its raw text. An option
 * without a value attribute submits its text, so only its display label changes.
 */
export function presentText(node: Text) {
  const parent = node.parentElement;
  if (
    parent?.closest('script,style,textarea,input,code,pre,[contenteditable="true"],[data-phb-raw]')
  )
    return;
  if (!node.data.trim()) return;
  const option = parent?.closest('option');
  if (option && !option.hasAttribute('value')) {
    const shown = formatText(node.data);
    if (option.label !== shown) option.label = shown;
    return;
  }
  let record = originals.get(node);
  if (!record || record.last !== node.data) record = { raw: node.data, last: node.data };
  const result = formatText(record.raw);
  if (result !== node.data) node.data = result;
  record.last = result;
  originals.set(node, record);
}

const dateStyles = new WeakMap<HTMLInputElement, Partial<CSSStyleDeclaration>>();
/** Native date inputs show their value in the chosen format while not focused. */
function decorateDate(input: HTMLInputElement) {
  let previous = dateStyles.get(input);
  if (!previous) {
    previous = {
      color: input.style.color,
      backgroundImage: input.style.backgroundImage,
      backgroundRepeat: input.style.backgroundRepeat,
      backgroundPosition: input.style.backgroundPosition,
    };
    dateStyles.set(input, previous);
  }
  Object.assign(input.style, previous);
  if (document.activeElement === input || !input.value) return;
  const tone = getComputedStyle(input).color;
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="190" height="24"><text x="0" y="17" font-family="Arial,sans-serif" font-size="14" fill="' +
    tone +
    '">' +
    formatDate(input.value) +
    '</text></svg>';
  input.style.color = 'transparent';
  input.style.backgroundImage = 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
  input.style.backgroundRepeat = 'no-repeat';
  input.style.backgroundPosition = '12px center';
}
const isDateInput = (target: EventTarget | Node | null): target is HTMLInputElement =>
  target instanceof HTMLInputElement && target.type === 'date';

let companies = new Map<number, CompanyRow>();
/** Native company selects list favorites first, without changing the selected value. */
function orderCompanies() {
  const clean = (option: HTMLOptionElement) => option.textContent!.replace(/^★\s*/, '');
  for (const select of document.querySelectorAll('select')) {
    if (!/company|contractor/i.test(select.id + ' ' + select.name) || select.multiple) continue;
    const options = Array.from(select.options),
      isKnown = (o: HTMLOptionElement) => companies.has(Number(o.value)) && /^\d+$/.test(o.value),
      known = options.filter(isKnown);
    if (!known.length) continue;
    for (const option of known) {
      const text = (companies.get(Number(option.value))!.favorite ? '★ ' : '') + clean(option);
      if (option.textContent !== text) option.textContent = text;
    }
    known.sort(
      (a, b) =>
        Number(!!companies.get(Number(b.value))!.favorite) -
          Number(!!companies.get(Number(a.value))!.favorite) ||
        clean(a).localeCompare(clean(b), 'de', { sensitivity: 'base' }),
    );
    const desired = options.map((o) => (isKnown(o) ? known.shift()! : o)),
      value = select.value;
    if (desired.some((o, i) => o !== options[i])) {
      select.replaceChildren(...desired);
      select.value = value;
    }
  }
}

let queued = false;
const dirtyRoots = new Set<Node>();
function refresh() {
  queued = false;
  const roots = [...dirtyRoots];
  dirtyRoots.clear();
  if (!document.body) return;
  const texts = new Set<Text>();
  for (const root of roots) {
    if (!root.isConnected) continue;
    if (root instanceof Text) texts.add(root);
    else {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.add(node as Text);
    }
  }
  texts.forEach(presentText);
  document.querySelectorAll<HTMLInputElement>('input[type="date"]').forEach(decorateDate);
  orderCompanies();
}
/** Re-renders displayed text below `root` on the next frame. */
export function refreshDisplay(root: Node | null = document.body) {
  if (root) dirtyRoots.add(root);
  if (!queued) {
    queued = true;
    requestAnimationFrame(refresh);
  }
}
const applyDensity = () => {
  document.documentElement.dataset.phbDensity = settings.density;
};
function changed() {
  settings = stored();
  applyDensity();
  refreshDisplay();
  window.dispatchEvent(new Event('phb-display-change'));
}
export function setSettings(value: Partial<DisplaySettings>) {
  settings = normalizeSettings({ ...settings, ...value });
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // The choice then lasts for this page only.
  }
  changed();
}
async function loadCompanies() {
  const id = Number(
    new URLSearchParams(location.search).get('project_id') ||
      location.pathname.match(/^\/p\/(\d+)/)?.[1] ||
      1,
  );
  try {
    const response = await fetch('/api/contractors/preferences?project_id=' + id, {
      headers: { 'X-PHB-Project': String(id) },
    });
    if (response.ok) {
      const data = await response.json();
      companies = new Map(data.companies.map((c: CompanyRow) => [c.id, c]));
      refreshDisplay();
    }
  } catch {
    // Without preferences, company selects keep their server order.
  }
}
export const reloadCompanies = loadCompanies;

let installed = false;
/** Keeps the whole document in the chosen display format. */
export function installDisplay() {
  if (installed) return;
  installed = true;
  applyDensity();
  window.addEventListener('storage', (event) => {
    if (event.key === KEY) changed();
  });
  window.addEventListener('phb-company-favorites', loadCompanies);
  document.addEventListener('input', (event) => {
    if (isDateInput(event.target)) decorateDate(event.target);
  });
  document.addEventListener('focusin', (event) => {
    if (isDateInput(event.target)) decorateDate(event.target);
  });
  document.addEventListener('focusout', (event) => {
    if (isDateInput(event.target)) refreshDisplay();
  });
  const start = () => {
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === 'characterData') refreshDisplay(change.target);
        else if (change.type === 'childList')
          change.addedNodes.forEach((node) => refreshDisplay(node));
        else if (isDateInput(change.target)) decorateDate(change.target);
        else refreshDisplay();
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-mantine-color-scheme', 'data-phb-theme'],
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['value', 'open', 'data-mantine-color-scheme', 'data-phb-theme'],
    });
    refreshDisplay();
    loadCompanies();
  };
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
