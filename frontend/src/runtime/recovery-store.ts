/** Local recovery copies of unsaved input, and the app-wide "data changed" event. */
export type Values = Record<string, unknown>;
export type RecoveryItem = {
  version: 1;
  project: number;
  key: string;
  values: Values;
  baseline: Values;
  at: number;
  slot: string;
};
export type DataChange = { project: number; path: string; method?: string; id?: string };

const PREFIX = 'phb-recovery-v1:';
/** Fields that belong to the server, never to a recovered draft. */
const TECHNICAL = new Set([
  'id',
  'revision',
  'token',
  'positions_token',
  '_versions',
  'paid_amount',
  '__proto__',
  'constructor',
  'prototype',
]);
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const randomID = () => globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random();
const namespace = (project: number, key: string) =>
  PREFIX + project + ':' + encodeURIComponent(key) + ':';

/**
 * One store per browser tab: each tab writes its own slot, so two tabs never replace
 * each other's drafts. `storage` is injectable for tests.
 */
export function createRecoveryStore(
  writer: string = randomID(),
  storage: () => Storage = () => localStorage,
) {
  function read(project: number, key: string): RecoveryItem | null {
    const base = namespace(project, key),
      items: RecoveryItem[] = [],
      store = storage();
    for (let i = 0; i < store.length; i++) {
      const slot = store.key(i);
      if (!slot?.startsWith(base)) continue;
      try {
        const item = JSON.parse(store.getItem(slot) || 'null');
        if (
          item?.version === 1 &&
          item.key === key &&
          item.project === project &&
          item.values &&
          item.baseline &&
          typeof item.at === 'number'
        )
          items.push({ ...item, slot });
      } catch {
        // A damaged slot is skipped, never thrown at the form.
      }
    }
    return items.sort((a, b) => b.at - a.at)[0] || null;
  }
  function save(project: number, key: string, values: Values, baseline: Values): RecoveryItem {
    const item = { version: 1 as const, project, key, values, baseline, at: Date.now() },
      raw = JSON.stringify(item);
    if (raw.length > 200000)
      throw Error('Die Eingaben sind für die lokale Sicherung zu groß. Bitte regulär speichern.');
    const slot = namespace(project, key) + writer;
    storage().setItem(slot, raw);
    return { ...item, slot };
  }
  function remove(slot?: string | null) {
    if (slot) storage().removeItem(slot);
  }
  /** Applies the draft's own changes to the current record and names fields changed on both sides. */
  function merge(saved: Pick<RecoveryItem, 'values' | 'baseline'>, current: Values) {
    const values: Values = { ...current },
      conflicts: string[] = [];
    for (const [key, value] of Object.entries(saved.values)) {
      if (
        TECHNICAL.has(key) ||
        !Object.prototype.hasOwnProperty.call(current, key) ||
        equal(value, saved.baseline[key])
      )
        continue;
      if (!equal(current[key], saved.baseline[key]) && !equal(current[key], value))
        conflicts.push(key);
      values[key] = value;
    }
    return { values, conflicts };
  }
  /** Drafts of a deleted record are removed with it. */
  function forgetDeleted(change: DataChange) {
    const match = change.path.match(
      /^\/api\/(offers|receipts|calendar-events|project-work|self-work|companion\/records)\/(\d+)$/,
    );
    if (change.method !== 'DELETE' || !match) return;
    const family = {
        offers: 'offer',
        receipts: 'receipt',
        'calendar-events': 'calendar',
        'project-work': 'work',
        'self-work': 'self-work',
        'companion/records': 'room',
      }[match[1]],
      key = family + ':' + match[2];
    try {
      const store = storage(),
        slots: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const slot = store.key(i);
        if (!slot?.startsWith(PREFIX + change.project + ':')) continue;
        const record = JSON.parse(store.getItem(slot) || 'null');
        if (record?.key === key || record?.key?.startsWith(key + ':')) slots.push(slot);
      }
      slots.forEach(remove);
    } catch {
      // Storage may be unavailable; the drafts then stay until their next read.
    }
  }
  return { read, save, remove, merge, forgetDeleted };
}

export const recoveryStore = createRecoveryStore();

let sequence = 0;
const seen = new Set<string>();
/** Delivers a change once in this tab, as `phb-data-changed` on window. */
export function notifyDataChange(detail: DataChange) {
  if (!detail || !Number.isSafeInteger(detail.project) || typeof detail.path !== 'string') return;
  if (detail.id) {
    if (seen.has(detail.id)) return;
    seen.add(detail.id);
    if (seen.size > 500) seen.delete(seen.values().next().value as string);
  }
  recoveryStore.forgetDeleted(detail);
  sequence++;
  window.dispatchEvent(new CustomEvent('phb-data-changed', { detail }));
}
export const dataChangeCount = () => sequence;

const CHANNEL = 'phb-project-changes';
/** Announces a saved change in this tab and in the project's other tabs. */
export function emitDataChange(change: DataChange) {
  const detail = { ...change, id: randomID() };
  notifyDataChange(detail);
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage(detail);
    channel.close();
  } catch {
    // Without BroadcastChannel, other tabs refresh on their next read.
  }
}

export function installDataChanges() {
  try {
    new BroadcastChannel(CHANNEL).onmessage = (event) => notifyDataChange(event.data);
  } catch {
    // See emitDataChange.
  }
}
