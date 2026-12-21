import { describe, expect, it } from 'vitest';
import { groupTargets, linkChanges, linkGroupKey, shortLabel } from './photo-link-groups';

describe('photo link groups', () => {
  it('sorts companion records by kind and unknown types into a fallback group', () => {
    expect(linkGroupKey({ type: 'companion', kind: 'room' })).toBe('room');
    expect(linkGroupKey({ type: 'companion', kind: 'tile_plan' })).toBe('tile_plan');
    expect(linkGroupKey({ type: 'companion', kind: 'journal' })).toBe('companion');
    expect(linkGroupKey({ type: 'work', kind: 'note' })).toBe('work');
    expect(linkGroupKey({ type: 'unbekannt' })).toBe('other');
  });
  it('keeps the display order and leaves out empty groups', () => {
    const groups = groupTargets([
      { type: 'companion', id: 4, kind: 'room', label: 'Bad' },
      { type: 'offer', id: 2, label: 'Angebot · Maler' },
      { type: 'offer', id: 1, label: 'Angebot · Elektro' },
    ]);
    expect(groups.map((entry) => entry.group.label)).toEqual(['Angebote', 'Räume']);
    expect(groups[0].items.map((item) => item.id)).toEqual([2, 1]);
  });
  it('drops the repeated type prefix only where the label carries one', () => {
    expect(shortLabel({ type: 'offer', id: 1, label: 'Angebot · Maler · Nord' })).toBe(
      'Maler · Nord',
    );
    expect(shortLabel({ type: 'work', id: 1, label: 'Notiz · Estrich' })).toBe('Notiz · Estrich');
    expect(shortLabel({ type: 'companion', id: 1, label: 'Bad · OG' })).toBe('Bad · OG');
  });
  it('computes only the differences between the current and the chosen links', () => {
    expect(linkChanges(['offer:1', 'room:2'], ['room:2', 'task:3'])).toEqual({
      add: ['task:3'],
      remove: ['offer:1'],
    });
    expect(linkChanges(['offer:1'], ['offer:1'])).toEqual({ add: [], remove: [] });
  });
});
