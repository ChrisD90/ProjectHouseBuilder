import { ActionIcon, Button, Group, Select, Stack, Text, TextInput } from '@mantine/core';
import { IconDoor, IconTrash, IconWindow } from '@tabler/icons-react';
import { Measurement, type RoomGeometry } from './room-geometry-fields';
import {
  kindLabel,
  MAX_OPENINGS,
  newOpening,
  openingErrors,
  openingKinds,
  wallLengths,
  type OpeningKind,
  type RoomOpening,
} from './room-openings';
import { edgeName, type Point } from './tile-geometry';

export const roomPoints = (geometry: RoomGeometry): Point[] =>
  geometry.contour ?? [
    { x: 0, y: 0 },
    { x: geometry.width, y: 0 },
    { x: geometry.width, y: geometry.height },
    { x: 0, y: geometry.height },
  ];
const cm = (mm: number) => (mm / 10).toLocaleString('de-DE', { maximumFractionDigits: 1 });
export const openingName = (item: RoomOpening, index: number) =>
  (item.kind === 'door' ? 'T' : 'F') + (index + 1);

/** Windows and doors with their own widths; positions count from the start of the wall. */
export function RoomOpeningsFields({
  geometry,
  value,
  onChange,
  busy = false,
}: {
  geometry: RoomGeometry;
  value: RoomOpening[];
  onChange: (value: RoomOpening[]) => void;
  busy?: boolean;
}) {
  const room = roomPoints(geometry),
    lengths = wallLengths(room),
    errors = openingErrors(value, room);
  const walls = lengths.map((length, wall) => ({
    value: String(wall),
    label: `${edgeName(wall)} · ${cm(length)} cm (P${wall + 1}–P${((wall + 1) % room.length) + 1})`,
  }));
  const update = (index: number, change: Partial<RoomOpening>) =>
    onChange(value.map((item, i) => (i === index ? { ...item, ...change } : item)));
  const add = (kind: OpeningKind) => onChange([...value, newOpening(kind, room, value)]);
  return (
    <Stack gap="xs" className="room-openings" role="group" aria-label="Fenster & Türen">
      <Group justify="space-between" gap="xs">
        <Text fw={600} size="sm">
          Fenster & Türen
        </Text>
        <Group gap={6}>
          <Button
            variant="default"
            size="compact-sm"
            leftSection={<IconWindow size={15} />}
            disabled={busy || value.length >= MAX_OPENINGS}
            onClick={() => add('window')}
          >
            Fenster hinzufügen
          </Button>
          <Button
            variant="default"
            size="compact-sm"
            leftSection={<IconDoor size={15} />}
            disabled={busy || value.length >= MAX_OPENINGS}
            onClick={() => add('door')}
          >
            Tür hinzufügen
          </Button>
        </Group>
      </Group>
      {value.length ? (
        <Text size="xs" c="dimmed">
          Der Abstand zählt vom Wandanfang, also vom ersten Punkt der Wand (Wand A beginnt bei P1).
          Maße als lichte Breite, Höhe optional.
        </Text>
      ) : (
        <Text size="xs" c="dimmed">
          Noch keine Fenster oder Türen. Jedes Element bekommt eine eigene Breite und Lage an einer
          Wand.
        </Text>
      )}
      {value.map((item, index) => (
        <div className="room-opening-row" key={index}>
          <Text size="xs" fw={700} className="room-opening-name">
            {openingName(item, index)}
          </Text>
          <Select
            label="Art"
            data={openingKinds}
            value={item.kind}
            allowDeselect={false}
            disabled={busy}
            onChange={(kind) => kind && update(index, { kind: kind as OpeningKind })}
          />
          <Select
            label="Wand"
            data={walls}
            value={walls[item.wall] ? String(item.wall) : null}
            placeholder="Wand wählen"
            allowDeselect={false}
            disabled={busy}
            onChange={(wall) => wall !== null && update(index, { wall: Number(wall) })}
          />
          <Measurement
            label="Abstand (cm)"
            value={item.offset}
            scale={10}
            max={10000}
            disabled={busy}
            onChange={(offset) => update(index, { offset })}
          />
          <Measurement
            label="Breite (cm)"
            value={item.width}
            scale={10}
            max={10000}
            disabled={busy}
            onChange={(width) => update(index, { width })}
          />
          <Measurement
            label="Höhe (cm)"
            value={item.height ?? NaN}
            scale={10}
            max={1000 * 10}
            disabled={busy}
            onChange={(height) =>
              update(index, { height: Number.isFinite(height) ? height : null })
            }
          />
          <TextInput
            label="Bezeichnung"
            placeholder={kindLabel(item.kind)}
            maxLength={60}
            value={item.label}
            disabled={busy}
            onChange={(event) => update(index, { label: event.currentTarget.value })}
          />
          <ActionIcon
            variant="subtle"
            color="red"
            aria-label={`${kindLabel(item.kind)} ${openingName(item, index)} entfernen`}
            disabled={busy}
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            <IconTrash size={14} />
          </ActionIcon>
          {errors[index] && (
            <Text size="xs" c="red" className="room-opening-error" role="alert">
              {errors[index]}
            </Text>
          )}
        </div>
      ))}
    </Stack>
  );
}
