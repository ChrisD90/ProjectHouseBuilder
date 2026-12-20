import {
  Accordion,
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  FileInput,
  Grid,
  Group,
  Indicator,
  List,
  Loader,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import {
  IconArrowLeft,
  IconHistory,
  IconListDetails,
  IconPaperclip,
  IconTrash,
  IconUpload,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, money, useConfirm, type Row } from './core';
import { useDirtyGuard } from './dirty-guard';
import {
  TAX_OPTIONS,
  amountHint,
  fieldsPayload,
  isAccepted,
  isoDate,
  offerValues,
  recalculate,
  stage,
  type Offer,
  type OfferFieldValues,
  type TaxMode,
} from './offer-model';
import { PositionsDialog } from './offer-position-dialogs';
import { amountText } from './offer-positions';
import { SourcePhotos } from './photos';
import { projectURL } from './project-context';
import { useRecoveryDraft, RecoveryNotice, SaveStatus } from './recovery-draft';
import { DocumentPreview } from './ui';
import './receipt-page.css';
import { useAsyncAction } from './use-async-action';
import { loadForm } from './use-record-editor';

type Values = Omit<OfferFieldValues, 'budget_line_id'>;
type OfferList = { offers: Offer[]; categories: string[] };
type Contractor = { id: number; name: string; trade?: string | null };
type Notice = { text: string; error?: boolean };
type Layer = 'positions' | 'documents' | 'version' | 'history' | 'company' | null;
const NEW_COMPANY = '__new__';
const bridge = () => (window as any).PHBReactBridge;

/** Loaded offer values for the form: amounts as German input text. */
function toValues(offer: Offer): Values {
  const { budget_line_id: _line, ...values } = offerValues(offer);
  return {
    ...values,
    gross: amountText(values.gross),
    net: amountText(values.net),
    vat: amountText(values.vat),
  };
}
const formatted = (values: Values, source: string) => {
  const result = { ...values };
  for (const key of ['gross', 'net', 'vat'] as const)
    if (key !== source && typeof result[key] === 'number') result[key] = amountText(result[key]);
  return result;
};

/** One offer as its own page: details, positions, documents and versions. */
export function OfferDetail({ id }: { id: number }) {
  const navigate = useNavigate(),
    ask = useConfirm();
  const list = useQuery({
    queryKey: ['offers-native'],
    queryFn: (): Promise<OfferList> => api('/api/offers'),
    staleTime: 0,
  });
  const context = useQuery({
    queryKey: ['offer-context'],
    queryFn: (): Promise<{ contractors: Contractor[] }> => api('/api/costs'),
  });
  const offer = list.data?.offers.find((o) => o.id === id);
  const form = useForm<Values>({ initialValues: toValues({ positions: [] } as any) });
  const formNode = useRef<HTMLFormElement | null>(null),
    baseline = useRef<Record<string, unknown> | null>(null),
    source = useRef<'gross' | 'net'>('gross');
  const snapshot = () =>
    formNode.current &&
    baseline.current &&
    (window as any).PHBRequests?.snapshot(formNode.current, baseline.current);
  const attachForm = useCallback((node: HTMLFormElement | null) => {
    formNode.current = node;
    snapshot();
  }, []);
  const [loaded, setLoaded] = useState(false),
    [notice, setNotice] = useState<Notice | null>(null),
    [layer, setLayer] = useState<Layer>(null),
    [textDates, setTextDates] = useState({ issued: false, expires: false });
  const action = useAsyncAction({
    onError: (e) => setNotice({ text: (e as Error).message, error: true }),
  });
  const dirty = loaded && form.isDirty();
  useDirtyGuard(dirty);
  const recovery = useRecoveryDraft(
    'offer:' + id + ':' + (offer?.created_at || offer?.document_id || '') + ':metadata',
    form.values,
    loaded,
    dirty,
    (values) => form.setValues(values as Values),
  );

  // Fresh server data replaces only a clean form: a refresh never overwrites typed input.
  useEffect(() => {
    if (!offer || (loaded && form.isDirty())) return;
    const values = toValues(offer);
    loadForm(form, values);
    source.current = 'gross';
    setTextDates({
      issued: isoDate(offer.issued) === null,
      expires: isoDate(offer.expires) === null,
    });
    baseline.current = { ...values, amounts_token: offer.positions_token };
    snapshot();
    setLoaded(true);
  }, [offer]);

  async function reload(message?: string) {
    form.resetDirty();
    await list.refetch({ throwOnError: true });
    if (message) setNotice({ text: message });
  }
  /** Own writes from the side dialogs advance the form's version token, not its fields. */
  async function sideWrite(write: () => Promise<unknown>) {
    const path = '/api/offers/' + id,
      requests = (window as any).PHBRequests,
      previous = formNode.current && requests?.version(formNode.current, path);
    await write();
    if (formNode.current) requests?.acknowledge(formNode.current, path, previous);
    await list.refetch();
  }
  function save() {
    if (!offer) return;
    const v = form.values;
    if (!v.contractor_id || v.contractor_id === NEW_COMPANY)
      return setNotice({ text: 'Bitte eine Firma auswählen oder anlegen.', error: true });
    if (!v.category) return setNotice({ text: 'Bitte eine Kategorie auswählen.', error: true });
    let body: Row;
    try {
      body = { ...fieldsPayload(v), amounts_token: offer.positions_token };
    } catch (error) {
      return setNotice({ text: (error as Error).message, error: true });
    }
    void action.run(async () => {
      setNotice(null);
      await api('/api/offers/' + id + '/draft', 'PATCH', body);
      recovery.clear();
      await reload('Angebotsangaben gespeichert.');
    });
  }
  async function blockedByChanges(message: string) {
    if (!dirty) return false;
    await ask({ message, cancel: false });
    return true;
  }
  function reverseAcceptance() {
    void action.run(async () => {
      setNotice(null);
      if (
        await blockedByChanges(
          'Bitte Änderungen zuerst speichern oder verwerfen und das Angebot erneut bearbeiten.',
        )
      )
        return;
      if (
        !(await ask(
          'Annahme zurücknehmen? Der Auftrag wird aus der Kostenplanung entfernt. Original und Rücknahmehistorie bleiben erhalten. Zugeordnete Rechnungen oder Zahlungen verhindern die Rücknahme. Dies ersetzt keine rechtliche Vertragskündigung.',
        ))
      )
        return;
      await api('/api/offers/' + id + '/reverse-acceptance', 'POST', { confirm: true });
      await reload('Annahme zurückgenommen. Das Angebot steht wieder zum Vergleich.');
    });
  }
  function amountChanged(name: 'gross' | 'net' | 'vat', text: string) {
    // A changed tax rate recalculates from the last gross or net entry, never from VAT.
    if (name !== 'vat') source.current = name;
    const next = recalculate({ ...form.values, [name]: text }, name, true);
    form.setValues(formatted(next as Values, name));
  }
  function taxChanged(mode: TaxMode) {
    const next = recalculate({ ...form.values, amount_tax_rate: mode }, source.current, true);
    form.setValues(formatted(next as Values, source.current));
  }

  if (list.isError)
    return (
      <div className="page">
        <Alert color="red" title="Angebot konnte nicht geladen werden">
          {(list.error as Error).message}
          <Group mt="sm">
            <Button variant="light" onClick={() => void list.refetch()}>
              Erneut laden
            </Button>
            <Button variant="default" onClick={() => navigate('/angebote')}>
              Zurück zu Angeboten
            </Button>
          </Group>
        </Alert>
      </div>
    );
  if (list.data && !offer)
    return (
      <div className="page">
        <Alert color="orange" title="Angebot nicht gefunden">
          Dieses Angebot wurde nicht gefunden oder gehört zu einem anderen Projekt.
          <Group mt="sm">
            <Button variant="default" onClick={() => navigate('/angebote')}>
              Zurück zu Angeboten
            </Button>
          </Group>
        </Alert>
      </div>
    );
  if (!offer || !loaded)
    return (
      <div className="page">
        <Group gap="xs" role="status">
          <Loader size="sm" /> <Text size="sm">Angebot wird geladen …</Text>
        </Group>
      </div>
    );

  const v = form.values,
    status = stage(offer),
    busy = action.busy,
    accepted = isAccepted(offer);
  const recognized = offer.vendor === 'Firma nicht erkannt' ? '' : offer.vendor;
  const contractors = [...(context.data?.contractors || [])].sort((a, b) =>
    a.name.localeCompare(b.name, 'de'),
  );
  const hint = amountHint(offer, v.net);
  const preview = offer.document_id
    ? projectURL('/api/documents/' + offer.document_id + '/preview')
    : '';
  const attachments = offer.attachments || [];
  const dateField = (name: 'issued' | 'expires', label: string) => (
    <TextInput
      label={label}
      type={textDates[name] ? 'text' : 'date'}
      placeholder={textDates[name] ? 'Datum korrigieren (TT.MM.JJJJ)' : undefined}
      {...form.getInputProps(name)}
    />
  );
  const amountField = (name: 'gross' | 'net' | 'vat', label: string, aria: string) => (
    <TextInput
      label={label}
      aria-label={aria}
      inputMode="decimal"
      readOnly={name === 'vat' && v.amount_tax_rate !== 'manual'}
      value={String(v[name] ?? '')}
      onChange={(event) => amountChanged(name, event.currentTarget.value)}
    />
  );

  return (
    <div className="page offer-detail-page">
      <Group justify="space-between" align="flex-start" wrap="nowrap" mb="sm">
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <Tooltip label="Zurück zu Angeboten">
            <ActionIcon
              variant="default"
              size="lg"
              aria-label="Zurück zu Angeboten"
              onClick={() => navigate('/angebote')}
            >
              <IconArrowLeft size={18} />
            </ActionIcon>
          </Tooltip>
          <div>
            <Group gap="xs">
              <Title order={1} size="h3">
                {'Angebot ' + (offer.number || '#' + offer.id) + ' bearbeiten'}
              </Title>
              <Badge variant="light" color={status.color} aria-label={'Status: ' + status.label}>
                {status.label}
              </Badge>
            </Group>
            <Text size="sm" c="dimmed">
              Werte mit dem Original-PDF prüfen und anschließend speichern.
            </Text>
          </div>
        </Group>
        <Group gap={6} wrap="nowrap">
          <Button
            variant="default"
            leftSection={<IconListDetails size={16} />}
            disabled={busy}
            onClick={async () => {
              if (
                !(await blockedByChanges(
                  'Bitte deine Angebotsangaben zuerst speichern oder verwerfen, bevor du Positionen bearbeitest.',
                ))
              )
                setLayer('positions');
            }}
          >
            Positionen
          </Button>
          <Tooltip label="Weitere Dokumente">
            <Indicator
              label={attachments.length}
              size={16}
              disabled={!attachments.length}
              offset={4}
            >
              <ActionIcon
                variant="default"
                size="lg"
                aria-label={
                  attachments.length
                    ? 'Weitere Dokumente: ' + attachments.length
                    : 'Weitere Dokumente'
                }
                disabled={busy}
                onClick={() => setLayer('documents')}
              >
                <IconPaperclip size={17} />
              </ActionIcon>
            </Indicator>
          </Tooltip>
          <Tooltip label="Neue PDF-Version hochladen">
            <ActionIcon
              variant="default"
              size="lg"
              aria-label="Neue PDF-Version hochladen"
              disabled={busy}
              onClick={async () => {
                if (
                  !(await blockedByChanges(
                    'Bitte deine Änderungen zuerst speichern, bevor du eine neue Version hochlädst.',
                  ))
                )
                  setLayer('version');
              }}
            >
              <IconUpload size={17} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Versionshistorie anzeigen">
            <ActionIcon
              variant="default"
              size="lg"
              aria-label="Versionshistorie anzeigen"
              disabled={busy}
              onClick={() => setLayer('history')}
            >
              <IconHistory size={17} />
            </ActionIcon>
          </Tooltip>
          <SourcePhotos type="offer" id={id} />
        </Group>
      </Group>
      {notice && (
        <Alert
          color={notice.error ? 'red' : 'teal'}
          role="status"
          mb="sm"
          withCloseButton
          onClose={() => setNotice(null)}
        >
          {notice.text}
        </Alert>
      )}
      <Grid gutter="md">
        <Grid.Col span={{ base: 12, lg: preview ? 5 : 12 }}>
          <form
            ref={attachForm}
            aria-label="Angebot bearbeiten"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <SaveStatus
              busy={busy}
              dirty={dirty}
              failure={action.failure}
              localAt={recovery.localAt}
            />
            <RecoveryNotice draft={recovery} />
            <fieldset disabled={busy || !!recovery.pending} className="phb-plain-fieldset">
              <Stack gap="sm">
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  <Select
                    label="Anbieter / Firma"
                    required
                    searchable
                    placeholder={
                      recognized
                        ? 'Erkannt: ' + recognized + ' – Firma auswählen oder anlegen'
                        : 'Keine Firma erkannt – Firma auswählen oder anlegen'
                    }
                    data={[
                      ...contractors.map((c) => ({
                        value: String(c.id),
                        label: c.name + (c.trade ? ' · ' + c.trade : ''),
                      })),
                      { value: NEW_COMPANY, label: '+ Neue Firma in den Stammdaten anlegen …' },
                    ]}
                    value={v.contractor_id || null}
                    onChange={(value) => {
                      if (value === NEW_COMPANY) setLayer('company');
                      else form.setFieldValue('contractor_id', value || '');
                    }}
                  />
                  <Select
                    label="Kategorie / Gewerk"
                    required
                    searchable
                    allowDeselect={false}
                    data={list.data?.categories || []}
                    {...form.getInputProps('category')}
                  />
                </SimpleGrid>
                <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                  <TextInput
                    label="Angebotsnummer"
                    maxLength={100}
                    {...form.getInputProps('number')}
                  />
                  {dateField('issued', 'Datum')}
                  {dateField('expires', 'Gültig bis')}
                </SimpleGrid>
                <SimpleGrid
                  cols={{ base: 1, sm: v.amount_tax_rate === 'manual' ? 4 : 3 }}
                  spacing="sm"
                >
                  {amountField('gross', 'Brutto (€)', 'Angebot brutto')}
                  <Select
                    label="Umsatzsteuer"
                    aria-label="Umsatzsteuersatz"
                    allowDeselect={false}
                    data={TAX_OPTIONS}
                    value={v.amount_tax_rate}
                    onChange={(value) => taxChanged((value || '19') as TaxMode)}
                  />
                  {amountField('net', 'Netto (€)', 'Angebot netto')}
                  {v.amount_tax_rate === 'manual' &&
                    amountField('vat', 'Umsatzsteuer (€)', 'Angebot Umsatzsteuer')}
                </SimpleGrid>
                {hint && (
                  <Text
                    size="sm"
                    c={hint.warning ? 'orange' : 'dimmed'}
                    role="status"
                    aria-live="polite"
                  >
                    {'text' in hint
                      ? hint.text
                      : 'Einzelpositionen: ' +
                        money(hint.subtotal) +
                        ' netto' +
                        (hint.difference != null
                          ? ' · Abweichung: ' + money(hint.difference)
                          : '') +
                        '. Positionen bleiben unverändert.'}
                  </Text>
                )}
                <Textarea
                  label="Notizen"
                  autosize
                  minRows={3}
                  maxLength={2000}
                  {...form.getInputProps('notes')}
                />
                <Group justify="space-between" gap="xs">
                  <Group gap="xs">
                    {accepted && (
                      <Button variant="light" color="red" onClick={reverseAcceptance}>
                        Annahme zurücknehmen
                      </Button>
                    )}
                  </Group>
                  <Button type="submit" loading={busy}>
                    Speichern
                  </Button>
                </Group>
              </Stack>
            </fieldset>
          </form>
          {!!offer.warnings?.length && (
            <Accordion variant="contained" mt="md">
              <Accordion.Item value="warnings">
                <Accordion.Control>
                  Hinweise zur Erkennung ({offer.warnings.length})
                </Accordion.Control>
                <Accordion.Panel>
                  <List size="sm">
                    {offer.warnings.map((warning, index) => (
                      <List.Item key={index}>{warning}</List.Item>
                    ))}
                  </List>
                </Accordion.Panel>
              </Accordion.Item>
            </Accordion>
          )}
        </Grid.Col>
        {preview && (
          <Grid.Col span={{ base: 12, lg: 7 }}>
            <Stack gap={6} className="offer-detail-preview">
              <Group justify="space-between">
                <Text fw={600} size="sm">
                  Originalangebot parallel prüfen
                </Text>
                <Anchor href={preview} target="_blank" rel="noopener" size="sm">
                  Original-PDF
                </Anchor>
              </Group>
              <DocumentPreview url={preview} title="PDF des bearbeiteten Angebots" />
            </Stack>
          </Grid.Col>
        )}
      </Grid>
      <PositionsDialog
        offer={offer}
        opened={layer === 'positions'}
        onClose={() => setLayer(null)}
        onSaved={async (saved) => {
          // Positions open only from a clean form, so the reload re-baselines it.
          setLayer(null);
          await reload();
          setNotice({
            text: 'Positionen gespeichert. Angebotssumme: ' + money(saved.gross) + ' brutto.',
          });
        }}
      />
      <DocumentsDialog
        offer={offer}
        opened={layer === 'documents'}
        onClose={() => setLayer(null)}
        write={sideWrite}
      />
      <VersionUpload offer={offer} opened={layer === 'version'} onClose={() => setLayer(null)} />
      <VersionHistory offerId={id} opened={layer === 'history'} onClose={() => setLayer(null)} />
      <CompanyDialog
        opened={layer === 'company'}
        recognized={recognized}
        trade={v.category}
        contractors={contractors}
        onClose={() => setLayer(null)}
        onChosen={async (contractor) => {
          setLayer(null);
          await context.refetch();
          form.setFieldValue('contractor_id', String(contractor.id));
        }}
      />
    </div>
  );
}

/** Further files of an offer; they are also listed under Dokumente. */
function DocumentsDialog({
  offer,
  opened,
  onClose,
  write,
}: {
  offer: Offer;
  opened: boolean;
  onClose: () => void;
  write: (request: () => Promise<unknown>) => Promise<void>;
}) {
  const ask = useConfirm();
  const [files, setFiles] = useState<File[]>([]),
    [failure, setFailure] = useState('');
  const action = useAsyncAction({ onError: (e) => setFailure((e as Error).message) });
  useEffect(() => {
    setFiles([]);
    setFailure('');
  }, [opened]);
  const attachments = offer.attachments || [];
  return (
    <Modal
      opened={opened}
      onClose={() => !action.busy && onClose()}
      title="Weitere Dokumente"
      size="lg"
      centered
      closeOnClickOutside={false}
      closeButtonProps={{ 'aria-label': 'Schließen', disabled: action.busy }}
    >
      <Stack gap="sm">
        {attachments.length ? (
          <Table verticalSpacing={6} aria-label="Anhänge">
            <Table.Tbody>
              {attachments.map((d) => (
                <Table.Tr key={d.id}>
                  <Table.Td>{d.filename}</Table.Td>
                  <Table.Td>
                    <Group gap="xs" justify="flex-end" wrap="nowrap">
                      {d.view_url && (
                        <Anchor
                          href={projectURL(d.view_url)}
                          target="_blank"
                          rel="noopener"
                          size="sm"
                        >
                          Öffnen
                        </Anchor>
                      )}
                      <Anchor href={projectURL(d.download_url)} size="sm">
                        Herunterladen
                      </Anchor>
                      <Tooltip label="Anhang löschen">
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          aria-label={'Anhang ' + d.filename + ' löschen'}
                          disabled={action.busy}
                          onClick={() =>
                            void action.run(async () => {
                              if (!(await ask('Diesen zusätzlichen Anhang endgültig löschen?')))
                                return;
                              await write(() =>
                                api('/api/offers/' + offer.id + '/attachments/' + d.id, 'DELETE'),
                              );
                            })
                          }
                        >
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        ) : (
          <Text size="sm" c="dimmed">
            Noch keine weiteren Anhänge.
          </Text>
        )}
        <form
          aria-label="Anhänge hochladen"
          onSubmit={(event) => {
            event.preventDefault();
            if (!files.length) return setFailure('Bitte mindestens eine Datei auswählen.');
            void action.run(async () => {
              setFailure('');
              await write(async () => {
                for (const file of files) {
                  const data = new FormData();
                  data.set('file', file);
                  await api('/api/offers/' + offer.id + '/attachments', 'POST', data);
                }
              });
              setFiles([]);
            });
          }}
        >
          <Group align="flex-end">
            <FileInput
              label="Weitere Dateien (PDF, DOCX, TXT oder Bilder)"
              multiple
              clearable
              accept=".pdf,.docx,.txt,.jpg,.jpeg,.png,.webp"
              placeholder="Dateien auswählen"
              value={files}
              onChange={setFiles}
              style={{ flex: 1 }}
            />
            <Button type="submit" loading={action.busy}>
              Anhänge hochladen
            </Button>
          </Group>
        </form>
        <Text size="xs" c="dimmed">
          Die Anhänge werden auch unter Dokumente geführt. Das ursprüngliche Angebots-PDF bleibt
          erhalten.
        </Text>
        {failure && (
          <Text size="sm" c="red" role="alert">
            {failure}
          </Text>
        )}
      </Stack>
    </Modal>
  );
}

/** A new PDF version is analysed into a draft; the current version stays until it is accepted. */
function VersionUpload({
  offer,
  opened,
  onClose,
}: {
  offer: Offer;
  opened: boolean;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null),
    [mode, setMode] = useState('local'),
    [status, setStatus] = useState('');
  const action = useAsyncAction({ onError: (e) => setStatus('Fehler: ' + (e as Error).message) });
  useDirtyGuard(opened && !!file);
  useEffect(() => {
    setFile(null);
    setStatus('');
  }, [opened]);
  return (
    <Modal
      opened={opened}
      onClose={() => !action.busy && onClose()}
      title="Neue PDF-Version hochladen"
      centered
      closeOnClickOutside={false}
      closeButtonProps={{ 'aria-label': 'Schließen', disabled: action.busy }}
    >
      <Stack
        gap="sm"
        component="form"
        aria-label="Neue PDF-Version"
        onSubmit={(event) => {
          event.preventDefault();
          if (!file) return setStatus('Bitte eine PDF-Datei auswählen.');
          void action.run(async () => {
            setStatus('Neue Version wird in die Warteschlange gestellt …');
            const ai = mode === 'ai';
            const result = await bridge().imports.run({
              kind: 'versions',
              files: [file],
              analysisMode: mode,
              model: ai ? bridge().ai.selection().model : '',
              fields: { offer_id: String(offer.id) },
            });
            setFile(null);
            onClose();
            if (result.background)
              notifications.show({ message: 'Analyse läuft in der Warteschlange.' });
            else bridge().imports.review(result.jobs);
          });
        }}
      >
        <Text size="sm" c="dimmed">
          Die bisherige Version bleibt sichtbar und unverändert, bis du die neue Version freigibst.
        </Text>
        <FileInput
          label="PDF-Datei"
          accept=".pdf,application/pdf"
          required
          clearable
          placeholder="PDF auswählen"
          value={file}
          onChange={setFile}
        />
        <Select
          label="Analyseart"
          allowDeselect={false}
          data={[
            { value: 'local', label: 'Lokal' },
            { value: 'ai', label: 'ChatGPT' },
          ]}
          value={mode}
          onChange={(value) => setMode(value || 'local')}
        />
        {status && (
          <Text size="sm" role="status" c={action.failure ? 'red' : 'dimmed'}>
            {status}
          </Text>
        )}
        <Group justify="flex-end">
          <Button type="submit" loading={action.busy}>
            Neue Version analysieren
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const versionState = (state: string) =>
  state === 'current'
    ? 'Aktuelle Version'
    : state === 'historical'
      ? 'Frühere Version'
      : 'Verworfener Entwurf';

function VersionHistory({
  offerId,
  opened,
  onClose,
}: {
  offerId: number;
  opened: boolean;
  onClose: () => void;
}) {
  const history = useQuery({
    queryKey: ['offer-versions', offerId],
    queryFn: () => api<{ versions: Row[] }>('/api/offers/' + offerId + '/versions'),
    enabled: opened,
    staleTime: 0,
  });
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title="Versionshistorie"
      size="xl"
      centered
      closeButtonProps={{ 'aria-label': 'Schließen' }}
    >
      {history.isError ? (
        <Text size="sm" c="red" role="alert">
          Versionshistorie konnte nicht geladen werden: {(history.error as Error).message}
        </Text>
      ) : !history.data ? (
        <Group gap="xs" role="status">
          <Loader size="sm" /> <Text size="sm">Versionshistorie wird geladen …</Text>
        </Group>
      ) : (
        <Accordion variant="contained" multiple>
          {history.data.versions.map((version) => {
            const d: Row = version.snapshot || {};
            return (
              <Accordion.Item key={version.version} value={String(version.version)}>
                <Accordion.Control>
                  <Group justify="space-between" wrap="nowrap">
                    <Text fw={600} size="sm">
                      Version {version.version}: {versionState(version.state)}
                    </Text>
                    <Text size="sm" c="dimmed">
                      {money(d.gross)} · {d.number || 'Ohne Nummer'}
                    </Text>
                  </Group>
                </Accordion.Control>
                <Accordion.Panel>
                  <Stack gap={4}>
                    <Text size="sm">
                      Anbieter: {d.vendor} · Datum: {d.issued || '–'} · Kategorie:{' '}
                      {d.category || '–'}
                    </Text>
                    <Text size="sm">
                      Netto: {money(d.net)} · Brutto: {money(d.gross)} · Damals: {d.status || '–'}
                    </Text>
                    <Text size="sm">
                      PDF:{' '}
                      {version.document_id ? (
                        <Anchor
                          href={projectURL('/api/documents/' + version.document_id + '/preview')}
                          target="_blank"
                          rel="noopener"
                        >
                          Original-PDF öffnen ↗
                        </Anchor>
                      ) : (
                        'Manuell erfasst'
                      )}
                    </Text>
                    {d.notes && <Text size="sm">Notizen: {d.notes}</Text>}
                    {(d.positions || []).length ? (
                      <Table verticalSpacing={4} fz="sm">
                        <Table.Thead>
                          <Table.Tr>
                            <Table.Th>Pos.</Table.Th>
                            <Table.Th>Leistung</Table.Th>
                            <Table.Th>Menge</Table.Th>
                            <Table.Th>Netto</Table.Th>
                          </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {d.positions.map((p: Row, index: number) => (
                            <Table.Tr key={index}>
                              <Table.Td>{p.number}</Table.Td>
                              <Table.Td>{p.description}</Table.Td>
                              <Table.Td>
                                {[p.quantity, p.unit].filter((x) => x != null).join(' ')}
                              </Table.Td>
                              <Table.Td>{money(p.net_amount)}</Table.Td>
                            </Table.Tr>
                          ))}
                        </Table.Tbody>
                      </Table>
                    ) : (
                      <Text size="sm" c="dimmed">
                        Keine Einzelpositionen hinterlegt.
                      </Text>
                    )}
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
            );
          })}
        </Accordion>
      )}
    </Modal>
  );
}

/** Links the offer to a company of the master data; an existing name is reused, not duplicated. */
function CompanyDialog({
  opened,
  recognized,
  trade,
  contractors,
  onClose,
  onChosen,
}: {
  opened: boolean;
  recognized: string;
  trade: string;
  contractors: Contractor[];
  onClose: () => void;
  onChosen: (contractor: Contractor) => Promise<void>;
}) {
  const [name, setName] = useState(''),
    [tradeText, setTradeText] = useState(''),
    [failure, setFailure] = useState('');
  const action = useAsyncAction({ onError: (e) => setFailure('Fehler: ' + (e as Error).message) });
  useEffect(() => {
    if (!opened) return;
    setName(recognized);
    setTradeText(trade);
    setFailure('');
  }, [opened]);
  return (
    <Modal
      opened={opened}
      onClose={() => !action.busy && onClose()}
      title="Firma für das Angebot anlegen?"
      centered
      closeOnClickOutside={false}
      closeButtonProps={{ 'aria-label': 'Abbrechen', disabled: action.busy }}
    >
      <Stack
        gap="sm"
        component="form"
        aria-label="Firma anlegen"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return setFailure('Bitte einen Firmennamen eingeben.');
          void action.run(async () => {
            const existing = contractors.find(
              (c) =>
                c.name.trim().localeCompare(name.trim(), 'de', { sensitivity: 'accent' }) === 0,
            );
            const contractor =
              existing ||
              (
                await api<{ contractor: Contractor }>('/api/contractors', 'POST', {
                  name,
                  trade: tradeText,
                })
              ).contractor;
            await onChosen(contractor);
          });
        }}
      >
        <Text size="sm">
          {recognized
            ? '„' +
              recognized +
              '“ ist noch nicht mit den Stammdaten verknüpft. Soll diese Firma jetzt angelegt und dem Angebot zugeordnet werden?'
            : 'Es wurde keine Firma erkannt. Du kannst abbrechen und eine vorhandene Firma auswählen oder jetzt eine neue Firma anlegen.'}
        </Text>
        <TextInput
          label="Firmenname"
          required
          maxLength={200}
          autoComplete="organization"
          data-autofocus
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <TextInput
          label="Gewerk"
          maxLength={140}
          value={tradeText}
          onChange={(event) => setTradeText(event.currentTarget.value)}
        />
        {failure && (
          <Text size="sm" c="red" role="alert">
            {failure}
          </Text>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={action.busy}>
            Abbrechen
          </Button>
          <Button type="submit" loading={action.busy}>
            Firma anlegen und auswählen
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
