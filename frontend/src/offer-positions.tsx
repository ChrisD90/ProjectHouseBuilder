import {
  Accordion,
  Alert,
  Anchor,
  Badge,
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
import { useState } from 'react';
import { money, useConfirm } from './core';
import {
  POSITION_FILTERS,
  emptyPosition,
  lineAmount,
  positionMatches,
  positionOverview,
  positionProblems,
  readMoney,
  reconcile,
  type OfferPosition,
} from './offer-model';
import { SearchField } from './ui';

/** A position row in an editor; `key` only identifies the row on screen. */
export type EditorPosition = OfferPosition & { key: string };

let nextKey = 0;
const newKey = () => 'p' + ++nextKey;

/** Stored amounts as German input text, e.g. 1250.5 → "1250,50". */
export function amountText(value: unknown, decimals = 2) {
  if (value === '' || value == null) return '';
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(decimals).replace('.', ',') : String(value);
}
const quantityText = (value: unknown) =>
  value === '' || value == null ? '' : String(value).replace('.', ',');

/** Server positions as editable rows. */
export function editorPositions(positions: OfferPosition[]): EditorPosition[] {
  return positions.map((p, index) => ({
    ...p,
    number: p.number == null ? String(index + 1) : String(p.number),
    section: p.section || '',
    description: p.description || '',
    quantity: quantityText(p.quantity),
    unit: p.unit || '',
    unit_price: amountText(p.unit_price),
    net_amount: amountText(p.net_amount),
    optional_amount: amountText(p.optional_amount),
    page: p.page == null ? '' : String(p.page),
    optional: !!p.optional,
    own_work: !!p.own_work,
    key: newKey(),
  }));
}

/** Editor rows without their screen keys. */
export const plainPositions = (rows: EditorPosition[]): OfferPosition[] =>
  rows.map(({ key: _key, ...p }) => p);

const amountLabel = (value: number | null) =>
  value == null || !Number.isFinite(value) ? 'Betrag offen' : money(value) + ' netto';

/**
 * Position list with overview, search, filter and per-row fields. Optional rows do not count
 * towards the offer sum; own work stays included and is only a planning scenario.
 */
export function PositionEditor({
  positions,
  onChange,
  gross,
  net,
  vat,
  keepOne = false,
  autoCalculate = false,
  open,
  onOpenChange,
  showProblems = true,
  validation,
}: {
  positions: EditorPosition[];
  onChange: (rows: EditorPosition[]) => void;
  gross: unknown;
  net: unknown;
  vat: unknown;
  keepOne?: boolean;
  autoCalculate?: boolean;
  open: string[];
  onOpenChange: (keys: string[]) => void;
  showProblems?: boolean;
  /** Blocking problems shown above the reconciliation, with jumps to the rows. */
  validation?: { valid: boolean; message: string };
}) {
  const ask = useConfirm();
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('all');
  const problems = positionProblems(positions);
  const overview = positionOverview(positions, readMoney(gross), readMoney(net));
  const check = reconcile(positions, { net, gross, vat });
  const visible = positions.filter((p) => positionMatches(p, filter, search));
  const sum = (part: { amount: number; open: boolean }) =>
    money(part.amount) + (part.open ? ' + offen' : '');
  function update(key: string, change: Partial<OfferPosition>) {
    onChange(
      positions.map((p) => {
        if (p.key !== key) return p;
        const next = { ...p, ...change };
        if (autoCalculate && ('quantity' in change || 'unit_price' in change)) {
          const amount = lineAmount(next);
          if (amount !== null)
            next[next.optional ? 'optional_amount' : 'net_amount'] = amountText(amount);
        }
        return next;
      }),
    );
  }
  function add() {
    setSearch('');
    setFilter('all');
    const row = { ...emptyPosition(String(positions.length + 1)), key: newKey() };
    onChange([...positions, row]);
    onOpenChange([...open, row.key]);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLInputElement>(
          `[data-position-key="${row.key}"] input[name$="description"]`,
        )
        ?.focus(),
    );
  }
  async function remove(key: string) {
    if (keepOne && positions.length <= 1) {
      await ask({ message: 'Mindestens eine Position muss erhalten bleiben.', cancel: false });
      return;
    }
    if (
      !(await ask('Diese Einzelposition entfernen? Die Änderung wird erst beim Speichern wirksam.'))
    )
      return;
    onChange(positions.filter((p) => p.key !== key));
  }
  async function calculate(p: EditorPosition) {
    const amount = lineAmount(p);
    if (amount === null) {
      await ask({
        message: 'Bitte zuerst eine gültige Menge und einen gültigen Einzelpreis eingeben.',
        cancel: false,
      });
      return;
    }
    update(p.key, { [p.optional ? 'optional_amount' : 'net_amount']: amountText(amount) });
  }
  const metric = (label: string, value: string, note: string) => (
    <Paper withBorder p="xs" key={label}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={600}>{value}</Text>
      <Text size="xs" c="dimmed">
        {note}
      </Text>
    </Paper>
  );
  return (
    <Stack gap="sm" className="offer-positions-editor">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <div>
          <Title order={3} size="h5">
            Einzelpositionen
          </Title>
          <Text size="sm" c="dimmed">
            Optional zählt nicht zur Summe. Eigenleistung bleibt enthalten; der Abzug ist ein
            Planungsszenario.
          </Text>
        </div>
        <Button variant="light" size="xs" onClick={add}>
          + Position hinzufügen
        </Button>
      </Group>
      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="xs" aria-live="polite">
        {metric(
          'In Angebotssumme',
          sum(overview.included),
          overview.included.count + ' Positionen · netto',
        )}
        {metric(
          'Optional zusätzlich',
          sum(overview.optional),
          overview.optional.count + ' Positionen · nicht enthalten',
        )}
        {metric(
          'Davon Eigenleistung',
          sum(overview.own),
          overview.own.count + ' Positionen · enthalten, netto',
        )}
        {metric(
          'Restangebot im Vergleich',
          overview.remaining == null ? 'Noch offen' : money(overview.remaining),
          'Ohne Eigenleistung · brutto¹',
        )}
      </SimpleGrid>
      <Group gap="xs" wrap="wrap">
        <SearchField
          aria-label="Positionen suchen"
          placeholder="Position suchen"
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
          data-phb-ignore-dirty="true"
          style={{ flex: '1 1 14rem' }}
        />
        <Select
          aria-label="Positionsfilter"
          allowDeselect={false}
          data={POSITION_FILTERS}
          value={filter}
          onChange={(value) => setFilter(value || 'all')}
          data-phb-ignore-dirty="true"
          w={200}
        />
        <Text size="sm" c="dimmed" aria-label="Sichtbare Positionen">
          {visible.length + ' / ' + positions.length}
        </Text>
      </Group>
      {!positions.length ? (
        <Text size="sm" c="dimmed">
          Keine Positionen vorhanden. Bitte mindestens eine Position ergänzen.
        </Text>
      ) : !visible.length ? (
        <Text size="sm" c="dimmed">
          Keine passenden Positionen.
        </Text>
      ) : null}
      <Accordion multiple variant="separated" value={open} onChange={onOpenChange}>
        {visible.map((p) => {
          const index = positions.indexOf(p),
            problem = problems[index],
            invalid = showProblems && problem.messages.length > 0;
          const amount = readMoney(p.optional ? p.optional_amount || p.net_amount : p.net_amount);
          const field = (name: keyof OfferPosition) => ({
            name: 'position-' + index + '-' + name,
            value: String(p[name] ?? ''),
            error: showProblems && problem.fields.includes(name) ? true : undefined,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
              update(p.key, { [name]: event.currentTarget.value }),
          });
          return (
            <Accordion.Item key={p.key} value={p.key} data-position-key={p.key}>
              <Accordion.Control aria-label={'Position ' + (p.number || index + 1)}>
                <Group justify="space-between" wrap="nowrap" gap="xs">
                  <Text fw={600} size="sm" truncate title={String(p.description || '')}>
                    {'Pos. ' + (p.number || '–') + ' · ' + (p.description || 'Neue Position')}
                  </Text>
                  <Group gap={4} wrap="nowrap">
                    <Badge size="sm" variant="light" color={p.optional ? 'gray' : 'blue'}>
                      {p.optional ? 'Optional · nicht enthalten' : 'Enthalten'}
                    </Badge>
                    {p.own_work && (
                      <Badge size="sm" variant="light" color="grape">
                        Eigenleistung
                      </Badge>
                    )}
                    {invalid && (
                      <Badge size="sm" variant="light" color="red">
                        Bitte prüfen
                      </Badge>
                    )}
                    <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                      {(p.optional ? 'Optional · ' : '') + amountLabel(amount)}
                    </Text>
                  </Group>
                </Group>
              </Accordion.Control>
              <Accordion.Panel>
                {invalid && (
                  <Text size="sm" c="red" mb="xs" role="alert">
                    {problem.messages.join(' ')}
                  </Text>
                )}
                <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="xs">
                  <TextInput
                    label="Positionsnummer"
                    maxLength={30}
                    placeholder="z. B. 3.2"
                    {...field('number')}
                  />
                  <TextInput
                    label="Leistungsbeschreibung"
                    maxLength={300}
                    placeholder="z. B. Leitungen verlegen"
                    required
                    {...field('description')}
                  />
                  <TextInput
                    label="Leistungsgruppe / Beiblatt"
                    maxLength={170}
                    placeholder="z. B. Elektro oder Anlage 2"
                    {...field('section')}
                  />
                  <TextInput
                    label="Menge"
                    inputMode="decimal"
                    placeholder="1"
                    {...field('quantity')}
                  />
                  <TextInput
                    label="Einheit"
                    maxLength={40}
                    placeholder="Stk., m², Std."
                    {...field('unit')}
                  />
                  <TextInput
                    label="Einzelpreis netto (€)"
                    inputMode="decimal"
                    placeholder="0,00"
                    {...field('unit_price')}
                  />
                  <TextInput
                    label="Positionssumme netto (€)"
                    inputMode="decimal"
                    placeholder="0,00"
                    {...field('net_amount')}
                  />
                  <TextInput
                    label="Optionaler Positionsbetrag (€)"
                    inputMode="decimal"
                    placeholder="Nur bei optionaler Position"
                    {...field('optional_amount')}
                  />
                  <TextInput
                    label="PDF-Seite (optional)"
                    type="number"
                    min={1}
                    max={9999}
                    step={1}
                    placeholder="Seite"
                    {...field('page')}
                  />
                </SimpleGrid>
                <Group gap="lg" mt="sm">
                  <Checkbox
                    label="Optionale / nicht beauftragte Position"
                    checked={!!p.optional}
                    onChange={(event) => update(p.key, { optional: event.currentTarget.checked })}
                  />
                  <Checkbox
                    label="Als mögliche Eigenleistung planen"
                    checked={!!p.own_work}
                    onChange={(event) => update(p.key, { own_work: event.currentTarget.checked })}
                  />
                </Group>
                <Group justify="space-between" mt="sm">
                  <Button variant="default" size="xs" onClick={() => void calculate(p)}>
                    Aus Menge × Einzelpreis berechnen
                  </Button>
                  <Button variant="subtle" color="red" size="xs" onClick={() => void remove(p.key)}>
                    Position entfernen
                  </Button>
                </Group>
              </Accordion.Panel>
            </Accordion.Item>
          );
        })}
      </Accordion>
      {validation && !validation.valid && (
        <Alert color="red" variant="light" p="xs" aria-label="Positionen prüfen">
          <Text size="sm" fw={600}>
            {validation.message}
          </Text>
          <Group gap={6} mt={4}>
            {positions.map((p, index) =>
              problems[index].messages.length ? (
                <Button
                  key={p.key}
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => {
                    setSearch('');
                    setFilter('all');
                    onOpenChange([...new Set([...open, p.key])]);
                    revealPosition(p.key);
                  }}
                >
                  {'Position ' + (p.number || index + 1)}
                </Button>
              ) : null,
            )}
          </Group>
        </Alert>
      )}
      <Alert
        color={check.warning ? 'orange' : 'gray'}
        variant="light"
        role="status"
        aria-live="polite"
        p="xs"
      >
        <Text size="sm">
          <strong>{check.count} Positionen</strong> · {money(check.subtotal)} netto (ohne{' '}
          {check.optionalCount} optionale)
        </Text>
        {!!check.missing && (
          <Text size="sm">{check.missing} Position(en) ohne erfassten Nettobetrag.</Text>
        )}
        {check.difference != null && (
          <Text size="sm">
            Abweichung zur Angebotsnettosumme: {money(check.difference)}. Bitte Preise und
            Gesamtbetrag prüfen.
          </Text>
        )}
        {check.matching && (
          <Text size="sm">✓ Positionssumme und Angebotsnetto stimmen überein.</Text>
        )}
        {!check.matching && check.difference == null && check.noTarget && (
          <Text size="sm">Für den Nettovergleich bitte auch Angebot netto oder MwSt. prüfen.</Text>
        )}
      </Alert>
      <Text size="xs" c="dimmed">
        ¹ Vergleich ohne Eigenleistungspositionen. Eigene Material- und Werkzeugkosten kommen ggf.
        hinzu; die verbindliche Auftragssumme bleibt unverändert.
      </Text>
    </Stack>
  );
}

/** Opens the row of a position and scrolls it into view, e.g. from a validation summary. */
export function revealPosition(key: string) {
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`[data-position-key="${key}"]`);
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row?.querySelector<HTMLElement>('[aria-invalid="true"], input')?.focus({ preventScroll: true });
  });
}

/** Template links for the position import. */
export function ImportTemplates() {
  return (
    <Group gap="sm">
      <Anchor href="/api/offers/positions/import-template.xlsx" download size="sm">
        XLSX-Vorlage
      </Anchor>
      <Anchor href="/api/offers/positions/import-template.csv" download size="sm">
        CSV-Vorlage
      </Anchor>
    </Group>
  );
}
