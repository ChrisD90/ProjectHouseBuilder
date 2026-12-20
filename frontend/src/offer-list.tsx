import {
  Accordion,
  ActionIcon,
  Alert,
  Badge,
  Button,
  Checkbox,
  Code,
  Group,
  Indicator,
  Loader,
  Paper,
  Progress,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconCalculator,
  IconFileCheck,
  IconHistory,
  IconPencil,
  IconPlus,
  IconReceipt,
  IconTrash,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, ErrorBox, money, useConfirm, type Row } from './core';
import { SortSelect } from './list-sorting';
import { OfferWorkflow, type WorkflowStep } from './offer-capture';
import { CompanyDialog, type Contractor } from './offer-company';
import { AcceptanceDialog, InvoicesDialog } from './offer-list-dialogs';
import {
  SORT_OPTIONS,
  compareOffers,
  eligibleForSum,
  isAccepted,
  paidShare,
  paymentCompletionText,
  stage,
  summarize,
  type Offer,
  type VersionDraft,
} from './offer-model';
import type { ReviewContext } from './offer-review';
import { Metrics, PageHeader } from './page-layout';
import { projectURL } from './project-context';
import { FilterSelect, FilterSummary, useViewState } from './ui';
import { useAsyncAction } from './use-async-action';
import { SourceWork } from './work';
import './receipt-page.css';

type OfferList = {
  offers: Offer[];
  categories: string[];
  draft_versions: VersionDraft[];
  payment_totals: { agreed: number; paid: number; open: number } | null;
};
type Costs = {
  contractors: Contractor[];
  budget_lines: {
    id: number;
    title: string;
    category: string;
    active: boolean;
    is_group: boolean;
  }[];
};
type CompanyRequest = {
  recognized: string;
  trade: string;
  resolve: (contractor: Contractor | null) => void;
};
const EXTRA_SORTS = SORT_OPTIONS.filter(
  (o) => !['default', 'az', 'za', 'newest', 'oldest'].includes(o.value),
);
const percentText = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

/** Offers of the project: capture, review, compare and accept. Only acceptance commits costs. */
export function OffersPage({ bridge }: { bridge: Row }) {
  const navigate = useNavigate(),
    [params, setParams] = useSearchParams(),
    ask = useConfirm();
  const list = useQuery({
    queryKey: ['offers-native'],
    queryFn: (): Promise<OfferList> => api('/api/offers'),
    staleTime: 0,
  });
  const costs = useQuery({
    queryKey: ['offer-context'],
    queryFn: (): Promise<Costs> => api('/api/costs'),
  });
  const ai = useQuery({ queryKey: ['ai'], queryFn: () => api('/api/ai/status') });
  const [category, setCategory] = useViewState('offer-category', ''),
    [sort, setSort] = useViewState('offer-sort', 'default');
  const [workflow, setWorkflow] = useState<WorkflowStep | null>(null),
    [focus, setFocus] = useState<number | null>(null),
    [sumMode, setSumMode] = useState(false),
    [sumIds, setSumIds] = useState<number[]>([]),
    [accepting, setAccepting] = useState<number | null>(null),
    [invoicesOf, setInvoicesOf] = useState<number | null>(null),
    [company, setCompany] = useState<CompanyRequest | null>(null),
    [compareIds, setCompareIds] = useState<string[]>([]),
    [comparison, setComparison] = useState<{ text: string; error?: boolean } | null>(null),
    [analysis, setAnalysis] = useState('');
  const action = useAsyncAction({
    onError: (e) => void ask({ message: (e as Error).message, cancel: false }),
  });
  const compare = useAsyncAction({
    onError: (e) => setComparison({ text: (e as Error).message, error: true }),
  });

  const offers = list.data?.offers || [],
    versions = list.data?.draft_versions || [],
    categories = list.data?.categories || [];
  const drafts = offers.filter((o) => o.status === 'Entwurf'),
    listed = offers.filter((o) => o.status === 'Angebot'),
    accepted = offers.filter(isAccepted),
    rejected = offers.filter((o) => o.status === 'Abgelehnt').sort(compareOffers(sort));
  const activeCategory = categories.includes(category) ? category : '';
  const visible = offers
    .filter(
      (o) =>
        o.status !== 'Entwurf' &&
        o.status !== 'Abgelehnt' &&
        (!activeCategory || o.category === activeCategory),
    )
    .sort(compareOffers(sort));
  const eligible = offers.filter(eligibleForSum),
    chosen = sumIds.filter((id) => eligible.some((o) => o.id === id));
  const summing = sumMode && eligible.length > 0;
  const draftCount = drafts.length + versions.length;

  async function reload() {
    await list.refetch({ throwOnError: true });
    await bridge.imports?.refresh?.();
  }
  const context: ReviewContext = {
    offers,
    categories,
    contractors: costs.data?.contractors || [],
    budgets: (costs.data?.budget_lines || []).filter((b) => b.active && !b.is_group),
    createCompany: (recognized, trade) =>
      new Promise((resolve) => setCompany({ recognized, trade, resolve })),
    reload,
  };

  // Deep links: ?offer_id opens the offer page, ?offer_draft the review of that draft.
  useEffect(() => {
    const id = Number(params.get('offer_id'));
    if (id > 0) navigate('/angebote/' + id, { replace: true });
  }, [params]);
  useEffect(() => {
    const id = Number(params.get('offer_draft'));
    if (!id || !list.data) return;
    const known =
      offers.some((o) => o.id === id && o.status === 'Entwurf') ||
      versions.some((v) => v.id === id || v.offer_id === id);
    if (known) {
      setFocus(id);
      setWorkflow('review');
    }
    const next = new URLSearchParams(params);
    next.delete('offer_draft');
    setParams(next, { replace: true });
  }, [params, list.data]);
  // Finished imports refresh the list; an open review keeps its typed values.
  const workflowOpen = useRef(false);
  workflowOpen.current = workflow !== null;
  useEffect(() => {
    const updated = (event: Event) => {
      const job = (event as CustomEvent).detail;
      if (['offers', 'versions'].includes(job?.kind) && !workflowOpen.current) void list.refetch();
    };
    window.addEventListener('phb-import-updated', updated);
    return () => window.removeEventListener('phb-import-updated', updated);
  }, []);

  function toggleSum(id: number) {
    setSumIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }
  function setStatus(offer: Offer, status: string) {
    void action.run(async () => {
      await api('/api/offers/' + offer.id, 'PATCH', { status });
      await list.refetch();
    });
  }
  function togglePayment(offer: Offer) {
    void action.run(async () => {
      if (!(await ask(paymentCompletionText(offer, money)))) return;
      await api('/api/offers/' + offer.id + '/payment-completion', 'POST', {
        completed: !offer.payment_completed,
        confirm: true,
      });
      await list.refetch();
    });
  }
  function remove(offer: Offer) {
    void action.run(async () => {
      if (
        !(await ask(
          'Angebot einschließlich Originaldateien, Versionen und Einzelpositionen dauerhaft löschen? Diese Aktion kann nicht rückgängig gemacht werden.',
        ))
      )
        return;
      await api('/api/offers/' + offer.id, 'DELETE');
      await reload();
    });
  }
  function runComparison() {
    void compare.run(async () => {
      setComparison(null);
      setAnalysis('');
      const ids = compareIds.map(Number);
      if (ids.length < 2 || ids.length > 8)
        throw Error('Bitte zwischen 2 und 8 Angebote auswählen.');
      const permission = bridge.ai.selection();
      setComparison({ text: 'Angebote werden verglichen …' });
      const result = await api<{ analysis: string }>(
        '/api/ai/offers/compare',
        'POST',
        { ...permission, offer_ids: ids },
        true,
      );
      setAnalysis(result.analysis);
      setComparison({ text: 'KI-Vorschlag – Angaben anhand der Originalangebote prüfen.' });
    });
  }

  const summary = summarize(offers, chosen);
  const hiddenChosen = activeCategory
    ? offers.filter((o) => chosen.includes(o.id) && o.category !== activeCategory).length
    : 0;
  const missing = Math.max(summary.missingProjected, summary.missingSelected);
  const connected = !!ai.data?.sharing;
  const comparable = visible.filter((o) => compareIds.includes(String(o.id))).length;

  const tile = (offer: Offer) => {
    const status = stage(offer),
      committed = isAccepted(offer),
      share = paidShare(offer),
      selected = summing && chosen.includes(offer.id);
    const invoiceCount =
      offer.billing?.linked_invoices?.length ?? offer.billing?.invoices?.length ?? 0;
    return (
      <Paper
        key={offer.id}
        withBorder
        p="xs"
        className={'offer-native-card' + (selected ? ' is-selected' : '')}
        data-offer-card={offer.id}
      >
        <Group justify="space-between" gap={4} wrap="nowrap">
          <Group gap={6} wrap="nowrap">
            {summing && (
              <Checkbox
                size="xs"
                aria-label={'Angebot von ' + offer.vendor + ' zur Summe auswählen'}
                checked={selected}
                onChange={() => toggleSum(offer.id)}
              />
            )}
            <Badge variant="light" size="xs" color={status.color}>
              {status.label}
            </Badge>
          </Group>
          <Group gap={2} wrap="nowrap">
            <Tooltip label="Angebot bearbeiten">
              <ActionIcon
                variant="subtle"
                size="sm"
                aria-label="Angebot bearbeiten"
                onClick={() => navigate('/angebote/' + offer.id)}
              >
                <IconPencil size={15} />
              </ActionIcon>
            </Tooltip>
            {committed && (
              <Tooltip label="Zugeordnete Rechnungen anzeigen">
                <Indicator label={invoiceCount} size={14} offset={3} disabled={!invoiceCount}>
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    aria-label={'Zugeordnete Rechnungen anzeigen: ' + invoiceCount}
                    onClick={() => setInvoicesOf(offer.id)}
                  >
                    <IconReceipt size={15} />
                  </ActionIcon>
                </Indicator>
              </Tooltip>
            )}
            <SourceWork type="offer" id={offer.id} compact />
            {offer.can_delete && (
              <Tooltip label="Angebot löschen">
                <ActionIcon
                  variant="subtle"
                  color="red"
                  size="sm"
                  aria-label="Angebot löschen"
                  disabled={action.busy}
                  onClick={() => remove(offer)}
                >
                  <IconTrash size={15} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>
        </Group>
        <UnstyledButton
          component="a"
          href={projectURL('/angebote/' + offer.id)}
          className="offer-native-open"
          aria-label={'Details zu ' + offer.vendor + ' öffnen'}
          onClick={(event: React.MouseEvent) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            if (summing) toggleSum(offer.id);
            else navigate('/angebote/' + offer.id);
          }}
        >
          <Text fw={600} size="sm" lineClamp={1} title={offer.vendor}>
            {offer.vendor}
          </Text>
          <Text size="xs" c="dimmed" lineClamp={1}>
            {[offer.category, offer.issued || 'Ohne Datum'].filter(Boolean).join(' · ') +
              (offer.number ? ' · Nr. ' + offer.number : '')}
          </Text>
          <Text fw={700}>{money(committed ? offer.agreed_gross : offer.gross)}</Text>
          {share && (
            <Group
              gap={6}
              wrap="nowrap"
              title={money(share.paid) + ' von ' + money(share.agreed) + ' bezahlt'}
            >
              <Progress
                value={share.width}
                size="sm"
                style={{ flex: 1 }}
                aria-label="Bezahlter Anteil des Auftrags"
              />
              <Text size="10px" c="dimmed">
                {percentText.format(share.percent)} % bezahlt
              </Text>
            </Group>
          )}
        </UnstyledButton>
        <Group gap={4} wrap="nowrap">
          {committed ? (
            offer.payment_completed ? (
              <>
                <Badge variant="light" color="green" size="sm">
                  Vollständig bezahlt
                </Badge>
                <Tooltip label="Zahlungsabschluss zurücknehmen">
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    aria-label="Zahlungsabschluss zurücknehmen"
                    disabled={action.busy}
                    onClick={() => togglePayment(offer)}
                  >
                    <IconHistory size={15} />
                  </ActionIcon>
                </Tooltip>
              </>
            ) : (
              <Button
                size="compact-xs"
                variant="default"
                aria-label="Angebot als vollständig bezahlt markieren"
                disabled={action.busy}
                onClick={() => togglePayment(offer)}
              >
                Als bezahlt markieren
              </Button>
            )
          ) : (
            <>
              <Button
                size="compact-xs"
                disabled={action.busy || offer.status !== 'Angebot'}
                onClick={() => setAccepting(offer.id)}
              >
                Annehmen
              </Button>
              {offer.status === 'Abgelehnt' ? (
                <Button
                  size="compact-xs"
                  variant="default"
                  disabled={action.busy}
                  onClick={() => setStatus(offer, 'Angebot')}
                >
                  Wieder aufnehmen
                </Button>
              ) : (
                <Button
                  size="compact-xs"
                  variant="default"
                  disabled={action.busy}
                  onClick={() => setStatus(offer, 'Abgelehnt')}
                >
                  Ablehnen
                </Button>
              )}
            </>
          )}
        </Group>
      </Paper>
    );
  };

  return (
    <div className="page offer-native-page">
      <PageHeader
        title="Angebote"
        description="Erst wenn du „Annehmen“ auswählst, wird die Bruttosumme in Kosten & Budget übernommen. Hochladen, Speichern oder Vergleichen kostet noch nichts."
      >
        <Group gap="xs">
          {draftCount > 0 && (
            <Tooltip label="Offene Angebotsentwürfe prüfen">
              <Indicator label={draftCount} size={16} offset={4}>
                <ActionIcon
                  variant="default"
                  size="lg"
                  aria-label={'Offene Angebotsentwürfe prüfen: ' + draftCount}
                  onClick={() => setWorkflow('review')}
                >
                  <IconFileCheck size={18} />
                </ActionIcon>
              </Indicator>
            </Tooltip>
          )}
          <Button leftSection={<IconPlus size={16} />} onClick={() => setWorkflow('capture')}>
            Angebot erfassen
          </Button>
        </Group>
      </PageHeader>
      <Metrics
        loading={!list.data}
        values={[
          ['Zu prüfen', String(draftCount)],
          ['Im Vergleich', String(listed.length)],
          ['Angenommen', String(accepted.length)],
          [
            'Angenommene Summe',
            money(
              list.data?.payment_totals?.agreed ??
                accepted.reduce((sum, o) => sum + Number(o.agreed_gross ?? o.gross ?? 0), 0),
            ),
          ],
          [
            'Bereits bezahlt',
            list.data?.payment_totals ? money(list.data.payment_totals.paid) : '–',
          ],
          ['Noch offen', list.data?.payment_totals ? money(list.data.payment_totals.open) : '–'],
        ]}
      />
      <Paper withBorder p="sm" mb="sm" className="collection-toolbar">
        <Group gap={6} wrap="wrap">
          <FilterSelect
            aria-label="Gewerk"
            value={activeCategory}
            onChange={(value) => setCategory(value || '')}
            data={[{ value: '', label: 'Alle Kategorien' }, ...categories]}
            w={220}
          />
          <SortSelect
            value={sort}
            onChange={setSort}
            defaultLabel="Gewerk & Status"
            extra={EXTRA_SORTS}
          />
          <Tooltip label="Angebote für eine unverbindliche Gesamtsumme auswählen">
            <Button
              variant={summing ? 'filled' : 'default'}
              leftSection={<IconCalculator size={16} />}
              aria-pressed={summing}
              disabled={!eligible.length}
              onClick={() => {
                if (summing) setSumIds([]);
                setSumMode(!summing);
              }}
            >
              Auswahl summieren
            </Button>
          </Tooltip>
        </Group>
        <FilterSummary count={activeCategory ? 1 : 0} onReset={() => setCategory('')} />
      </Paper>
      {summing && (
        <Alert
          color={missing ? 'orange' : 'blue'}
          mb="sm"
          role="status"
          withCloseButton
          closeButtonLabel="Auswahl summieren beenden"
          onClose={() => {
            setSumMode(false);
            setSumIds([]);
          }}
        >
          <Group gap="lg">
            <Text fw={700}>
              {summary.count + ' ' + (summary.count === 1 ? 'Angebot' : 'Angebote') + ' · '}
              {money(summary.selected)} brutto
            </Text>
            <Text>Gesamt bei Annahme: {money(summary.projected)}</Text>
          </Group>
          <Text size="xs" c="dimmed">
            {[
              'Unverbindliche Berechnung – Angebotsstatus bleiben unverändert.',
              hiddenChosen
                ? hiddenChosen +
                  (hiddenChosen === 1 ? ' ausgewähltes Angebot' : ' ausgewählte Angebote') +
                  ' außerhalb des Filters.'
                : '',
              missing ? 'Fehlende Beträge: ' + missing + ' – die Summen sind unvollständig.' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          </Text>
        </Alert>
      )}
      <ErrorBox value={list.error} />
      {list.isPending && <Loader size="sm" />}
      <Paper
        withBorder
        p="sm"
        className="collection-content"
        aria-label="Angebote"
        component="section"
      >
        <div className="offer-native-grid offer-native-list phb-scroll-region">
          {visible.map(tile)}
        </div>
        {list.data && !visible.length && (
          <Text size="sm" c="dimmed">
            {activeCategory
              ? 'Keine Angebote in dieser Kategorie.'
              : 'Noch keine Angebote in der Liste. Du kannst ein Angebot manuell anlegen oder ein PDF hochladen und prüfen.'}
          </Text>
        )}
      </Paper>
      <Accordion variant="contained" mt="sm" multiple>
        <Accordion.Item value="rejected">
          <Accordion.Control>
            <Group gap="xs">
              <Text fw={600}>Abgelehnte Angebote</Text>
              <Badge variant="light" color="gray" aria-label={'Abgelehnt: ' + rejected.length}>
                {rejected.length}
              </Badge>
            </Group>
          </Accordion.Control>
          <Accordion.Panel>
            {rejected.length ? (
              <div className="offer-native-grid">{rejected.map(tile)}</div>
            ) : (
              <Text size="sm" c="dimmed">
                Keine abgelehnten Angebote.
              </Text>
            )}
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="compare">
          <Accordion.Control>
            <Text fw={600}>Angebote mit ChatGPT vergleichen</Text>
          </Accordion.Control>
          <Accordion.Panel>
            <Stack gap="sm">
              <Text size="sm" c="dimmed">
                Wähle zwei bis acht geprüfte Angebote aus beliebigen Kategorien. Übertragen werden
                nur die ausgewählten Angebotsdaten und hinterlegten Positionen, keine PDFs. Diese
                Funktion braucht eine verbundene ChatGPT-Sitzung.
              </Text>
              {visible.length ? (
                <Checkbox.Group
                  value={compareIds}
                  onChange={(ids) => {
                    setCompareIds(ids);
                    setComparison(null);
                    setAnalysis('');
                  }}
                >
                  <Stack gap={6} role="group" aria-label="Angebote zum KI-Vergleich auswählen">
                    {visible.map((o) => (
                      <Checkbox
                        key={o.id}
                        value={String(o.id)}
                        label={o.vendor + ' · ' + (o.category || '') + ' · ' + money(o.gross)}
                      />
                    ))}
                  </Stack>
                </Checkbox.Group>
              ) : (
                <Text size="sm" c="dimmed">
                  Mindestens zwei geprüfte Angebote benötigt.
                </Text>
              )}
              <Group gap="sm">
                <Button
                  loading={compare.busy}
                  disabled={!connected || comparable < 2 || comparable > 8}
                  onClick={runComparison}
                >
                  Ausgewählte Angebote mit KI vergleichen
                </Button>
                <Text size="sm" c="dimmed" aria-live="polite">
                  {comparable} ausgewählt · 2 bis 8 erforderlich
                </Text>
              </Group>
              {!connected && (
                <Text size="sm" c="dimmed" role="status">
                  Zum Vergleichen bitte ChatGPT über den Verbindungsbutton im Header verbinden.
                </Text>
              )}
              {comparison && (
                <Text size="sm" role="status" c={comparison.error ? 'red' : 'dimmed'}>
                  {comparison.text}
                </Text>
              )}
              {analysis && (
                <Code block className="phb-ai-report">
                  {analysis}
                </Code>
              )}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
      <OfferWorkflow
        step={workflow}
        onStep={setWorkflow}
        onClose={() => {
          setWorkflow(null);
          setFocus(null);
          void list.refetch();
        }}
        drafts={drafts}
        versions={versions}
        context={context}
        focus={focus}
        bridge={bridge}
        suspended={!!company}
      />
      <CompanyDialog
        opened={!!company}
        recognized={company?.recognized || ''}
        trade={company?.trade || ''}
        contractors={context.contractors}
        onClose={() => {
          company?.resolve(null);
          setCompany(null);
        }}
        onChosen={async (contractor) => {
          await costs.refetch();
          company?.resolve(contractor);
          setCompany(null);
        }}
      />
      <AcceptanceDialog
        offer={offers.find((o) => o.id === accepting) || null}
        onClose={() => setAccepting(null)}
        onAccepted={async (result) => {
          setAccepting(null);
          await list.refetch();
          await ask({
            message:
              'Auftrag verbindlich übernommen. Finaler Auftragswert: ' + money(result.agreed_gross),
            cancel: false,
          });
        }}
      />
      <InvoicesDialog
        offer={offers.find((o) => o.id === invoicesOf) || null}
        onClose={() => setInvoicesOf(null)}
      />
    </div>
  );
}
