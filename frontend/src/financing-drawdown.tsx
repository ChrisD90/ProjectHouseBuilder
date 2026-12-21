import { fitWidth } from './runtime/pdf-preview';
import {
  Alert,
  Button,
  Checkbox,
  Group,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useEffect, useMemo, useState } from 'react';
import { api, Editor, money, success, type Row } from './core';
import { AmountInput } from './form-fields';
import { PROFILE_FIELDS, ProfileFields } from './financing-loan';
import {
  payoutProblem,
  payoutShares,
  type Drawdown,
  type Finance,
  type Position,
} from './financing-model';
import { projectID } from './project-context';
import { useAsyncAction } from './use-async-action';
import { useDirtyGuard } from './dirty-guard';
import { useOwnWrites } from './own-writes';

export const today = () => new Date().toLocaleDateString('sv-SE');
const PAYOUT_TYPES = [
  { value: 'own_account', label: 'Eigenes Konto – zunächst als verfügbar führen' },
  { value: 'direct', label: 'Firma direkt – offene Rechnungen bei Auszahlung als bezahlt buchen' },
  { value: 'reimbursement', label: 'Eigenkapital erstatten – nur vorfinanzierte Beträge' },
];
type Options = {
  undrawn: number;
  template?: { filename: string } | null;
  receipts: Row[];
};

/**
 * Prepare a bank drawdown: select receipts, create a draft with PDF preview, correct the
 * positions and submit. Nothing is booked before the payout is confirmed.
 */
export function DrawdownEditor({
  opened,
  finance,
  loanId,
  draft: resumed,
  onChanged,
  onClose,
}: {
  opened: boolean;
  finance: Finance;
  loanId: number | null;
  draft: Drawdown | null;
  onChanged: () => Promise<unknown>;
  onClose: () => void;
}) {
  const setup = useForm({
    initialValues: {
      loan_id: '',
      requested_date: today(),
      payout_type: 'own_account',
      ...Object.fromEntries(PROFILE_FIELDS.map((key) => [key, ''])),
    } as Record<string, string>,
  });
  const [options, setOptions] = useState<Options | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [prefill, setPrefill] = useState(false);
  const [message, setMessage] = useState('');
  const [draft, setDraft] = useState<Drawdown | null>(null);
  const action = useAsyncAction({ onError: (e) => setMessage((e as Error).message) });
  useDirtyGuard(opened && !!draft);

  useEffect(() => {
    if (!opened) return;
    setMessage('');
    setSelected([]);
    setPrefill(false);
    setDraft(resumed);
    if (resumed) return;
    const first = String(loanId || finance.loans[0]?.id || '');
    setup.setValues({ ...setup.getInitialValues(), requested_date: today(), loan_id: first });
    if (!first) setMessage('Bitte zuerst einen Kredit anlegen.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, resumed]);

  const loan = Number(setup.values.loan_id);
  useEffect(() => {
    if (!opened || draft || !loan) {
      setOptions(null);
      return;
    }
    let current = true;
    setSelected([]);
    const profile = finance.loans.find((row) => row.id === loan)?.drawdown_profile || {};
    for (const key of PROFILE_FIELDS) setup.setFieldValue(key, profile[key] || '');
    api<Options>('/api/financing/drawdowns/options?loan_id=' + loan)
      .then((data) => current && setOptions(data))
      .catch((e) => current && (setOptions(null), setMessage((e as Error).message)));
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, loan, !!draft]);

  const reimbursement = setup.values.payout_type === 'reimbursement';
  const rows = (options?.receipts || []).map((r: Row): Row => ({
    ...r,
    amount: Number(reimbursement ? r.rebookable : r.submittable),
  }));
  useEffect(() => setSelected([]), [reimbursement]);
  const total = rows.filter((r) => selected.includes(r.id)).reduce((sum, r) => sum + r.amount, 0);
  const aiAvailable = !!options?.template && !!(window as any).PHBReactBridge?.ai.connected();

  function create() {
    if (!selected.length) {
      setMessage('Bitte mindestens einen Beleg auswählen.');
      return;
    }
    const body: Row = {
      ...setup.values,
      loan_id: loan,
      receipt_ids: selected,
      ai_prefill: prefill && aiAvailable,
    };
    if (body.ai_prefill) {
      try {
        body.model = (window as any).PHBReactBridge.ai.selection().model || '';
        body.plan_only = 'true';
      } catch (e) {
        setMessage((e as Error).message);
        return;
      }
    }
    setMessage(
      body.ai_prefill
        ? 'ChatGPT ordnet die Formularfelder zu und erstellt die prüfbare PDF-Vorschau …'
        : 'Entwurf und Vorschau werden erstellt …',
    );
    void action.run(async () => {
      setDraft(
        await api<Drawdown>('/api/financing/drawdowns/drafts', 'POST', body, !!body.ai_prefill),
      );
      setMessage('');
    });
  }
  async function close() {
    onClose();
    if (draft) await onChanged();
  }
  return (
    <Editor
      opened={opened}
      title={draft ? 'Mittelabruf #' + draft.id + ' prüfen' : 'Mittelabruf vorbereiten'}
      busy={action.busy}
      onClose={() => void close()}
      size={draft ? '90rem' : 'xl'}
    >
      {draft ? (
        <DraftReview
          key={draft.id}
          draft={draft}
          action={action}
          message={message}
          setMessage={setMessage}
          onSaved={setDraft}
          onSubmitted={async () => {
            onClose();
            await onChanged();
          }}
          onRestart={async () => {
            await onChanged();
            setDraft(null);
            setMessage('');
          }}
        />
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              Belege auswählen, Formular prüfen und erst nach Bestätigung der Bank buchen.
            </Text>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Select
                label="Kredit"
                required
                allowDeselect={false}
                data={finance.loans.map((row) => ({
                  value: String(row.id),
                  label: row.name + ' · noch abrufbar ' + money(row.balance.undrawn),
                }))}
                {...setup.getInputProps('loan_id')}
              />
              <TextInput
                label="Gewünschtes Auszahlungsdatum"
                type="date"
                required
                {...setup.getInputProps('requested_date')}
              />
            </SimpleGrid>
            <Select
              label="Auszahlungsziel"
              allowDeselect={false}
              data={PAYOUT_TYPES}
              {...setup.getInputProps('payout_type')}
            />
            <ProfileFields form={setup} notesLabel="Hinweis für den Abruf" />
            <Text size="sm" role="status" aria-label="Abrufvorlage">
              {!loan ? (
                'Kredit auswählen, um die Abrufvorlage zu prüfen.'
              ) : options?.template ? (
                <>
                  <strong>Abrufvorlage vorhanden:</strong> {options.template.filename}
                </>
              ) : (
                <>
                  <strong>Keine Abrufvorlage hinterlegt.</strong> Das ZIP wird trotzdem mit
                  Übersicht und Belegen erstellt. Eine PDF-Vorlage kannst du beim Kredit ergänzen.
                </>
              )}
            </Text>
            {aiAvailable && (
              <Checkbox
                checked={prefill}
                onChange={(e) => setPrefill(e.currentTarget.checked)}
                label="Hinterlegte PDF-Vorlage mit ChatGPT vorausfüllen"
                description="Die ausgefüllte Datei kommt in das ZIP. Vor Einreichung selbst prüfen und unterschreiben."
              />
            )}
            <Paper withBorder p="sm" radius="md">
              <Group justify="space-between" align="flex-start" mb="xs">
                <div>
                  <Title order={3}>Einzureichende Rechnungen und Kassenzettel</Title>
                  <Text size="xs" c="dimmed">
                    Einreichbar sind offene Rechnungsanteile sowie Beträge, die du aus Eigenkapital
                    oder ohne Finanzierungsquelle vorfinanziert hast.
                  </Text>
                </div>
                <strong aria-label="Ausgewählte Summe">{money(total)} ausgewählt</strong>
              </Group>
              <Stack gap={4}>
                {!loan ? (
                  <Text size="sm">Bitte Kredit auswählen.</Text>
                ) : !options ? (
                  <Text size="sm" c="dimmed">
                    Belege und Zahlungsquellen werden geladen …
                  </Text>
                ) : rows.length ? (
                  rows.map((r) => (
                    <Checkbox
                      key={r.id}
                      disabled={r.amount <= 0.004}
                      checked={selected.includes(r.id)}
                      onChange={(e) =>
                        setSelected((ids) =>
                          e.currentTarget.checked
                            ? [...ids, r.id]
                            : ids.filter((id) => id !== r.id),
                        )
                      }
                      label={
                        <Group justify="space-between" wrap="nowrap" gap="md">
                          <span>
                            <strong>{r.supplier}</strong>
                            <Text size="xs" c="dimmed" component="span" display="block">
                              {r.document_date || 'Ohne Datum'} · {r.invoice_number || r.filename} ·{' '}
                              {r.source_summary}
                            </Text>
                          </span>
                          <span>
                            <b>{money(r.amount)}</b>{' '}
                            <Text size="xs" c="dimmed" component="span">
                              {reimbursement ? 'erstattbar' : 'einreichbar'}
                            </Text>
                          </span>
                        </Group>
                      }
                      styles={{ labelWrapper: { flex: 1 }, body: { alignItems: 'center' } }}
                    />
                  ))
                ) : (
                  <Text size="sm" c="dimmed">
                    Noch keine gebuchten Rechnungen vorhanden.
                  </Text>
                )}
              </Stack>
            </Paper>
            <Text size="xs" c="dimmed">
              Das Erstellen der Vorschau erzeugt noch keine Buchung. Erst mit „Auszahlung
              eingegangen“ wird der Betrag gebucht. Das Auszahlungsziel bestimmt, ob er zunächst
              verfügbar bleibt oder direkt als verwendet gilt.
            </Text>
            {message && (
              <Text size="sm" role="status" aria-label="Abrufstatus">
                {message}
              </Text>
            )}
            <Group justify="space-between">
              <Text size="sm">Noch abrufbar: {money(options?.undrawn || 0)}</Text>
              <Button
                type="submit"
                loading={action.busy}
                disabled={!selected.length || total > Number(options?.undrawn || 0) + 0.004}
              >
                PDF-Vorschau erstellen
              </Button>
            </Group>
          </Stack>
        </form>
      )}
    </Editor>
  );
}

function DraftReview({
  draft,
  action,
  message,
  setMessage,
  onSaved,
  onSubmitted,
  onRestart,
}: {
  draft: Drawdown;
  action: ReturnType<typeof useAsyncAction>;
  message: string;
  setMessage: (text: string) => void;
  onSaved: (draft: Drawdown) => void;
  onSubmitted: () => Promise<unknown>;
  onRestart: () => Promise<unknown>;
}) {
  const [total, setTotal] = useState<number | string>(Number(draft.requested_amount));
  const [positions, setPositions] = useState<Position[]>(draft.positions || []);
  const stamp = useMemo(() => Date.now(), [draft]);
  useEffect(() => {
    setTotal(Number(draft.requested_amount));
    setPositions(draft.positions || []);
    if (!message) setMessage((draft.data?.warnings || []).join(' · '));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  const path = '/api/financing/drawdowns/' + draft.id;
  const own = useOwnWrites();
  const saveDraft = () =>
    own.write(path, () =>
      api<Drawdown>(path + '/draft', 'PATCH', {
        requested_amount: total,
        ...Object.fromEntries(
          ['requested_date', ...PROFILE_FIELDS].map((key) => [key, draft[key as keyof Drawdown]]),
        ),
        positions,
      }),
    );
  const set = (index: number, field: keyof Position, value: unknown) =>
    setPositions((rows) => rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  return (
    <Stack gap="sm" ref={own.root}>
      <Group justify="space-between" align="flex-start">
        <div>
          <Title order={3}>Formular und Rechnungspositionen prüfen</Title>
          <Text size="xs" c="dimmed">
            Entwurf · Änderungen an Summe und Positionen werden in die PDF-Vorschau übertragen.
          </Text>
        </div>
        <Button variant="default" onClick={() => void action.run(onRestart)}>
          Neue Auswahl
        </Button>
      </Group>
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Stack gap="sm">
          <AmountInput label="Gesamtsumme (€)" min={0.01} value={total} onChange={setTotal} />
          {positions.map((p, index) => (
            <Paper
              key={p.receipt_id}
              withBorder
              p="sm"
              radius="md"
              aria-label={'Position ' + (index + 1)}
            >
              <Group justify="space-between" mb={6}>
                <strong>Position {index + 1}</strong>
                <Text size="xs" c="dimmed">
                  {p.filename || 'Beleg'}
                </Text>
              </Group>
              <SimpleGrid cols={2} spacing="xs">
                <TextInput
                  label="Lieferant"
                  required
                  maxLength={200}
                  value={p.supplier || ''}
                  onChange={(e) => set(index, 'supplier', e.currentTarget.value)}
                />
                <TextInput
                  label="Rechnungsnummer"
                  maxLength={100}
                  value={p.invoice_number || ''}
                  onChange={(e) => set(index, 'invoice_number', e.currentTarget.value)}
                />
                <TextInput
                  label="Belegdatum"
                  type="date"
                  value={p.document_date || ''}
                  onChange={(e) => set(index, 'document_date', e.currentTarget.value)}
                />
                <AmountInput
                  label="Betrag (€)"
                  required
                  min={0.01}
                  value={p.amount}
                  onChange={(value) => set(index, 'amount', value)}
                />
              </SimpleGrid>
            </Paper>
          ))}
          {message && (
            <Text size="sm" role="status" aria-label="Vorschaustatus">
              {message}
            </Text>
          )}
          <Group justify="flex-end">
            <Button
              variant="light"
              loading={action.busy}
              onClick={() => {
                setMessage('PDF-Vorschau wird aktualisiert …');
                void action.run(async () => {
                  onSaved(await saveDraft());
                  setMessage('Vorschau und Positionen wurden aktualisiert.');
                });
              }}
            >
              Vorschau aktualisieren
            </Button>
            <Button
              loading={action.busy}
              onClick={() => {
                setMessage('Einreichungspaket wird erstellt …');
                void action.run(async () => {
                  await saveDraft();
                  const response = await fetch(path + '/submit', {
                    method: 'POST',
                    headers: { 'X-PHB-Project': String(projectID) },
                  });
                  if (!response.ok) {
                    const result = await response.json().catch(() => ({}));
                    throw Error(result.error || 'Einreichung fehlgeschlagen.');
                  }
                  const url = URL.createObjectURL(await response.blob()),
                    link = document.createElement('a');
                  link.href = url;
                  link.download = 'Mittelabruf_' + draft.requested_date + '.zip';
                  document.body.appendChild(link);
                  link.click();
                  link.remove();
                  setTimeout(() => URL.revokeObjectURL(url), 30000);
                  await onSubmitted();
                  success(
                    'Mittelabruf als eingereicht gespeichert und ZIP-Paket heruntergeladen. Die Buchung erfolgt erst, wenn die Auszahlung tatsächlich eingegangen ist.',
                  );
                });
              }}
            >
              Bei Bank einreichen &amp; ZIP laden
            </Button>
          </Group>
        </Stack>
        {draft.preview_url ? (
          <iframe
            className="phb-pdf-frame"
            title="PDF-Vorschau des Mittelabrufs"
            src={(() => {
              const url = draft.preview_url + '?project_id=' + projectID + '&v=' + stamp;
              return fitWidth(url);
            })()}
            style={{ width: '100%', minHeight: '70vh', border: 0 }}
          />
        ) : (
          <Alert color="gray">
            Für diesen Kredit ist keine PDF-Abrufvorlage hinterlegt. Positionen und ZIP-Übersicht
            können trotzdem geprüft und eingereicht werden.
          </Alert>
        )}
      </SimpleGrid>
    </Stack>
  );
}

/** Record the money the bank actually paid; partial payouts name their receipt shares. */
export function PayoutConfirmation({
  drawdown,
  onDone,
  onClose,
}: {
  drawdown: Drawdown | null;
  onDone: () => Promise<unknown>;
  onClose: () => void;
}) {
  const open = Number(drawdown?.remaining_amount ?? 0);
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState<number | string>(open);
  const [shares, setShares] = useState<{ receipt_id: number; open: number; amount: number }[]>([]);
  // One id per dialog: a retried request is recognized instead of booked twice.
  const [confirmation, setConfirmation] = useState('');
  const action = useAsyncAction();
  useEffect(() => {
    if (!drawdown) return;
    setDate(today());
    setAmount(open);
    setShares(payoutShares(drawdown.remaining_positions || [], open));
    setConfirmation(crypto.randomUUID());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawdown?.id]);
  const partial = Math.round(Number(amount) * 100) !== Math.round(open * 100);
  const problem = payoutProblem(Number(amount), open, shares);
  return (
    <Editor
      opened={!!drawdown}
      title="Auszahlung eingegangen"
      busy={action.busy}
      onClose={onClose}
      size="md"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!drawdown || problem) return;
          void action.run(async () => {
            await api('/api/financing/drawdowns/' + drawdown.id + '/confirm', 'POST', {
              confirmed_date: date,
              amount: Number(amount),
              positions: shares
                .filter((s) => s.amount > 0)
                .map((s) => ({ receipt_id: s.receipt_id, amount: s.amount })),
              confirmation_id: confirmation,
            });
            onClose();
            await onDone();
          });
        }}
      >
        <Stack gap="sm">
          <TextInput
            label="Datum des tatsächlichen Zahlungseingangs"
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.currentTarget.value)}
          />
          <AmountInput
            label="Tatsächlich ausgezahlter Betrag (€)"
            description={'Noch offen: ' + money(open)}
            required
            min={0.01}
            value={amount}
            onChange={(value) => {
              setAmount(value);
              setShares(payoutShares(drawdown?.remaining_positions || [], Number(value) || 0));
            }}
          />
          {partial &&
            shares.map((share, index) => (
              <AmountInput
                key={share.receipt_id}
                label={'Davon für Rechnung #' + share.receipt_id}
                description={'Offen: ' + money(share.open)}
                min={0}
                max={share.open}
                value={share.amount}
                onChange={(value) =>
                  setShares((rows) =>
                    rows.map((row, i) =>
                      i === index ? { ...row, amount: Number(value) || 0 } : row,
                    ),
                  )
                }
              />
            ))}
          {problem && (
            <Text size="sm" c="red" role="alert">
              {problem}
            </Text>
          )}
          {action.failure ? <Alert color="red">{(action.failure as Error).message}</Alert> : null}
          <Text size="xs" c="dimmed">
            Gebucht werden nur die bestätigten Rechnungsanteile.
          </Text>
          <Group justify="flex-end">
            <Button type="submit" loading={action.busy} disabled={!!problem}>
              Auszahlung buchen
            </Button>
          </Group>
        </Stack>
      </form>
    </Editor>
  );
}
