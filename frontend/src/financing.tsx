import {
  Accordion,
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  FileInput,
  Group,
  Loader,
  Paper,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { IconPlus, IconReceipt, IconX } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, Editor, error as notifyError, money, success, useConfirm, type Row } from './core';
import { refreshAfterMutation } from './data-sync';
import { AmountInput } from './form-fields';
import { DrawdownEditor, PayoutConfirmation, today } from './financing-drawdown';
import { LoanEditor, type LoanScan } from './financing-loan';
import {
  creditActivity,
  drawdownActions,
  drawdownMilestone,
  expenseTotals,
  fileLink,
  fundedReceipts,
  groupApplications,
  pendingDrawdowns,
  unassignedReceipts,
  UNASSIGNED_WARNING,
  type Drawdown,
  type Equity,
  type Finance,
  type HistoryRow,
  type Loan,
} from './financing-model';
import { CreditActivity, UsageEditor, type CreditChoice } from './financing-usage';
import { PageHeader } from './page-layout';
import { projectID } from './project-context';
import type { OverviewReceipt, ReceiptOverviewData } from './receipt-overview';
import { useDialogRouteCleanup } from './ui';
import { useAsyncAction } from './use-async-action';
import { useRecordEditor } from './use-record-editor';

const loadFinance = async (): Promise<Finance> => {
  const [finance, drawdowns] = await Promise.all([
    api<Finance>('/api/financing'),
    api<{ drawdowns: Drawdown[] }>('/api/financing/drawdowns'),
  ]);
  return { ...finance, drawdowns: drawdowns.drawdowns || [] };
};
const EVENT_KINDS: Record<string, string> = {
  loan_drawdown: 'Kreditauszahlung',
  loan_repayment: 'Tilgung',
  loan_interest: 'Zinsen',
  loan_fee: 'Gebühren',
  equity_deposit: 'Eigenkapital-Zugang',
  equity_withdrawal: 'Eigenkapital-Entnahme',
};
const PAYOUT_LABELS: Record<string, string> = {
  own_account: 'Eigenes Konto',
  direct: 'Direktzahlung',
  reimbursement: 'Eigenkapitalerstattung',
};
const STATUS_COLORS: Record<string, string> = {
  Entwurf: 'gray',
  Eingereicht: 'blue',
  'Teilweise ausgezahlt': 'yellow',
  Ausgezahlt: 'teal',
  Bestätigt: 'teal',
  Verwendet: 'teal',
  Abgelehnt: 'red',
  Zurückgenommen: 'gray',
};

/** Loans, equity, drawdowns and their usage. Every booking runs through the financing API. */
export function Financing() {
  const cache = useQueryClient();
  const query = useQuery({ queryKey: ['financing', projectID], queryFn: loadFinance });
  const finance = query.data;
  const refresh = () => refreshAfterMutation(cache, '/api/financing');
  const ask = useConfirm();
  const [params, setParams] = useSearchParams();
  const [loanEditor, setLoanEditor] = useState<{ id: number | null; scan: LoanScan | null } | null>(
    null,
  );
  const [activity, setActivity] = useState<number | null | undefined>(undefined);
  const [usage, setUsage] = useState<number | null>(null);
  const [drawdown, setDrawdown] = useState<{
    loanId: number | null;
    draft: Drawdown | null;
  } | null>(null);
  const [payout, setPayout] = useState<Drawdown | null>(null);
  const [manualLoan, setManualLoan] = useState<{ id: number; at: number } | null>(null);
  const equity = useRecordEditor({
    empty: {
      name: '',
      opening_balance: '' as number | string,
      reserve: 0 as number | string,
      notes: '',
    },
    toValues: (row: Equity) => ({ ...row, notes: row.notes || '' }),
  });
  useDialogRouteCleanup(!!loanEditor, ['loan_id', 'loan_scan']);
  useDialogRouteCleanup(equity.opened, ['equity_id']);
  const book = useAsyncAction({ onError: notifyError });

  // Deep links: an import review, a loan or an equity account.
  const scanId = Number(params.get('loan_scan')),
    loanParam = Number(params.get('loan_id')),
    equityParam = Number(params.get('equity_id'));
  useEffect(() => {
    if (!finance) return;
    if (scanId > 0 && loanEditor?.scan?.id !== scanId) {
      api<Row>('/api/import-jobs/' + scanId + '/loan-review')
        .then((data) =>
          setLoanEditor({
            id: data.loan_id || null,
            scan: {
              id: scanId,
              values: data.values || {},
              fields: data.fields || {},
              warnings: data.warnings || [],
              overwrite: !!data.overwrite,
              reviewed: !!data.reviewed,
            },
          }),
        )
        .catch(notifyError);
    } else if (!scanId && loanParam && !loanEditor && finance.loans.some((l) => l.id === loanParam))
      setLoanEditor({ id: loanParam, scan: null });
    else if (equityParam && !equity.opened) {
      const row = finance.equity.find((x) => x.id === equityParam);
      if (row) equity.open(row);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finance, scanId, loanParam, equityParam]);

  // Show the open loan in the URL once the dialog has its saved, clean state.
  const openLoan = loanEditor?.id;
  useEffect(() => {
    // An unsaved AI review stays on its loan_scan link until it is saved.
    if (!openLoan || (loanEditor?.scan && !loanEditor.scan.reviewed)) return;
    if (loanParam === openLoan && !scanId) return;
    const next = new URLSearchParams(params);
    next.delete('loan_scan');
    next.set('loan_id', String(openLoan));
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openLoan, loanEditor?.scan?.reviewed]);
  const history = useMemo(() => (finance ? creditActivity(finance) : null), [finance]);
  if (query.isError)
    return <Alert color="red">Finanzierung nicht geladen: {String(query.error)}</Alert>;
  if (!finance || !history)
    return (
      <Group justify="center" p="xl">
        <Loader />
      </Group>
    );
  const loanById = (id: number) => finance.loans.find((l) => l.id === id);

  async function showReceipts(
    data: Omit<ReceiptOverviewData, 'receipts'>,
    amounts: Map<number, number>,
    bookedOnly = false,
  ) {
    const all = await api<Row>('/api/receipts');
    const receipts: OverviewReceipt[] = (Array.isArray(all) ? all : all.receipts)
      .filter((r: Row) => amounts.has(r.id) && (!bookedOnly || r.status === 'Gebucht'))
      .map((r: Row) => ({
        id: r.id,
        number: r.invoice_number || r.filename || 'Beleg #' + r.id,
        supplier: r.supplier || 'Ohne Lieferant',
        date: r.document_date,
        status: r.status,
        billing_type: r.billing_type,
        kind: r.kind,
        gross: Number(r.gross_amount) || 0,
        amount: Number(r.counted_amount) || 0,
        paid: Number(r.paid_amount) || 0,
        source_amount: amounts.get(r.id),
      }));
    const total = receipts.reduce((sum, r) => sum + (r.source_amount || 0), 0);
    (window as any).PHBReactBridge.receipts.open({
      ...data,
      receipts,
      summary: data.summary && [[data.summary[0][0], total]],
    });
  }
  const accountReceipts = (source: 'loan' | 'equity', account: Loan | Equity) =>
    book.run(async () => {
      const current = await loadFinance();
      cache.setQueryData(['financing', projectID], current);
      await showReceipts(
        {
          title: 'Rechnungen · ' + account.name,
          sourceLabel: source === 'loan' ? 'Aus diesem Kredit' : 'Aus diesem Konto',
          emptyText:
            'Dieser Finanzierungsquelle sind noch keine Rechnungen oder Belege zugeordnet.',
        },
        fundedReceipts(current, source, account.id),
      );
    });
  const openUnassigned = () =>
    book.run(async () => {
      const current = await loadFinance();
      await showReceipts(
        {
          title: 'Belege ohne Finanzierungszuordnung',
          sourceLabel: 'Nicht zugewiesen',
          editMode: 'financing',
          summary: [['Nicht zugewiesen', 0]],
          emptyText:
            'Alle bezahlten Rechnungsbeträge sind bereits einer Finanzierungsquelle zugeordnet.',
        },
        unassignedReceipts(current),
        true,
      );
    });
  /** One confirmed write from a list row, followed by a refresh and a message. */
  const write = (question: string | null, request: () => Promise<unknown>, message: string) =>
    book.run(async () => {
      if (question && !(await ask(question))) return;
      await request();
      await refresh();
      success(message);
    });
  const erase = (path: 'events' | 'payments', id: number) =>
    write(
      'Diese Buchung wirklich entfernen? Die Summen werden entsprechend neu berechnet.',
      () => api('/api/financing/' + path + '/' + id, 'DELETE'),
      'Buchung entfernt.',
    );
  const actions: HistoryActions = {
    erase,
    reverseUsage: (id) =>
      write(
        'Diese Kreditverwendung zurücknehmen? Zugehörige Zahlungszuordnungen werden gemeinsam wiederhergestellt.',
        () => api('/api/financing/usages/' + id, 'DELETE'),
        'Kreditverwendung wurde zurückgenommen.',
      ),
    undoDrawdown: (d) => {
      const booked = drawdownActions(d).booked;
      return write(
        booked
          ? 'Diese ausgezahlte Kreditsumme zurücknehmen? Kreditbuchung und alle dadurch umgebuchten Finanzierungsquellen werden gemeinsam wiederhergestellt; der Vorgang bleibt in der Historie.'
          : 'Diesen Mittelabruf zurücknehmen? Der Vorgang bleibt mit dem Status „Zurückgenommen“ in der Historie.',
        () => api('/api/financing/drawdowns/' + d.id, 'DELETE'),
        booked
          ? 'Buchung und Umbuchungen wurden gemeinsam zurückgenommen.'
          : 'Mittelabruf wurde zurückgenommen.',
      );
    },
    rejectDrawdown: (d) =>
      book.run(async () => {
        const reason = await ask({ message: 'Ablehnungsgrund der Bank (optional):', initial: '' });
        if (reason === false) return;
        await api('/api/financing/drawdowns/' + d.id + '/reject', 'POST', { reason });
        await refresh();
        success('Mittelabruf als abgelehnt dokumentiert.');
      }),
    confirmDrawdown: (d) =>
      book.run(async () => setPayout(await api<Drawdown>('/api/financing/drawdowns/' + d.id))),
    resumeDrawdown: (d) =>
      book.run(async () =>
        setDrawdown({
          loanId: d.loan_id,
          draft: await api<Drawdown>('/api/financing/drawdowns/' + d.id),
        }),
      ),
  };
  function choose(choice: CreditChoice, loanId: number) {
    setActivity(undefined);
    if (choice === 'drawdown') setDrawdown({ loanId, draft: null });
    else if (choice === 'usage') setUsage(loanId);
    else setManualLoan({ id: loanId, at: Date.now() });
  }
  const s = finance.summary,
    totals = expenseTotals(finance),
    pending = pendingDrawdowns(finance.drawdowns);
  const frame = Number(s.loan_frame) || 0,
    remaining = Number(s.loan_remaining_budget) || 0,
    left = Math.max(0, Math.min(frame, remaining));
  return (
    <Stack gap="lg">
      <PageHeader
        title="Kredite & Eigenkapital"
        description="Auszahlungen, Verwendungen und Restbeträge nachvollziehbar steuern."
      >
        <Button disabled={!finance.loans.length} onClick={() => setActivity(null)}>
          + Kredit nutzen
        </Button>
      </PageHeader>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="sm" aria-label="Finanzierungsübersicht">
        <Tile
          label="Restbudget Kredite"
          value={money(remaining)}
          hint={frame > 0 ? 'von ' + money(frame) + ' Kreditrahmen' : 'Noch kein Kredit angelegt'}
        >
          <div
            role="progressbar"
            title="Grün: verbleibendes Budget. Grau: bereits verbraucht."
            aria-label="Verbleibendes Kreditbudget"
            aria-valuemin={0}
            aria-valuemax={frame || 1}
            aria-valuenow={left}
            aria-valuetext={money(remaining) + ' von ' + money(frame) + ' verbleibend'}
          >
            <Progress
              mt={6}
              color="teal"
              value={frame > 0 ? (left / frame) * 100 : 0}
              aria-hidden
            />
          </div>
        </Tile>
        <Tile
          label="Rechnungen aus Eigenkapital"
          value={totals.equity === null ? 'Nicht verfügbar' : money(totals.equity)}
          hint="Aktuell zugeordnete Rechnungszahlungen"
        />
        <Tile
          label="Mittelabrufe in Prüfung"
          value={money(pending.amount)}
          hint={
            pending.count
              ? pending.count +
                ' ' +
                (pending.count === 1 ? 'Abruf wartet' : 'Abrufe warten') +
                ' auf Bankbestätigung'
              : 'Keine offenen Mittelabrufe'
          }
        />
        <Tile
          label="Summe der Ausgaben"
          value={totals.total === null ? 'Nicht verfügbar' : money(totals.total)}
          hint="EK-Rechnungen + ausgezahlte Kreditmittel"
        />
      </SimpleGrid>
      {!!s.warnings.length && (
        <Stack gap="xs" aria-live="polite">
          {s.warnings.map((warning) => (
            <Alert key={warning} color="yellow" title={undefined}>
              <Group justify="space-between" gap="xs">
                <span>⚠ {warning}</span>
                {warning === UNASSIGNED_WARNING && (
                  <Button
                    size="compact-sm"
                    variant="light"
                    color="yellow"
                    onClick={openUnassigned}
                    loading={book.busy}
                  >
                    Belege prüfen ({unassignedReceipts(finance).size}) →
                  </Button>
                )}
              </Group>
            </Alert>
          ))}
        </Stack>
      )}
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Panel
          title="Kredite"
          text="Rahmen, Auszahlung und Verwendung auf einen Blick."
          addLabel="Kredit hinzufügen"
          onAdd={() => setLoanEditor({ id: null, scan: null })}
        >
          {finance.loans.length ? (
            finance.loans.map((loan) => (
              <LoanCard
                key={loan.id}
                loan={loan}
                pending={pendingDrawdowns(finance.drawdowns, loan.id).amount}
                count={history.counts.get(loan.id) || 0}
                receipts={fundedReceipts(finance, 'loan', loan.id).size}
                onReceipts={() => accountReceipts('loan', loan)}
                onUse={() => setActivity(loan.id)}
                onEdit={() => setLoanEditor({ id: loan.id, scan: null })}
              />
            ))
          ) : (
            <Text size="sm">Noch kein Kredit erfasst.</Text>
          )}
        </Panel>
        <Panel
          title="Eigenkapital"
          text="Kontostand und gewünschte Sicherheitsreserve verwalten."
          addLabel="Eigenkapital hinzufügen"
          onAdd={() => equity.open(null)}
        >
          {finance.equity.length ? (
            finance.equity.map((account) => (
              <Paper
                key={account.id}
                withBorder
                p="sm"
                radius="md"
                aria-label={'Eigenkapital ' + account.name}
              >
                <Group justify="space-between" align="flex-start" wrap="nowrap">
                  <div>
                    <Title order={3}>{account.name}</Title>
                    <Values
                      rows={[
                        ['Verfügbar', account.balance.available],
                        [
                          'Rechnungen',
                          account.balance.paid_for_project,
                          'Tatsächlich diesem Eigenkapitalkonto zugeordnete Rechnungszahlungen',
                        ],
                      ]}
                    />
                    {Number(account.reserve) > 0 && (
                      <Text size="xs" c="dimmed">
                        Reserve {money(account.reserve)}
                      </Text>
                    )}
                  </div>
                  <Group gap={6} wrap="nowrap">
                    <ReceiptButton
                      count={fundedReceipts(finance, 'equity', account.id).size}
                      onClick={() => accountReceipts('equity', account)}
                    />
                    <Button size="xs" variant="default" onClick={() => equity.open(account)}>
                      Verwalten
                    </Button>
                  </Group>
                </Group>
              </Paper>
            ))
          ) : (
            <Text size="sm">Noch kein Eigenkapital erfasst.</Text>
          )}
        </Panel>
      </SimpleGrid>
      <CreditHistory rows={history.rows} loans={finance.loans} actions={actions} busy={book.busy} />
      <ManualBookings
        finance={finance}
        manualLoan={manualLoan}
        onBooked={refresh}
        onDelete={(id) => erase('events', id)}
      />

      <CreditActivity
        finance={finance}
        loanId={activity}
        onClose={() => setActivity(undefined)}
        onChoose={choose}
      />
      <UsageEditor
        finance={finance}
        loanId={usage}
        onClose={() => setUsage(null)}
        onDone={async () => {
          await refresh();
          success('Kreditverwendung wurde nachvollziehbar gebucht.');
        }}
      />
      <DrawdownEditor
        opened={!!drawdown}
        finance={finance}
        loanId={drawdown?.loanId ?? null}
        draft={drawdown?.draft ?? null}
        onChanged={refresh}
        onClose={() => setDrawdown(null)}
      />
      <PayoutConfirmation
        drawdown={payout}
        onClose={() => setPayout(null)}
        onDone={async () => {
          await refresh();
          success('Nur die bestätigten Rechnungsanteile wurden gebucht und umgebucht.');
        }}
      />
      <LoanEditor
        opened={!!loanEditor}
        loan={loanEditor?.id ? loanById(loanEditor.id) || null : null}
        scan={loanEditor?.scan || null}
        onClose={() => setLoanEditor(null)}
        onSaved={async (id) => {
          await refresh();
          if (!id) return;
          setLoanEditor(
            (current) =>
              current && { id, scan: current.scan && { ...current.scan, reviewed: true } },
          );
        }}
      />
      <EquityEditor editor={equity} onSaved={refresh} />
    </Stack>
  );
}

function Tile({
  label,
  value,
  hint,
  children,
}: {
  label: string;
  value: string;
  hint: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="metric" aria-label={label}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <strong>{value}</strong>
      <Text size="xs" c="dimmed">
        {hint}
      </Text>
      {children}
    </div>
  );
}

function Panel({
  title,
  text,
  addLabel,
  onAdd,
  children,
}: {
  title: string;
  text: string;
  addLabel: string;
  onAdd: () => void;
  children: React.ReactNode;
}) {
  return (
    <Paper withBorder p="md" radius="md" component="section" aria-label={title}>
      <Group justify="space-between" align="flex-start" mb="sm">
        <div>
          <Title order={2}>{title}</Title>
          <Text size="sm" c="dimmed">
            {text}
          </Text>
        </div>
        <ActionIcon
          variant="light"
          size="lg"
          aria-label={addLabel}
          title={addLabel}
          onClick={onAdd}
        >
          <IconPlus size={18} />
        </ActionIcon>
      </Group>
      <Stack gap="sm">{children}</Stack>
    </Paper>
  );
}

function Values({ rows }: { rows: [string, number | undefined, string?][] }) {
  return (
    <Group gap="md" mt={4}>
      {rows.map(([label, value, title]) => (
        <div key={label} title={title}>
          <Text size="xs" c="dimmed">
            {label}
          </Text>
          <Text size="sm" fw={600}>
            {money(value)}
          </Text>
        </div>
      ))}
    </Group>
  );
}

function ReceiptButton({ count, onClick }: { count: number; onClick: () => void }) {
  const label = 'Zugeordnete Rechnungen & Belege: ' + count;
  return (
    <Button
      size="xs"
      variant="default"
      leftSection={<IconReceipt size={16} />}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {count}
    </Button>
  );
}

function LoanCard({
  loan,
  pending,
  count,
  receipts,
  onReceipts,
  onUse,
  onEdit,
}: {
  loan: Loan;
  pending: number;
  count: number;
  receipts: number;
  onReceipts: () => void;
  onUse: () => void;
  onEdit: () => void;
}) {
  const b = loan.balance,
    frame = Number(loan.principal) || 1;
  const used = Number(b.paid_for_project),
    available = Number(b.unallocated_drawn);
  return (
    <Paper withBorder p="sm" radius="md" aria-label={'Kredit ' + loan.name}>
      <Group justify="space-between" align="flex-start">
        <div>
          <Title order={3}>{loan.name}</Title>
          <Text size="xs" c="dimmed">
            {[loan.bank, loan.reference].filter(Boolean).join(' · ') || 'Vertragsdaten ergänzen'}
          </Text>
        </div>
        {pending > 0 && (
          <Badge color="blue" variant="light">
            {money(pending)} in Prüfung
          </Badge>
        )}
      </Group>
      <Progress.Root
        mt="xs"
        aria-label={money(used) + ' verwendet, ' + money(available) + ' ausgezahlt und verfügbar'}
      >
        <Progress.Section value={Math.min(100, (used / frame) * 100)} color="teal" />
        <Progress.Section value={Math.min(100, (available / frame) * 100)} color="teal.3" />
      </Progress.Root>
      <Values
        rows={[
          ['Rahmen', loan.principal],
          ['Ausgezahlt', b.drawn],
          ['Verwendet', used],
          ['Verfügbar', available],
          [
            'Rechnungen',
            b.receipt_spent,
            'Tatsächlich diesem Kredit zugeordnete Rechnungszahlungen',
          ],
        ]}
      />
      <Group justify="space-between" mt="xs" gap="xs">
        <Text size="xs" c="dimmed">
          {loan.documents?.length || 0} Dokumente ·{' '}
          <span
            aria-label="Abrufzähler"
            title="Eingereichte Abrufe und manuell nachgetragene Auszahlungen, jeweils einmal gezählt"
          >
            {count} {count === 1 ? 'Abruf' : 'Abrufe'}
          </span>
        </Text>
        <Group gap={6}>
          <ReceiptButton count={receipts} onClick={onReceipts} />
          <Button size="xs" variant="light" onClick={onUse}>
            Kredit nutzen
          </Button>
          <Button size="xs" variant="default" onClick={onEdit}>
            Kredit verwalten
          </Button>
        </Group>
      </Group>
    </Paper>
  );
}

type HistoryActions = {
  erase: (path: 'events' | 'payments', id: number) => unknown;
  reverseUsage: (id: number) => unknown;
  undoDrawdown: (d: Drawdown) => unknown;
  rejectDrawdown: (d: Drawdown) => unknown;
  confirmDrawdown: (d: Drawdown) => unknown;
  resumeDrawdown: (d: Drawdown) => unknown;
};

function CreditHistory({
  rows,
  loans,
  actions,
  busy,
}: {
  rows: HistoryRow[];
  loans: Loan[];
  actions: HistoryActions;
  busy: boolean;
}) {
  const [filter, setFilter] = useState('');
  const valid = loans.some((l) => String(l.id) === filter) ? filter : '';
  const visible = rows.filter((row) => !valid || String(row.loan_id) === valid);
  return (
    <Paper withBorder p="md" radius="md" component="section" aria-label="Kreditverlauf">
      <Group justify="space-between" align="flex-start" mb="sm">
        <div>
          <Title order={2}>Kreditverlauf</Title>
          <Text size="sm" c="dimmed">
            Abrufe, Auszahlungen und Verwendungen gemeinsam im Überblick.
          </Text>
        </div>
        <Select
          aria-label="Kredit filtern"
          data-control-kind="filter"
          allowDeselect={false}
          value={valid}
          onChange={(value) => setFilter(value || '')}
          data={[
            { value: '', label: 'Alle Kredite' },
            ...loans.map((l) => ({ value: String(l.id), label: l.name })),
          ]}
          w={220}
        />
      </Group>
      <Stack gap="xs">
        {visible.length ? (
          visible.map((row) => (
            <HistoryEntry
              key={row.key}
              row={row}
              loanName={loans.find((l) => l.id === row.loan_id)?.name || 'Kredit'}
              actions={actions}
              busy={busy}
            />
          ))
        ) : (
          <Text size="sm" c="dimmed">
            Noch keine Kreditvorgänge vorhanden.
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

function HistoryEntry({
  row,
  loanName,
  actions,
  busy,
}: {
  row: HistoryRow;
  loanName: string;
  actions: HistoryActions;
  busy: boolean;
}) {
  const data = row.data;
  let title: string, status: string, details: string;
  const buttons: React.ReactNode[] = [];
  const link = (label: string, href: string, external = false) =>
    external ? (
      <Button
        key={label}
        size="xs"
        variant="default"
        component="a"
        href={href}
        target="_blank"
        rel="noopener"
      >
        {label}
      </Button>
    ) : (
      <Button key={label} size="xs" variant="default" component={Link} to={href}>
        {label}
      </Button>
    );
  const action = (
    label: string,
    onClick: () => unknown,
    kind: 'primary' | 'danger' | 'default' = 'default',
  ) => (
    <Button
      key={label}
      size="xs"
      disabled={busy}
      variant={kind === 'primary' ? 'filled' : kind === 'danger' ? 'light' : 'default'}
      color={kind === 'danger' ? 'red' : undefined}
      onClick={() => void onClick()}
    >
      {label}
    </Button>
  );
  const proof =
    data.document &&
    link('Nachweis öffnen', fileLink(data.document.download_url, data.document.filename), true);
  if (row.type === 'drawdown') {
    const d = data as Drawdown,
      can = drawdownActions(d);
    title =
      'Mittelabruf · ' +
      money(d.requested_amount) +
      (d.status === 'Teilweise ausgezahlt'
        ? ' · ausgezahlt ' + money(d.paid_amount) + ' · offen ' + money(d.remaining_amount)
        : '');
    status = d.status;
    details = [
      PAYOUT_LABELS[d.payout_type || ''] || 'Eigenes Konto',
      d.receipt_count + ' Belege',
      d.rejection_reason,
      drawdownMilestone(d),
    ]
      .filter(Boolean)
      .join(' · ');
    if (can.edit) buttons.push(action('Weiter bearbeiten', () => actions.resumeDrawdown(d)));
    if (d.download_url) buttons.push(link('ZIP laden', fileLink(d.download_url), true));
    if (can.confirm)
      buttons.push(action('Auszahlung eingegangen', () => actions.confirmDrawdown(d), 'primary'));
    if (can.reject) buttons.push(action('Bank abgelehnt', () => actions.rejectDrawdown(d)));
    if (can.undo)
      buttons.push(
        action(
          can.booked ? 'Auszahlung zurücknehmen' : 'Abruf zurücknehmen',
          () => actions.undoDrawdown(d),
          'danger',
        ),
      );
  } else if (row.type === 'payout') {
    title = 'Auszahlung nachgetragen · ' + money(data.amount);
    status = 'Ausgezahlt';
    details = (data.notes || 'Manuell erfasster Abruf') + (data.document ? ' · Nachweis' : '');
    if (proof) buttons.push(proof);
    buttons.push(
      action('Auszahlung zurücknehmen', () => actions.erase('events', data.id), 'danger'),
    );
  } else if (row.type === 'usage') {
    const labels: Record<string, string> = {
      manual: 'Sonstige Verwendung',
      receipt_payment: 'Rechnung bezahlt',
      reimbursement: 'Eigenkapital erstattet',
    };
    title = (labels[data.kind] || 'Verwendung') + ' · ' + money(data.amount);
    status = data.status === 'Aktiv' ? 'Verwendet' : data.status;
    details = [data.purpose, data.notes].filter(Boolean).join(' · ');
    if (proof) buttons.push(proof);
    if (data.receipt_id) buttons.push(link('Rechnung öffnen', '/belege/' + data.receipt_id));
    if (data.status === 'Aktiv')
      buttons.push(
        action('Verwendung zurücknehmen', () => actions.reverseUsage(data.id), 'danger'),
      );
  } else {
    title = 'Rechnung bezahlt · ' + money(data.amount);
    status = 'Verwendet';
    details = [data.receipt_name, data.notes].filter(Boolean).join(' · ');
    buttons.push(link('Rechnung öffnen', '/belege/' + data.receipt_id));
    buttons.push(
      action('Zahlung zurücknehmen', () => actions.erase('payments', data.id), 'danger'),
    );
  }
  const applications = groupApplications(row.applications || []);
  return (
    <Paper
      withBorder
      p="sm"
      radius="md"
      data-credit-activity={row.key}
      style={status === 'Zurückgenommen' ? { opacity: 0.65 } : undefined}
    >
      <Group justify="space-between" align="flex-start" gap="sm">
        <div style={{ flex: '1 1 18rem', minWidth: 0 }}>
          <Group gap="xs">
            <Text fw={600}>{title}</Text>
            <Badge variant="light" color={STATUS_COLORS[status] || 'gray'}>
              {status}
            </Badge>
          </Group>
          <Text size="xs" c="dimmed">
            {loanName} · {row.date || 'Ohne Datum'}
          </Text>
          {details && <Text size="sm">{details}</Text>}
          {!!applications.length && (
            <Accordion variant="default" mt={4} chevronPosition="left">
              <Accordion.Item value="usages">
                <Accordion.Control>Verwendungen zu diesem Abruf</Accordion.Control>
                <Accordion.Panel>
                  <Stack gap={4}>
                    {applications.map((item) => (
                      <Group
                        key={item.receipt_id + ':' + item.kind}
                        justify="space-between"
                        wrap="nowrap"
                      >
                        <div>
                          <Anchor component={Link} to={'/belege/' + item.receipt_id} size="sm">
                            {item.receipt_name}
                            {item.invoice_number ? ' · ' + item.invoice_number : ''}
                          </Anchor>
                          <Text size="xs" c="dimmed">
                            {item.kind === 'receipt_payment'
                              ? 'Rechnung bezahlt'
                              : 'Eigenkapital / Vorfinanzierung erstattet'}
                          </Text>
                        </div>
                        <b>{money(item.amount)}</b>
                      </Group>
                    ))}
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
            </Accordion>
          )}
        </div>
        <Group gap={6}>{buttons}</Group>
      </Group>
    </Paper>
  );
}

/** Repayments, interest, fees, equity movements and already received payouts. */
function ManualBookings({
  finance,
  manualLoan,
  onBooked,
  onDelete,
}: {
  finance: Finance;
  manualLoan: { id: number; at: number } | null;
  onBooked: () => Promise<unknown>;
  onDelete: (id: number) => unknown;
}) {
  const empty = {
    kind: 'loan_drawdown',
    source: '',
    amount: '' as number | string,
    event_date: today(),
    notes: '',
  };
  const [values, setValues] = useState(empty);
  const [file, setFile] = useState<File | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const action = useAsyncAction({ onError: notifyError });
  const loanKind = values.kind.startsWith('loan_');
  const sources = (loanKind ? finance.loans : finance.equity).map((x) => ({
    value: String(x.id),
    label: x.name,
  }));
  useEffect(() => {
    if (!sources.some((s) => s.value === values.source))
      setValues((v) => ({ ...v, source: sources[0]?.value || '' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values.kind, sources.length]);
  useEffect(() => {
    if (!manualLoan) return;
    setValues((v) => ({ ...v, kind: 'loan_drawdown', source: String(manualLoan.id) }));
    setOpen('bookings');
    setTimeout(() => document.getElementById('manualBookingAmount')?.focus(), 250);
  }, [manualLoan]);
  const set = (key: keyof typeof empty) => (value: unknown) =>
    setValues((v) => ({ ...v, [key]: value ?? '' }));
  function submit() {
    void action.run(async () => {
      if (values.kind === 'loan_drawdown') {
        const data = new FormData();
        data.set('loan_id', values.source);
        data.set('amount', String(values.amount));
        data.set('event_date', values.event_date);
        data.set('notes', values.notes);
        if (file) data.set('file', file);
        await api('/api/financing/manual-drawdowns', 'POST', data);
      } else
        await api('/api/financing/events', 'POST', {
          kind: values.kind,
          amount: values.amount,
          event_date: values.event_date,
          notes: values.notes,
          [loanKind ? 'loan_id' : 'equity_id']: values.source,
        });
      setValues({ ...empty, kind: values.kind, source: values.source });
      setFile(null);
      await onBooked();
      success('Geldbewegung gespeichert.');
    });
  }
  const events = finance.events.filter((e) => e.kind !== 'loan_drawdown');
  return (
    <Accordion variant="contained" value={open} onChange={setOpen}>
      <Accordion.Item value="bookings">
        <Accordion.Control>Weitere Buchungen und Kontobewegungen</Accordion.Control>
        <Accordion.Panel>
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              Bereits erfolgte Auszahlung, Tilgung, Zinsen, Gebühren oder Eigenkapitalbewegung
              manuell nachtragen.
            </Text>
            <form
              aria-label="Geldbewegung nachtragen"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm">
                <Select
                  label="Vorgang"
                  allowDeselect={false}
                  value={values.kind}
                  onChange={set('kind')}
                  data={[
                    { value: 'loan_drawdown', label: 'Kreditauszahlung manuell nachtragen' },
                    { value: 'loan_repayment', label: 'Tilgung' },
                    { value: 'loan_interest', label: 'Gezahlte Zinsen' },
                    { value: 'loan_fee', label: 'Bankgebühren' },
                    { value: 'equity_deposit', label: 'Eigenkapital aufstocken' },
                    { value: 'equity_withdrawal', label: 'Eigenkapital entnehmen' },
                  ]}
                />
                <Select
                  label="Quelle"
                  required
                  allowDeselect={false}
                  value={values.source}
                  onChange={set('source')}
                  data={sources}
                />
                <AmountInput
                  id="manualBookingAmount"
                  label="Betrag (€)"
                  required
                  min={0.01}
                  value={values.amount}
                  onChange={set('amount')}
                />
                <TextInput
                  label="Datum"
                  type="date"
                  required
                  value={values.event_date}
                  onChange={(e) => set('event_date')(e.currentTarget.value)}
                />
              </SimpleGrid>
              <Stack gap="sm" mt="sm">
                <Textarea
                  label="Notiz"
                  placeholder="Optional"
                  autosize
                  maxLength={2000}
                  value={values.notes}
                  onChange={(e) => set('notes')(e.currentTarget.value)}
                />
                {values.kind === 'loan_drawdown' && (
                  <FileInput
                    label="Auszahlungsformular (optional)"
                    description="Das eingereichte oder ausgezahlte Formular wird als Nachweis an der Geldbewegung gespeichert."
                    accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*"
                    value={file}
                    onChange={setFile}
                    clearable
                  />
                )}
                <Group>
                  <Button type="submit" loading={action.busy} disabled={!values.source}>
                    Geldbewegung speichern
                  </Button>
                </Group>
              </Stack>
            </form>
            <Text size="xs" c="dimmed">
              Tilgungen und Zinsen sind Finanzierungsvorgänge und keine erneuten Baukosten.
              Kreditauszahlungen sind kein Ertrag.
            </Text>
            <Stack gap={6} aria-label="Gebuchte Kontobewegungen">
              {events.map((e) => {
                const account =
                  (e.loan_id
                    ? finance.loans.find((l) => l.id === e.loan_id)
                    : finance.equity.find((x) => x.id === e.equity_id)
                  )?.name || 'Unbekannte Quelle';
                return (
                  <Group key={e.id} justify="space-between" wrap="nowrap" className="phb-list-row">
                    <div>
                      <Text size="sm">
                        <strong>{EVENT_KINDS[e.kind]}</strong> · {money(e.amount)}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {e.event_date} · {account}
                        {e.notes ? ' · ' + e.notes : ''}
                        {e.document && (
                          <>
                            {' · '}
                            <Anchor
                              href={fileLink(e.document.download_url, e.document.filename)}
                              target="_blank"
                              rel="noopener"
                              size="xs"
                            >
                              {e.document.filename}
                            </Anchor>
                          </>
                        )}
                      </Text>
                    </div>
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      aria-label="Buchung stornieren"
                      title="Buchung stornieren"
                      onClick={() => onDelete(e.id)}
                    >
                      <IconX size={16} />
                    </ActionIcon>
                  </Group>
                );
              })}
            </Stack>
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}

function EquityEditor({
  editor,
  onSaved,
}: {
  editor: ReturnType<
    typeof useRecordEditor<
      { name: string; opening_balance: number | string; reserve: number | string; notes: string },
      Equity
    >
  >;
  onSaved: () => Promise<unknown>;
}) {
  const ask = useConfirm();
  const action = useAsyncAction();
  const { form, record } = editor;
  return (
    <Editor
      {...editor.editorProps}
      title="Eigenkapitalkonto"
      busy={action.busy}
      onClose={editor.close}
      saveError={action.failure}
      photoSource={record ? { type: 'equity', id: record.id } : null}
    >
      <form
        onSubmit={form.onSubmit(
          (values) =>
            void action.run(async () => {
              await api(
                '/api/financing/equity' + (record ? '/' + record.id : ''),
                record ? 'PATCH' : 'POST',
                values,
              );
              form.resetDirty();
              editor.close();
              await onSaved();
              success('Gespeichert.');
            }),
        )}
      >
        <Stack gap="sm">
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            <TextInput
              label="Bezeichnung"
              required
              maxLength={160}
              placeholder="Eigenkapital Sanierung"
              {...form.getInputProps('name')}
            />
            <AmountInput
              label="Startbestand (€)"
              required
              min={0}
              {...form.getInputProps('opening_balance')}
            />
            <AmountInput
              label="Sicherheitsreserve (€)"
              min={0}
              {...form.getInputProps('reserve')}
            />
          </SimpleGrid>
          <Textarea
            label="Notizen"
            autosize
            minRows={2}
            maxLength={2000}
            {...form.getInputProps('notes')}
          />
          <Group justify="space-between">
            {record ? (
              <Button
                color="red"
                variant="light"
                onClick={async () => {
                  if (!(await ask('Eigenkapitalkonto ohne Buchungen löschen?'))) return;
                  await action.run(async () => {
                    await api('/api/financing/equity/' + record.id, 'DELETE');
                    form.resetDirty();
                    editor.close();
                    await onSaved();
                  });
                }}
              >
                Konto löschen
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" loading={action.busy}>
              Konto speichern
            </Button>
          </Group>
        </Stack>
      </form>
    </Editor>
  );
}
