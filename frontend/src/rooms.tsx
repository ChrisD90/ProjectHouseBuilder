import { useRecoveryDraft } from './recovery-draft';
import { useApiAction } from './use-api-action';
import { loadForm } from './use-record-editor';
import { SourcePhotoSection } from './photos';
import { DraftTools } from './draft-tools';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useForm } from '@mantine/form';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, Editor, ErrorBox, Row } from './core';
import { SearchField, useDialogRouteCleanup } from './ui';
import { useDirtyGuard } from './dirty-guard';
import { RoomGeometry, RoomGeometryFields, roomGeometryOnly } from './room-geometry-fields';
import { roomGeometry, roomEdgeLabels, svgPath } from './tile-geometry';
import { openingErrors, openingSegment, type RoomOpening } from './room-openings';
import { openingName, RoomOpeningsFields } from './room-openings-fields';
import './tile-planner.css';
import './rooms.css';

const number = (n: number, digits = 2) =>
  n.toLocaleString('de-DE', { maximumFractionDigits: digits });
const fresh = () => ({
  title: '',
  location: '',
  body: '',
  geometry: { width: 4000, height: 3000, roomShape: 'rectangle' } as RoomGeometry,
  openings: [] as RoomOpening[],
});
function inspect(geometry: RoomGeometry) {
  if (
    !Number.isFinite(geometry.width) ||
    !Number.isFinite(geometry.height) ||
    geometry.width < 100 ||
    geometry.height < 100 ||
    geometry.width > 100000 ||
    geometry.height > 100000
  )
    throw Error('Raumbreite und -tiefe müssen zwischen 10 und 10.000 cm liegen.');
  return roomGeometry(geometry.width, geometry.height, 0, geometry.contour);
}
function OpeningMarks({
  room,
  openings,
  margin,
  compact,
}: {
  room: { x: number; y: number }[];
  openings: RoomOpening[];
  margin: number;
  compact: boolean;
}) {
  const errors = openingErrors(openings, room);
  return (
    <g className="room-openings-plan">
      {openings.map((item, index) => {
        if (errors[index]) return null;
        const { start, end, inward } = openingSegment(room, item);
        const name = openingName(item, index),
          wall = margin / 35;
        const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
        const leaf = { x: start.x + inward.x * item.width, y: start.y + inward.y * item.width };
        // Screen coordinates (y down): a positive cross product turns clockwise, sweep flag 1.
        const sweep =
          (leaf.x - start.x) * (end.y - start.y) - (leaf.y - start.y) * (end.x - start.x) > 0
            ? 1
            : 0;
        const label = {
          x: middle.x + inward.x * margin * 0.6,
          y: middle.y + inward.y * margin * 0.6,
        };
        return (
          <g key={index} data-opening={name}>
            <title>{`${name} · ${item.label || (item.kind === 'door' ? 'Tür' : 'Fenster')} · ${(item.width / 10).toLocaleString('de-DE')} cm`}</title>
            <line
              x1={start.x}
              y1={start.y}
              x2={end.x}
              y2={end.y}
              stroke="#f4f6f1"
              strokeWidth={wall * 3}
            />
            {item.kind === 'window' ? (
              <line
                x1={start.x}
                y1={start.y}
                x2={end.x}
                y2={end.y}
                stroke="#2f7fc1"
                strokeWidth={wall * 2.2}
              />
            ) : (
              <>
                <line
                  x1={start.x}
                  y1={start.y}
                  x2={leaf.x}
                  y2={leaf.y}
                  stroke="#9a5b2e"
                  strokeWidth={wall * 2}
                />
                <path
                  d={`M ${leaf.x} ${leaf.y} A ${item.width} ${item.width} 0 0 ${sweep} ${end.x} ${end.y}`}
                  fill="none"
                  stroke="#9a5b2e"
                  strokeWidth={wall * 1.3}
                  strokeDasharray={`${wall * 3} ${wall * 2}`}
                />
              </>
            )}
            {!compact && (
              <text
                x={label.x}
                y={label.y}
                textAnchor="middle"
                dominantBaseline="central"
                fill={item.kind === 'door' ? '#6e3d18' : '#1d5a8c'}
                stroke="#f4f6f1"
                strokeWidth="3"
                vectorEffect="non-scaling-stroke"
                paintOrder="stroke"
                fontSize={margin * 0.2}
                fontWeight="700"
              >
                {name}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}
function RoomPreview({
  geometry,
  openings = [],
  compact = false,
}: {
  geometry: RoomGeometry;
  openings?: RoomOpening[];
  compact?: boolean;
}) {
  const [edge, setEdge] = useState('');
  try {
    const plan = inspect(geometry),
      margin = Math.max(geometry.width, geometry.height) * 0.065;
    const walls = roomEdgeLabels(plan.room, geometry.width, geometry.height, margin),
      box = walls.viewBox;
    return (
      <Stack gap="xs">
        <svg
          className={compact ? 'room-thumbnail' : 'tile-plan-svg'}
          viewBox={`${box.left} ${box.top} ${box.width} ${box.height}`}
          role="img"
          aria-label="Grundriss des Raums"
        >
          <path
            d={svgPath([plan.room])}
            fill="#c2d7ae"
            stroke="#51685b"
            strokeWidth={margin / 35}
          />
          <OpeningMarks room={plan.room} openings={openings} margin={margin} compact={compact} />
          {!compact &&
            walls.edges.map((w) => (
              <g key={w.id} pointerEvents="none">
                {edge === w.id && (
                  <line
                    x1={w.a.x}
                    y1={w.a.y}
                    x2={w.b.x}
                    y2={w.b.y}
                    stroke="#1b5533"
                    strokeWidth="4"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                <line
                  x1={w.middle.x}
                  y1={w.middle.y}
                  x2={w.label.x}
                  y2={w.label.y}
                  stroke="#7b8e82"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
                <circle
                  cx={w.label.x}
                  cy={w.label.y}
                  r={walls.fontSize * 1.12}
                  fill="#f4f6f1"
                  stroke="#51685b"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  x={w.label.x}
                  y={w.label.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="#355344"
                  fontSize={walls.fontSize}
                  fontWeight="600"
                >
                  {w.id}
                </text>
              </g>
            ))}
          {!compact &&
            plan.room.map((point, index) => (
              <g key={'point-' + index} className="room-point-marker">
                <title>{`P${index + 1} · X: ${number(point.x, 3)} mm · Y: ${number(point.y, 3)} mm`}</title>
                <circle
                  cx={point.x}
                  cy={point.y}
                  r={margin * 0.045}
                  fill="#1b5533"
                  stroke="#f4f6f1"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  x={point.x + margin * 0.09}
                  y={point.y + margin * 0.19}
                  fill="#173e29"
                  stroke="#f4f6f1"
                  strokeWidth="3"
                  vectorEffect="non-scaling-stroke"
                  paintOrder="stroke"
                  fontSize={margin * 0.21}
                  fontWeight="700"
                >
                  P{index + 1}
                </text>
              </g>
            ))}
        </svg>
        {!compact && (
          <>
            <Text size="xs" c="dimmed">
              P1, P2, … sind die Raumpunkte in derselben Reihenfolge wie in der Eckpunktbearbeitung.
            </Text>
            <Group gap="xs">
              <Badge variant="light">{number(plan.area / 1e6)} m²</Badge>
              <Badge variant="light">
                Umfang {number(walls.edges.reduce((sum, w) => sum + w.length, 0) / 1000)} m
              </Badge>
            </Group>
            <div className="tile-edge-legend" role="group" aria-label="Raumkanten und Längen">
              {walls.edges.map((w) => (
                <button
                  type="button"
                  className="tile-edge-item"
                  key={w.id}
                  aria-pressed={edge === w.id}
                  onClick={() => setEdge(w.id)}
                >
                  <strong>{w.id}</strong>
                  <span>{number(w.length, 3)} mm</span>
                  <small>
                    P{w.from}–P{w.to}
                  </small>
                </button>
              ))}
            </div>
          </>
        )}
      </Stack>
    );
  } catch (e) {
    return compact ? null : (
      <Alert color="orange">{e instanceof Error ? e.message : String(e)}</Alert>
    );
  }
}

export function Rooms() {
  const query = useQuery({
    queryKey: ['companion', 'rooms'],
    queryFn: () => api('/api/companion?kind=room&references=0'),
  });
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [opened, setOpened] = useState(false),
    [id, setId] = useState<number | null>(null),
    [showPoints, setShowPoints] = useState(false),
    [search, setSearch] = useState(''),
    [savedRoute, setSavedRoute] = useState<number | null>(null);
  const form = useForm({ initialValues: fresh() }),
    version = useRef(''),
    handled = useRef('');
  // Drafts saved before windows and doors existed have no openings list.
  const openings: RoomOpening[] = form.values.openings || [];
  useDirtyGuard(opened && form.isDirty());
  useDialogRouteCleanup(opened, ['record']);
  useEffect(() => {
    if (!opened) handled.current = '';
  }, [opened]);
  const rows: Row[] = (query.data?.records || [])
    .filter((x: Row) => x.kind === 'room')
    .sort((a: Row, b: Row) => a.title.localeCompare(b.title, 'de'));
  const valid = useMemo(() => {
    try {
      inspect(form.values.geometry);
      return true;
    } catch {
      return false;
    }
  }, [form.values.geometry]);
  const openingsValid = useMemo(() => {
    try {
      return !openingErrors(openings, inspect(form.values.geometry).room).some(Boolean);
    } catch {
      return false;
    }
  }, [form.values.geometry, openings]);
  function route(value: number | null) {
    const next = new URLSearchParams(params);
    if (value) next.set('record', String(value));
    else next.delete('record');
    handled.current = value ? String(value) : '';
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }
  useEffect(() => {
    if (savedRoute !== null && !form.isDirty()) {
      route(savedRoute);
      setSavedRoute(null);
    }
  }, [savedRoute, form.isDirty()]);
  function edit(row?: Row) {
    const values = row
      ? {
          title: row.title,
          location: row.location,
          body: row.body,
          geometry: roomGeometryOnly(row.data.geometry),
          openings: ((row.data.openings || []) as RoomOpening[]).map((item) => ({ ...item })),
        }
      : fresh();
    loadForm(form, values);
    setId(row?.id || null);
    setShowPoints(false);
    setOpened(true);
    version.current = row ? query.data?._versions?.['/api/companion/records/' + row.id] || '' : '';
  }
  useEffect(() => {
    const target = params.get('record');
    if (!target || handled.current === target || !query.data) return;
    handled.current = target;
    const row = rows.find((x) => String(x.id) === target);
    if (row && !opened) edit(row);
  }, [params.get('record'), query.dataUpdatedAt]);
  const { busy, send } = useApiAction({ notifyErrors: true });
  const recovery = useRecoveryDraft(
    'room:' + (id || 'new'),
    form.values,
    opened,
    form.isDirty(),
    (values) => form.setValues(values),
  );
  function save() {
    if (!valid || !openingsValid || !form.values.title.trim()) return;
    return send({
      request: () =>
        api(
          '/api/companion/records' + (id ? '/' + id : ''),
          id ? 'PATCH' : 'POST',
          {
            kind: 'room',
            title: form.values.title.trim(),
            location: form.values.location,
            body: form.values.body,
            data: {
              geometry: roomGeometryOnly(form.values.geometry),
              openings,
              document_ids: [],
            },
          },
          false,
          version.current ? { 'If-Match': version.current } : {},
        ),
      onDone: (result) => {
        recovery.clear();
        version.current = result._versions?.['/api/companion/records/' + result.record.id] || '';
        setId(result.record.id);
        form.resetDirty();
        setSavedRoute(result.record.id);
      },
      refresh: '/api/companion/records',
      success: 'Raum gespeichert.',
    });
  }
  function remove() {
    if (!id) return;
    return send({
      confirm:
        'Diesen Raum löschen? Bereits übernommene Grundrisse in Verlegeplänen und Fotos in der Fotobibliothek bleiben erhalten. Nur die Fotozuordnung zu diesem Raum wird gelöst.',
      request: () =>
        api(
          '/api/companion/records/' + id,
          'DELETE',
          undefined,
          false,
          version.current ? { 'If-Match': version.current } : {},
        ),
      onDone: () => setOpened(false),
      refresh: '/api/companion/records',
      success: 'Raum gelöscht.',
    });
  }
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={3}>Räume & Grundrisse</Title>
        <Button
          leftSection={<IconPlus size={16} />}
          onClick={() => {
            route(null);
            edit();
          }}
        >
          Raum anlegen
        </Button>
      </Group>
      <Text size="sm" c="dimmed">
        Grundrisse einmal erfassen und für weitere Planungen wiederverwenden.
      </Text>
      <SearchField
        placeholder="Raum oder Etage suchen"
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
      />
      <ErrorBox value={query.error} />
      <div className="companion-workshop-grid">
        {rows
          .filter((row) =>
            (row.title + ' ' + row.location)
              .toLocaleLowerCase()
              .includes(search.toLocaleLowerCase()),
          )
          .map((row) => {
            let area = '';
            try {
              area = number(inspect(row.data.geometry).area / 1e6) + ' m²';
            } catch {
              /* The editor can repair an old invalid contour. */
            }
            return (
              <UnstyledButton
                key={row.id}
                className="companion-workshop-card room-card"
                onClick={() => {
                  route(row.id);
                  edit(row);
                }}
              >
                <Group justify="space-between" wrap="nowrap">
                  <Text fw={600} size="sm" lineClamp={1}>
                    {row.title}
                  </Text>
                  <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                    {area}
                  </Text>
                </Group>
                <RoomPreview geometry={row.data.geometry} openings={row.data.openings} compact />
                <Text size="xs" c="dimmed" lineClamp={1}>
                  {row.location || 'Ohne Etage / Lage'}
                </Text>
              </UnstyledButton>
            );
          })}
      </div>
      {!query.isPending && !rows.length && (
        <Text size="sm" c="dimmed">
          Noch keine Räume erfasst. Lege deinen ersten Grundriss an.
        </Text>
      )}
      <Editor
        photoSource={id ? { type: 'companion', id } : null}
        opened={opened}
        headerActions={
          opened ? (
            <DraftTools
              name={'room:' + (id || 'new')}
              value={form.values}
              onRestore={(values) => form.setValues(values)}
              disabled={busy}
            />
          ) : undefined
        }
        title={id ? 'Raum bearbeiten' : 'Raum anlegen'}
        size="min(1150px, calc(96vw / var(--phb-ui-zoom, 1)))"
        recovery={recovery}
        dirty={form.isDirty()}
        busy={busy}
        onClose={() => setOpened(false)}
      >
        <Stack>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput label="Raumname" maxLength={200} {...form.getInputProps('title')} />
            <TextInput
              label="Etage / Lage (optional)"
              maxLength={200}
              {...form.getInputProps('location')}
            />
          </SimpleGrid>
          <div className="tile-planner-grid">
            <RoomGeometryFields
              value={form.values.geometry}
              onChange={(g) => form.setFieldValue('geometry', g)}
              busy={busy}
              showPoints={showPoints}
              setShowPoints={setShowPoints}
            />
            <RoomPreview geometry={form.values.geometry} openings={openings} />
          </div>
          <RoomOpeningsFields
            geometry={form.values.geometry}
            value={openings}
            onChange={(next) => form.setFieldValue('openings', next)}
            busy={busy}
          />
          <Textarea
            label="Notizen (optional)"
            maxLength={10000}
            autosize
            minRows={2}
            {...form.getInputProps('body')}
          />
          {id ? (
            <SourcePhotoSection type="companion" id={id} title="Fotos & Baufortschritt" />
          ) : (
            <Text size="sm" c="dimmed">
              Speichere den Raum zuerst. Danach kannst du hier Fotos zum Baufortschritt hochladen
              oder zuordnen.
            </Text>
          )}
          <Text size="xs" c="dimmed">
            Grundrissmaße ohne Abzug von Fugen. Rundungen sind angenähert; innere Aussparungen sind
            noch nicht enthalten.
          </Text>
          <Group justify="space-between">
            <div>
              {id && (
                <Button
                  variant="subtle"
                  color="red"
                  leftSection={<IconTrash size={16} />}
                  onClick={() => void remove()}
                >
                  Löschen
                </Button>
              )}
            </div>
            <Group gap="xs">
              {id && (
                <Button
                  variant="default"
                  disabled={form.isDirty() || busy}
                  onClick={() => navigate('/projektwerkstatt?tab=tiles&room=' + id)}
                >
                  Im Fliesenplan verwenden
                </Button>
              )}
              <Button
                loading={busy}
                disabled={
                  !valid || !openingsValid || !form.values.title.trim() || (!!id && !form.isDirty())
                }
                onClick={() => void save()}
              >
                Speichern
              </Button>
            </Group>
          </Group>
        </Stack>
      </Editor>
    </Stack>
  );
}
