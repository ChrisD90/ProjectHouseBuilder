import { Accordion, Group, Paper, Select, Stack, Table, Text } from '@mantine/core';
import { useState } from 'react';
import { ErrorBox, Row } from './core';
import { osbLayout } from './osb-layout';
import { roomEdgeLabels, roomGeometry, svgPath } from './tile-geometry';
import { tileLayout } from './tile-layout';

const format = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 });

export function QuickRooms({ records }: { records: Row[] }) {
  const [id, setId] = useState<string | null>(null);
  const rooms = records
    .filter((row) => row.kind === 'room')
    .sort((a, b) => a.title.localeCompare(b.title, 'de'));
  const room = rooms.find((row) => String(row.id) === id) || rooms[0];
  if (!room)
    return (
      <Text size="sm" c="dimmed">
        Noch keine Räume erfasst.
      </Text>
    );
  try {
    const geometry = room.data.geometry,
      plan = roomGeometry(geometry.width, geometry.height, 0, geometry.contour);
    const walls = roomEdgeLabels(
      plan.room,
      geometry.width,
      geometry.height,
      Math.max(geometry.width, geometry.height) * 0.065,
    );
    return (
      <Stack gap="sm">
        <Select
          label="Raum"
          searchable
          value={String(room.id)}
          allowDeselect={false}
          onChange={setId}
          data={rooms.map((row) => ({
            value: String(row.id),
            label: row.title + (row.location ? ' · ' + row.location : ''),
          }))}
        />
        <Paper withBorder p="sm">
          <Group justify="space-between">
            <div>
              <Text size="xs" c="dimmed">
                Grundrissfläche
              </Text>
              <Text size="xl" fw={650}>
                {format(plan.area / 1e6)} m²
              </Text>
            </div>
            <Text size="sm" c="dimmed">
              Umfang {format(walls.edges.reduce((sum, edge) => sum + edge.length, 0) / 1000)} m
            </Text>
          </Group>
        </Paper>
        <svg
          className="workshop-quick-plan"
          viewBox={`0 0 ${geometry.width} ${geometry.height}`}
          role="img"
          aria-label={'Grundriss: ' + room.title}
        >
          <path
            d={svgPath([plan.room])}
            fill="#c2d7ae"
            stroke="#51685b"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <Text size="xs" c="dimmed">
          {geometry.contour ? 'Planrahmen' : 'Raummaße'}: {format(geometry.width / 1000)} ×{' '}
          {format(geometry.height / 1000)} m
        </Text>
        <Accordion variant="contained">
          <Accordion.Item value="edges">
            <Accordion.Control>Raumkanten ({walls.edges.length})</Accordion.Control>
            <Accordion.Panel>
              <Table>
                <Table.Tbody>
                  {walls.edges.map((edge) => (
                    <Table.Tr key={edge.id}>
                      <Table.Td>
                        {edge.id} · P{edge.from}–P{edge.to}
                      </Table.Td>
                      <Table.Td align="right">{format(edge.length / 10)} cm</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
        {room.body && (
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
            {room.body}
          </Text>
        )}
      </Stack>
    );
  } catch (e) {
    return <ErrorBox value={e} />;
  }
}

export function QuickTiles({ records, osb = false }: { records: Row[]; osb?: boolean }) {
  const plural = osb ? 'Platten' : 'Fliesen';
  const [id, setId] = useState<string | null>(null);
  const rows = records
    .filter((row) => row.kind === (osb ? 'osb_plan' : 'tile_plan'))
    .sort((a, b) => a.title.localeCompare(b.title, 'de'));
  const row = rows.find((item) => String(item.id) === id) || rows[0];
  if (!row)
    return (
      <Text size="sm" c="dimmed">
        Noch keine Verlegepläne gespeichert.
      </Text>
    );
  try {
    const s = row.data.settings,
      plan = osb ? osbLayout(s) : tileLayout(s);
    return (
      <Stack gap="sm">
        <Select
          label="Gespeicherter Verlegeplan"
          searchable
          allowDeselect={false}
          value={String(row.id)}
          onChange={setId}
          data={rows.map((item) => ({ value: String(item.id), label: item.title }))}
        />
        <Group justify="space-between">
          <Text fw={650}>{format(plan.area)} m²</Text>
          <Text size="sm">
            ca. {plan.purchase} {plural} inkl. Reserve
          </Text>
        </Group>
        <Text size="sm" c="dimmed">
          {plan.full} ganze {plural} · {plan.cut} Zuschnitte · {osb ? 'Platte' : 'Fliese'}{' '}
          {format(plan.tileWidth / 10)} × {format(plan.tileHeight / 10)} cm
        </Text>
        <svg
          className="workshop-quick-plan"
          viewBox={`0 0 ${s.width} ${s.height}`}
          role="img"
          aria-label={osb ? 'Vorschau des OSB-Plans' : 'Vorschau des Fliesenplans'}
        >
          <path d={svgPath([plan.room])} fill="#ced6d0" />
          {plan.pieces.map((piece) => (
            <path
              key={piece.id}
              d={svgPath(piece.paths)}
              fill={piece.cut ? '#f5e1be' : '#c2d7ae'}
              stroke="#73846f"
              strokeWidth=".5"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        <Text size="xs" c="dimmed">
          Gespeicherter Stand · Änderungen und neue Pläne in der vollständigen Ansicht.
        </Text>
      </Stack>
    );
  } catch (e) {
    return <ErrorBox value={e} />;
  }
}
