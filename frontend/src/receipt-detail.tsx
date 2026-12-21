import { snapshot as rememberVersions } from './runtime/request';
import {
  Accordion,
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Grid,
  Group,
  Loader,
  Menu,
  Modal,
  Paper,
  Select,
  Stack,
  Tabs,
  Text,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconArrowLeft, IconChevronDown, IconTrash } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, money, useConfirm, type Row } from './core';
import { useDirtyGuard } from './dirty-guard';
import { today } from './financing-drawdown';
import { SourcePhotos } from './photos';
import { projectID, projectURL } from './project-context';
import { useRecoveryDraft, RecoveryNotice, SaveStatus } from './recovery-draft';
import { ReceiptFields } from './receipt-fields';
import {
  accountAvailable,
  adjust,
  bookingProblem,
  cancellationText,
  chooseCompany,
  heading,
  offerChoices,
  payload,
  paymentState,
  toValues,
  type Editor,
  type FinanceAccount,
  type ReceiptValues,
} from './receipt-model';
import { ReceiptPayments } from './receipt-payments';
import { DocumentPreview } from './ui';
import { useAsyncAction } from './use-async-action';
import { loadForm } from './use-record-editor';
import { SourceWork } from './work';
import './receipt-page.css';

/** Help text below the input keeps neighbouring inputs aligned. */
const BELOW: ('label' | 'input' | 'description' | 'error')[] = [
  'label',
  'input',
  'description',
  'error',
];

type Notice = { text: string; error?: boolean };
const tillKey = (id: number) => 'phb-till-financing:' + projectID + ':' + id;
const storedTill = (id: number) => {
  try {
    return localStorage.getItem(tillKey(id));
  } catch {
    return null;
  }
};

/** One receipt as its own page: review, book, correct, pay, cancel. */
export function ReceiptDetail({ id }: { id: number }) {
  const navigate = useNavigate(),
    [params] = useSearchParams(),
    ask = useConfirm();
  const query = useQuery({
    queryKey: ['receipt-editor', id],
    queryFn: (): Promise<Editor> => api('/api/receipts/' + id + '/editor'),
    staleTime: 0,
    retry: false,
  });
  const data = query.data,
    receipt = data?.receipt;
  const form = useForm<ReceiptValues>({ initialValues: toValues({ status: 'Entwurf' } as any) });
  // The request layer compares a save against the loaded state of this exact form node;
  // the node mounts after the load and again after the payment view, so it is snapshotted then.
  const formNode = useRef<HTMLFormElement | null>(null),
    baseline = useRef<Record<string, unknown> | null>(null);
  const snapshot = () =>
    formNode.current && baseline.current && rememberVersions(formNode.current, baseline.current);
  const attachForm = useCallback((node: HTMLFormElement | null) => {
    formNode.current = node;
    snapshot();
  }, []);
  const [loaded, setLoaded] = useState(false),
    [view, setView] = useState<'data' | 'payment'>('data'),
    [notice, setNotice] = useState<Notice | null>(null),
    [cancel, setCancel] = useState<Row | null>(null);
  const action = useAsyncAction({
    onError: (e) => setNotice({ text: (e as Error).message, error: true }),
  });
  const dirty = loaded && form.isDirty();
  useDirtyGuard(dirty);
  const recovery = useRecoveryDraft(
    'receipt-detail:' + id + ':' + (receipt?.created_at || ''),
    form.values,
    loaded,
    dirty,
    (values) => form.setValues(values as ReceiptValues),
  );

  // Fresh server data replaces only a clean form: a refresh never overwrites typed input.
  useEffect(() => {
    if (!data || (loaded && form.isDirty())) return;
    let values = toValues(data.receipt);
    const linkedOffer = Number(params.get('offer_id'));
    if (
      !loaded &&
      linkedOffer &&
      data.receipt.status === 'Entwurf' &&
      !data.receipt.cost_item_id &&
      !data.receipt.assignment_type
    ) {
      const link = offerChoices(data.context).find((c) => c.offer.id === linkedOffer);
      if (link)
        values = adjust(data.context, data.receipt, values, {
          ...values,
          assignment_type: 'Angebot',
          cost_item_id: String(link.item.id),
        });
    }
    loadForm(form, values);
    baseline.current = payload(data.context, values);
    snapshot();
    if (!loaded) {
      const company = params.get('new_company_id');
      if (
        company &&
        !data.receipt.supplier &&
        !data.receipt.contractor_id &&
        data.context.contractors.some((c) => String(c.id) === company)
      ) {
        form.setValues(chooseCompany(data.context, values, company));
        setNotice({
          text: 'Neue Firma als Lieferant vorgeschlagen. Bitte die Zuordnung prüfen und anschließend speichern.',
        });
      }
      if (params.get('financing') === '1' && data.receipt.status === 'Gebucht') setView('payment');
      setLoaded(true);
    }
  }, [data]);

  const v = form.values,
    till = v.kind === 'Kassenzettel',
    draft = receipt?.status === 'Entwurf';
  const sources = useQuery({
    queryKey: ['receipt-till-sources', id],
    queryFn: () =>
      api<{ equity: FinanceAccount[]; loans: FinanceAccount[] }>('/api/financing/sources'),
    enabled: loaded && draft && till,
    staleTime: 0,
  });
  const choices = new Map<string, { label: string; available: number; reserve: number }>();
  for (const [source, accounts] of [
    ['equity', [...(sources.data?.equity || [])].sort((a, b) => a.id - b.id)],
    ['loan', sources.data?.loans || []],
  ] as const)
    for (const account of accounts)
      choices.set(source + ':' + account.id, {
        label:
          (source === 'equity' ? 'Eigenkapital' : 'Kredit') +
          ' · ' +
          account.name +
          ' · verfügbar ' +
          money(accountAvailable(source, account)),
        available: accountAvailable(source, account),
        reserve: Number(account.reserve) || 0,
      });
  const [tillChoice, setTillChoice] = useState<string | null>(null);
  const saved = storedTill(id);
  const tillSource = !sources.data
    ? null
    : tillChoice && (tillChoice === 'unassigned' || choices.has(tillChoice))
      ? tillChoice
      : saved && (saved === 'unassigned' || choices.has(saved))
        ? saved
        : saved
          ? 'unassigned'
          : sources.data.equity.length
            ? 'equity:' + [...sources.data.equity].sort((a, b) => a.id - b.id)[0].id
            : 'unassigned';
  const chosen = tillSource ? choices.get(tillSource) : undefined;
  const gross = Number(v.gross_amount) || 0;
  const tillHint = !chosen
    ? 'Als bezahlt erfassen, Finanzierungsquelle später zuordnen.'
    : 'Verfügbar: ' +
      money(chosen.available) +
      (gross > chosen.available
        ? ' · Der Betrag reicht nicht aus. Andere Quelle oder „Nicht zugewiesen“ wählen.'
        : chosen.reserve > 0 && chosen.available - gross < chosen.reserve
          ? ' · Hinweis: Die vorgesehene Reserve von ' +
            money(chosen.reserve) +
            ' würde unterschritten.'
          : '. Die Zahlung wird beim Buchen dieser Quelle zugeordnet.');
  const tillField =
    till && draft ? (
      <Select
        label="Finanzierungsquelle"
        allowDeselect={false}
        disabled={!sources.data}
        placeholder={
          sources.isError ? 'Quellen nicht geladen' : 'Finanzierungsquellen werden geladen …'
        }
        inputWrapperOrder={BELOW}
        description={
          sources.isError ? (
            <>
              Finanzierungsquellen konnten nicht geladen werden: {(sources.error as Error).message}{' '}
              <Anchor
                component="button"
                type="button"
                size="xs"
                onClick={() => void sources.refetch()}
              >
                Quellen erneut laden
              </Anchor>
            </>
          ) : (
            tillHint
          )
        }
        data={[
          { value: 'unassigned', label: 'Nicht zugewiesen · später zuordnen' },
          ...[...choices].map(([value, c]) => ({ value, label: c.label })),
        ]}
        value={tillSource}
        onChange={(value) => {
          setTillChoice(value);
          try {
            if (value) localStorage.setItem(tillKey(id), value);
          } catch {
            /* the choice stays for this visit */
          }
        }}
      />
    ) : null;

  async function reload(message?: string) {
    form.resetDirty();
    await query.refetch({ throwOnError: true });
    if (message) setNotice({ text: message });
  }
  function save(after?: () => void) {
    if (!data) return;
    const body = payload(data.context, form.values);
    void action.run(async () => {
      setNotice(null);
      await api('/api/receipts/' + id, 'PATCH', body);
      recovery.clear();
      await reload(draft ? 'Entwurf gespeichert.' : 'Gespeichert.');
      after?.();
    });
  }
  function book(continuePayment: boolean) {
    if (!data) return;
    const problem = bookingProblem(form.values);
    if (problem) return setNotice({ text: problem, error: true });
    if (till && !tillSource)
      return setNotice({ text: 'Bitte die Finanzierungsquellen zuerst laden.', error: true });
    const body = {
      ...payload(data.context, form.values, true, tillSource || 'unassigned'),
      book_now: true,
    };
    const sourceLabel = (tillSource && choices.get(tillSource)?.label) || 'Nicht zugewiesen';
    void action.run(async () => {
      setNotice(null);
      const confirmed = await ask(
        till
          ? 'Kassenzettel verbindlich buchen und ' +
              money(form.values.gross_amount) +
              ' als beim Einkauf bezahlt erfassen? Finanzierungsquelle: ' +
              sourceLabel +
              '.'
          : continuePayment && v.kind === 'Rechnung'
            ? 'Rechnung verbindlich buchen und die Zahlung öffnen? Es wird noch keine Zahlung erfasst.'
            : 'Beleg verbindlich buchen? Eine Zahlung wird dabei nicht erfasst.',
      );
      if (!confirmed) return;
      try {
        await (till
          ? api('/api/receipts/' + id + '/book-till', 'POST', body)
          : api('/api/receipts/' + id, 'PATCH', body));
      } catch (error) {
        if (till && (error as Row).code === 'http_404')
          throw Error(
            'Der laufende App-Server unterstützt die gemeinsame Kassenzettel- und Finanzierungsbuchung noch nicht. Bitte die App neu starten und erneut buchen. Es wurde nichts gebucht.',
          );
        throw error;
      }
      recovery.clear();
      await reload(
        till
          ? 'Kassenzettel gebucht und bezahlt · ' + sourceLabel + '.'
          : v.kind === 'Gutschrift'
            ? 'Gutschrift gebucht.'
            : 'Rechnung gebucht · noch unbezahlt.',
      );
      if (continuePayment && v.kind === 'Rechnung') setView('payment');
    });
  }
  function command(question: string, path: string, method: string, message: string, body?: Row) {
    void action.run(async () => {
      setNotice(null);
      if (!(await ask(question))) return;
      await api(path, method, body);
      await reload(message);
    });
  }
  function remove() {
    void action.run(async () => {
      if (!(await ask('Diesen Entwurf einschließlich Originaldatei dauerhaft löschen?'))) return;
      await api('/api/receipts/' + id, 'DELETE');
      recovery.clear();
      form.resetDirty();
      await (window as any).PHBReactBridge?.imports?.refresh?.();
      // Let the clean form state reach the navigation guard first.
      setTimeout(() => navigate('/belege'), 0);
    });
  }
  function markPaid() {
    void action.run(async () => {
      setNotice(null);
      const state = await api('/api/financing');
      const open = state.receipts.find((r: Row) => r.id === id)?.open || 0;
      if (open <= 0) return;
      if (
        !(await ask(
          'Offenen Betrag von ' +
            money(open) +
            ' als bezahlt markieren? Finanzierung zunächst „Nicht zugewiesen“.',
        ))
      )
        return;
      await api('/api/financing/payments', 'POST', {
        receipt_id: id,
        source: 'unassigned',
        amount: open,
        payment_date: today(),
      });
      await reload('Als bezahlt markiert · Finanzierung nicht zugewiesen.');
    });
  }
  function startCancel() {
    void action.run(async () => {
      setNotice(null);
      setCancel(await api('/api/receipts/' + id + '/cancel-preview'));
    });
  }
  function reverseCancel() {
    void action.run(async () => {
      setNotice(null);
      const state = await api('/api/receipts/' + id + '/cancel-reversal-preview');
      if (
        !(await ask(
          'Storno zurücknehmen und die Rechnung wieder verbindlich buchen? ' +
            money(state.restore_paid) +
            ' Zahlungsstand und ' +
            state.allocation_count +
            ' Finanzierungszuordnung(en) werden gemeinsam wiederhergestellt.',
        ))
      )
        return;
      await api('/api/receipts/' + id + '/cancel-reversal', 'POST', {
        confirm: true,
        plan_digest: state.plan_digest,
      });
      await reload(
        'Storno zurückgenommen. Rechnung, Zahlungsvermerke und Finanzierungszuordnungen wurden wiederhergestellt.',
      );
    });
  }
  function createCompany() {
    save(() => navigate('/stammdaten?receipt_id=' + id + '&new_company=1#firmen'));
  }

  if (query.isError)
    return (
      <div className="page">
        <Alert color="red" title="Beleg konnte nicht geladen werden">
          {(query.error as Error).message}
          <Group mt="sm">
            <Button variant="light" onClick={() => void query.refetch()}>
              Erneut laden
            </Button>
            <Button variant="default" onClick={() => navigate('/belege')}>
              Zurück zu Belegen
            </Button>
          </Group>
        </Alert>
      </div>
    );
  if (!data || !receipt || !loaded)
    return (
      <div className="page">
        <Group gap="xs" role="status">
          <Loader size="sm" /> <Text size="sm">Beleg wird geladen …</Text>
        </Group>
      </div>
    );

  const status = paymentState(receipt),
    due = Number(receipt.counted_amount ?? receipt.gross_amount ?? 0),
    paid = Number(receipt.paid_amount || 0),
    booked = receipt.status === 'Gebucht',
    cancelled = receipt.status === 'Storniert';
  const name = receipt.original_name || receipt.filename || '',
    pdf = /\.pdf$/i.test(name),
    image = /\.(png|jpe?g|webp)$/i.test(name),
    preview = projectURL('/api/receipts/' + id + '/preview');
  const paymentBlocked = action.busy || !booked || due <= 0 || dirty;
  const info = cancellationText(receipt);
  const busy = action.busy;
  const bookLabel = till
    ? 'Kassenzettel buchen'
    : v.kind === 'Gutschrift'
      ? 'Gutschrift buchen'
      : 'Buchen & weiter';
  const payLabel = till
    ? 'Finanzierung verwalten'
    : dirty
      ? 'Speichern & weiter'
      : paid + 0.005 >= due
        ? 'Zahlungen ansehen'
        : 'Zahlung erfassen';
  const more = [
    draft &&
      v.kind === 'Rechnung' && { label: 'Nur buchen · unbezahlt lassen', run: () => book(false) },
    booked && {
      label: 'Buchung zurücknehmen',
      run: () =>
        command(
          'Buchung zurücknehmen? Die Belegausgaben werden aus der Übersicht entfernt.',
          '/api/receipts/' + id + '/unbook',
          'POST',
          'Buchung zurückgenommen.',
        ),
    },
    booked &&
      paid < Number(receipt.counted_amount) && { label: 'Als bezahlt markieren', run: markPaid },
    booked && { label: 'Rechnung stornieren', run: startCancel, danger: true },
    cancelled && { label: 'Storno zurücknehmen', run: reverseCancel },
  ].filter(Boolean) as { label: string; run: () => void; danger?: boolean }[];

  return (
    <div className="page receipt-detail-page">
      <Group justify="space-between" align="flex-start" wrap="nowrap" mb="sm">
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <Tooltip label="Zurück zu Belegen">
            <ActionIcon
              variant="default"
              size="lg"
              aria-label="Zurück zu Belegen"
              onClick={() => navigate('/belege')}
            >
              <IconArrowLeft size={18} />
            </ActionIcon>
          </Tooltip>
          <div>
            <Group gap="xs">
              <Title order={1} size="h3">
                {heading(receipt, v)}
              </Title>
              <Badge variant="light" color={status.color} aria-label={'Status: ' + status.label}>
                {status.label}
              </Badge>
            </Group>
            <Text
              size="sm"
              c="dimmed"
              title={[receipt.supplier, receipt.invoice_number, receipt.filename]
                .filter(Boolean)
                .join(' · ')}
            >
              {[receipt.supplier, receipt.invoice_number].filter(Boolean).join(' · ') ||
                receipt.filename}
            </Text>
          </div>
        </Group>
        <Group gap={6} wrap="nowrap">
          <SourcePhotos type="receipt" id={id} />
          <SourceWork type="receipt" id={id} compact />
        </Group>
      </Group>
      <Tabs
        value={view}
        onChange={(value) => value && setView(value as 'data' | 'payment')}
        mb="sm"
      >
        <Tabs.List>
          <Tabs.Tab value="data" disabled={busy}>
            Rechnungsdaten
          </Tabs.Tab>
          <Tooltip
            label={
              !booked ? 'Nach dem Buchen verfügbar' : dirty ? 'Rechnungsdaten zuerst speichern' : ''
            }
            disabled={!paymentBlocked || busy}
          >
            <Tabs.Tab value="payment" disabled={paymentBlocked && view !== 'payment'}>
              Zahlung
            </Tabs.Tab>
          </Tooltip>
        </Tabs.List>
      </Tabs>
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
        <Grid.Col span={{ base: 12, lg: pdf || image ? 5 : 12 }}>
          {view === 'payment' ? (
            <ReceiptPayments
              receiptId={id}
              onChanged={() => reload()}
              onBack={() => setView('data')}
            />
          ) : (
            <form
              ref={attachForm}
              aria-label="Beleg bearbeiten"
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
                <ReceiptFields
                  form={form}
                  data={data}
                  tillSource={tillField}
                  onCreateCompany={createCompany}
                />
                {info && (
                  <Text size="sm" c="dimmed" mt="sm">
                    {info}
                  </Text>
                )}
                <Group justify="space-between" mt="md" gap="xs">
                  <Group gap="xs">
                    {draft && (
                      <Tooltip label="Entwurf löschen">
                        <ActionIcon
                          variant="light"
                          color="red"
                          size="lg"
                          aria-label="Entwurf löschen"
                          onClick={remove}
                        >
                          <IconTrash size={17} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                    {!!more.length && (
                      <Menu position="top-start">
                        <Menu.Target>
                          <Button variant="default" rightSection={<IconChevronDown size={14} />}>
                            Mehr
                          </Button>
                        </Menu.Target>
                        <Menu.Dropdown>
                          {more.map((item) => (
                            <Menu.Item
                              key={item.label}
                              color={item.danger ? 'red' : undefined}
                              onClick={item.run}
                            >
                              {item.label}
                            </Menu.Item>
                          ))}
                        </Menu.Dropdown>
                      </Menu>
                    )}
                  </Group>
                  <Group gap="xs">
                    <Button type="submit" variant={draft ? 'default' : 'filled'} loading={busy}>
                      {draft ? 'Entwurf zwischenspeichern' : 'Speichern'}
                    </Button>
                    {draft && (
                      <Button onClick={() => book(true)} loading={busy}>
                        {bookLabel}
                      </Button>
                    )}
                    {booked && (
                      <Button
                        variant="light"
                        loading={busy}
                        onClick={() =>
                          dirty ? save(() => setView('payment')) : setView('payment')
                        }
                      >
                        {payLabel}
                      </Button>
                    )}
                  </Group>
                </Group>
              </fieldset>
              {(!!receipt.warnings?.length || !!receipt.ocr_text) && (
                <Accordion variant="contained" mt="md">
                  <Accordion.Item value="recognition">
                    <Accordion.Control>
                      Erkennung & Hinweise
                      {receipt.warnings?.length ? ' (' + receipt.warnings.length + ')' : ''}
                    </Accordion.Control>
                    <Accordion.Panel>
                      {!!receipt.warnings?.length && (
                        <Text size="sm">{receipt.warnings.join(' · ')}</Text>
                      )}
                      {receipt.ocr_text && (
                        <Paper withBorder p="xs" mt="xs">
                          <Text size="xs" c="dimmed">
                            Erkannter Originaltext (zur Kontrolle)
                          </Text>
                          <Text size="xs" component="pre" className="receipt-ocr-text">
                            {receipt.ocr_text}
                          </Text>
                        </Paper>
                      )}
                    </Accordion.Panel>
                  </Accordion.Item>
                </Accordion>
              )}
            </form>
          )}
        </Grid.Col>
        {(pdf || image) && (
          <Grid.Col span={{ base: 12, lg: 7 }}>
            <Stack gap={6} className="receipt-detail-preview">
              <Group justify="space-between">
                <Text fw={600} size="sm">
                  Originalbeleg
                </Text>
                <Anchor href={preview} target="_blank" rel="noopener" size="sm" title={name}>
                  Original öffnen
                </Anchor>
              </Group>
              <DocumentPreview url={preview} title="Vorschau des Originalbelegs" image={image} />
            </Stack>
          </Grid.Col>
        )}
      </Grid>
      <CancelDialog
        preview={cancel}
        onClose={() => setCancel(null)}
        onDone={async () => {
          setCancel(null);
          await reload(
            'Rechnung storniert. Zahlungsvermerke und Finanzierungszuordnungen zurückgenommen. Original bleibt erhalten.',
          );
        }}
      />
    </div>
  );
}

/** One preview and one confirmation reverse booking and payment records together. */
function CancelDialog({
  preview,
  onClose,
  onDone,
}: {
  preview: Row | null;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [reason, setReason] = useState(''),
    [failure, setFailure] = useState('');
  const action = useAsyncAction({ onError: (e) => setFailure((e as Error).message) });
  useEffect(() => {
    setReason('');
    setFailure('');
  }, [preview]);
  return (
    <Modal
      opened={!!preview}
      onClose={() => !action.busy && onClose()}
      title="Rechnung stornieren"
      centered
      closeButtonProps={{ 'aria-label': 'Abbrechen' }}
    >
      {preview && (
        <Stack gap="sm">
          <Text size="sm">
            {(preview.supplier || 'Rechnung') + ' ' + (preview.number || '')}:{' '}
            {money(preview.counted)} aus dem Rechnungsstand entfernen. Zahlungsvermerke über{' '}
            {money(preview.paid)} und {preview.allocation_count} Finanzierungszuordnung(en)
            gemeinsam zurücknehmen. Original und Stornohistorie bleiben erhalten.
          </Text>
          <Text size="sm" c="dimmed">
            Hier werden nur die Einträge in der Anwendung zurückgenommen. Eine tatsächliche
            Rücküberweisung erfolgt dadurch nicht.
          </Text>
          <Textarea
            label="Grund (optional)"
            maxLength={500}
            autosize
            minRows={3}
            placeholder="z. B. doppelt erfasst oder durch neue Rechnung ersetzt"
            value={reason}
            onChange={(event) => setReason(event.currentTarget.value)}
          />
          {failure && (
            <Text size="sm" c="red" role="alert">
              {failure}
            </Text>
          )}
          <Group justify="flex-end">
            <Button
              color="red"
              loading={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await api('/api/receipts/' + preview.receipt_id + '/cancel', 'POST', {
                    confirm: true,
                    plan_digest: preview.plan_digest,
                    reason,
                  });
                  await onDone();
                })
              }
            >
              Rechnung und Zahlungsvermerke stornieren
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
