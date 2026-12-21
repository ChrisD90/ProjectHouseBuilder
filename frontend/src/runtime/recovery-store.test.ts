/* Recovery never books, crosses projects, reuses stale revisions, or replaces another tab's slot. */
import { describe, expect, it } from 'vitest';
import { createRecoveryStore } from './recovery-store';

const entries = new Map<string, string>();
const storage = {
  get length() {
    return entries.size;
  },
  key: (i: number) => [...entries.keys()][i] ?? null,
  getItem: (k: string) => entries.get(k) ?? null,
  setItem: (k: string, v: string) => void entries.set(k, v),
  removeItem: (k: string) => void entries.delete(k),
  clear: () => entries.clear(),
} satisfies Storage;
const first = createRecoveryStore('tab-one', () => storage),
  second = createRecoveryStore('tab-two', () => storage);
const base = { title: 'Alt', description: 'Original', revision: 'current', id: 7 };

describe('local recovery store', () => {
  it('isolates projects, records and tabs and detects conflicts', () => {
    const a = first.save(1, 'offer:7', { ...base, title: 'Meine Eingabe' }, base);
    expect(first.read(2, 'offer:7')).toBeNull();
    expect(first.read(1, 'offer:8')).toBeNull();
    const b = second.save(1, 'offer:7', { ...base, description: 'Andere Eingabe' }, base);
    expect(a.slot).not.toBe(b.slot);
    expect(entries.size).toBe(2);
    const clean = first.merge(a, { ...base, revision: 'new-revision' });
    expect(clean.values.revision).toBe('new-revision');
    expect(clean.values.title).toBe('Meine Eingabe');
    expect(clean.conflicts).toEqual([]);
    const conflict = first.merge(a, { ...base, title: 'Inzwischen geändert', revision: 'x' });
    expect(conflict.conflicts).toEqual(['title']);
    first.remove(a.slot);
    expect(first.read(1, 'offer:7')?.slot).toBe(b.slot);
    expect(first.read(1, 'offer:7')?.values.description).toBe('Andere Eingabe');
  });
  it('refuses oversized drafts without writing', () => {
    const before = entries.size;
    expect(() => first.save(1, 'too-big', { body: 'x'.repeat(210000) }, {})).toThrow();
    expect(entries.size).toBe(before);
  });
  it('drops drafts of a deleted record only', () => {
    first.save(1, 'receipt:5', { notes: 'a' }, {});
    first.save(1, 'receipt:5:positions', { notes: 'b' }, {});
    first.save(1, 'receipt:50', { notes: 'c' }, {});
    first.forgetDeleted({ project: 1, path: '/api/receipts/5', method: 'DELETE' });
    expect(first.read(1, 'receipt:5')).toBeNull();
    expect(first.read(1, 'receipt:5:positions')).toBeNull();
    expect(first.read(1, 'receipt:50')?.values.notes).toBe('c');
  });
});
