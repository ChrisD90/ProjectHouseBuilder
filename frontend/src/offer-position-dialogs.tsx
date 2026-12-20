import {
  Accordion,
  Alert,
  Button,
  Checkbox,
  FileInput,
  Group,
  NativeSelect,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, Editor, money, type Row } from './core';
import { useDirtyGuard } from './dirty-guard';
import {
  TAX_OPTIONS,
  offerTaxRate,
  positionTotals,
  positionsPayload,
  positionsValid,
  type Offer,
  type OfferPosition,
  type TaxMode,
} from './offer-model';
import {
  ImportTemplates,
  PositionEditor,
  amountText,
  editorPositions,
  plainPositions,
  type EditorPosition,
} from './offer-positions';
import { useRecoveryDraft } from './recovery-draft';
import { useAsyncAction } from './use-async-action';

type PositionsState = { positions: OfferPosition[]; tax: TaxMode; vat: string };

/**
 * Positions of a listed or accepted offer. Saving recalculates the offer totals from the
 * positions; an agreed contract value stays as it is.
 */
export function PositionsDialog({
  offer,
  opened,
  onClose,
  onSaved,
}: {
  offer: Offer;
  opened: boolean;
  onClose: () => void;
  onSaved: (offer: Offer) => Promise<void>;
}) {
  const [rows, setRows] = useState<EditorPosition[]>([]),
    [tax, setTax] = useState<TaxMode>('19'),
    [manualVat, setManualVat] = useState(''),
    [open, setOpen] = useState<string[]>([]),
    [notice, setNotice] = useState(''),
    [importing, setImporting] = useState(false),
    [initial, setInitial] = useState<PositionsState | null>(null);
  const action = useAsyncAction({ onError: (e) => setNotice((e as Error).message) });
  useEffect(() => {
    if (!opened) return;
    const loaded = editorPositions(offer.positions || []);
    const state = {
      positions: plainPositions(loaded),
      tax: offerTaxRate(offer),
      vat: amountText(offer.vat),
    };
    setRows(loaded);
    setTax(state.tax);
    setManualVat(state.vat);
    setOpen([]);
    setNotice('');
    setInitial(state);
  }, [opened]);
  const values: PositionsState = { positions: plainPositions(rows), tax, vat: manualVat };
  const dirty = opened && !!initial && JSON.stringify(values) !== JSON.stringify(initial);
  useDirtyGuard(dirty);
  const recovery = useRecoveryDraft(
    'offer:' + offer.id + ':' + (offer.created_at || offer.document_id || '') + ':positions',
    values,
    opened && !!initial,
    dirty,
    (saved) => {
      setRows(editorPositions(saved.positions || []));
      setTax(saved.tax || '19');
      setManualVat(saved.vat || '');
    },
  );
  const totals = positionTotals(rows, tax, manualVat);
  const check = positionsValid(rows, tax, manualVat);
  const initialTotals = useMemo(
    () => initial && positionTotals(initial.positions, initial.tax, initial.vat),
    [initial],
  );
  const separateTotal =
    offer.net != null &&
    initialTotals?.net != null &&
    Math.abs(Number(offer.net) - initialTotals.net) > 0.005;
  function save() {
    if (!check.valid) return;
    void action.run(async () => {
      setNotice('');
      const response = await api<{ offer: Offer }>(
        '/api/offers/' + offer.id + '/positions',
        'PUT',
        {
          positions: positionsPayload(plainPositions(rows)),
          tax_rate: tax,
          vat: totals.vat == null ? '' : String(totals.vat),
          positions_token: offer.positions_token,
        },
      );
      recovery.clear();
      setInitial(values);
      await onSaved(response.offer);
    });
  }
  return (
    <>
      <Editor
        opened={opened}
        title={'Positionen · ' + offer.vendor}
        dirty={dirty}
        busy={action.busy}
        onClose={onClose}
        size="xl"
        recovery={recovery}
        saveError={action.failure}
        original={initial || undefined}
        suspended={importing}
        headerActions={
          <Button
            variant="default"
            size="xs"
            disabled={action.busy}
            onClick={() => setImporting(true)}
          >
            Positionen importieren
          </Button>
        }
      >
        <form
          aria-label="Positionen bearbeiten"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              Leistungen und Nettopreise bearbeiten. Die Angebotssumme wird daraus berechnet.
            </Text>
            {separateTotal && (
              <Alert color="orange" variant="light" p="xs">
                Separat korrigierter Gesamtbetrag: {money(offer.gross)}. Speichern übernimmt die
                hier berechnete Positionssumme als neuen Gesamtbetrag.
              </Alert>
            )}
            <SimpleGrid cols={{ base: 2, md: 4 }} spacing="xs">
              <Select
                label="Umsatzsteuersatz"
                allowDeselect={false}
                data={TAX_OPTIONS}
                value={tax}
                onChange={(value) => {
                  const mode = (value || '19') as TaxMode;
                  if (mode === 'manual' && tax !== 'manual') setManualVat(amountText(totals.vat));
                  setTax(mode);
                }}
              />
              <TextInput
                label="Netto (€)"
                aria-label="Positionssumme netto"
                readOnly
                value={amountText(totals.net)}
              />
              <TextInput
                label="Umsatzsteuer (€)"
                aria-label="Positionssumme Umsatzsteuer"
                inputMode="decimal"
                readOnly={tax !== 'manual'}
                value={tax === 'manual' ? manualVat : amountText(totals.vat)}
                onChange={(event) => setManualVat(event.currentTarget.value)}
              />
              <TextInput
                label="Brutto (€)"
                aria-label="Positionssumme brutto"
                readOnly
                value={amountText(totals.gross)}
              />
            </SimpleGrid>
            {offer.acceptance && (
              <Text size="sm" c="dimmed">
                Verbindlicher Auftragswert: {money(offer.agreed_gross)}. Dieser bleibt bei
                Änderungen der Angebotspositionen erhalten.
              </Text>
            )}
            <PositionEditor
              positions={rows}
              onChange={setRows}
              gross={totals.gross}
              net={totals.net}
              vat={totals.vat}
              keepOne
              autoCalculate
              open={open}
              onOpenChange={setOpen}
              validation={check}
            />
            {notice && (
              <Text size="sm" role="alert" c={action.failure ? 'red' : 'dimmed'}>
                {notice}
              </Text>
            )}
            <Group justify="flex-end">
              <Button type="submit" loading={action.busy} disabled={!check.valid}>
                Speichern
              </Button>
            </Group>
          </Stack>
        </form>
      </Editor>
      <PositionImport
        offer={offer}
        opened={importing}
        positions={rows}
        onClose={() => setImporting(false)}
        onApplied={(positions, summary) => {
          setRows(editorPositions(positions));
          setOpen([]);
          setImporting(false);
          setNotice(
            'Import übernommen: ' +
              summary.added +
              ' hinzugefügt, ' +
              summary.replaced +
              ' ersetzt, ' +
              summary.skipped +
              ' übersprungen. Bitte Positionen speichern.',
          );
        }}
      />
    </>
  );
}

type ImportRow = {
  row: number;
  status: 'new' | 'conflict' | 'identical' | 'duplicate' | 'invalid' | string;
  number: string;
  description: string;
  message: string;
  errors: string[];
  targets: unknown[];
  existing: { number: string; description: string; net_amount: number | null }[];
  position: { net_amount: number | null } | null;
};
type Decision = { action: string; number: string };
const STATUS: Record<string, string> = {
  new: 'Neu',
  conflict: 'Konflikt',
  identical: 'Identisch',
  duplicate: 'Doppelte Nummer',
  invalid: 'Fehler',
};

/**
 * Excel/CSV import into the open positions dialog. The server only checks and merges; nothing
 * is stored until the positions are saved.
 */
function PositionImport({
  offer,
  opened,
  positions,
  onClose,
  onApplied,
}: {
  offer: Offer;
  opened: boolean;
  positions: EditorPosition[];
  onClose: () => void;
  onApplied: (positions: OfferPosition[], summary: Row) => void;
}) {
  const [file, setFile] = useState<File | null>(null),
    [preview, setPreview] = useState<{ rows: ImportRow[]; token: string } | null>(null),
    [decisions, setDecisions] = useState<Decision[]>([]),
    [issues, setIssues] = useState<Map<number, string[]>>(new Map()),
    [valid, setValid] = useState(false),
    [onlyProblems, setOnlyProblems] = useState(false),
    [failure, setFailure] = useState('');
  const action = useAsyncAction({
    onError: (e) => {
      setValid(false);
      setFailure((e as Error).message);
      showIssues((e as Row).details?.issues || []);
    },
  });
  const run = useRef(0);
  function reset() {
    run.current++;
    setPreview(null);
    setDecisions([]);
    setIssues(new Map());
    setValid(false);
    setOnlyProblems(false);
    setFailure('');
  }
  useEffect(() => {
    if (!opened) return;
    setFile(null);
    reset();
  }, [opened]);
  function showIssues(list: { index: number; message: string }[]) {
    const grouped = new Map<number, string[]>();
    for (const issue of list)
      grouped.set(issue.index, [...new Set([...(grouped.get(issue.index) || []), issue.message])]);
    setIssues(grouped);
  }
  const current = () => positionsPayload(plainPositions(positions));
  const apply = (body: Row) =>
    api<{ positions: OfferPosition[]; summary: Row }>(
      '/api/offers/' + offer.id + '/positions/import-apply',
      'POST',
      body,
      false,
      {},
      { readOnly: true },
    );
  // Every decision is checked by the server before it can be applied.
  useEffect(() => {
    if (!preview) return;
    const ticket = ++run.current;
    setValid(false);
    const timer = setTimeout(async () => {
      try {
        await apply({ token: preview.token, positions: current(), decisions });
        if (ticket !== run.current) return;
        setValid(true);
        setFailure('');
        showIssues([]);
      } catch (error) {
        if (ticket !== run.current) return;
        const details = (error as Row).details;
        setFailure(details?.issues?.length ? '' : (error as Error).message);
        showIssues(details?.issues || []);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [preview, JSON.stringify(decisions)]);
  function check() {
    if (!file) return setFailure('Bitte eine Datei auswählen.');
    void action.run(async () => {
      reset();
      const data = new FormData();
      data.set('file', file);
      data.set('positions', JSON.stringify(current()));
      data.set('positions_token', offer.positions_token);
      const result = await api<{ rows: ImportRow[]; token: string }>(
        '/api/offers/' + offer.id + '/positions/import-preview',
        'POST',
        data,
        false,
        {},
        { readOnly: true },
      );
      setDecisions(
        result.rows.map((row) => ({
          action: row.status === 'identical' ? 'skip' : row.status === 'new' ? 'add' : 'pending',
          number: row.number,
        })),
      );
      setPreview(result);
    });
  }
  function accept() {
    if (!preview || !valid) return;
    void action.run(async () => {
      const result = await apply({ token: preview.token, positions: current(), decisions });
      onApplied(result.positions, result.summary);
    });
  }
  const conflicts = preview?.rows.filter(
    (row) => !['new', 'identical'].includes(row.status),
  ).length;
  const busy = action.busy;
  return (
    <Editor
      opened={opened}
      title="Positionen importieren"
      busy={busy}
      dirty={!!preview}
      onClose={onClose}
      size="xl"
      zIndex={300}
    >
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          Excel oder CSV prüfen und Konflikte vor der Übernahme lösen.
        </Text>
        <Accordion variant="contained">
          <Accordion.Item value="format">
            <Accordion.Control>Festes Dateiformat & Vorlagen</Accordion.Control>
            <Accordion.Panel>
              <Text size="sm">
                Eine Kopfzeile mit diesen Spalten, exakt in dieser Reihenfolge: Positionsnummer,
                Beschreibung, Menge, Einheit, Einzelpreis netto, Positionssumme netto,
                Leistungsgruppe, Optional, Eigenleistung.
              </Text>
              <Text size="sm" mt={4}>
                Eine Zeile je Position, maximal 500. Excel: genau ein befülltes Blatt, keine
                Formeln. CSV: UTF-8, vorzugsweise Semikolon. Beträge netto, Optional/Eigenleistung:
                Ja oder Nein. Ohne Positionssumme wird Menge × Einzelpreis verwendet.
              </Text>
              <ImportTemplates />
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
        <Group
          align="flex-end"
          component="form"
          aria-label="Importdatei prüfen"
          onSubmit={(event) => {
            event.preventDefault();
            check();
          }}
        >
          <FileInput
            label="Datei auswählen"
            accept=".xlsx,.csv"
            required
            clearable
            placeholder="XLSX oder CSV"
            value={file}
            onChange={(value) => {
              setFile(value);
              reset();
            }}
            style={{ flex: 1 }}
          />
          <Button type="submit" loading={busy}>
            Datei prüfen
          </Button>
        </Group>
        {preview && (
          <>
            <Group justify="space-between">
              <Text size="sm" role="status">
                {preview.rows.length} Zeilen · {conflicts} Konflikte/Fehler. Bestehende Positionen
                werden standardmäßig behalten.
              </Text>
              <Checkbox
                label="Nur Probleme"
                checked={onlyProblems}
                onChange={(event) => setOnlyProblems(event.currentTarget.checked)}
              />
            </Group>
            {!!issues.size && (
              <Alert color="orange" variant="light" p="xs">
                <Text size="sm" fw={600}>
                  {issues.size} Zeile(n) brauchen eine Entscheidung
                </Text>
                <Group gap={6} mt={4}>
                  {[...issues.keys()].map((index) => (
                    <Button
                      key={index}
                      size="compact-xs"
                      variant="subtle"
                      onClick={() => {
                        setOnlyProblems(false);
                        requestAnimationFrame(() => {
                          const row = document.querySelector<HTMLElement>(
                            `[data-import-row="${index}"]`,
                          );
                          row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                          row?.querySelector('select')?.focus({ preventScroll: true });
                        });
                      }}
                    >
                      {'Zeile ' + preview.rows[index].row + ' · Pos. ' + preview.rows[index].number}
                    </Button>
                  ))}
                </Group>
              </Alert>
            )}
            <Table.ScrollContainer minWidth={720}>
              <Table striped verticalSpacing={6} aria-label="Importvorschau">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Zeile / Status</Table.Th>
                    <Table.Th>Position & Vergleich</Table.Th>
                    <Table.Th>Netto</Table.Th>
                    <Table.Th>Aktion</Table.Th>
                    <Table.Th>Nummer übernehmen als</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {preview.rows.map((row, index) => {
                    const messages = issues.get(index) || [];
                    if (onlyProblems && !messages.length) return null;
                    const decision = decisions[index] || { action: 'pending', number: row.number };
                    const set = (change: Partial<Decision>) =>
                      setDecisions((list) =>
                        list.map((item, i) => (i === index ? { ...item, ...change } : item)),
                      );
                    return (
                      <Table.Tr key={index} data-import-row={index}>
                        <Table.Td>
                          {row.row}
                          <Text size="xs" fw={600}>
                            {STATUS[row.status] || row.status}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm" fw={600}>
                            {row.number} · {row.description}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {row.message}
                          </Text>
                          {!!messages.length && (
                            <Text size="xs" c="red">
                              {messages.join(' ')}
                            </Text>
                          )}
                          {row.existing.map((old, i) => (
                            <Text size="xs" c="dimmed" key={i}>
                              Vorhanden: {old.number} · {old.description} · {money(old.net_amount)}
                            </Text>
                          ))}
                        </Table.Td>
                        <Table.Td>{row.position ? money(row.position.net_amount) : '–'}</Table.Td>
                        <Table.Td>
                          <NativeSelect
                            aria-label={'Aktion für Zeile ' + row.row}
                            aria-invalid={messages.length > 0}
                            value={decision.action}
                            onChange={(event) => set({ action: event.currentTarget.value })}
                            data={[
                              { value: 'pending', label: 'Bitte entscheiden …' },
                              { value: 'skip', label: 'Überspringen' },
                              ...(!row.errors.length
                                ? [
                                    { value: 'add', label: 'Hinzufügen' },
                                    ...(row.targets.length === 1
                                      ? [{ value: 'replace', label: 'Vorhandene ersetzen' }]
                                      : []),
                                  ]
                                : []),
                            ]}
                          />
                        </Table.Td>
                        <Table.Td>
                          <TextInput
                            aria-label={'Positionsnummer für Zeile ' + row.row}
                            maxLength={30}
                            disabled={!!row.errors.length}
                            value={decision.number}
                            onChange={(event) => set({ number: event.currentTarget.value })}
                          />
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </>
        )}
        {failure && (
          <Text size="sm" c="red" role="alert">
            {failure}
          </Text>
        )}
        <Group justify="space-between">
          <Text size="xs" c="dimmed">
            Übernahme ändert nur den offenen Dialog. Anschließend Positionen speichern.
          </Text>
          <Button onClick={accept} disabled={!preview || !valid} loading={busy}>
            Auswahl übernehmen
          </Button>
        </Group>
      </Stack>
    </Editor>
  );
}
