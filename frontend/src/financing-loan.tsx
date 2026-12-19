import {
  Accordion,
  Alert,
  Anchor,
  Button,
  Checkbox,
  FileInput,
  Group,
  List,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useEffect, useState } from 'react';
import { api, Editor, useConfirm, type Row } from './core';
import { AmountInput } from './form-fields';
import { fileLink, mergeLoanAnalysis, type Loan } from './financing-model';
import { loadForm } from './use-record-editor';
import { useAsyncAction } from './use-async-action';
import { useDirtyGuard } from './dirty-guard';
import { useOwnWrites } from './own-writes';

const FILE_TYPES = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*';
const emptyLoan = {
  name: '',
  bank: '',
  reference: '',
  principal: '' as number | string,
  interest_rate: 0 as number | string,
  monthly_payment: 0 as number | string,
  initial_repayment_rate: 0 as number | string,
  extra_repayment_pct: 0 as number | string,
  contract_date: '',
  fixed_until: '',
  interest_free_until: '',
  commitment_interest_rate: 0 as number | string,
  notes: '',
};
type LoanValues = typeof emptyLoan;
export const PROFILE_FIELDS = [
  'borrower_names',
  'property_address',
  'recipient_name',
  'recipient_iban',
  'location',
  'notes',
] as const;
const loanValues = (loan: Row | null | undefined): LoanValues =>
  Object.fromEntries(
    Object.entries(emptyLoan).map(([key, fallback]) => [key, loan?.[key] ?? fallback]),
  ) as LoanValues;

export type LoanScan = {
  id: number;
  values: Row;
  fields: Row;
  warnings: string[];
  overwrite: boolean;
  reviewed: boolean;
};

/** Create or edit one loan. Saving keeps the dialog open so documents can follow. */
export function LoanEditor({
  opened,
  loan,
  scan,
  onSaved,
  onClose,
}: {
  opened: boolean;
  loan: Loan | null;
  scan: LoanScan | null;
  onSaved: (id: number) => Promise<unknown>;
  onClose: () => void;
}) {
  const form = useForm<LoanValues>({ initialValues: emptyLoan });
  const ask = useConfirm();
  const own = useOwnWrites();
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [pendingScan, setPendingScan] = useState<number | null>(null);
  const [analysis, setAnalysis] = useState<{ text: string; warnings: string[] } | null>(null);
  const [aiOpen, setAiOpen] = useState<string | null>(null);
  const save = useAsyncAction({
    onError: (e) =>
      setStatus({ text: 'Speichern fehlgeschlagen: ' + (e as Error).message, error: true }),
  });
  const ai = useAsyncAction({
    onError: (e) => setAnalysis({ text: (e as Error).message, warnings: [] }),
  });
  const busy = save.busy || ai.busy;
  // Load the record (and an AI review) once per opened loan, never over user input.
  // A new loan that was just saved keeps its dialog state: only opening or a scan resets it.
  useEffect(() => {
    if (!opened) return;
    const base = loanValues(loan);
    loadForm(form, base);
    setStatus(null);
    setAnalysis(null);
    setPendingScan(null);
    setAiOpen(null);
    if (!scan) return;
    if (scan.reviewed) {
      setStatus({ text: 'Diese Kreditanalyse wurde bereits gespeichert.' });
      return;
    }
    const merged = mergeLoanAnalysis(
      loanValues({ ...base, ...scan.values }),
      scan.fields,
      !!loan,
      scan.overwrite,
    );
    form.setValues(merged.values);
    setPendingScan(scan.id);
    setAiOpen('ai');
    setAnalysis({
      text:
        merged.applied +
        ' Vertragsfelder ergänzt' +
        (merged.skipped ? ', ' + merged.skipped + ' bestehende Angaben beibehalten' : '') +
        '. Bitte alle Werte mit dem Original prüfen und danach die Änderungen speichern.',
      warnings: scan.warnings,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, scan?.id]);
  const dirty = opened && (form.isDirty() || !!pendingScan);
  useDirtyGuard(dirty);
  const existing = !!loan;

  function submit() {
    void save.run(async () => {
      setStatus({ text: 'Vertragsangaben werden gespeichert …' });
      const body = { ...form.values, ...(pendingScan ? { scan_job_id: pendingScan } : {}) };
      const saved = loan
        ? await own.write('/api/financing/loans/' + loan.id, () =>
            api<Row>('/api/financing/loans/' + loan.id, 'PATCH', body),
          )
        : await api<Row>('/api/financing/loans', 'POST', body);
      setPendingScan(null);
      loadForm(form, loanValues(saved));
      await onSaved(saved.id);
      setStatus({ text: 'Änderungen gespeichert. Der Kredit kann hier weiter ergänzt werden.' });
    });
  }
  async function remove() {
    if (!loan || !(await ask('Kredit ohne verknüpfte Buchungen löschen?'))) return;
    await save.run(async () => {
      await api('/api/financing/loans/' + loan.id, 'DELETE');
      onClose();
      await onSaved(0);
    });
  }
  return (
    <Editor
      opened={opened}
      title={existing ? 'Kredit bearbeiten und ergänzen' : 'Neuen Kredit anlegen'}
      dirty={dirty}
      busy={busy}
      onClose={onClose}
      size="xl"
      photoSource={loan ? { type: 'loan', id: loan.id } : null}
      changes={form.values}
      original={form.getInitialValues()}
    >
      <Stack gap="md" ref={own.root}>
        <Text size="sm" c="dimmed">
          {existing
            ? 'Ändere oder ergänze Vertragskonditionen und Notizen. Bereits hinterlegte Kreditabrufe, Zahlungen und Dokumente bleiben erhalten.'
            : 'Lege den Kredit manuell an oder lasse Vertragsfelder mit ChatGPT vorausfüllen. Alle Angaben können später ergänzt werden.'}
        </Text>
        <Accordion variant="contained" value={aiOpen} onChange={setAiOpen}>
          <Accordion.Item value="ai">
            <Accordion.Control>
              <Text fw={600} size="sm">
                Kreditunterlagen mit ChatGPT einlesen
              </Text>
              <Text size="xs" c="dimmed">
                Optional · Vertragsdaten automatisch vorausfüllen
              </Text>
            </Accordion.Control>
            <Accordion.Panel>
              <LoanAnalysis
                loanId={loan?.id}
                values={form.values}
                action={ai}
                onQueued={(background) => {
                  // The queue owns the result; this dialog's input goes into the job.
                  loadForm(form, form.values);
                  onClose();
                  if (background) (window as any).PHBReactBridge?.imports.open?.();
                }}
                result={analysis}
              />
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
              <TextInput
                label="Bezeichnung"
                required
                maxLength={160}
                placeholder="Kredit A"
                {...form.getInputProps('name')}
              />
              <TextInput label="Bank" maxLength={160} {...form.getInputProps('bank')} />
              <TextInput
                label="Vertragsreferenz"
                maxLength={120}
                {...form.getInputProps('reference')}
              />
              <AmountInput
                label="Darlehensrahmen (€)"
                required
                min={0.01}
                {...form.getInputProps('principal')}
              />
              <AmountInput
                label="Sollzins p. a. (%)"
                required
                min={0}
                max={100}
                decimalScale={3}
                {...form.getInputProps('interest_rate')}
              />
              <AmountInput
                label="Monatliche Rate (€)"
                required
                min={0}
                {...form.getInputProps('monthly_payment')}
              />
              <AmountInput
                label="Anfängliche Tilgung (%)"
                min={0}
                max={100}
                decimalScale={3}
                {...form.getInputProps('initial_repayment_rate')}
              />
              <AmountInput
                label="Sondertilgung p. a. (%)"
                min={0}
                max={100}
                decimalScale={3}
                {...form.getInputProps('extra_repayment_pct')}
              />
              <TextInput
                label="Vertragsdatum"
                type="date"
                {...form.getInputProps('contract_date')}
              />
              <TextInput
                label="Zinsbindung bis"
                type="date"
                {...form.getInputProps('fixed_until')}
              />
              <TextInput
                label="Bereitstellungszins ab"
                type="date"
                {...form.getInputProps('interest_free_until')}
              />
              <AmountInput
                label="Bereitstellungszins p. a. (%)"
                min={0}
                max={100}
                decimalScale={3}
                {...form.getInputProps('commitment_interest_rate')}
              />
            </SimpleGrid>
            <Textarea
              label="Notizen"
              autosize
              minRows={2}
              maxLength={2000}
              {...form.getInputProps('notes')}
            />
            {status && (
              <Text
                size="sm"
                c={status.error ? 'red' : 'dimmed'}
                role="status"
                aria-label="Speicherstatus"
              >
                {status.text}
              </Text>
            )}
            <Group justify="space-between">
              {existing ? (
                <Button color="red" variant="light" onClick={remove}>
                  Kredit löschen
                </Button>
              ) : (
                <span />
              )}
              <Button type="submit" loading={save.busy}>
                {existing ? 'Änderungen am Kredit speichern' : 'Kredit anlegen'}
              </Button>
            </Group>
          </Stack>
        </form>
        {loan && <LoanDocuments loan={loan} write={own.write} onChanged={() => onSaved(loan.id)} />}
      </Stack>
    </Editor>
  );
}

function LoanAnalysis({
  loanId,
  values,
  action,
  onQueued,
  result,
}: {
  loanId?: number;
  values: LoanValues;
  action: ReturnType<typeof useAsyncAction>;
  onQueued: (background: boolean) => void;
  result: { text: string; warnings: string[] } | null;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState('foreground');
  const [overwrite, setOverwrite] = useState(false);
  const [message, setMessage] = useState('');
  function analyze() {
    if (!file) {
      setMessage('Bitte zuerst eine Kreditunterlage auswählen.');
      return;
    }
    const bridge = (window as any).PHBReactBridge;
    let model: string;
    try {
      model = bridge.ai.selection().model;
    } catch (e) {
      setMessage((e as Error).message);
      return;
    }
    setMessage(
      'ChatGPT liest die Kreditunterlage. Der Kredit wird noch nicht angelegt oder geändert …',
    );
    void action.run(async () => {
      const outcome = await bridge.imports.run({
        kind: 'loans',
        files: [file],
        analysisMode: 'ai',
        model,
        processingMode: mode,
        fields: {
          loan_id: loanId ? String(loanId) : '',
          loan_values: JSON.stringify(values),
          overwrite: String(overwrite),
        },
      });
      onQueued(outcome.background);
      if (!outcome.background) bridge.imports.review(outcome.jobs);
    });
  }
  return (
    <Stack gap="sm">
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <FileInput
          label="Kreditunterlage (PDF oder Foto)"
          accept={FILE_TYPES}
          value={file}
          onChange={setFile}
          clearable
        />
        <Select
          label="Verarbeitung"
          value={mode}
          onChange={(value) => setMode(value || 'foreground')}
          allowDeselect={false}
          data={[
            { value: 'foreground', label: 'Im Vordergrund – direkt prüfen' },
            { value: 'background', label: 'Im Hintergrund – später prüfen' },
          ]}
        />
      </SimpleGrid>
      <Checkbox
        label="Bereits ausgefüllte Vertragsdaten durch ChatGPT-Vorschläge ersetzen"
        checked={overwrite}
        onChange={(e) => setOverwrite(e.currentTarget.checked)}
      />
      <Group>
        <Button variant="light" onClick={analyze} loading={action.busy}>
          Mit ChatGPT vorausfüllen
        </Button>
      </Group>
      <Text size="xs" c="dimmed">
        Die ausgewählte Unterlage wird nur beim Klick auf „Mit ChatGPT vorausfüllen“ übertragen.
        Standardmäßig werden bestehende Vertragsdaten nicht überschrieben. Ohne deine Prüfung wird
        nichts gespeichert.
      </Text>
      {(message || result) && (
        <Text size="sm" role="status" aria-label="Analysestatus">
          {result?.text || message}
        </Text>
      )}
      {!!result?.warnings.length && (
        <Alert color="yellow">
          <List size="sm">
            {result.warnings.map((warning) => (
              <List.Item key={warning}>{warning}</List.Item>
            ))}
          </List>
        </Alert>
      )}
    </Stack>
  );
}

/** Contract documents and the reusable payout details of a saved loan. */
function LoanDocuments({
  loan,
  write,
  onChanged,
}: {
  loan: Loan;
  write: ReturnType<typeof useOwnWrites>['write'];
  onChanged: () => Promise<unknown>;
}) {
  const resource = '/api/financing/loans/' + loan.id;
  const ask = useConfirm();
  const profile = useForm({
    initialValues: Object.fromEntries(
      PROFILE_FIELDS.map((key) => [key, loan.drawdown_profile?.[key] || '']),
    ),
  });
  const [profileStatus, setProfileStatus] = useState('');
  const [documentStatus, setDocumentStatus] = useState('');
  const [upload, setUpload] = useState<{ type: string; file: File | null; notes: string }>({
    type: 'attachment',
    file: null,
    notes: '',
  });
  const [open, setOpen] = useState<string | null>(null);
  const action = useAsyncAction({ onError: (e) => setDocumentStatus((e as Error).message) });
  const profileAction = useAsyncAction({ onError: (e) => setProfileStatus((e as Error).message) });
  useDirtyGuard(profile.isDirty() || !!upload.file);
  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="sm">
        <Title order={3}>Kreditunterlagen &amp; Schriftverkehr</Title>
        <Text size="sm" c="dimmed">
          Dokumente werden diesem Kredit zugeordnet und lokal zusammen mit dem Projekt gesichert.
          Pro Kredit ist eine aktive Abrufvorlage vorgesehen; eine neue Vorlage ersetzt die
          bisherige Auswahl, behält die alte PDF aber als allgemeine Unterlage.
        </Text>
        <Accordion variant="contained" value={open} onChange={setOpen}>
          <Accordion.Item value="profile">
            <Accordion.Control>
              Wiederkehrende Angaben für Auszahlungen hinterlegen
            </Accordion.Control>
            <Accordion.Panel>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  setProfileStatus('Auszahlungsvorlage wird gespeichert …');
                  void profileAction.run(async () => {
                    await write(resource, () =>
                      api(resource + '/drawdown-profile', 'PATCH', profile.values),
                    );
                    profile.resetDirty();
                    profile.setInitialValues(profile.values);
                    await onChanged();
                    setProfileStatus(
                      'Vorlage gespeichert. Neue Mittelabrufe werden damit vorausgefüllt.',
                    );
                  });
                }}
              >
                <Stack gap="sm">
                  <ProfileFields form={profile} />
                  <Group>
                    <Button type="submit" variant="light" loading={profileAction.busy}>
                      Auszahlungsvorlage speichern
                    </Button>
                    <Text size="sm" c="dimmed" role="status">
                      {profileStatus}
                    </Text>
                  </Group>
                </Stack>
              </form>
            </Accordion.Panel>
          </Accordion.Item>
          <Accordion.Item value="upload">
            <Accordion.Control>+ Dokument an Kredit anhängen</Accordion.Control>
            <Accordion.Panel>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!upload.file) return;
                  setDocumentStatus('Dokument wird lokal gespeichert …');
                  void action.run(async () => {
                    const data = new FormData();
                    data.set('document_type', upload.type);
                    data.set('file', upload.file!);
                    data.set('notes', upload.notes);
                    await write(resource, () => api(resource + '/documents', 'POST', data));
                    setUpload({ type: 'attachment', file: null, notes: '' });
                    setOpen(null);
                    await onChanged();
                    setDocumentStatus(
                      'Kreditdokument angehängt und in den Projektbackups enthalten.',
                    );
                  });
                }}
              >
                <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                  <Select
                    label="Dokumentart"
                    value={upload.type}
                    allowDeselect={false}
                    onChange={(type) => setUpload({ ...upload, type: type || 'attachment' })}
                    data={[
                      { value: 'attachment', label: 'Allgemeine Kreditunterlage' },
                      { value: 'drawdown_template', label: 'Vorlage für Kreditabruf' },
                    ]}
                  />
                  <FileInput
                    label="Dokument (PDF oder Foto)"
                    required
                    accept={FILE_TYPES}
                    value={upload.file}
                    onChange={(file) => setUpload({ ...upload, file })}
                  />
                  <TextInput
                    label="Beschreibung (optional)"
                    maxLength={500}
                    placeholder="z. B. Bankbrief vom 15.10.2026"
                    value={upload.notes}
                    onChange={(e) => setUpload({ ...upload, notes: e.currentTarget.value })}
                  />
                </SimpleGrid>
                <Group mt="sm">
                  <Button
                    type="submit"
                    variant="light"
                    loading={action.busy}
                    disabled={!upload.file}
                  >
                    An Kredit anhängen
                  </Button>
                </Group>
              </form>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
        {documentStatus && (
          <Text size="sm" c="dimmed" role="status" aria-label="Dokumentstatus">
            {documentStatus}
          </Text>
        )}
        {loan.documents?.length ? (
          <Stack gap={6}>
            {loan.documents.map((d) => (
              <Group key={d.id} justify="space-between" wrap="nowrap" className="phb-list-row">
                <div>
                  <Anchor
                    href={fileLink(
                      '/api/financing/loans/' + loan.id + '/documents/' + d.id + '/download',
                      d.filename,
                    )}
                    target="_blank"
                    rel="noopener"
                  >
                    {d.filename}
                  </Anchor>
                  <Text size="xs" c="dimmed">
                    {d.document_type === 'drawdown_template' && (
                      <b>Aktive Kreditabruf-Vorlage · </b>
                    )}
                    {d.notes || 'Ohne Beschreibung'} · {d.uploaded_at?.slice(0, 10) || ''}
                  </Text>
                </div>
                <Button
                  size="xs"
                  color="red"
                  variant="subtle"
                  aria-label={'Dokument ' + d.filename + ' entfernen'}
                  onClick={async () => {
                    if (!(await ask('Dieses Kreditdokument endgültig löschen?'))) return;
                    await action.run(async () => {
                      await write(resource, () => api(resource + '/documents/' + d.id, 'DELETE'));
                      await onChanged();
                      setDocumentStatus('Dokument gelöscht.');
                    });
                  }}
                >
                  Löschen
                </Button>
              </Group>
            ))}
          </Stack>
        ) : (
          <Text size="sm" c="dimmed">
            Noch keine Dokumente hinterlegt.
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

/** Borrower and payout fields shared by the loan profile and each drawdown. */
export function ProfileFields({
  form,
  notesLabel = 'Standardhinweis für den Abruf',
}: {
  form: { getInputProps: (path: string) => object };
  notesLabel?: string;
}) {
  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
      <TextInput
        label="Darlehensnehmer"
        maxLength={500}
        placeholder="Namen laut Kreditvertrag"
        {...form.getInputProps('borrower_names')}
      />
      <TextInput
        label="Finanziertes Objekt / Anschrift"
        maxLength={500}
        {...form.getInputProps('property_address')}
      />
      <TextInput
        label="Auszahlung an / Kontoinhaber"
        maxLength={200}
        {...form.getInputProps('recipient_name')}
      />
      <TextInput
        label="Auszahlungs-IBAN"
        maxLength={34}
        autoComplete="off"
        {...form.getInputProps('recipient_iban')}
      />
      <TextInput label="Ort" maxLength={160} {...form.getInputProps('location')} />
      <Textarea
        label={notesLabel}
        autosize
        minRows={2}
        maxLength={2000}
        {...form.getInputProps('notes')}
      />
    </SimpleGrid>
  );
}
