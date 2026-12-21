/** Windows and doors on room walls. All sizes in mm; the offset counts from the wall start. */
import { edgeName, signedArea, type Point } from './tile-geometry';

export type OpeningKind = 'window' | 'door';
export type RoomOpening = {
  kind: OpeningKind;
  wall: number;
  offset: number;
  width: number;
  height: number | null;
  label: string;
};
export const MAX_OPENINGS = 40;
export const openingKinds: { value: OpeningKind; label: string }[] = [
  { value: 'window', label: 'Fenster' },
  { value: 'door', label: 'Tür' },
];
const defaults: Record<OpeningKind, { width: number; height: number }> = {
  window: { width: 1000, height: 1350 },
  door: { width: 885, height: 2010 },
};
export const kindLabel = (kind: OpeningKind) => (kind === 'door' ? 'Tür' : 'Fenster');

export function wallLengths(room: Point[]) {
  return room.map((a, i) => {
    const b = room[(i + 1) % room.length];
    return Math.hypot(b.x - a.x, b.y - a.y);
  });
}

/** A new opening, centred on the longest wall that still has room for it. */
export function newOpening(kind: OpeningKind, room: Point[], existing: RoomOpening[]): RoomOpening {
  const lengths = wallLengths(room),
    { width, height } = defaults[kind];
  const order = lengths
    .map((length, wall) => ({ length, wall }))
    .sort((a, b) => b.length - a.length);
  for (const { length, wall } of order) {
    const offset = Math.max(0, Math.round((length - width) / 2));
    const candidate = { kind, wall, offset, width: Math.min(width, length), height, label: '' };
    if (length >= 100 && !openingErrors([...existing, candidate], room).at(-1)) return candidate;
  }
  return { kind, wall: order[0]?.wall ?? 0, offset: 0, width, height, label: '' };
}

/** One message per opening, or '' when it fits; the same rules as the server. */
export function openingErrors(openings: RoomOpening[], room: Point[]): string[] {
  const lengths = wallLengths(room);
  const errors = openings.map((item) => {
    const length = lengths[item.wall];
    if (length === undefined) return 'Diese Wand gibt es im Grundriss nicht mehr.';
    if (!Number.isFinite(item.width) || item.width < 100) return 'Breite mindestens 10 cm.';
    if (!Number.isFinite(item.offset) || item.offset < 0) return 'Abstand fehlt.';
    if (item.offset + item.width > length + 0.5)
      return `Ragt über das Wandende hinaus (Wand ${edgeName(item.wall)}: ${(length / 10).toLocaleString('de-DE', { maximumFractionDigits: 1 })} cm).`;
    if (
      item.height !== null &&
      (!Number.isFinite(item.height) || item.height < 100 || item.height > 10000)
    )
      return 'Höhe zwischen 10 und 1.000 cm oder leer lassen.';
    if (item.label.length > 60) return 'Bezeichnung höchstens 60 Zeichen.';
    return '';
  });
  // Overlaps only count between openings that are valid on their own.
  const fits = errors.map((error) => !error);
  openings.forEach((a, i) =>
    openings.forEach((b, j) => {
      if (i !== j && fits[i] && fits[j] && !errors[i] && a.wall === b.wall)
        if (a.offset < b.offset + b.width - 0.5 && b.offset < a.offset + a.width - 0.5)
          errors[i] = `Überschneidet sich mit ${kindLabel(b.kind)} ${j + 1}.`;
    }),
  );
  return errors;
}

/** Start and end on the wall, plus the unit normal pointing into the room. */
export function openingSegment(room: Point[], item: RoomOpening) {
  const a = room[item.wall],
    b = room[(item.wall + 1) % room.length];
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1,
    ux = (b.x - a.x) / length,
    uy = (b.y - a.y) / length;
  // Same orientation rule as the wall labels: the outward normal of a clockwise room is (uy, -ux).
  const clockwise = signedArea(room) > 0;
  const inward = clockwise ? { x: -uy, y: ux } : { x: uy, y: -ux };
  return {
    start: { x: a.x + ux * item.offset, y: a.y + uy * item.offset },
    end: { x: a.x + ux * (item.offset + item.width), y: a.y + uy * (item.offset + item.width) },
    inward,
  };
}
