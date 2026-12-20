import {
  Accordion,
  Alert,
  Button,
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
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, money, useConfirm } from './core';
import { today } from './financing-drawdown';
import { AmountInput } from './form-fields';
import { displayDate } from './presentation';
import {
  accountAvailable,
  paymentMaximum,
  paymentSummary,
  type FinanceState,
} from './receipt-model';
import { useAsyncAction } from './use-async-action';

/** Help text below the input keeps neighbouring inputs aligned. */
const BELOW: ('label' | 'input' | 'description' | 'error')[] = [
  'label',
  'input',
  'description',
  'error',
];

type Values = {
  source: string;
  account: string;
  amount: number | string;
  payment_date: string;
  notes: string;
};

/**
 * Payments of one booked receipt: record, assign a financing source later, detach or undo.
 * Every write is confirmed first; a write that succeeded is never offered for repetition.
 */
export function ReceiptPayments({
  receiptId,
  onChanged,
  onBack,
}: {
  receiptId: number;
  onChanged: () => Promise<unknown>;
  onBack: () => void;
}) {
  const ask = useConfirm();
  const query = useQuery({
    queryKey: ['receipt-finance', receiptId],
    queryFn: (): Promise<FinanceState> => api('/api/financing'),
    staleTime: 0,
  });
  const state = query.data;
  const [assigning, setAssigning] = useState<number | 'legacy' | null>(null),
    [message, setMessage] = useState(''),
    [stale, setStale] = useState(false);
  const action = useAsyncAction({ onError: (e) => setMessage((e as Error).message) });
  const form = useForm<Values>({
    initialValues: {
      source: 'unassigned',
      account: '',
      amount: '',
      payment_date: today(),
      notes: '',
    },
  });
  const v = form.values;
  const accounts = !state
    ? []
    : v.source === 'loan'
      ? state.loans
      : v.source === 'equity'
        ? state.equity
        : [];
  const account = accounts.find((a) => String(a.id) === v.account);
  const maximum = state ? paymentMaximum(state, receiptId, v.source, account, assigning) : 0;
  const summary = state ? paymentSummary(state, receiptId) : null;
  const open = Number(summary?.receipt?.open || 0);

  /** Picks a usable account and, on request, proposes the largest allowed amount. */
  function prepare(source: string, previous: string, resetAmount: boolean, target = assigning) {
    if (!state) return;
    const list = source === 'loan' ? state.loans : source === 'equity' ? state.equity : [];
    const chosen =
      list.find((a) => String(a.id) === previous) ||
      list.find((a) => accountAvailable(source, a) > 0.005) ||
      list[0];
    const limit = paymentMaximum(state, receiptId, source, chosen, target);
    form.setValues({
      source,
      account: chosen ? String(chosen.id) : '',
      ...(resetAmount ? { amount: limit > 0 ? Number(limit.toFixed(2)) : '' } : {}),
    });
  }
  useEffect(() => {
    if (!state || assigning) return;
    form.setValues({ payment_date: today(), notes: '' });
    prepare('unassigned', '', true, null);
    form.resetDirty();
  }, [state]);

  const amount = v.amount === '' ? NaN : Number(v.amount);
  const tooHigh = Number.isFinite(amount) && amount > maximum + 0.005;
  const blocked =
    !summary?.receipt ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    tooHigh ||
    (!!assigning && v.source === 'unassigned') ||
    (v.source !== 'unassigned' && !v.account);
  const capacityNote =
    v.source === 'unassigned'
      ? 'Finanzierung kann später zugeordnet werden.'
      : !accounts.length
        ? v.source === 'loan'
          ? 'Noch kein Kredit angelegt.'
          : 'Noch kein Eigenkapitalkonto angelegt.'
        : maximum <= 0
          ? v.source === 'loan'
            ? 'Für diesen Kredit ist noch kein bestätigter, freier Mittelabruf vorhanden.'
            : 'Auf diesem Konto sind keine freien Mittel verfügbar.'
          : '';

  async function refresh(done: string) {
    try {
      setAssigning(null);
      await Promise.all([query.refetch({ throwOnError: true }), onChanged()]);
      setMessage(done);
    } catch (error) {
      // The write itself succeeded: never invite a second booking.
      setStale(true);
      setMessage(
        'Der Vorgang wurde gespeichert; bitte nicht erneut buchen. Anzeige konnte nicht aktualisiert werden: ' +
          (error as Error).message,
      );
    }
  }
  function submit(values: Values) {
    if (blocked || !summary?.receipt) return;
    const body: Record<string, unknown> = {
      receipt_id: receiptId,
      source: values.source,
      amount,
      payment_date: values.payment_date,
      notes: values.notes,
    };
    if (values.source !== 'unassigned')
      body[values.source === 'loan' ? 'loan_id' : 'equity_id'] = Number(values.account);
    if (assigning && assigning !== 'legacy') body.payment_id = assigning;
    const assignment = !!assigning;
    void action.run(async () => {
      setMessage('');
      const confirmed = await ask(
        assignment
          ? money(amount) + ' einer Finanzierungsquelle zuordnen? Keine erneute Zahlung.'
          : money(amount) +
              ' als Zahlung erfassen' +
              (values.source === 'unassigned' ? ' – Finanzierung nicht zugewiesen' : '') +
              '?',
      );
      if (!confirmed) return;
      await api('/api/financing/payments' + (assignment ? '/assign' : ''), 'POST', body);
      await refresh(assignment ? 'Zuordnung gespeichert.' : 'Zahlung gespeichert.');
    });
  }
  function change(id: number, detach: boolean) {
    void action.run(async () => {
      setMessage('');
      const confirmed = await ask(
        detach
          ? 'Nur die Finanzierungszuordnung lösen? Die Rechnung bleibt bezahlt.'
          : 'Diese Zahlung zurücknehmen? Der offene Betrag und die verfügbaren Mittel werden neu berechnet.',
      );
      if (!confirmed) return;
      await api(
        '/api/financing/payments/' + id + (detach ? '/unassign' : ''),
        detach ? 'POST' : 'DELETE',
      );
      await refresh(detach ? 'Zuordnung gelöst.' : 'Zahlung zurückgenommen.');
    });
  }
  function startAssignment(target: number | 'legacy') {
    if (!state) return;
    const existing = state.payments.find((p) => p.id === target);
    setAssigning(target);
    setMessage('');
    form.setValues({ payment_date: existing?.payment_date || today(), notes: '' });
    prepare(state.loans.length ? 'loan' : 'equity', '', true, target);
  }
  const accountName = (source: string, id: number | null) =>
    (source === 'loan' ? state?.loans : state?.equity)?.find((a) => a.id === id)?.name || source;
  const historyCount = (summary?.rows.length || 0) + (summary?.legacy ? 1 : 0);
  const showForm = !stale && (open > 0 || !!assigning);

  return (
    <Stack gap="sm" component="section" aria-label="Zahlung">
      <div>
        <Title order={2} size="h4">
          {open > 0 ? 'Zahlung erfassen' : 'Zahlungen & Finanzierung'}
        </Title>
        <Text size="sm" c="dimmed">
          Zahlungen zunächst ohne Quelle oder direkt aus Kredit/Eigenkapital erfassen. Spätere
          Zuordnung verändert den Zahlungsbetrag nicht.
        </Text>
      </div>
      {query.error && (
        <Alert color="red" title="Zahlungsstand konnte nicht geladen werden">
          {(query.error as Error).message}
          <Button size="xs" mt="xs" variant="light" onClick={() => void query.refetch()}>
            Erneut laden
          </Button>
        </Alert>
      )}
      {summary?.receipt && !stale && (
        <Group gap="lg" aria-label="Zahlungsstand" role="group">
          <Text size="sm">
            Rechnungsbetrag: <b>{money(summary.receipt.gross)}</b>
          </Text>
          <Text size="sm">
            Bereits bezahlt: <b>{money(summary.receipt.paid)}</b>
          </Text>
          <Text size="sm">
            Noch offen: <b>{money(open)}</b>
          </Text>
          {summary.unassigned > 0.005 && (
            <Text size="sm" c="red">
              Finanzierung noch offen: <b>{money(summary.unassigned)}</b>
            </Text>
          )}
        </Group>
      )}
      {showForm && (
        <Paper
          withBorder
          p="sm"
          component="form"
          aria-label="Zahlung buchen"
          onSubmit={form.onSubmit(submit)}
        >
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <AmountInput
              label="Zahlungsbetrag (€)"
              min={0}
              required
              {...form.getInputProps('amount')}
              error={
                tooHigh
                  ? 'Höchstens ' + money(maximum) + ' verfügbar. Betrag oder Quelle anpassen.'
                  : undefined
              }
            />
            <TextInput
              type="date"
              label="Zahlungsdatum"
              required
              disabled={!!assigning && assigning !== 'legacy'}
              {...form.getInputProps('payment_date')}
            />
            <Select
              label="Finanzierungsart"
              allowDeselect={false}
              data={[
                {
                  value: 'unassigned',
                  label: 'Später zuordnen · Nicht zugewiesen',
                  disabled: !!assigning,
                },
                { value: 'loan', label: 'Kredit' },
                { value: 'equity', label: 'Eigenkapital' },
              ]}
              value={v.source}
              onChange={(value) => prepare(value || 'unassigned', v.account, false)}
            />
            {v.source !== 'unassigned' && (
              <Select
                label="Konto / Kredit"
                allowDeselect={false}
                required
                data={accounts.map((a) => ({
                  value: String(a.id),
                  label: a.name + ' · ' + money(accountAvailable(v.source, a)),
                }))}
                value={v.account || null}
                onChange={(value) => prepare(v.source, value || '', false)}
                inputWrapperOrder={BELOW}
                description={'Für diese Zahlung verfügbar: ' + money(maximum)}
              />
            )}
            {!assigning && (
              <TextInput
                label="Notiz (optional)"
                maxLength={2000}
                placeholder="z. B. erste Teilzahlung"
                {...form.getInputProps('notes')}
              />
            )}
          </SimpleGrid>
          {capacityNote && (
            <Text size="xs" c="dimmed" mt={6}>
              {capacityNote}
            </Text>
          )}
          <Group mt="sm" gap="xs">
            <Button type="submit" loading={action.busy} disabled={blocked}>
              {assigning ? 'Zuordnung speichern' : 'Zahlung buchen'}
            </Button>
            {assigning && (
              <Button
                variant="default"
                disabled={action.busy}
                onClick={() => {
                  setAssigning(null);
                  prepare('unassigned', '', true, null);
                }}
              >
                Zuordnung abbrechen
              </Button>
            )}
          </Group>
        </Paper>
      )}
      {message && (
        <Text size="sm" role="status" c={action.failure || stale ? 'red' : undefined}>
          {message}
        </Text>
      )}
      {summary && !stale && (
        <Accordion
          variant="contained"
          key={open <= 0 || summary.unassigned > 0.005 ? 'open' : 'closed'}
          defaultValue={open <= 0 || summary.unassigned > 0.005 ? 'history' : null}
        >
          <Accordion.Item value="history">
            <Accordion.Control>Erfasste Zahlungen ({historyCount})</Accordion.Control>
            <Accordion.Panel>
              <Stack gap={6} aria-label="Erfasste Zahlungen">
                {summary.rows.map((p) => (
                  <Group key={p.id} justify="space-between" className="phb-list-row" wrap="nowrap">
                    <Text size="sm">
                      {money(p.amount)} · {displayDate(p.payment_date)} ·{' '}
                      {p.source === 'unassigned'
                        ? 'Nicht zugewiesen'
                        : accountName(p.source, p.loan_id || p.equity_id)}
                      {p.notes ? ' · ' + p.notes : ''}
                    </Text>
                    <Group gap={4} wrap="nowrap">
                      {p.source === 'unassigned' ? (
                        <Button
                          size="xs"
                          variant="light"
                          disabled={action.busy}
                          onClick={() => startAssignment(p.id)}
                        >
                          Finanzierung zuordnen
                        </Button>
                      ) : (
                        <Button
                          size="xs"
                          variant="default"
                          disabled={action.busy}
                          onClick={() => change(p.id, true)}
                        >
                          Zuordnung lösen
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="subtle"
                        color="red"
                        disabled={action.busy}
                        onClick={() => change(p.id, false)}
                      >
                        Zahlung zurücknehmen
                      </Button>
                    </Group>
                  </Group>
                ))}
                {summary.legacy > 0 && (
                  <Group justify="space-between" className="phb-list-row" wrap="nowrap">
                    <Text size="sm">
                      {money(summary.legacy)} · Nicht zugewiesen (bisherige Zahlung)
                    </Text>
                    <Button
                      size="xs"
                      variant="light"
                      disabled={action.busy}
                      onClick={() => startAssignment('legacy')}
                    >
                      Finanzierung zuordnen
                    </Button>
                  </Group>
                )}
                {!historyCount && (
                  <Text size="sm" c="dimmed">
                    Noch keine Zahlungen erfasst.
                  </Text>
                )}
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      )}
      <Text size="xs" c="dimmed">
        Kreditmittel müssen zuvor unter Finanzierung abgerufen worden sein. Eine Zahlung reduziert
        den offenen Rechnungsbetrag und die verfügbare Finanzierungsquelle, nicht erneut die
        Baukosten.
      </Text>
      <Group>
        <Button variant="subtle" onClick={onBack} disabled={action.busy}>
          ← Rechnungsdaten
        </Button>
      </Group>
    </Stack>
  );
}
