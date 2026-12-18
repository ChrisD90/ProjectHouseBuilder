import { MultilineText } from './ui';
import { GlossaryBrowser, glossaryEntries } from './glossary';
import { displayDate } from './presentation';
import {
  ActionIcon,
  Accordion,
  Badge,
  Button,
  Group,
  Loader,
  Paper,
  Popover,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { IconArrowRight, IconExternalLink, IconStar, IconX } from '@tabler/icons-react';
import { useLocalStorage } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { Suspense, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, Editor, ErrorBox, hasWrites, Row } from './core';
import { projectID } from './project-context';
import { workshopViews } from './workshop-catalog';
import { lazyPage } from './lazy-page';
import './workshop-quick-access.css';

const format = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 });
// Plan previews need the polygon library; load it only when such a favorite is opened.
const QuickRooms = lazyPage(() => import('./workshop-quick-plans'), 'QuickRooms');
const QuickTiles = lazyPage(() => import('./workshop-quick-plans'), 'QuickTiles');
const Calculator = lazyPage(() => import('./quantity-calculator'), 'Calculator');

const date = (value: string) => (value ? displayDate(value) : '');
const sanitize = (value: unknown) =>
  Array.isArray(value)
    ? [
        ...new Set(
          value.filter(
            (v): v is string =>
              typeof v === 'string' && workshopViews.some((view) => view.value === v),
          ),
        ),
      ]
    : [];
export function useWorkshopFavorites() {
  const [stored, setStored] = useLocalStorage<string[]>({
    key: 'phb-workshop-favorites:' + projectID,
    defaultValue: [],
    getInitialValueInEffect: false,
  });
  const values = sanitize(stored);
  return {
    values,
    toggle: (id: string) =>
      setStored((current) => {
        const valid = sanitize(current);
        return valid.includes(id) ? valid.filter((v) => v !== id) : [...valid, id];
      }),
  };
}

function QuickShopping() {
  const q = useQuery({
    queryKey: ['companion-shopping'],
    queryFn: () => api('/api/companion/shopping'),
  });
  if (q.isPending) return <Loader size="sm" />;
  const materials = (q.data?.materials || []).filter((row: Row) => row.status !== 'Vorhanden');
  return (
    <Stack gap="xs">
      <ErrorBox value={q.error} />
      {!materials.length && (
        <Text size="sm" c="dimmed">
          Keine offenen Materialbeschaffungen.
        </Text>
      )}
      {materials.map((row: Row) => (
        <Paper withBorder p="xs" key={row.key}>
          <Group justify="space-between">
            <Text size="sm" fw={600}>
              {row.title}
            </Text>
            <Badge variant="light" size="sm">
              {row.status}
            </Badge>
          </Group>
          <Text size="xs" c="dimmed">
            {format(row.quantity)} {row.unit}
            {row.unknown_quantity ? ' · Menge teilweise offen' : ''}
          </Text>
        </Paper>
      ))}
      <Accordion variant="contained">
        <Accordion.Item value="tools">
          <Accordion.Control>Werkzeuge ({q.data?.tools?.length || 0})</Accordion.Control>
          <Accordion.Panel>
            {(q.data?.tools || []).map((row: Row, index: number) => (
              <Text key={index} size="sm">
                {row.title}
                {row.quantity ? ' · ' + row.quantity + ' ' + (row.unit || '') : ''}
              </Text>
            ))}
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </Stack>
  );
}

function QuickKnowledge({ data }: { data: Row }) {
  const [search, setSearch] = useState('');
  return (
    <GlossaryBrowser
      entries={glossaryEntries(data)}
      categories={data.glossary_categories || []}
      search={search}
      onSearchChange={setSearch}
      compact
    />
  );
}

function QuickRecords({ view, data }: { view: string; data: Row }) {
  if (view === 'templates')
    return (
      <Accordion>
        {(data.templates || []).map((row: Row) => (
          <Accordion.Item value={row.id} key={row.id}>
            <Accordion.Control>{row.title}</Accordion.Control>
            <Accordion.Panel>
              <Stack gap="xs">
                {row.steps.map((step: string, index: number) => (
                  <Text size="sm" key={index}>
                    {index + 1}. {step}
                  </Text>
                ))}
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
    );
  const kind = (
    { journal: 'journal', defect: 'defect', house: 'house', funding: 'reminder' } as Record<
      string,
      string
    >
  )[view];
  const rows = (data.records || [])
    .filter((row: Row) => row.kind === kind && row.status !== 'Archiviert')
    .sort((a: Row, b: Row) =>
      view === 'journal'
        ? (b.day || '').localeCompare(a.day || '')
        : (a.until || '9999').localeCompare(b.until || '9999'),
    );
  return (
    <Stack gap="xs">
      {!rows.length && (
        <Text size="sm" c="dimmed">
          Noch keine Einträge in diesem Bereich.
        </Text>
      )}
      {rows.map((row: Row) => (
        <Paper withBorder p="sm" key={row.id}>
          <Group justify="space-between" align="start">
            <Text fw={600} size="sm">
              {row.title}
            </Text>
            <Badge size="sm" variant="light">
              {row.status}
            </Badge>
          </Group>
          <Text size="xs" c="dimmed">
            {[
              row.location,
              date(row.day),
              row.until ? 'Frist: ' + date(row.until) : '',
              row.data?.document_ids?.length ? row.data.document_ids.length + ' Unterlagen' : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {row.body && (
            <MultilineText size="sm" mt={4}>
              {row.body}
            </MultilineText>
          )}
        </Paper>
      ))}
      {view === 'funding' && !!data.references?.funding?.length && (
        <Accordion>
          <Accordion.Item value="funding">
            <Accordion.Control>
              Erfasste Förderungen ({data.references.funding.length})
            </Accordion.Control>
            <Accordion.Panel>
              {data.references.funding.map((row: Row) => (
                <Text size="sm" key={row.id}>
                  {row.title}
                </Text>
              ))}
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      )}
    </Stack>
  );
}

function QuickView({ view }: { view: string }) {
  const q = useQuery({
    queryKey: ['companion'],
    queryFn: () => api('/api/companion'),
    enabled: view !== 'tools' && view !== 'shopping',
  });
  if (view === 'tools') return <Calculator />;
  if (view === 'shopping') return <QuickShopping />;
  if (q.isPending) return <Loader size="sm" />;
  if (q.error) return <ErrorBox value={q.error} />;
  const data = q.data || {};
  if (view === 'rooms') return <QuickRooms records={data.records || []} />;
  if (view === 'tiles' || view === 'osb')
    return <QuickTiles records={data.records || []} osb={view === 'osb'} />;
  if (view === 'knowledge') return <QuickKnowledge data={data} />;
  return <QuickRecords view={view} data={data} />;
}

export function WorkshopQuickAccess() {
  const favorites = useWorkshopFavorites(),
    navigate = useNavigate();
  const [menu, setMenu] = useState(false),
    [active, setActive] = useState<string | null>(null);
  const views = workshopViews.filter((view) => favorites.values.includes(view.value));
  const selected = workshopViews.find((view) => view.value === active);
  const close = () => {
    if (!hasWrites()) setActive(null);
  };
  return (
    <>
      <Popover
        opened={menu}
        onChange={setMenu}
        position="bottom-end"
        width={320}
        shadow="md"
        withinPortal
        zIndex={330}
      >
        <Popover.Target>
          <Tooltip label="Werkstatt-Favoriten">
            <ActionIcon
              size="lg"
              variant="default"
              aria-label="Werkstatt-Schnellzugriff"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              <IconStar size={18} fill={views.length ? 'currentColor' : 'none'} />
            </ActionIcon>
          </Tooltip>
        </Popover.Target>
        <Popover.Dropdown
          style={{
            maxHeight: 'calc(70dvh / var(--phb-ui-zoom, 1))',
            overflowY: 'auto',
            maxWidth: 'calc(calc(100vw / var(--phb-ui-zoom, 1)) - 20px)',
          }}
        >
          <Stack gap="xs">
            <Text fw={600} size="sm">
              Werkstatt-Schnellzugriff
            </Text>
            {!views.length && (
              <>
                <Text size="sm" c="dimmed">
                  Markiere Werkstattkacheln mit dem Stern, um sie hier schnell zu öffnen.
                </Text>
                <Button
                  size="xs"
                  variant="light"
                  onClick={() => {
                    setMenu(false);
                    navigate('/projektwerkstatt');
                  }}
                >
                  Zur Projektwerkstatt
                </Button>
              </>
            )}
            {views.map((view) => (
              <Group key={view.value} gap="xs" wrap="nowrap">
                <UnstyledButton
                  className="workshop-favorite-link"
                  onClick={() => {
                    setMenu(false);
                    setActive(view.value);
                  }}
                >
                  <view.icon size={18} />
                  <Text size="sm">{view.label}</Text>
                  <IconArrowRight size={15} />
                </UnstyledButton>
                <ActionIcon
                  variant="subtle"
                  size="sm"
                  aria-label={view.label + ' aus Favoriten entfernen'}
                  title="Aus Favoriten entfernen"
                  onClick={() => favorites.toggle(view.value)}
                >
                  <IconX size={14} />
                </ActionIcon>
              </Group>
            ))}
          </Stack>
        </Popover.Dropdown>
      </Popover>
      <Editor
        opened={!!selected}
        title={'Schnellzugriff · ' + (selected?.label || 'Werkstatt')}
        size="min(680px, calc(96vw / var(--phb-ui-zoom, 1)))"
        zIndex={250}
        onClose={close}
        className="workshop-quick-dialog"
      >
        {selected && (
          <Stack gap="sm">
            <Suspense fallback={<Loader size="sm" />}>
              <QuickView key={selected.value} view={selected.value} />
            </Suspense>
            <Group justify="flex-end">
              <Button
                variant="default"
                size="xs"
                leftSection={<IconExternalLink size={15} />}
                onClick={() => {
                  if (hasWrites()) return;
                  setActive(null);
                  navigate('/projektwerkstatt?tab=' + selected.value);
                }}
              >
                Vollständige Ansicht öffnen
              </Button>
            </Group>
          </Stack>
        )}
      </Editor>
    </>
  );
}
