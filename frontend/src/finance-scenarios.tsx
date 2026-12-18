import { useRecoveryDraft, RecoveryNotice, SaveStatus } from './recovery-draft';
import { ScenarioNumberInput } from './scenario-number-input';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconArrowLeft,
  IconCopy,
  IconGitCompare,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconWallet,
} from '@tabler/icons-react';
import { api, Editor, ErrorBox, money, type Row, useConfirm, useConfirmVisible } from './core';
import { PageHeader, Metrics } from './page-layout';
import { displayDateTime } from './presentation';
import { projectID } from './project-context';
import { useDirtyGuard } from './dirty-guard';
import { scenarioFundingAccounts } from './scenario-financing';
import { roundScenarioMoney } from './scenario-tax';
import { ScenarioSheet } from './scenario-sheet';
import './finance-scenarios.css';

const endpoint = '/api/finance-scenarios';
const allocationTotal = (values: Row) =>
  Object.values(values).reduce((sum: number, value) => sum + Number(value || 0), 0);
const editable = (row: Row) => ({
  revision: row.revision,
  title: row.title,
  notes: row.notes,
  lines: row.data.lines.map((line: Row) => ({
    id: line.id,
    title: line.title,
    amount: line.amount,
    enabled: line.enabled,
    kind: line.kind || 'expense',
    tax_rate: line.tax_rate ?? null,
    allocations: line.allocations,
  })),
  reserve: row.data.reserve,
});

export function FinanceScenarios() {
  const [params, setParams] = useSearchParams(),
    selected = Number(params.get('scenario')) || 0;
  const cache = useQueryClient(),
    ask = useConfirm();
  const query = useQuery({
    queryKey: ['finance-scenarios', projectID],
    queryFn: () => api(endpoint),
    staleTime: 0,
  });
  const [busy, setBusy] = useState(false),
    [failure, setFailure] = useState<unknown>(null),
    [compareIds, setCompareIds] = useState<number[]>([]),
    [comparison, setComparison] = useState<Row[] | null>(null);
  const lock = useRef(false),
    confirming = useConfirmVisible();
  const rows: Row[] = query.data?.scenarios || [];
  const choose = (id: number) => setParams(id ? { scenario: String(id) } : {});
  async function create(copy?: Row) {
    if (lock.current) return;
    const title = await ask({
      title: copy ? 'Szenario duplizieren' : 'Neues Szenario',
      message: copy
        ? 'Die Kopie erhält denselben Ausgangsstand und dieselbe Planung.'
        : 'Der aktuelle Projektstand wird als unveränderliche Basis übernommen. Planpositionen fügst du danach gezielt hinzu. Bereits bezahlte Kosten bleiben im Ausgangsstand enthalten.',
      initial: copy ? copy.title.slice(0, 110) + ' – Kopie' : 'Meine Variante',
    });
    if (typeof title !== 'string' || !title.trim() || lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const result = await api(endpoint, 'POST', {
        title: title.trim(),
        ...(copy ? { copy_id: copy.id } : {}),
      });
      await cache.invalidateQueries({ queryKey: ['finance-scenarios', projectID] });
      choose(result.scenario.id);
    } catch (e) {
      setFailure(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function compare() {
    if (compareIds.length !== 2 || lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailure(null);
    try {
      setComparison(
        await Promise.all(compareIds.map(async (id) => (await api(endpoint + '/' + id)).scenario)),
      );
    } catch (e) {
      setFailure(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function remove(row: Row) {
    if (
      lock.current ||
      !(await ask(
        'Szenario „' + row.title + '“ löschen? Die echten Projektdaten bleiben erhalten.',
      ))
    )
      return;
    lock.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await api(endpoint + '/' + row.id, 'DELETE', { revision: row.revision, confirm: true });
      setCompareIds((ids) => ids.filter((id) => id !== row.id));
      await cache.invalidateQueries({ queryKey: ['finance-scenarios', projectID] });
    } catch (e) {
      setFailure(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="page scenario-page">
      <ErrorBox value={failure || query.error} />
      {selected ? (
        <ScenarioDetail
          key={selected}
          id={selected}
          back={() => choose(0)}
          clone={(row) => void create(row)}
          outerBusy={busy}
        />
      ) : (
        <>
          <PageHeader
            title="Szenarien"
            description="Finanzielle Varianten durchspielen – unabhängig von Angeboten, Rechnungen und Buchungen."
          >
            <Button
              variant="default"
              leftSection={<IconGitCompare size={16} />}
              disabled={compareIds.length !== 2 || busy}
              loading={busy}
              onClick={() => void compare()}
            >
              Varianten vergleichen
            </Button>
            <Button
              leftSection={<IconPlus size={16} />}
              disabled={busy}
              onClick={() => void create()}
            >
              Neues Szenario
            </Button>
          </PageHeader>
          <Text size="xs" c="dimmed" mb="md">
            Für einen Vergleich zwei Szenarien markieren. Jedes Szenario behält seinen eigenen
            Ausgangsstand.
          </Text>
          {query.isPending && <Loader />}
          {!query.isPending && !rows.length && (
            <Paper withBorder p="xl">
              <Text fw={600}>Was wäre, wenn …?</Text>
              <Text size="sm" c="dimmed" mt="xs">
                Angebotspreise variieren, Eigenleistungen und freie Planpositionen ergänzen und
                Kredit oder Eigenkapital zuordnen. Deine echten Projektkosten bleiben unverändert.
              </Text>
              <Button mt="md" onClick={() => void create()} disabled={busy}>
                Erstes Szenario erstellen
              </Button>
            </Paper>
          )}
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
            {rows.map((row) => (
              <Paper key={row.id} withBorder p="md" className="scenario-card">
                <Group justify="space-between" wrap="nowrap">
                  <Checkbox
                    aria-label={row.title + ' vergleichen'}
                    checked={compareIds.includes(row.id)}
                    disabled={busy || (compareIds.length === 2 && !compareIds.includes(row.id))}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setCompareIds((ids) =>
                        checked ? [...ids, row.id] : ids.filter((id) => id !== row.id),
                      );
                    }}
                  />
                  <Tooltip label="Szenario löschen">
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      aria-label={row.title + ' löschen'}
                      disabled={busy}
                      onClick={() => void remove(row)}
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Tooltip>
                </Group>
                <UnstyledButton className="scenario-card-open" onClick={() => choose(row.id)}>
                  <Text fw={600} lineClamp={2}>
                    {row.title}
                  </Text>
                  <Text size="xl" fw={650} mt="sm">
                    {money(row.summary.total)}
                  </Text>
                  <Text size="xs" c="dimmed">
                    Gesamtkosten inkl. bereits bezahlt und Reserve
                  </Text>
                  <Text size="sm" mt="xs">
                    Noch zu finanzieren: {money(row.summary.required)}
                  </Text>
                  <Text size="xs" c="dimmed" mt="sm">
                    Ausgangsstand {displayDateTime(row.captured_at)}
                  </Text>
                </UnstyledButton>
                {row.summary.income > 0 && (
                  <Badge color="teal" variant="light" mt="sm">
                    Einnahmen: {money(row.summary.income)}
                  </Badge>
                )}
                {row.summary.gap > 0 && (
                  <Badge color="red" variant="light" mt="sm">
                    Finanzierungslücke: {money(row.summary.gap)}
                  </Badge>
                )}
              </Paper>
            ))}
          </SimpleGrid>
        </>
      )}
      <Modal
        opened={!!comparison}
        onClose={() => setComparison(null)}
        title="Szenarien vergleichen"
        size="xl"
        closeOnClickOutside={false}
        closeOnEscape={!confirming}
        trapFocus={!confirming}
      >
        {comparison && <ScenarioComparison rows={comparison} />}
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={() => setComparison(null)}>
            Schließen
          </Button>
        </Group>
      </Modal>
    </div>
  );
}

function ScenarioDetail({
  id,
  back,
  clone,
  outerBusy,
}: {
  id: number;
  back: () => void;
  clone: (row: Row) => void;
  outerBusy: boolean;
}) {
  const query = useQuery({
    queryKey: ['finance-scenario', projectID, id],
    queryFn: async () => (await api(endpoint + '/' + id)).scenario,
    staleTime: 0,
  });
  const cache = useQueryClient(),
    ask = useConfirm();
  const [saved, setSaved] = useState<Row | null>(null),
    [draft, setDraft] = useState<Row | null>(null),
    [summary, setSummary] = useState<Row | null>(null),
    [failure, setFailure] = useState<unknown>(null),
    [previewError, setPreviewError] = useState<unknown>(null),
    [calculating, setCalculating] = useState(false),
    [busy, setBusy] = useState(false),
    [allocation, setAllocation] = useState<string | null>(null);
  const lock = useRef(false);
  const accept = (row: Row) => {
    cache.setQueryData(['finance-scenario', projectID, id], row);
    setSaved(row);
    setDraft(editable(row));
    setSummary(row.summary);
    setPreviewError(null);
  };
  const signature = draft ? JSON.stringify(draft) : '',
    dirty = !!saved && signature !== JSON.stringify(editable(saved));
  useEffect(() => {
    if (query.data && (!saved || (!dirty && query.data.revision !== saved.revision)))
      accept(query.data);
  }, [query.data, saved, dirty]);
  useDirtyGuard(dirty);
  const recovery = useRecoveryDraft('scenario:' + id, draft || {}, !!draft, dirty, (values) =>
    setDraft(values),
  );
  useEffect(() => {
    if (!draft || !dirty) {
      setCalculating(false);
      setPreviewError(null);
      if (saved) setSummary(saved.summary);
      return;
    }
    let active = true;
    setCalculating(true);
    setPreviewError(null);
    const timer = window.setTimeout(() => {
      void api(endpoint + '/' + id + '/preview', 'POST', draft, false, {}, { readOnly: true })
        .then((result) => {
          if (active) setSummary(result.summary);
        })
        .catch((e) => {
          if (active) setPreviewError(e);
        })
        .finally(() => {
          if (active) setCalculating(false);
        });
    }, 350);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [signature, dirty, id]);
  async function save() {
    if (!draft || lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const response = await api(endpoint + '/' + id, 'PUT', draft);
      recovery.clear();
      accept(response.scenario);
      await cache.invalidateQueries({ queryKey: ['finance-scenarios', projectID] });
    } catch (e) {
      setFailure(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function reload() {
    if (
      lock.current ||
      (dirty &&
        !(await ask(
          'Ungespeicherte Szenarioänderungen verwerfen und den gespeicherten Stand laden?',
        )))
    )
      return;
    lock.current = true;
    setBusy(true);
    setFailure(null);
    try {
      accept((await api(endpoint + '/' + id)).scenario);
    } catch (e) {
      setFailure(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function applyPrice(change: Row) {
    if (
      !saved ||
      dirty ||
      lock.current ||
      !(await ask(
        'Den aktuellen Angebotswert in dieser Planposition übernehmen? Die eingefrorenen Zahlungen und Kontosalden bleiben unverändert.',
      ))
    )
      return;
    lock.current = true;
    setBusy(true);
    setFailure(null);
    try {
      accept(
        (
          await api(endpoint + '/' + id + '/offer-price', 'POST', {
            revision: saved.revision,
            line_id: change.line_id,
          })
        ).scenario,
      );
      await cache.invalidateQueries({ queryKey: ['finance-scenarios', projectID] });
    } catch (e) {
      setFailure(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const goBack = () => {
    if (!busy) back();
  };
  if (query.isPending || !draft || !saved || !summary)
    return (
      <>
        <ErrorBox value={query.error} />
        <Group>
          <Button variant="subtle" leftSection={<IconArrowLeft size={16} />} onClick={back}>
            Szenarien
          </Button>
          {query.isPending && <Loader />}
        </Group>
      </>
    );
  const updateLine = (lineId: string, patch: Row) =>
    setDraft(
      (value: Row | null) =>
        value && {
          ...value,
          lines: value.lines.map((line: Row) =>
            line.id === lineId ? { ...line, ...patch } : line,
          ),
        },
    );
  const original = new Map<string, Row>(saved.data.lines.map((line: Row) => [line.id, line]));
  const target =
    allocation === 'reserve'
      ? draft.reserve
      : draft.lines.find((line: Row) => line.id === allocation);
  const targetPaid =
    allocation === 'reserve' ? 0 : Number(original.get(allocation || '')?.paid || 0);
  const due =
    allocation === 'reserve'
      ? draft.reserve.mode === 'percent'
        ? (draft.lines
            .filter((line: Row) => line.enabled && line.kind !== 'income')
            .reduce(
              (sum: number, line: Row) =>
                sum + Math.max(0, Number(line.amount) - Number(original.get(line.id)?.paid || 0)),
              0,
            ) *
            Number(draft.reserve.value)) /
          100
        : Number(draft.reserve.value)
      : Math.max(0, Number(target?.amount || 0) - targetPaid);
  const disabled = busy || outerBusy;
  return (
    <>
      <PageHeader
        title={saved.title}
        description={
          'Planspiel · Ausgangsstand ' +
          displayDateTime(saved.captured_at) +
          ' · Echte Buchungen bleiben unverändert.'
        }
      >
        <Button
          variant="default"
          leftSection={<IconCopy size={16} />}
          disabled={disabled || dirty}
          onClick={() => clone(saved)}
        >
          Duplizieren
        </Button>
        <Tooltip label="Gespeichertes Szenario erneut laden">
          <ActionIcon
            size="lg"
            variant="default"
            aria-label="Szenario neu laden"
            disabled={disabled}
            onClick={() => void reload()}
          >
            <IconRefresh size={17} />
          </ActionIcon>
        </Tooltip>
      </PageHeader>
      <Group mb="sm" justify="space-between">
        <Button
          variant="subtle"
          size="compact-sm"
          leftSection={<IconArrowLeft size={16} />}
          disabled={disabled}
          onClick={() => void goBack()}
        >
          Szenarien
        </Button>
        <Group gap="xs">
          <Text
            size="xs"
            c="dimmed"
            className="scenario-calculation-status"
            role="status"
            aria-live="polite"
          >
            {calculating
              ? 'Berechnung wird aktualisiert …'
              : previewError
                ? 'Berechnung prüfen'
                : ''}
          </Text>
          <Badge
            variant="light"
            style={{ visibility: dirty ? 'visible' : 'hidden' }}
            aria-hidden={!dirty}
          >
            Ungespeicherte Änderungen
          </Badge>
        </Group>
      </Group>
      <ErrorBox value={failure || previewError} />
      <section className="scenario-metrics" aria-label="Szenariokennzahlen" aria-busy={calculating}>
        <Metrics
          loading={!!previewError}
          values={[
            ['Gesamtkosten', money(summary.total)],
            ['Noch zu finanzieren', money(summary.required)],
            ['EK verbleibend', money(summary.equity_remaining)],
            ['Kredit verbleibend', money(summary.credit_remaining)],
          ]}
        />
      </section>
      <Text size="xs" c="dimmed" mb="md">
        Die Kalkulation verwendet Bruttobeträge. Gesamtkosten = {money(saved.data.basis.paid)}{' '}
        bereits bezahlt + offene Planung + Reserve. Die Finanzierung wird nur für die offenen
        Planbeträge aufgeteilt.
      </Text>
      <RecoveryNotice draft={recovery} />
      <SaveStatus busy={busy} dirty={dirty} failure={failure} localAt={recovery.localAt} />
      {(draft.lines.some((line: Row) => line.enabled && line.kind === 'income') ||
        summary.income_remaining < 0) && (
        <Text size="sm" c="teal" mb="md">
          Geplante Einnahmen: {money(summary.income)} · noch unverplant:{' '}
          {money(summary.income_remaining)}. Sie senken den Finanzierungsbedarf, nicht die
          Gesamtkosten. Als Quelle „Geplante Einnahmen“ lassen sie sich den Ausgaben zuordnen.
        </Text>
      )}
      {saved.basis_changed && (
        <Alert color="blue" mb="md">
          Zahlungen oder Finanzierung im Projekt haben sich geändert. Dieses Szenario behält seinen
          Ausgangsstand. Für eine neue Finanzierungsbasis bitte ein neues Szenario erstellen; eine
          Kopie behält die bisherige Basis.
        </Alert>
      )}
      {saved.changes.length > 0 && (
        <Paper withBorder p="sm" mb="md">
          <Text size="sm" fw={600}>
            Geänderte Angebote
          </Text>
          {saved.changes.map((change: Row) => (
            <Group key={change.line_id} justify="space-between" mt="xs">
              <Text size="xs">
                {change.title}:{' '}
                {change.missing
                  ? 'im Projekt nicht mehr vorhanden; der Plan bleibt erhalten'
                  : 'aktueller Angebotswert ' + money(change.current_amount)}
              </Text>
              {!change.missing && (
                <Button
                  variant="light"
                  size="compact-xs"
                  disabled={disabled || dirty}
                  onClick={() => void applyPrice(change)}
                >
                  Angebotswert übernehmen
                </Button>
              )}
            </Group>
          ))}
          {dirty && (
            <Text size="xs" c="dimmed">
              Zum Übernehmen zuerst deine Planung speichern.
            </Text>
          )}
        </Paper>
      )}
      <Paper withBorder p="md" mb="md">
        <Group align="start" grow>
          <TextInput
            label="Szenariotitel"
            maxLength={120}
            value={draft.title}
            disabled={disabled}
            onChange={(event) => setDraft({ ...draft, title: event.currentTarget.value })}
          />
          <Textarea
            label="Notizen"
            maxLength={4000}
            autosize
            minRows={1}
            maxRows={4}
            value={draft.notes}
            disabled={disabled}
            onChange={(event) => setDraft({ ...draft, notes: event.currentTarget.value })}
          />
        </Group>
      </Paper>
      <Paper withBorder className="scenario-planning">
        <ScenarioSheet
          lines={draft.lines}
          original={original}
          accounts={saved.data.basis.accounts}
          disabled={disabled}
          updateLine={updateLine}
          onAdd={(value) => {
            if (typeof value === 'string' || Array.isArray(value)) {
              const ids = new Set(Array.isArray(value) ? value : [value]);
              const selected = draft.lines.filter((line: Row) => !line.enabled && ids.has(line.id));
              if (selected.length)
                setDraft({
                  ...draft,
                  lines: [
                    ...draft.lines.filter(
                      (line: Row) => !selected.some((chosen: Row) => chosen.id === line.id),
                    ),
                    ...selected.map((line: Row) => ({ ...line, enabled: true })),
                  ],
                });
            } else
              setDraft({
                ...draft,
                lines: [
                  ...draft.lines,
                  {
                    id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
                      x.toString(16).padStart(2, '0'),
                    ).join(''),
                    ...value,
                    enabled: true,
                    allocations: {},
                  },
                ],
              });
          }}
          onRemove={(line) => {
            if (original.get(line.id)?.source) updateLine(line.id, { enabled: false });
            else
              setDraft({ ...draft, lines: draft.lines.filter((item: Row) => item.id !== line.id) });
          }}
          onFinance={setAllocation}
        />
      </Paper>
      <Paper withBorder p="md" mt="md">
        <Group align="end" wrap="wrap">
          <Select
            label="Reserve für offene Planung"
            value={draft.reserve.mode}
            allowDeselect={false}
            data={[
              { value: 'percent', label: 'Prozentual' },
              { value: 'fixed', label: 'Fester Betrag' },
            ]}
            onChange={(value) => setDraft({ ...draft, reserve: { ...draft.reserve, mode: value } })}
            disabled={disabled}
          />
          <ScenarioNumberInput
            label={draft.reserve.mode === 'percent' ? 'Reserve (%)' : 'Reserve (€)'}
            value={draft.reserve.value}
            min={0}
            max={draft.reserve.mode === 'percent' ? 100 : undefined}
            decimalScale={2}
            hideControls
            onChange={(value) => setDraft({ ...draft, reserve: { ...draft.reserve, value } })}
            disabled={disabled}
          />
          <Button
            variant="light"
            disabled={disabled}
            leftSection={<IconWallet size={15} />}
            onClick={() => setAllocation('reserve')}
          >
            Reserve finanzieren
          </Button>
        </Group>
      </Paper>
      <details className="scenario-sources">
        <summary>Finanzierungsrahmen ansehen</summary>
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="xs" mt="sm">
          {summary.accounts.map((account: Row) => (
            <Paper key={account.key} withBorder p="sm">
              <Text fw={600} size="sm">
                {account.name}
              </Text>
              <Text size="xs" c="dimmed">
                {account.kind === 'loan'
                  ? 'Kredit'
                  : account.kind === 'income'
                    ? 'Geplanter Zufluss'
                    : 'Eigenkapital'}{' '}
                · Basis {money(account.available)}
              </Text>
              <Text size="sm" c={account.remaining < 0 ? 'red' : undefined}>
                Verbleibend {money(account.remaining)}
              </Text>
              {account.reserve > 0 && (
                <Text size="xs" c="dimmed">
                  Geschützte Reserve {money(account.reserve)}
                </Text>
              )}
            </Paper>
          ))}
        </SimpleGrid>
        {!summary.accounts.length && (
          <Text size="sm" c="dimmed">
            Im Ausgangsstand gibt es noch keine Kredite oder Eigenkapitalkonten. Positionen können
            trotzdem geplant werden; die Finanzierung bleibt offen.
          </Text>
        )}
      </details>
      {!previewError && (
        <Stack className="scenario-funding-notices" gap="xs" mt="md">
          {summary.gap > 0 && (
            <Alert color="red">
              Finanzierungslücke: {money(summary.gap)} nach Abzug der hinterlegten EK-Reserve.
            </Alert>
          )}
          {summary.unassigned > 0 && (
            <Alert color="yellow">
              {money(summary.unassigned)} der Planung sind noch keiner Finanzierungsquelle
              zugeordnet.
            </Alert>
          )}
          {summary.warnings.map((warning: string) => (
            <Alert key={warning} color="yellow">
              {warning}
            </Alert>
          ))}
        </Stack>
      )}
      <Group justify="flex-end" className="scenario-save-bar">
        <Button variant="default" disabled={disabled} onClick={() => void goBack()}>
          Schließen
        </Button>
        <Button
          disabled={disabled || !dirty || calculating || !!previewError}
          loading={busy}
          onClick={() => void save()}
        >
          Speichern
        </Button>
      </Group>
      {target && allocation && (
        <AllocationEditor
          key={allocation}
          title={allocation === 'reserve' ? 'Reserve finanzieren' : target.title + ' finanzieren'}
          due={due}
          accounts={scenarioFundingAccounts(draft, saved.data.basis.accounts, allocation)}
          initial={target.allocations}
          onClose={() => setAllocation(null)}
          onApply={(values) => {
            if (allocation === 'reserve')
              setDraft({ ...draft, reserve: { ...draft.reserve, allocations: values } });
            else updateLine(allocation, { allocations: values });
            setAllocation(null);
          }}
        />
      )}
    </>
  );
}

function AllocationEditor({
  title,
  due,
  accounts,
  initial,
  onClose,
  onApply,
}: {
  title: string;
  due: number;
  accounts: Row[];
  initial: Row;
  onClose: () => void;
  onApply: (value: Row) => void;
}) {
  const [values, setValues] = useState<Row>({ ...initial });
  const ask = useConfirm();
  const total = allocationTotal(values),
    excessive = Math.round(total * 100) > Math.round(due * 100),
    dirty = JSON.stringify(values) !== JSON.stringify(initial);
  useDirtyGuard(dirty);
  return (
    <Editor opened title={title} size="lg" dirty={dirty} onClose={onClose}>
      <Stack>
        <Text size="sm">
          Offener Bruttobetrag: <strong>{money(due)}</strong>. Nur die Verteilung in diesem Szenario
          wird geändert.
        </Text>
        {accounts.map((account) => {
          const left = roundScenarioMoney(
            Number(account.available_for_position) - Number(values[account.key] || 0),
          );
          const reserved = Number(account.reserve || 0);
          return (
            <Paper key={account.key} withBorder p="sm" data-funding-key={account.key}>
              <Group grow align="center">
                <div>
                  <Text size="sm" fw={600}>
                    {account.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {account.kind === 'loan'
                      ? 'Kredit'
                      : account.kind === 'income'
                        ? 'Geplanter Zufluss'
                        : 'Eigenkapital'}{' '}
                    · Ausgangsrahmen {money(account.available)}
                    {account.reserve > 0 ? ' · Reserve ' + money(account.reserve) : ''}
                  </Text>
                  <Text size="xs" c="dimmed">
                    Vor dieser Position verfügbar: {money(account.available_for_position)}
                  </Text>
                  <Text
                    size="sm"
                    fw={650}
                    c={left < 0 ? 'red' : left < reserved ? 'yellow' : 'teal'}
                    aria-live="polite"
                    aria-label={'Verbleibend auf ' + account.name}
                    data-funding-remaining
                  >
                    Rest nach Eingabe: {money(left)}
                  </Text>
                  {left < 0 && (
                    <Text size="xs" c="red">
                      Rahmen um {money(-left)} überschritten.
                    </Text>
                  )}
                  {left >= 0 && left < reserved && (
                    <Text size="xs" c="yellow">
                      Die hinterlegte EK-Reserve wird unterschritten.
                    </Text>
                  )}
                </div>
                <ScenarioNumberInput
                  aria-label={'Planbetrag aus ' + account.name}
                  min={0}
                  decimalScale={2}
                  hideControls
                  value={values[account.key] || 0}
                  onChange={(value) => setValues({ ...values, [account.key]: value || 0 })}
                />
              </Group>
            </Paper>
          );
        })}
        {!accounts.length && (
          <Alert>
            Es sind keine Finanzierungsquellen im Ausgangsstand vorhanden. Du kannst im Szenario
            geplante Einnahmen ergänzen; diese stehen danach als zusätzliche Quelle zur Verfügung.
          </Alert>
        )}
        <Text size="sm" c={excessive ? 'red' : undefined}>
          {excessive
            ? 'Aufteilung zu hoch: ' + money(total - due)
            : 'Noch nicht zugeordnet: ' + money(Math.max(0, due - total))}
        </Text>
        <Group justify="flex-end">
          <Button
            variant="default"
            onClick={async () => {
              if (!dirty || (await ask('Ungespeicherte Finanzierungsaufteilung verwerfen?')))
                onClose();
            }}
          >
            Schließen
          </Button>
          <Button disabled={excessive} onClick={() => onApply(values)}>
            Übernehmen
          </Button>
        </Group>
      </Stack>
    </Editor>
  );
}

function ScenarioComparison({ rows }: { rows: Row[] }) {
  const names = new Map<string, string>();
  const key = (line: Row) =>
    line.source
      ? line.source.kind + ':' + line.source.id
      : (line.kind === 'income' ? 'income:' : 'plan:') + line.title.trim().toLocaleLowerCase('de');
  for (const row of rows)
    for (const line of row.data.lines)
      if (line.enabled)
        names.set(key(line), (line.kind === 'income' ? 'Einnahme: ' : '') + line.title);
  const amounts = rows.map((row) => {
    const totals = new Map<string, number>();
    for (const line of row.data.lines)
      if (line.enabled)
        totals.set(
          key(line),
          (totals.get(key(line)) || 0) +
            (line.kind === 'income'
              ? -Number(line.amount)
              : Math.max(0, Number(line.amount) - Number(line.paid))),
        );
    return totals;
  });
  return (
    <Stack gap="sm">
      <SimpleGrid cols={2}>
        {rows.map((row) => (
          <Paper key={row.id} withBorder p="sm">
            <Text fw={600}>{row.title}</Text>
            <Text size="xs" c="dimmed">
              Ausgangsstand {displayDateTime(row.captured_at)}
            </Text>
            <Text fw={650} size="xl" mt="xs">
              {money(row.summary.total)}
            </Text>
            <Text size="sm">Noch zu finanzieren: {money(row.summary.required)}</Text>
            <Text size="sm">EK verbleibend: {money(row.summary.equity_remaining)}</Text>
            <Text size="sm">Kredit verbleibend: {money(row.summary.credit_remaining)}</Text>
            {row.summary.gap > 0 && (
              <Text size="sm" c="red">
                Finanzierungslücke: {money(row.summary.gap)}
              </Text>
            )}
          </Paper>
        ))}
      </SimpleGrid>
      <Text size="sm">
        Differenz der Gesamtkosten:{' '}
        <strong>{money(rows[1].summary.total - rows[0].summary.total)}</strong>
      </Text>
      <Text size="sm">
        Differenz des Finanzierungsbedarfs:{' '}
        <strong>{money(rows[1].summary.required - rows[0].summary.required)}</strong>
      </Text>
      <Text size="xs" c="dimmed">
        Verglichen werden offene Bruttobeträge. Einnahmen erscheinen mit Minuszeichen, da sie den
        Finanzierungsbedarf senken. Abweichende Ausgangsstände, bereits bezahlte Kosten und Reserven
        sind zusätzlich berücksichtigt.
      </Text>
      <ScrollArea>
        <Table miw={480}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Position</Table.Th>
              {rows.map((row) => (
                <Table.Th key={row.id}>{row.title}</Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {[...names].map(([id, title]) => (
              <Table.Tr key={id}>
                <Table.Td>{title}</Table.Td>
                {amounts.map((map, index) => (
                  <Table.Td key={index}>{map.has(id) ? money(map.get(id)!) : '–'}</Table.Td>
                ))}
              </Table.Tr>
            ))}
            <Table.Tr>
              <Table.Td>Reserve</Table.Td>
              {rows.map((row) => (
                <Table.Td key={row.id}>{money(row.summary.reserve)}</Table.Td>
              ))}
            </Table.Tr>
            <Table.Tr>
              <Table.Td>Bereits bezahlt</Table.Td>
              {rows.map((row) => (
                <Table.Td key={row.id}>{money(row.summary.paid)}</Table.Td>
              ))}
            </Table.Tr>
          </Table.Tbody>
        </Table>
      </ScrollArea>
    </Stack>
  );
}
