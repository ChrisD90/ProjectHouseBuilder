import {
  Button,
  FileInput,
  Group,
  Modal,
  Radio,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useEffect, useState } from 'react';
import { api, Editor, money } from './core';
import { AmountInput } from './form-fields';
import { today } from './financing-drawdown';
import { usageReceipts, type Finance, type UsageAction } from './financing-model';
import { useAsyncAction } from './use-async-action';

export type CreditChoice = 'drawdown' | 'usage' | 'manual';

/** Entry point for using a loan: request money, spend paid-out money or record a payout. */
export function CreditActivity({
  finance,
  loanId,
  onClose,
  onChoose,
}: {
  finance: Finance;
  loanId: number | null | undefined;
  onClose: () => void;
  onChoose: (choice: CreditChoice, loanId: number) => void;
}) {
  const [selected, setSelected] = useState('');
  useEffect(() => {
    if (loanId !== undefined) setSelected(String(loanId || finance.loans[0]?.id || ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loanId]);
  const loan = finance.loans.find((row) => row.id === Number(selected));
  const choice = (kind: CreditChoice) => () => loan && onChoose(kind, loan.id);
  return (
    <Modal
      opened={loanId !== undefined}
      onClose={onClose}
      title="Kredit nutzen"
      closeButtonProps={{ 'aria-label': 'Schließen' }}
      centered
      size="lg"
    >
      <Stack gap="sm">
        <Select
          label="Kredit"
          aria-label="Kredit auswählen"
          allowDeselect={false}
          value={selected}
          onChange={(value) => setSelected(value || '')}
          data={finance.loans.map((row) => ({ value: String(row.id), label: row.name }))}
        />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <ChoiceCard
            title="Geld abrufen"
            text="Belege und Bankformular vorbereiten. Die Buchung erfolgt nach bestätigter Auszahlung."
            disabled={!loan || Number(loan.balance.undrawn) <= 0.004}
            onClick={choice('drawdown')}
          />
          <ChoiceCard
            title="Ausgezahltes Geld verwenden"
            text="Rechnungen bezahlen, Eigenkapital erstatten oder eine sonstige Verwendung erfassen."
            hint={
              loan
                ? 'Ausgezahlt und noch verfügbar: ' + money(loan.balance.unallocated_drawn)
                : 'Bitte zuerst einen Kredit anlegen.'
            }
            disabled={!loan || Number(loan.balance.unallocated_drawn) <= 0.004}
            onClick={choice('usage')}
          />
        </SimpleGrid>
        <Group>
          <Button variant="subtle" disabled={!loan} onClick={choice('manual')}>
            Bereits erhaltene Auszahlung nachtragen
          </Button>
        </Group>
        <Text size="xs" c="dimmed">
          Ein Bankabruf zählt einmal. Seine späteren Verwendungen erhöhen den Abrufzähler nicht.
        </Text>
      </Stack>
    </Modal>
  );
}

function ChoiceCard({
  title,
  text,
  hint,
  disabled,
  onClick,
}: {
  title: string;
  text: string;
  hint?: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <UnstyledButton className="phb-choice-card" disabled={disabled} onClick={onClick}>
      <Text fw={600}>{title}</Text>
      <Text size="sm" c="dimmed">
        {text}
      </Text>
      {hint && <Text size="xs">{hint}</Text>}
    </UnstyledButton>
  );
}

const USAGE_KINDS: { value: UsageAction; label: string; text: string }[] = [
  {
    value: 'pay',
    label: 'Rechnung bezahlen',
    text: 'Offenen Rechnungsbetrag aus dem Kredit bezahlen.',
  },
  {
    value: 'reimburse',
    label: 'Eigenkapital erstatten',
    text: 'Eine vorfinanzierte Rechnung auf den Kredit umbuchen.',
  },
  {
    value: 'manual',
    label: 'Sonstige Verwendung',
    text: 'Projektverwendung ohne vorhandene Rechnung dokumentieren.',
  },
];

/** Book how paid-out loan money was used. Every usage can be reversed as a whole. */
export function UsageEditor({
  finance,
  loanId,
  onClose,
  onDone,
}: {
  finance: Finance;
  loanId: number | null;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const form = useForm({
    initialValues: {
      action: 'pay' as UsageAction,
      loan_id: '',
      receipt_id: '',
      amount: '' as number | string,
      usage_date: today(),
      purpose: '',
      notes: '',
    },
  });
  const [file, setFile] = useState<File | null>(null);
  const action = useAsyncAction();
  const available = finance.loans.filter((row) => row.balance.unallocated_drawn > 0.004);
  useEffect(() => {
    if (loanId === null) return;
    const initial = {
      ...form.getInitialValues(),
      usage_date: today(),
      loan_id: String(available.some((row) => row.id === loanId) ? loanId : available[0]?.id || ''),
    };
    form.setValues(initial);
    form.resetDirty(initial);
    setFile(null);
    action.setFailure(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loanId]);
  const { values } = form;
  const loan = finance.loans.find((row) => row.id === Number(values.loan_id));
  const manual = values.action === 'manual';
  const candidates = manual ? [] : usageReceipts(finance, values.action as 'pay' | 'reimburse');
  const current = candidates.find((row) => String(row.receipt.id) === values.receipt_id);
  // Follow the chosen receipt with its open amount, capped by the loan's free money.
  useEffect(() => {
    if (manual) return;
    if (!current) {
      if (candidates.length) form.setFieldValue('receipt_id', String(candidates[0].receipt.id));
      else if (values.receipt_id) form.setFieldValue('receipt_id', '');
      return;
    }
    form.setFieldValue(
      'amount',
      Math.round(Math.min(current.amount, Number(loan?.balance.unallocated_drawn || 0)) * 100) /
        100,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values.action, values.receipt_id, values.loan_id, candidates.length]);

  function submit() {
    void action.run(async () => {
      if (manual) {
        const data = new FormData();
        for (const key of ['loan_id', 'amount', 'usage_date', 'purpose', 'notes'] as const)
          data.set(key, String(values[key]));
        if (file) data.set('file', file);
        await api('/api/financing/usages', 'POST', data);
      } else
        await api('/api/financing/usages/receipt', 'POST', {
          action: values.action,
          loan_id: Number(values.loan_id),
          receipt_id: Number(values.receipt_id),
          amount: values.amount,
          usage_date: values.usage_date,
          notes: values.notes,
        });
      form.resetDirty();
      onClose();
      await onDone();
    });
  }
  return (
    <Editor
      opened={loanId !== null}
      title="Kredit verwenden"
      dirty={form.isDirty() || !!file}
      busy={action.busy}
      onClose={onClose}
      saveError={action.failure}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            Wähle, wofür eine bereits ausgezahlte Kreditsumme verwendet wurde.
          </Text>
          <Radio.Group label="Art der Kreditverwendung" {...form.getInputProps('action')}>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs" mt={4}>
              {USAGE_KINDS.map((kind) => (
                <Radio.Card key={kind.value} value={kind.value} p="sm" radius="md">
                  <Group wrap="nowrap" align="flex-start" gap="xs">
                    <Radio.Indicator />
                    <div>
                      <Text fw={600} size="sm">
                        {kind.label}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {kind.text}
                      </Text>
                    </div>
                  </Group>
                </Radio.Card>
              ))}
            </SimpleGrid>
          </Radio.Group>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Select
              label="Kredit"
              required
              allowDeselect={false}
              data={available.map((row) => ({
                value: String(row.id),
                label: row.name + ' · ' + money(row.balance.unallocated_drawn) + ' verfügbar',
              }))}
              {...form.getInputProps('loan_id')}
            />
            {!manual && (
              <Select
                label="Rechnung"
                required
                allowDeselect={false}
                description={
                  candidates.length
                    ? values.action === 'pay'
                      ? 'Offener Rechnungsbetrag'
                      : 'Aus Eigenkapital oder nicht zugewiesen vorfinanziert'
                    : 'Keine passende Rechnung vorhanden.'
                }
                data={candidates.map((row) => ({
                  value: String(row.receipt.id),
                  label:
                    (row.receipt.name || 'Beleg') +
                    (row.receipt.invoice_number ? ' · ' + row.receipt.invoice_number : '') +
                    ' · ' +
                    money(row.amount),
                }))}
                {...form.getInputProps('receipt_id')}
              />
            )}
            <AmountInput
              label="Betrag (€)"
              required
              min={0.01}
              max={manual ? Number(loan?.balance.unallocated_drawn || 0) : current?.amount}
              {...form.getInputProps('amount')}
            />
            <TextInput label="Datum" type="date" required {...form.getInputProps('usage_date')} />
          </SimpleGrid>
          {manual && (
            <TextInput
              label="Verwendungszweck"
              required
              maxLength={240}
              placeholder="z. B. direkte Zahlung für Baustelleneinrichtung"
              {...form.getInputProps('purpose')}
            />
          )}
          <Textarea
            label="Notiz (optional)"
            autosize
            minRows={2}
            maxLength={2000}
            {...form.getInputProps('notes')}
          />
          {manual && (
            <FileInput
              label="Nachweis (optional)"
              description="PDF oder Bild."
              accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*"
              value={file}
              onChange={setFile}
              clearable
            />
          )}
          <Text size="sm" fw={500}>
            {loan
              ? 'Ausgezahlt und noch verfügbar: ' + money(loan.balance.unallocated_drawn)
              : 'Bitte einen Kredit auswählen.'}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={action.busy}>
              Abbrechen
            </Button>
            <Button type="submit" loading={action.busy}>
              Verwendung buchen
            </Button>
          </Group>
        </Stack>
      </form>
    </Editor>
  );
}
