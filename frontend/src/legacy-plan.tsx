// Native dialogs for stored work packages and build phases of the retired construction
// schedule. The Gantt plan, AI planning and company suggestions are no longer offered; their
// data stays in the database and these dialogs keep the links from self-work, photos and
// to-dos (`?task_id=` / `?phase_id=`) working on every page.
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, Editor, ErrorBox, success, useConfirm, type Row } from './core';
import { useAsyncAction } from './use-async-action';
import { useRecordEditor } from './use-record-editor';
import { SourceWork } from './work';

const RETIRED_KEYS = ['legacy_schedule', 'schedule_job', 'firmenvorschlaege'];
const OPEN_STATUSES = ['Offen', 'In Arbeit', 'Pausiert'];

export function LegacyPlanDialogs() {
  const location = useLocation(),
    navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const taskId = Number(params.get('task_id')) || 0,
    phaseId = Number(params.get('phase_id')) || 0,
    retired = RETIRED_KEYS.some((key) => params.has(key));
  const project = useQuery({
    queryKey: ['legacy-plan'],
    queryFn: () => api('/api/project'),
    enabled: !!taskId || !!phaseId,
  });
  function drop(...keys: string[]) {
    const next = new URLSearchParams(location.search);
    keys.forEach((key) => next.delete(key));
    const search = next.toString();
    navigate(location.pathname + (search ? '?' + search : '') + location.hash, { replace: true });
  }
  function show(key: 'task_id' | 'phase_id', id: number) {
    const next = new URLSearchParams(location.search);
    next.delete('task_id');
    next.delete('phase_id');
    next.set(key, String(id));
    navigate(location.pathname + '?' + next.toString() + location.hash);
  }
  const data = project.data;
  const task = data?.tasks?.find((x: Row) => x.id === taskId) || null;
  const phase = data?.phases?.find((x: Row) => x.id === phaseId) || null;
  const missing = !!data && ((!!taskId && !task) || (!!phaseId && !phase));
  return (
    <>
      <TaskDialog
        task={task}
        project={data}
        onClose={() => drop('task_id')}
        onPhase={(id) => show('phase_id', id)}
      />
      <PhaseDialog
        phase={phase}
        project={data}
        onClose={() => drop('phase_id')}
        onTask={(id) => show('task_id', id)}
      />
      <Modal
        opened={missing || retired || (project.isError && (!!taskId || !!phaseId))}
        onClose={() => drop('task_id', 'phase_id', ...RETIRED_KEYS)}
        title={retired ? 'Bauzeitplan stillgelegt' : 'Eintrag nicht gefunden'}
        centered
      >
        <Stack>
          {project.isError ? (
            <ErrorBox value={project.error} />
          ) : retired ? (
            <Text size="sm">
              Der frühere Bauzeitplan mit Gantt-Ansicht, KI-Planung und Firmenvorschlägen wird nicht
              mehr angeboten. Gespeicherte Arbeitspakete und Bauphasen bleiben erhalten und lassen
              sich über Eigenleistungen, Fotos und To-dos weiter öffnen. Termine plant der
              Projektkalender.
            </Text>
          ) : (
            <Text size="sm">
              {taskId ? 'Dieses Arbeitspaket' : 'Diese Bauphase'} existiert in diesem Projekt nicht
              mehr.
            </Text>
          )}
          <Group justify="flex-end">
            <Button onClick={() => drop('task_id', 'phase_id', ...RETIRED_KEYS)}>Schließen</Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

type TaskValues = {
  name: string;
  status: string;
  planned_end: string;
  actual_start: string;
  actual_end: string;
  notes: string;
};
const emptyTask: TaskValues = {
  name: '',
  status: 'Offen',
  planned_end: '',
  actual_start: '',
  actual_end: '',
  notes: '',
};

function TaskDialog({
  task,
  project,
  onClose,
  onPhase,
}: {
  task: Row | null;
  project: Row | undefined;
  onClose: () => void;
  onPhase: (id: number) => void;
}) {
  const cache = useQueryClient(),
    ask = useConfirm();
  const editor = useRecordEditor<TaskValues, Row>({
    empty: emptyTask,
    toValues: (row) => ({
      name: row.name || '',
      status: row.status || 'Offen',
      planned_end: row.planned_end || '',
      actual_start: row.actual_start || '',
      actual_end: row.actual_end || '',
      notes: row.notes || '',
    }),
  });
  const { form } = editor;
  const action = useAsyncAction({
    onSuccess: () => cache.invalidateQueries({ queryKey: ['legacy-plan'] }),
  });
  const completed = task?.status === 'Erledigt';
  // Reload the form only when the record changed and nothing is being edited.
  useEffect(() => {
    if (task && !editor.dirty) editor.open(task);
    if (!task && editor.opened) editor.close();
  }, [task?.id, JSON.stringify(task)]);
  const contractor = project?.contractors?.find((x: Row) => x.id === task?.contractor_id);
  async function save() {
    if (!task || form.validate().hasErrors) return;
    // A completed package only accepts notes; the server refuses every other change.
    const body = completed ? { notes: form.values.notes } : form.values;
    if (await action.run(() => api('/api/tasks/' + task.id, 'PUT', body))) {
      form.resetDirty();
      success('Arbeitspaket gespeichert.');
    }
  }
  async function complete() {
    if (!task || !(await ask('Arbeitspaket „' + task.name + '“ abschließen?'))) return;
    if (await action.run(() => api('/api/tasks/' + task.id + '/complete', 'POST', {})))
      success('Arbeitspaket abgeschlossen.');
  }
  async function reopen() {
    if (
      !task ||
      !(await ask(
        'Abschluss zurücknehmen und das Arbeitspaket wieder bearbeiten? Der vorherige Status wird soweit dokumentiert wiederhergestellt.',
      ))
    )
      return;
    if (await action.run(() => api('/api/tasks/' + task.id + '/reopen', 'POST', { confirm: true })))
      success('Abschluss zurückgenommen.');
  }
  const facts: [string, React.ReactNode][] = task
    ? [
        ['ID', task.code],
        [
          'Bauphase',
          task.phase_id ? (
            <Anchor component="button" type="button" onClick={() => onPhase(task.phase_id)}>
              {task.phase}
            </Anchor>
          ) : (
            'Ohne Bauphase'
          ),
        ],
        ['Gewerk', task.trade || '—'],
        ['Ausführung', task.execution_type || '—'],
        ['Betrieb', contractor?.name || task.company || '—'],
        ['Dauer', task.duration + ' Kalendertage'],
        ['Vorgänger', task.predecessors?.join(', ') || '—'],
        ['Nachfolger', task.successors?.join(', ') || '—'],
      ]
    : [];
  return (
    <Editor
      {...editor.editorProps}
      opened={!!task && editor.opened}
      title={task ? 'Arbeitspaket · ' + task.code : 'Arbeitspaket'}
      busy={action.busy}
      saveError={action.failure}
      onClose={onClose}
      photoSource={task ? { type: 'task', id: task.id } : null}
      headerActions={task && <SourceWork type="task" id={task.id} compact />}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Stack>
          {completed && (
            <Alert color="teal" title="Abgeschlossen">
              Nur Notizen lassen sich ändern. Für andere Änderungen den Abschluss zurücknehmen.
            </Alert>
          )}
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" verticalSpacing={4}>
            {facts.map(([label, value]) => (
              <Group key={label} gap={6} wrap="nowrap" align="baseline">
                <Text size="sm" c="dimmed" miw={96}>
                  {label}
                </Text>
                <Text size="sm" component="div">
                  {value}
                </Text>
              </Group>
            ))}
          </SimpleGrid>
          <TextInput
            label="Tätigkeit / Arbeitspaket"
            required
            disabled={completed}
            {...form.getInputProps('name')}
          />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            {completed ? (
              <TextInput label="Status" value="Erledigt" disabled readOnly />
            ) : (
              <Select
                label="Status"
                data={OPEN_STATUSES}
                allowDeselect={false}
                {...form.getInputProps('status')}
              />
            )}
            <TextInput
              label="Geplantes Ende"
              type="date"
              disabled={completed}
              {...form.getInputProps('planned_end')}
            />
            <TextInput
              label="Ist-Start"
              type="date"
              disabled={completed}
              {...form.getInputProps('actual_start')}
            />
            <TextInput
              label="Ist-Ende"
              type="date"
              disabled={completed}
              {...form.getInputProps('actual_end')}
            />
          </SimpleGrid>
          <Textarea
            label="Notizen / Freigaben"
            autosize
            minRows={3}
            maxLength={3000}
            {...form.getInputProps('notes')}
          />
          <ErrorBox value={action.failure} />
          <Group justify="space-between">
            {completed ? (
              <Button variant="default" onClick={() => void reopen()} disabled={editor.dirty}>
                Abschluss zurücknehmen
              </Button>
            ) : (
              <Button variant="default" onClick={() => void complete()} disabled={editor.dirty}>
                Abschließen
              </Button>
            )}
            <Button type="submit" disabled={!editor.dirty}>
              Speichern
            </Button>
          </Group>
        </Stack>
      </form>
    </Editor>
  );
}

type PhaseValues = { title: string; start_date: string; end_date: string; description: string };
const emptyPhase: PhaseValues = { title: '', start_date: '', end_date: '', description: '' };

function PhaseDialog({
  phase,
  project,
  onClose,
  onTask,
}: {
  phase: Row | null;
  project: Row | undefined;
  onClose: () => void;
  onTask: (id: number) => void;
}) {
  const cache = useQueryClient(),
    ask = useConfirm();
  const editor = useRecordEditor<PhaseValues, Row>({
    empty: emptyPhase,
    toValues: (row) => ({
      title: row.title || '',
      start_date: row.start_date || '',
      end_date: row.end_date || '',
      description: row.description || '',
    }),
  });
  const { form } = editor;
  const action = useAsyncAction({
    onSuccess: () => cache.invalidateQueries({ queryKey: ['legacy-plan'] }),
  });
  useEffect(() => {
    if (phase && !editor.dirty) editor.open(phase);
    if (!phase && editor.opened) editor.close();
  }, [phase?.id, JSON.stringify(phase)]);
  const tasks: Row[] = (project?.tasks || []).filter((x: Row) => x.phase_id === phase?.id);
  const open = tasks.filter((x) => x.status !== 'Erledigt').length;
  async function save() {
    if (!phase || form.validate().hasErrors) return;
    if (await action.run(() => api('/api/phases/' + phase.id, 'PUT', form.values))) {
      form.resetDirty();
      success('Bauphase gespeichert.');
    }
  }
  async function complete() {
    if (
      !phase ||
      !(await ask(
        'Bauphase „' +
          phase.title +
          '“ abschließen? ' +
          (open
            ? open + ' offene Arbeitspakete werden dabei ebenfalls abgeschlossen.'
            : 'Alle Arbeitspakete sind bereits erledigt.'),
      ))
    )
      return;
    if (
      await action.run(() =>
        api('/api/phases/' + phase.id + '/complete', 'POST', { confirm: true }),
      )
    )
      success('Bauphase abgeschlossen.');
  }
  return (
    <Editor
      {...editor.editorProps}
      opened={!!phase && editor.opened}
      title={phase ? 'Bauphase · ' + phase.title : 'Bauphase'}
      busy={action.busy}
      saveError={action.failure}
      onClose={onClose}
      photoSource={phase ? { type: 'phase', id: phase.id } : null}
      headerActions={phase && <SourceWork type="phase" id={phase.id} compact />}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Stack>
          <TextInput label="Titel" required maxLength={80} {...form.getInputProps('title')} />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput
              label="Anfangsdatum"
              type="date"
              required
              {...form.getInputProps('start_date')}
            />
            <TextInput label="Enddatum" type="date" {...form.getInputProps('end_date')} />
          </SimpleGrid>
          <Textarea
            label="Beschreibung"
            autosize
            minRows={2}
            maxLength={1000}
            {...form.getInputProps('description')}
          />
          <Stack gap={4}>
            <Text size="sm" fw={600}>
              Arbeitspakete ({tasks.length})
            </Text>
            {tasks.map((x) => (
              <Group key={x.id} gap="xs" wrap="nowrap">
                <Anchor component="button" type="button" size="sm" onClick={() => onTask(x.id)}>
                  {x.code} · {x.name}
                </Anchor>
                <Badge size="xs" variant="light" color={x.status === 'Erledigt' ? 'teal' : 'gray'}>
                  {x.status}
                </Badge>
              </Group>
            ))}
            {!tasks.length && (
              <Text size="sm" c="dimmed">
                Keine Arbeitspakete zugeordnet.
              </Text>
            )}
          </Stack>
          <ErrorBox value={action.failure} />
          <Group justify="space-between">
            <Button
              variant="default"
              onClick={() => void complete()}
              disabled={editor.dirty || !!phase?.completed}
            >
              {phase?.completed ? 'Abgeschlossen' : 'Bauphase abschließen'}
            </Button>
            <Button type="submit" disabled={!editor.dirty}>
              Speichern
            </Button>
          </Group>
        </Stack>
      </form>
    </Editor>
  );
}
