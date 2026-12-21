/** Groups photo link targets by what they are, for the link overview and the link dialog. */
export type LinkTarget = { type: string; id: number; kind?: string; label: string };
export type LinkGroup = { key: string; label: string };

export const linkGroups: LinkGroup[] = [
  { key: 'offer', label: 'Angebote' },
  { key: 'receipt', label: 'Belege' },
  { key: 'room', label: 'Räume' },
  { key: 'task', label: 'Arbeitspakete' },
  { key: 'phase', label: 'Bauphasen' },
  { key: 'work', label: 'Aufgaben & Notizen' },
  { key: 'self_work', label: 'Eigenleistungen' },
  { key: 'event', label: 'Termine' },
  { key: 'company', label: 'Firmen' },
  { key: 'document', label: 'Dokumente' },
  { key: 'funding', label: 'Förderungen' },
  { key: 'loan', label: 'Kredite' },
  { key: 'equity', label: 'Eigenkapital' },
  { key: 'person', label: 'Stunden' },
  { key: 'tile_plan', label: 'Fliesenpläne' },
  { key: 'osb_plan', label: 'OSB-Pläne' },
  { key: 'companion', label: 'Projektwerkstatt' },
  { key: 'other', label: 'Sonstige' },
];
const known = new Set(linkGroups.map((group) => group.key));
// These labels start with their type ("Angebot · …"); inside a named group the prefix repeats it.
const prefixed = new Set([
  'offer',
  'receipt',
  'task',
  'phase',
  'self_work',
  'event',
  'company',
  'document',
  'funding',
  'loan',
  'equity',
  'person',
]);

export const targetKey = (target: { type: string; id: number }) => target.type + ':' + target.id;

export function linkGroupKey(target: { type: string; kind?: string }): string {
  if (target.type === 'companion')
    return target.kind === 'room' || target.kind === 'tile_plan' || target.kind === 'osb_plan'
      ? target.kind
      : 'companion';
  return known.has(target.type) ? target.type : 'other';
}

export function shortLabel(target: LinkTarget): string {
  const separator = target.label.indexOf(' · ');
  return prefixed.has(target.type) && separator > 0
    ? target.label.slice(separator + 3)
    : target.label;
}

/** Groups in display order; empty groups are left out. */
export function groupTargets<T extends LinkTarget>(
  targets: T[],
): { group: LinkGroup; items: T[] }[] {
  const byGroup = new Map<string, T[]>();
  for (const target of targets) {
    const key = linkGroupKey(target);
    byGroup.set(key, [...(byGroup.get(key) || []), target]);
  }
  return linkGroups
    .filter((group) => byGroup.has(group.key))
    .map((group) => ({ group, items: byGroup.get(group.key)! }));
}

/** The link changes that turn the current selection into the chosen one. */
export function linkChanges(current: string[], chosen: string[]) {
  const before = new Set(current),
    after = new Set(chosen);
  return {
    add: [...after].filter((key) => !before.has(key)),
    remove: [...before].filter((key) => !after.has(key)),
  };
}
