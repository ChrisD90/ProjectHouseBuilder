import { PageHeader } from './page-layout';
import { ActionBar } from './ui';
import { useDisplaySettings } from './presentation';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Paper,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
  Tooltip,
  useMantineColorScheme,
} from '@mantine/core';
import { useApiAction } from './use-api-action';
import { useRecordEditor } from './use-record-editor';
import {
  IconArchive,
  IconArchiveOff,
  IconMoon,
  IconPencil,
  IconPlus,
  IconSun,
  IconTrash,
} from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { BrandLogo } from './brand';
import type { ProjectsResponse } from './contracts';
import { Editor, ErrorBox, Row, api, money } from './core';
const empty: Row = {
  title: '',
  kind: 'Sanierung',
  description: '',
  template: '',
  start_date: new Date().toLocaleDateString('sv-SE'),
};
export function ProjectDashboard() {
  useDisplaySettings();
  const query = useQuery({
      queryKey: ['projects'],
      queryFn: () => api<ProjectsResponse>('/api/projects'),
      staleTime: 0,
    }),
    cache = useQueryClient();
  const [removing, setRemoving] = useState<Row | null>(null),
    [confirmation, setConfirmation] = useState(''),
    [showArchived, setShowArchived] = useState(false);
  // Dialog writes (edit, delete) show errors in the dialog; tile actions above the list.
  const dialog = useApiAction(),
    list = useApiAction();
  const busy = dialog.busy || list.busy,
    failure = dialog.failure,
    actionFailure = list.failure;
  const projects: Row[] = query.data?.projects || [];
  const active = projects.filter((project) => !project.archived);
  const archived = projects.filter((project) => project.archived);
  const editor = useRecordEditor<Row>({ empty }),
    { form, opened } = editor,
    id: number | null = editor.record?.id || null,
    { colorScheme, setColorScheme } = useMantineColorScheme();
  // The project list runs outside the app shell, so it guards unsaved input itself.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (busy || (opened && form.isDirty())) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });
  function open(row?: Row) {
    dialog.setFailure(null);
    editor.open(row || null);
  }
  function save() {
    const { title, kind, description, start_date } = form.values;
    const path = '/api/projects' + (id ? '/' + id : '');
    return dialog.send({
      request: () =>
        api(path, id ? 'PATCH' : 'POST', {
          title,
          kind,
          description,
          ...(!id ? { start_date, template: form.values.template || '' } : {}),
        }),
      onDone: editor.close,
      refresh: path,
      success: id ? 'Projekt gespeichert.' : 'Projekt angelegt. Du kannst es jetzt öffnen.',
    });
  }
  function archive(project: Row) {
    const path = '/api/projects/' + project.id;
    return list.send({
      request: () => api(path, 'PATCH', { archived: !project.archived }),
      refresh: path,
      onDone: () => setShowArchived(!project.archived),
      success: project.archived ? 'Projekt wiederhergestellt.' : 'Projekt archiviert.',
    });
  }
  function inspectRemoval(project: Row) {
    if (busy) return;
    dialog.setFailure(null);
    return list.run(async () => {
      const result = await api('/api/projects/' + project.id);
      setRemoving(result.project);
      setConfirmation('');
    });
  }
  function remove() {
    if (!removing?.can_delete || confirmation !== removing.title) return;
    const path = '/api/projects/' + removing.id;
    return dialog.send({
      request: async () => {
        try {
          return await api(path, 'DELETE', { confirmed: true, confirmation });
        } catch (error) {
          // The project may have changed meanwhile; show its current state.
          await cache.invalidateQueries({ queryKey: ['projects'] });
          throw error;
        }
      },
      onDone: () => setRemoving(null),
      refresh: path,
      success: 'Leeres Projekt gelöscht.',
    });
  }
  function tiles(rows: Row[]) {
    return (
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="lg">
        {rows.map((project) => (
          <Paper key={project.id} className="paper" style={{ padding: 0, overflow: 'hidden' }}>
            <Group justify="space-between" wrap="nowrap" p="md" pb={0}>
              <Badge variant="light" size="sm">
                {project.kind || 'Projekt'}
              </Badge>
              <Group gap={2} wrap="nowrap">
                <Tooltip label="Projekt bearbeiten">
                  <ActionIcon
                    aria-label={'Projekt bearbeiten: ' + project.title}
                    variant="subtle"
                    disabled={busy}
                    onClick={() => open(project)}
                  >
                    <IconPencil size={17} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip
                  label={project.archived ? 'Projekt wiederherstellen' : 'Projekt archivieren'}
                >
                  <ActionIcon
                    aria-label={
                      (project.archived ? 'Projekt wiederherstellen: ' : 'Projekt archivieren: ') +
                      project.title
                    }
                    variant="subtle"
                    disabled={busy}
                    onClick={() => void archive(project)}
                  >
                    {project.archived ? <IconArchiveOff size={17} /> : <IconArchive size={17} />}
                  </ActionIcon>
                </Tooltip>
                <Tooltip
                  label={
                    project.can_delete ? 'Leeres Projekt löschen' : 'Löschvoraussetzungen prüfen'
                  }
                  multiline
                  w={240}
                >
                  <span>
                    <ActionIcon
                      aria-label={'Projekt löschen: ' + project.title}
                      variant="subtle"
                      color="red"
                      disabled={busy}
                      onClick={() => void inspectRemoval(project)}
                    >
                      <IconTrash size={17} />
                    </ActionIcon>
                  </span>
                </Tooltip>
              </Group>
            </Group>
            <Anchor
              href={'/p/' + project.id + '/uebersicht'}
              underline="never"
              c="inherit"
              style={{ display: 'block', padding: 24 }}
            >
              <Title order={2} size="h3" style={{ overflowWrap: 'anywhere' }}>
                {project.title}
              </Title>
              <Text size="sm" c="dimmed" mt="xs" lineClamp={2} mih={42}>
                {project.description || 'Dein Arbeitsbereich für Planung, Kosten und Unterlagen.'}
              </Text>
              <Progress
                value={project.tasks ? (project.completed / project.tasks) * 100 : 0}
                mt="lg"
                size={5}
              />
              <SimpleGrid cols={3} mt="md" spacing="xs">
                <div>
                  <Text size="xs" c="dimmed">
                    Arbeitspakete
                  </Text>
                  <Text fw={600} size="sm">
                    {project.completed} / {project.tasks}
                  </Text>
                </div>
                <div>
                  <Text size="xs" c="dimmed">
                    Kostenprognose
                  </Text>
                  <Text fw={600} size="sm">
                    {money(project.forecast)}
                  </Text>
                </div>
                <div>
                  <Text size="xs" c="dimmed">
                    Offene To-dos
                  </Text>
                  <Text fw={600} size="sm">
                    {project.open_todos}
                  </Text>
                </div>
              </SimpleGrid>
              <Text size="sm" c="teal" mt="lg" fw={600}>
                Projekt öffnen →
              </Text>
            </Anchor>
          </Paper>
        ))}
      </SimpleGrid>
    );
  }
  return (
    <div
      style={{ minHeight: 'calc(100dvh / var(--phb-ui-zoom, 1))', background: 'var(--brand-bg)' }}
    >
      <div className="page" style={{ maxWidth: 1280, paddingTop: 36 }}>
        <Group justify="space-between" mb={42}>
          <Group gap="sm" className="app-header-brand">
            <BrandLogo />
          </Group>
          <Group gap="xs">
            {' '}
            <Tooltip label="Darstellung wechseln">
              <ActionIcon
                variant="default"
                size="lg"
                aria-label="Darstellung wechseln"
                onClick={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')}
              >
                {colorScheme === 'dark' ? <IconSun size={19} /> : <IconMoon size={19} />}
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>
        <PageHeader
          title="Deine Projekte"
          description="Haus, Garten oder ein einzelnes Gewerk – jedes Vorhaben hat seinen eigenen Platz."
        >
          <Button leftSection={<IconPlus size={17} />} disabled={busy} onClick={() => open()}>
            Neues Projekt
          </Button>
        </PageHeader>
        <ErrorBox value={query.error} />
        <ErrorBox value={actionFailure} />
        <Group mb="lg" gap="xs" aria-label="Projektauswahl">
          <Button
            variant={!showArchived ? 'filled' : 'default'}
            aria-pressed={!showArchived}
            onClick={() => setShowArchived(false)}
          >
            Aktive Projekte ({active.length})
          </Button>
          <Button
            variant={showArchived ? 'filled' : 'default'}
            leftSection={<IconArchive size={16} />}
            aria-pressed={showArchived}
            onClick={() => setShowArchived(true)}
          >
            Archivierte Projekte ({archived.length})
          </Button>
        </Group>
        {showArchived && (
          <Text size="sm" c="dimmed" mb="md">
            Archivierte Projekte bleiben zugänglich. Du kannst sie öffnen oder wieder in die aktiven
            Projekte aufnehmen.
          </Text>
        )}
        {tiles(showArchived ? archived : active)}
        {query.isPending && <Text c="dimmed">Projekte werden geladen …</Text>}
        {!query.isPending && !query.error && !(showArchived ? archived : active).length && (
          <Paper className="paper">
            <Text>
              {showArchived
                ? 'Keine archivierten Projekte.'
                : archived.length
                  ? 'Keine aktiven Projekte. Du kannst ein Projekt aus dem Archiv wiederherstellen oder ein neues anlegen.'
                  : 'Noch keine Projekte. Lege dein erstes Vorhaben an.'}
            </Text>
          </Paper>
        )}
        <Text c="dimmed" size="xs" mt="lg">
          Daten, Stammdaten und Projektsicherungen bleiben je Projekt getrennt. Die
          ChatGPT-Verbindung gilt für die gesamte Anwendung.
        </Text>
        <Editor
          title={
            removing?.can_delete ? 'Leeres Projekt löschen' : 'Projekt löschen – Voraussetzungen'
          }
          opened={!!removing}
          busy={busy}
          onClose={() => setRemoving(null)}
        >
          <Stack>
            {!removing?.can_delete && (
              <Alert color="yellow" title="Projekt enthält noch Daten">
                <Text size="sm">
                  Diese Daten müssen vor dem Löschen entfernt oder über den Projekt-Reset
                  zurückgesetzt werden:
                </Text>
                <ul>
                  {(removing?.data_sections || []).map((section: Row) => (
                    <li key={section.table}>
                      {section.label}: {section.count}
                    </li>
                  ))}
                </ul>
                <Anchor href={'/p/' + removing?.id + '/daten'}>
                  Daten & Sicherung im Projekt öffnen
                </Anchor>
              </Alert>
            )}
            <Text>
              {removing?.can_delete ? (
                <>
                  Das Projekt „{removing.title}“ (Nr. {removing.id}) wird endgültig gelöscht. Diese
                  Aktion kann nicht rückgängig gemacht werden. Vorhandene Projektsicherungen bleiben
                  erhalten.
                </>
              ) : (
                <>
                  Das Projekt „{removing?.title}“ bleibt erhalten. Sobald die oben aufgeführten
                  Daten entfernt sind, kannst du die Löschprüfung erneut öffnen.
                </>
              )}
            </Text>
            <Text size="sm" c="dimmed">
              Nur leere Projekte können gelöscht werden. Standardgewerke und Standardkategorien
              zählen nicht als eigene Daten.
            </Text>
            <TextInput
              label="Projekttitel zur Bestätigung"
              value={confirmation}
              onChange={(event) => setConfirmation(event.currentTarget.value)}
              disabled={busy || !removing?.can_delete}
              autoComplete="off"
            />
            <ErrorBox value={failure} />
            <ActionBar>
              <Button
                color="red"
                disabled={!removing?.can_delete || confirmation !== removing?.title}
                loading={busy}
                onClick={() => void remove()}
              >
                Endgültig löschen
              </Button>
            </ActionBar>
          </Stack>
        </Editor>
        <Editor
          {...editor.editorProps}
          title={id ? 'Projekt bearbeiten' : 'Neues Projekt'}
          busy={busy}
          onClose={editor.close}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Stack>
              <TextInput
                required
                label="Projekttitel"
                placeholder="Zum Beispiel: Garten neu gestalten"
                maxLength={160}
                {...form.getInputProps('title')}
              />
              <Select
                label="Art des Projekts"
                data={['Bauen', 'Sanierung', 'Umbau', 'Garten', 'Hof', 'Dach', 'Sonstiges']}
                {...form.getInputProps('kind')}
              />
              <Textarea
                label="Beschreibung (optional)"
                minRows={3}
                maxLength={2000}
                {...form.getInputProps('description')}
              />
              {!id && (
                <TextInput
                  required
                  type="date"
                  label="Geplanter Projektstart"
                  {...form.getInputProps('start_date')}
                />
              )}
              {!id && (
                <Select
                  label="Projektvorlage (optional)"
                  clearable
                  data={[
                    { value: 'garten', label: 'Garten' },
                    { value: 'dach', label: 'Dach' },
                    { value: 'renovierung', label: 'Renovierung' },
                  ]}
                  {...form.getInputProps('template')}
                />
              )}
              <Text size="sm" c="dimmed">
                Neue Projekte starten ohne Arbeitspakete, Angebote oder Buchungen. Standardgewerke
                und Kategorien stehen bereit; eine gewählte Vorlage ergänzt nur To-dos und eine
                Eigenleistungsplanung. Firmen legst du im Projekt an.
              </Text>
              <ErrorBox value={failure} />
              <ActionBar>
                <Button type="submit" loading={busy}>
                  {id ? 'Speichern' : 'Projekt anlegen'}
                </Button>
              </ActionBar>
            </Stack>
          </form>
        </Editor>
      </div>
    </div>
  );
}
