import {
  Accordion,
  Anchor,
  Button,
  FileInput,
  Grid,
  Group,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Editor, api, type Row } from './core';
import { CompanySelect } from './offer-company';
import {
  TAX_OPTIONS,
  fieldsPayload,
  readMoney,
  recalculate,
  type Offer,
  type TaxMode,
  type VersionDraft,
} from './offer-model';
import { amountText } from './offer-positions';
import { ReviewList, type ReviewContext } from './offer-review';
import { projectURL } from './project-context';
import { useRecoveryDraft } from './recovery-draft';
import { DocumentPreview } from './ui';
import { useAsyncAction } from './use-async-action';

type Manual = {
  contractor_id: string;
  gross: string;
  net: string;
  vat: string;
  amount_tax_rate: TaxMode;
  category: string;
  budget_line_id: string;
  number: string;
  issued: string;
  expires: string;
  notes: string;
};
const EMPTY: Manual = {
  contractor_id: '',
  gross: '',
  net: '',
  vat: '',
  amount_tax_rate: '19',
  category: 'Sonstiges',
  budget_line_id: '',
  number: '',
  issued: '',
  expires: '',
  notes: '',
};
const asText = (values: Manual) => {
  const result = { ...values } as Record<string, unknown>;
  for (const key of ['gross', 'net', 'vat'])
    if (typeof result[key] === 'number') result[key] = amountText(result[key]);
  return result as Manual;
};
export type WorkflowStep = 'capture' | 'review';

/**
 * Capturing and reviewing offers in one dialog: PDFs go into the import queue and come back as
 * drafts; a manual offer is listed right away. Nothing is commissioned before acceptance.
 */
export function OfferWorkflow({
  step,
  onStep,
  onClose,
  drafts,
  versions,
  context,
  focus,
  bridge,
  suspended,
}: {
  step: WorkflowStep | null;
  onStep: (step: WorkflowStep) => void;
  onClose: () => void;
  drafts: Offer[];
  versions: VersionDraft[];
  context: ReviewContext;
  focus: number | null;
  bridge: Row;
  suspended: boolean;
}) {
  const [method, setMethod] = useState('pdf'),
    [files, setFiles] = useState<File[]>([]),
    [analysis, setAnalysis] = useState('local'),
    [importStatus, setImportStatus] = useState(''),
    [manual, setManual] = useState<Manual>(EMPTY),
    [file, setFile] = useState<File | null>(null),
    [manualStatus, setManualStatus] = useState(''),
    [dirtyCards, setDirtyCards] = useState<Record<string, boolean>>({}),
    [preview, setPreview] = useState<number | null>(null),
    [discarded, setDiscarded] = useState(0);
  const amountSource = useRef<'gross' | 'net'>('gross');
  const upload = useAsyncAction({
    onError: (e) => setImportStatus('Fehler: ' + (e as Error).message),
  });
  const save = useAsyncAction({
    onError: (e) => setManualStatus('Fehler: ' + (e as Error).message),
  });
  const opened = step !== null,
    manualDirty = JSON.stringify(manual) !== JSON.stringify(EMPTY) || !!file;
  const recovery = useRecoveryDraft('offer:manual:new', manual, opened, manualDirty, (values) =>
    setManual({ ...EMPTY, ...(values as Manual) }),
  );
  useEffect(() => {
    if (!opened) return;
    setImportStatus('');
    setManualStatus('');
  }, [opened]);

  // The preview follows the focused card and falls back to the first draft with a PDF.
  const documents = useMemo(
    () =>
      [...drafts, ...versions].map((item) => item.document_id).filter((id): id is number => !!id),
    [drafts, versions],
  );
  useEffect(() => {
    if (!preview || !documents.includes(preview)) setPreview(documents[0] || null);
  }, [documents.join(',')]);

  function setAmount(name: 'gross' | 'net' | 'vat', text: string) {
    if (name !== 'vat') amountSource.current = name;
    setManual((current) => asText(recalculate({ ...current, [name]: text }, name) as Manual));
  }
  function setTax(mode: TaxMode) {
    setManual((current) =>
      asText(recalculate({ ...current, amount_tax_rate: mode }, amountSource.current) as Manual),
    );
  }
  function analyse() {
    if (!files.length) return setImportStatus('Bitte eine bis acht PDF-Dateien auswählen.');
    if (files.length > 8) return setImportStatus('Bitte höchstens acht PDF-Dateien auswählen.');
    void upload.run(async () => {
      setImportStatus(
        analysis === 'ai' ? 'PDF wird mit ChatGPT analysiert …' : 'PDF wird lokal analysiert …',
      );
      const result = await bridge.imports.run({
        kind: 'offers',
        files,
        analysisMode: analysis,
        model: analysis === 'ai' ? bridge.ai.selection().model : '',
      });
      setFiles([]);
      setImportStatus('');
      if (result.background) {
        onClose();
        await context.reload();
      } else bridge.imports.review(result.jobs);
    });
  }
  function saveManual() {
    const { amount_tax_rate: _rate, ...values } = manual;
    if (!values.contractor_id)
      return setManualStatus('Fehler: Bitte eine Firma auswählen oder anlegen.');
    if (readMoney(values.gross) === null)
      return setManualStatus('Fehler: Bitte die Bruttogesamtsumme eingeben.');
    if (!values.category) return setManualStatus('Fehler: Bitte eine Kategorie auswählen.');
    let body: Record<string, string>;
    try {
      body = fieldsPayload(values);
    } catch (error) {
      return setManualStatus('Fehler: ' + (error as Error).message);
    }
    void save.run(async () => {
      setManualStatus('Angebot wird gespeichert …');
      if (file) {
        const data = new FormData();
        for (const [key, value] of Object.entries(body)) data.set(key, value);
        data.set('file', file);
        await api('/api/offers/manual', 'POST', data);
      } else await api('/api/offers/manual', 'POST', body);
      recovery.clear();
      setManual(EMPTY);
      setFile(null);
      amountSource.current = 'gross';
      await context.reload();
      setManualStatus('Angebot gespeichert. Es wird erst mit deiner Annahme beauftragt.');
    });
  }
  // Once the last draft is promoted, deleted or discarded the review is done, as before.
  const reviewCount = drafts.length + versions.length,
    previousCount = useRef(reviewCount);
  useEffect(() => {
    if (step === 'review' && previousCount.current > 0 && reviewCount === 0) onClose();
    previousCount.current = reviewCount;
  }, [reviewCount]);
  const reviewDirty = Object.values(dirtyCards).some(Boolean);
  const amountField = (name: 'gross' | 'net' | 'vat', label: string, required = false) => (
    <TextInput
      label={label}
      required={required}
      inputMode="decimal"
      placeholder={required ? 'z. B. 8.500,00' : undefined}
      value={manual[name]}
      onChange={(event) => setAmount(name, event.currentTarget.value)}
    />
  );
  return (
    <Editor
      opened={opened}
      title="Angebot erfassen und prüfen"
      size="min(1500px, 96vw)"
      dirty={manualDirty || reviewDirty}
      busy={upload.busy || save.busy}
      suspended={suspended}
      onClose={() => {
        // Closing confirmed any discard, so no local recovery copy may outlive it.
        recovery.clear();
        setManual(EMPTY);
        setFile(null);
        setFiles([]);
        setDiscarded((n) => n + 1);
        onClose();
      }}
    >
      <Tabs value={step || 'capture'} onChange={(value) => onStep(value as WorkflowStep)}>
        <Tabs.List mb="sm">
          <Tabs.Tab value="capture">Erfassen</Tabs.Tab>
          <Tabs.Tab value="review">Prüfen{reviewCount ? ' (' + reviewCount + ')' : ''}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="capture">
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              PDF analysieren, erkannte Positionen direkt prüfen und erst danach übernehmen. Beide
              Wege landen in derselben Angebotsliste.
            </Text>
            <SegmentedControl
              aria-label="Art der Angebotserfassung"
              value={method}
              onChange={setMethod}
              data={[
                { value: 'pdf', label: 'PDF hochladen' },
                { value: 'manual', label: 'Manuell erfassen' },
              ]}
            />
            {method === 'pdf' ? (
              <Stack
                gap="sm"
                component="form"
                aria-label="Angebots-PDFs analysieren"
                onSubmit={(event) => {
                  event.preventDefault();
                  analyse();
                }}
              >
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  <FileInput
                    label="Angebots-PDFs auswählen (bis zu 8)"
                    multiple
                    required
                    clearable
                    accept=".pdf,application/pdf"
                    placeholder="PDF-Dateien auswählen"
                    value={files}
                    onChange={setFiles}
                  />
                  <Select
                    label="Analyseart"
                    allowDeselect={false}
                    data={[
                      { value: 'local', label: 'Lokal analysieren (keine Datenübertragung)' },
                      { value: 'ai', label: 'Mit ChatGPT analysieren (nach Freigabe)' },
                    ]}
                    value={analysis}
                    onChange={(value) => setAnalysis(value || 'local')}
                  />
                </SimpleGrid>
                <Text size="sm" role="status" c={upload.failure ? 'red' : 'dimmed'}>
                  {importStatus ||
                    'Die Dateien werden nacheinander analysiert. Im Vordergrund öffnet sich danach die Prüfung automatisch. Im Hintergrund kannst du weiterarbeiten und später über die Warteschlange prüfen.'}
                </Text>
                <Group justify="flex-end">
                  <Button type="submit" loading={upload.busy}>
                    Dateien analysieren
                  </Button>
                </Group>
              </Stack>
            ) : (
              <form
                aria-label="Angebot manuell erfassen"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  saveManual();
                }}
              >
                <fieldset disabled={!!recovery.pending} className="phb-plain-fieldset">
                  <Stack gap="sm">
                    <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
                      <CompanySelect
                        label="Firma / Anbieter"
                        recognized=""
                        contractors={context.contractors}
                        value={manual.contractor_id}
                        description="Fehlt die Firma, kannst du sie hier ausdrücklich neu anlegen."
                        onChange={(value) => setManual((m) => ({ ...m, contractor_id: value }))}
                        onCreate={async () => {
                          const chosen = await context.createCompany('', manual.category);
                          if (chosen)
                            setManual((m) => ({ ...m, contractor_id: String(chosen.id) }));
                        }}
                      />
                      {amountField('gross', 'Bruttogesamtsumme (€)', true)}
                      <Select
                        label="Umsatzsteuer"
                        aria-label="Umsatzsteuersatz"
                        allowDeselect={false}
                        data={TAX_OPTIONS}
                        value={manual.amount_tax_rate}
                        onChange={(value) => setTax((value || '19') as TaxMode)}
                      />
                      {amountField('net', 'Netto (€)')}
                      {amountField('vat', 'MwSt. (€)')}
                      <Select
                        label="Gewerk / Kategorie"
                        required
                        searchable
                        allowDeselect={false}
                        data={context.categories}
                        value={manual.category || null}
                        onChange={(value) => setManual((m) => ({ ...m, category: value || '' }))}
                      />
                      <Select
                        label="Kostenplanposition (optional)"
                        allowDeselect={false}
                        data={[
                          { value: '', label: 'Keine Zuordnung (zusätzlicher Auftrag)' },
                          ...context.budgets.map((b) => ({
                            value: String(b.id),
                            label: b.category + ' · ' + b.title,
                          })),
                        ]}
                        value={manual.budget_line_id}
                        onChange={(value) =>
                          setManual((m) => ({ ...m, budget_line_id: value || '' }))
                        }
                      />
                      <FileInput
                        label="Angebots-PDF anhängen (optional)"
                        accept=".pdf,application/pdf"
                        clearable
                        placeholder="PDF auswählen"
                        description="Wird als Original gespeichert. Deine Werte bleiben maßgeblich; es erfolgt keine automatische Analyse."
                        value={file}
                        onChange={setFile}
                      />
                    </SimpleGrid>
                    <Accordion variant="contained">
                      <Accordion.Item value="more">
                        <Accordion.Control>Weitere Angaben (optional)</Accordion.Control>
                        <Accordion.Panel>
                          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                            <TextInput
                              label="Angebotsnummer"
                              maxLength={100}
                              value={manual.number}
                              onChange={(event) => {
                                const number = event.currentTarget.value;
                                setManual((m) => ({ ...m, number }));
                              }}
                            />
                            <TextInput
                              label="Datum"
                              type="date"
                              value={manual.issued}
                              onChange={(event) => {
                                const issued = event.currentTarget.value;
                                setManual((m) => ({ ...m, issued }));
                              }}
                            />
                            <TextInput
                              label="Gültig bis"
                              type="date"
                              value={manual.expires}
                              onChange={(event) => {
                                const expires = event.currentTarget.value;
                                setManual((m) => ({ ...m, expires }));
                              }}
                            />
                          </SimpleGrid>
                          <Textarea
                            mt="sm"
                            label="Notizen"
                            autosize
                            minRows={2}
                            maxLength={2000}
                            value={manual.notes}
                            onChange={(event) => {
                              const notes = event.currentTarget.value;
                              setManual((m) => ({ ...m, notes }));
                            }}
                          />
                        </Accordion.Panel>
                      </Accordion.Item>
                    </Accordion>
                    <Group justify="space-between" align="center">
                      <Text size="sm" role="status" c={save.failure ? 'red' : 'dimmed'}>
                        {manualStatus ||
                          'Das Angebot erscheint direkt in der Liste. Es wird noch nicht beauftragt.'}
                      </Text>
                      <Button type="submit" loading={save.busy}>
                        Angebot speichern
                      </Button>
                    </Group>
                  </Stack>
                </fieldset>
              </form>
            )}
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="review">
          <Group justify="space-between" mb="sm">
            <Text size="sm" c="dimmed">
              Prüfe eingelesene Angebote und neue Versionsentwürfe, bevor sie sichtbar aktuell
              werden.
            </Text>
            <Anchor component={Link} to="/stammdaten#kategorien" size="sm">
              Kategorien verwalten
            </Anchor>
          </Group>
          <Grid gutter="md">
            <Grid.Col span={{ base: 12, lg: preview ? 6 : 12 }}>
              <ReviewList
                drafts={drafts}
                versions={versions}
                context={context}
                focus={focus}
                discarded={discarded}
                onPreview={(id) => id && setPreview(id)}
                onDirty={(key, dirty) =>
                  setDirtyCards((current) =>
                    !!current[key] === dirty ? current : { ...current, [key]: dirty },
                  )
                }
              />
            </Grid.Col>
            {preview && (
              <Grid.Col span={{ base: 12, lg: 6 }}>
                <Stack gap={6} className="offer-detail-preview">
                  <Group justify="space-between">
                    <Text fw={600} size="sm">
                      Angebots-PDF parallel prüfen
                    </Text>
                    <Anchor
                      href={projectURL('/api/documents/' + preview + '/download')}
                      target="_blank"
                      rel="noopener"
                      size="sm"
                    >
                      Original herunterladen
                    </Anchor>
                  </Group>
                  <DocumentPreview
                    url={projectURL('/api/documents/' + preview + '/preview')}
                    title="Vorschau des zu prüfenden Angebots"
                  />
                </Stack>
              </Grid.Col>
            )}
          </Grid>
        </Tabs.Panel>
      </Tabs>
    </Editor>
  );
}
