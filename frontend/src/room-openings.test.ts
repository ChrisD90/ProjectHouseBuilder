import { describe, expect, it } from 'vitest';
import { newOpening, openingErrors, openingSegment, type RoomOpening } from './room-openings';

const rectangle = [
  { x: 0, y: 0 },
  { x: 4000, y: 0 },
  { x: 4000, y: 3000 },
  { x: 0, y: 3000 },
];
const window: RoomOpening = {
  kind: 'window',
  wall: 0,
  offset: 500,
  width: 1200,
  height: 1350,
  label: '',
};

describe('room openings', () => {
  it('accepts openings inside a wall and side by side', () => {
    expect(openingErrors([window, { ...window, offset: 1700 }], rectangle)).toEqual(['', '']);
  });
  it('rejects missing walls, overruns, narrow widths and overlaps', () => {
    const [missing, overrun, narrow, height] = openingErrors(
      [
        { ...window, wall: 4 },
        { ...window, wall: 1, offset: 2000 },
        { ...window, wall: 2, width: 50 },
        { ...window, wall: 3, height: 20 },
      ],
      rectangle,
    );
    expect(missing).toMatch(/gibt es im Grundriss nicht/);
    expect(overrun).toMatch(/Wand B: 300 cm/);
    expect(narrow).toMatch(/mindestens 10 cm/);
    expect(height).toMatch(/Höhe/);
    const overlap = openingErrors([window, { ...window, kind: 'door', offset: 1000 }], rectangle);
    expect(overlap).toEqual(['Überschneidet sich mit Tür 2.', 'Überschneidet sich mit Fenster 1.']);
  });
  it('centres new openings on the longest free wall', () => {
    const first = newOpening('door', rectangle, []);
    expect(first).toMatchObject({ kind: 'door', wall: 0, width: 885, offset: 1558 });
    const blocked = { ...window, wall: 0, offset: 0, width: 4000 };
    expect(newOpening('window', rectangle, [blocked]).wall).toBe(2);
  });
  it('points the door swing into the room for both contour orientations', () => {
    const top = openingSegment(rectangle, window);
    expect(top.start).toEqual({ x: 500, y: 0 });
    expect(top.end).toEqual({ x: 1700, y: 0 });
    expect(top.inward.y).toBeCloseTo(1);
    const reversed = [...rectangle].reverse();
    expect(openingSegment(reversed, { ...window, wall: 2 }).inward.y).toBeCloseTo(1);
  });
});
