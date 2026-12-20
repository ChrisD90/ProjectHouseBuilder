import {
  Accordion,
  Alert,
  Badge,
  Button,
  Group,
  List,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, useConfirm, type Row } from './core';
import { CompanySelect, type Contractor } from './offer-company';
import {
  TAX_OPTIONS,
  fieldsPayload,
  isAccepted,
  isoDate,
  offerValues,
  positionsPayload,
  readMoney,
  recalculate,
  reconcile,
  stage,
  type Offer,
  type OfferFieldValues,
  type OfferPosition,
  type TaxMode,
  type VersionDraft,
} from './offer-model';
import {
  PositionEditor,
  amountText,
  editorPositions,
  plainPositions,
  type EditorPosition,
} from './offer-positions';
import { RecoveryNotice, useRecoveryDraft } from './recovery-draft';
import { useAsyncAction } from './use-async-action';

export type ReviewContext = {
  offers: Offer[];
  categories: string[];
  contractors: Contractor[];
  budgets: { id: number; title: string; category: string }[];
  /** Opens the company dialog; resolves with the chosen company, or null when cancelled. */
  createCompany: (recognized: string, trade: string) => Promise<Contractor | null>;
  /** Reloads offers and the import queue after a write. */
  reload: () => Promise<void>;
};
type Values = OfferFieldValues;
type Saved = Values & { __positions: OfferPosition[] };

const valuesOf = (o: Offer): Values => {
  const values = offerValues(o);
  return {
    ...values,
    gross: amountText(values.gross),
    net: amountText(values.net),
    vat: amountText(values.vat),
  };
};
const asText = (values: Values) => {
  const result = { ...values };
  for (const key of ['gross', 'net', 'vat'] as const)
    if (typeof result[key] === 'number') result[key] = amountText(result[key]);
  return result;
};

/** Rows that cannot be saved at all: missing text or unreadable amounts. Missing net is a warning. */
function blockingRows(rows: OfferPosition[]) {
  return rows.filter(
    (p) =>
      !String(p.description ?? '').trim() ||
      (['unit_price', 'net_amount', 'optional_amount'] as const).some((name) =>
        Number.isNaN(readMoney(p[name])),
      ),
  ).length;
}

/**
 * Review form of an analysed offer draft or of a new version draft. The values stay local
 * until saved; a reload replaces them only while the card is unchanged.
 */
function ReviewCard({
  offer,
  version,
  context,
  focused,
  discarded,
  onDirty,
  onPreview,
}: {
  offer: Offer;
  version?: VersionDraft;
  context: ReviewContext;
  focused: boolean;
  discarded: number;
  onDirty: (key: string, dirty: boolean) => void;
  onPreview: (documentId: number | null) => void;
}) {
  const ask = useConfirm();
  const source = version || offer,
    id = version ? version.offer_id : offer.id,
    key = version ? id + ':' + version.version : String(id);
  const [values, setValues] = useState<Values>(() => valuesOf(source)),
    [rows, setRows] = useState<EditorPosition[]>(() => editorPositions(source.positions || [])),
    [open, setOpen] = useState<string[]>([]),
    [failure, setFailure] = useState('');
  const baseline = useRef('');
  const amountSource = useRef<'gross' | 'net'>('gross');
  const node = useRef<HTMLElement | null>(null);
  const action = useAsyncAction({ onError: (e) => setFailure((e as Error).message) });
  const signature = JSON.stringify([values, plainPositions(rows)]);
  const dirty = !!baseline.current && signature !== baseline.current;
  const recovery = useRecoveryDraft(
    'offer:' + id + ':' + (offer.created_at || '') + ':review:' + (version ? key : ''),
    { ...values, __positions: plainPositions(rows) },
    true,
    dirty,
    (saved) => {
      const { __positions, ...restored } = saved as Saved;
      setValues(restored);
      if (__positions) setRows(editorPositions(__positions));
    },
  );
  useEffect(() => onDirty(key, dirty), [key, dirty]);
  const lastDiscard = useRef(discarded);
  useEffect(() => {
    if (discarded === lastDiscard.current) return;
    lastDiscard.current = discarded;
    recovery.clear();
  }, [discarded]);
  useEffect(() => () => onDirty(key, false), [key]);

  // A reload refreshes the card only while nothing was typed into it.
  const serverState = JSON.stringify(source);
  useEffect(() => {
    if (dirty) return;
    const next = valuesOf(source),
      nextRows = editorPositions(source.positions || []);
    setValues(next);
    setRows(nextRows);
    setOpen((current) => (current.length || !nextRows.length ? current : [nextRows[0].key]));
    amountSource.current = 'gross';
    baseline.current = JSON.stringify([next, plainPositions(nextRows)]);
  }, [serverState]);
  const attach = useCallback((element: HTMLElement | null) => {
    node.current = element;
  }, []);
  useEffect(() => {
    if (focused) node.current?.scrollIntoView({ block: 'nearest' });
  }, [focused]);

  const set = (change: Partial<Values>) => setValues((current) => ({ ...current, ...change }));
  function amountChanged(name: 'gross' | 'net' | 'vat', text: string) {
    if (name !== 'vat') amountSource.current = name;
    setValues((current) => asText(recalculate({ ...current, [name]: text }, name) as Values));
  }
  function taxChanged(mode: TaxMode) {
    setValues((current) =>
      asText(recalculate({ ...current, amount_tax_rate: mode }, amountSource.current) as Values),
    );
  }
  const check = reconcile(rows, values);
  const blocking = blockingRows(rows);
  /** The request body; null with a message when the card is incomplete. */
  function payload(): Row | null {
    if (!values.contractor_id) return fail('Bitte eine Firma auswählen oder anlegen.');
    if (readMoney(values.gross) === null) return fail('Bitte den Bruttogesamtbetrag eingeben.');
    if (!values.category) return fail('Bitte eine Kategorie auswählen.');
    if (blocking)
      return fail(
        blocking +
          ' Position(en) ohne Leistungsbeschreibung oder mit ungültigem Betrag. Bitte prüfen.',
      );
    try {
      return { ...fieldsPayload(values), positions: positionsPayload(plainPositions(rows)) };
    } catch (error) {
      return fail((error as Error).message);
    }
  }
  function fail(message: string) {
    setFailure(message);
    return null;
  }
  const draftPath = version
    ? '/api/offers/' + id + '/versions/' + version.version + '/draft'
    : '/api/offers/' + id + '/draft';
  function run(write: (body: Row) => Promise<boolean | void>, needsBody = true) {
    setFailure('');
    const body = needsBody ? payload() : {},
      sent = signature;
    if (!body) return;
    void action.run(async () => {
      if ((await write(body)) === false) return;
      recovery.clear();
      // The saved state is the new baseline until the reload brings the server's version.
      baseline.current = sent;
      await context.reload();
    });
  }
  const saveDraft = () => run((body) => api(draftPath, 'PATCH', body));
  const promote = () =>
    run(async (body) => {
      if (
        check.warning &&
        !(await ask(
          'Einige Positionsbeträge fehlen oder die Positionssumme weicht von der Angebotssumme ab. Trotzdem als geprüft in die Liste übernehmen?',
        ))
      )
        return false;
      await api(draftPath, 'PATCH', body);
      await api('/api/offers/' + id, 'PATCH', { status: 'Angebot' });
    });
  const activate = () =>
    run(async (body) => {
      if (
        check.warning &&
        !(await ask(
          'Die Positionen sind möglicherweise unvollständig. Version dennoch als aktuell übernehmen?',
        ))
      )
        return false;
      const current = context.offers.find((o) => o.id === id);
      if (
        !(await ask(
          current && isAccepted(current)
            ? 'Neue PDF-Version verbindlich übernehmen? Die Angebotssumme des angenommenen Auftrags wird angepasst. Alle bisherigen Rechnungen bleiben mit diesem Angebot verknüpft.'
            : 'Diese geprüfte Version als aktuelles Angebot übernehmen? Die alte Version bleibt in der Historie erhalten.',
        ))
      )
        return false;
      await api(draftPath, 'PATCH', body);
      await api('/api/offers/' + id + '/versions/' + version!.version + '/activate', 'POST');
    });
  const discard = () =>
    run(async () => {
      if (
        !(await ask(
          'Versionsentwurf verwerfen? Das PDF bleibt als historischer Nachweis gespeichert.',
        ))
      )
        return false;
      await api('/api/offers/' + id + '/versions/' + version!.version + '/discard', 'POST');
    }, false);
  const remove = () =>
    run(async () => {
      if (
        !(await ask(
          'Angebot einschließlich Originaldateien, Versionen und Einzelpositionen dauerhaft löschen? Diese Aktion kann nicht rückgängig gemacht werden.',
        ))
      )
        return false;
      await api('/api/offers/' + id, 'DELETE');
    }, false);

  const recognizedName = version ? version.vendor : offer.vendor;
  const recognized = recognizedName === 'Firma nicht erkannt' ? '' : recognizedName || '';
  const title = version
    ? (version.current_vendor || offer.vendor) + ' · ' + (version.filename || '')
    : offer.filename || offer.vendor;
  const dateField = (name: 'issued' | 'expires', label: string) => {
    const text = isoDate(values[name]) === null;
    return (
      <TextInput
        label={label}
        type={text ? 'text' : 'date'}
        placeholder={text ? 'Datum korrigieren (TT.MM.JJJJ)' : undefined}
        value={values[name]}
        onChange={(event) => set({ [name]: event.currentTarget.value })}
      />
    );
  };
  const amountField = (name: 'gross' | 'net' | 'vat', label: string, required = false) => (
    <TextInput
      label={label}
      required={required}
      inputMode="decimal"
      placeholder={required ? 'z. B. 12.450,00' : undefined}
      value={String(values[name] ?? '')}
      onChange={(event) => amountChanged(name, event.currentTarget.value)}
    />
  );
  const status = version ? null : stage(offer);
  return (
    <Paper
      ref={attach}
      withBorder
      p="sm"
      component="article"
      aria-label={version ? 'Neue Version ' + version.version + ' prüfen' : 'Entwurf ' + title}
      data-review-card={key}
      onFocusCapture={() => onPreview(source.document_id)}
      onClickCapture={() => onPreview(source.document_id)}
    >
      <Stack gap="sm">
        <div>
          <Badge variant="light" color={version ? 'gray' : status!.color}>
            {version ? 'Neue Version ' + version.version + ' – prüfen' : status!.label}
          </Badge>
          <Title order={3} size="h5" mt={4}>
            {title}
          </Title>
          <Text size="sm" c="dimmed">
            {version ? 'Bestehendes Angebot #' + id : 'Werte bitte vor der Übernahme prüfen.'}
          </Text>
        </div>
        {version && (
          <Text size="sm" c="dimmed">
            Die bisherige Version bleibt sichtbar und unverändert, bis du diese Version freigibst.
          </Text>
        )}
        {!!source.warnings?.length && (
          <Accordion variant="contained">
            <Accordion.Item value="warnings">
              <Accordion.Control>
                Hinweise zur Erkennung ({source.warnings.length})
              </Accordion.Control>
              <Accordion.Panel>
                <List size="sm">
                  {source.warnings.map((warning, index) => (
                    <List.Item key={index}>{warning}</List.Item>
                  ))}
                </List>
              </Accordion.Panel>
            </Accordion.Item>
          </Accordion>
        )}
        <RecoveryNotice draft={recovery} />
        <form
          aria-label={version ? 'Versionsentwurf ' + version.version : 'Angebotsentwurf prüfen'}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            saveDraft();
          }}
        >
          <fieldset disabled={action.busy || !!recovery.pending} className="phb-plain-fieldset">
            <Stack gap="sm">
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <CompanySelect
                  label="Anbieter / Firma"
                  recognized={recognized}
                  contractors={context.contractors}
                  value={values.contractor_id}
                  description={
                    values.contractor_id
                      ? 'Mit den Stammdaten verknüpft.'
                      : 'Bitte eine vorhandene Firma wählen oder den erkannten Anbieter ausdrücklich neu anlegen.'
                  }
                  onChange={(value) => set({ contractor_id: value })}
                  onCreate={async () => {
                    const chosen = await context.createCompany(recognized, values.category);
                    if (chosen) set({ contractor_id: String(chosen.id) });
                  }}
                />
                {amountField('gross', 'Bruttogesamtbetrag (€)', true)}
                <Select
                  label="Umsatzsteuer"
                  aria-label="Umsatzsteuersatz"
                  allowDeselect={false}
                  data={TAX_OPTIONS}
                  value={values.amount_tax_rate}
                  onChange={(value) => taxChanged((value || '19') as TaxMode)}
                />
                {amountField('net', 'Netto (€)')}
                {amountField('vat', 'MwSt. (€)')}
                <Select
                  label="Kategorie / Gewerk"
                  required
                  searchable
                  allowDeselect={false}
                  data={context.categories}
                  value={values.category || null}
                  onChange={(value) => set({ category: value || '' })}
                />
                <Select
                  label="Kostenplanposition"
                  allowDeselect={false}
                  data={[
                    { value: '', label: 'Keine Zuordnung (zusätzlicher Auftrag)' },
                    ...context.budgets.map((b) => ({
                      value: String(b.id),
                      label: b.category + ' · ' + b.title,
                    })),
                  ]}
                  value={values.budget_line_id || ''}
                  onChange={(value) => set({ budget_line_id: value || '' })}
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
                        value={values.number}
                        onChange={(event) => set({ number: event.currentTarget.value })}
                      />
                      {dateField('issued', 'Datum')}
                      {dateField('expires', 'Gültig bis')}
                    </SimpleGrid>
                    <Textarea
                      mt="sm"
                      label="Notiz"
                      autosize
                      minRows={2}
                      maxLength={2000}
                      value={values.notes}
                      onChange={(event) => set({ notes: event.currentTarget.value })}
                    />
                  </Accordion.Panel>
                </Accordion.Item>
              </Accordion>
              <PositionEditor
                positions={rows}
                onChange={setRows}
                gross={values.gross}
                net={values.net}
                vat={values.vat}
                open={open}
                onOpenChange={setOpen}
              />
              {failure && (
                <Alert color="red" role="alert">
                  {failure}
                </Alert>
              )}
              <Group gap="xs">
                {version ? (
                  <>
                    <Button onClick={activate} loading={action.busy}>
                      Version {version.version} als aktuell übernehmen
                    </Button>
                    <Button type="submit" variant="default">
                      Versionsentwurf speichern
                    </Button>
                    <Button variant="subtle" color="red" onClick={discard}>
                      Entwurf verwerfen
                    </Button>
                  </>
                ) : (
                  <>
                    <Button onClick={promote} loading={action.busy}>
                      Geprüft – in Liste übernehmen
                    </Button>
                    <Button type="submit" variant="default">
                      Entwurf zwischenspeichern
                    </Button>
                    {offer.can_delete && (
                      <Button variant="subtle" color="red" onClick={remove}>
                        Entwurf löschen
                      </Button>
                    )}
                  </>
                )}
              </Group>
            </Stack>
          </fieldset>
        </form>
      </Stack>
    </Paper>
  );
}

/** Every open offer draft and new version draft, each with its own review form. */
export function ReviewList({
  drafts,
  versions,
  context,
  focus,
  discarded,
  onDirty,
  onPreview,
}: {
  drafts: Offer[];
  versions: VersionDraft[];
  context: ReviewContext;
  focus: number | null;
  discarded: number;
  onDirty: (key: string, dirty: boolean) => void;
  onPreview: (documentId: number | null) => void;
}) {
  if (!drafts.length && !versions.length)
    return (
      <Text size="sm" c="dimmed">
        Keine offenen PDF-Entwürfe. Neue PDF-Dateien kannst du über „Erfassen“ hochladen.
      </Text>
    );
  return (
    <Stack gap="md">
      {drafts.map((offer) => (
        <ReviewCard
          key={offer.id}
          offer={offer}
          context={context}
          focused={focus === offer.id}
          discarded={discarded}
          onDirty={onDirty}
          onPreview={onPreview}
        />
      ))}
      {versions.map((version) => (
        <ReviewCard
          key={version.offer_id + ':' + version.version}
          offer={context.offers.find((o) => o.id === version.offer_id) || version}
          version={version}
          context={context}
          focused={focus === version.offer_id || focus === version.id}
          discarded={discarded}
          onDirty={onDirty}
          onPreview={onPreview}
        />
      ))}
    </Stack>
  );
}
