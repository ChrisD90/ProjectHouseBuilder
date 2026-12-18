import { useEffect, useRef, useState, type KeyboardEvent, type CSSProperties } from 'react';
import {
  ActionIcon,
  Button,
  Group,
  MultiSelect,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import {
  IconCashBanknote,
  IconFileDescription,
  IconHammer,
  IconNotes,
  IconPlus,
  IconReceipt,
  IconTrash,
  IconWallet,
} from '@tabler/icons-react';
import { Editor, money, type Row, useConfirm } from './core';
import { useDirtyGuard } from './dirty-guard';
import { ScenarioNumberInput } from './scenario-number-input';
import { roundScenarioMoney, scenarioGross, scenarioNet } from './scenario-tax';

export type ScenarioAddition = {
  title: string;
  amount: number;
  tax_rate: number | null;
  kind: 'expense' | 'income';
};
const sourceLabels: Record<string, string> = {
  offer: 'Angebot',
  self_work: 'Eigenleistung',
  receipt: 'Rechnung',
};
const inputMoney = { fixedDecimalScale: true };
const defaultWidths = [36, 190, 130, 80, 140, 130, 130, 240, 40];
const minimumWidths = [32, 100, 100, 70, 110, 110, 110, 150, 36];
function storedWidths(): number[] {
  try {
    const value = JSON.parse(localStorage.getItem('phb-scenario-column-widths') || 'null');
    if (
      Array.isArray(value) &&
      value.length === 9 &&
      value.every((n, i) => Number.isFinite(n) && n >= minimumWidths[i] && n <= 800)
    )
      return value;
  } catch {
    /* Browser storage is optional. */
  }
  return defaultWidths;
}
const allocationTotal = (values: Row) =>
  Object.values(values).reduce((sum: number, value) => sum + Number(value || 0), 0);

export function ScenarioSheet({
  lines,
  original,
  accounts,
  disabled,
  updateLine,
  onAdd,
  onRemove,
  onFinance,
}: {
  lines: Row[];
  original: Map<string, Row>;
  accounts: Row[];
  disabled: boolean;
  updateLine: (id: string, patch: Row) => void;
  onAdd: (value: string | string[] | ScenarioAddition) => void;
  onRemove: (line: Row) => void;
  onFinance: (id: string) => void;
}) {
  const [widths, setWidths] = useState(storedWidths);
  const drag = useRef<{ index: number; x: number; widths: number[]; scale: number } | null>(null);
  const saveWidths = (next: number[]) => {
    setWidths(next);
    try {
      localStorage.setItem('phb-scenario-column-widths', JSON.stringify(next));
    } catch {}
  };
  const [adding, setAdding] = useState(false),
    visible = lines.filter((line) => line.enabled);
  const body = useRef<HTMLDivElement>(null),
    scrollToAdded = useRef(false);
  useEffect(() => {
    if (scrollToAdded.current) {
      body.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
      scrollToAdded.current = false;
    }
  }, [visible.length]);
  function navigateCell(event: KeyboardEvent<HTMLInputElement>, column: string) {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)
    )
      return;
    event.preventDefault();
    const inputs = [
      ...(event.currentTarget
        .closest('.scenario-sheet')
        ?.querySelectorAll<HTMLInputElement>('[data-sheet-column="' + column + '"]') || []),
    ];
    const direction = event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey) ? -1 : 1;
    let index = inputs.indexOf(event.currentTarget) + direction;
    while (index >= 0 && index < inputs.length) {
      if (!inputs[index].disabled) {
        inputs[index].focus();
        inputs[index].select();
        break;
      }
      index += direction;
    }
  }
  return (
    <>
      <div className="scenario-list-header">
        <div>
          <Text fw={600} size="sm">
            Planpositionen
          </Text>
          <Text size="xs" c="dimmed">
            {visible.length} Positionen · Tab wechselt die Zelle, Enter und Pfeiltasten wechseln die
            Zeile.
          </Text>
        </div>
        <Button
          variant="light"
          size="compact-sm"
          leftSection={<IconPlus size={15} />}
          disabled={disabled}
          onClick={() => setAdding(true)}
        >
          Position hinzufügen
        </Button>
      </div>
      <div
        className="scenario-sheet-horizontal"
        role="region"
        aria-label="Planpositionen"
        tabIndex={0}
      >
        <div
          className="scenario-sheet"
          style={
            {
              width: widths.reduce((sum, width) => sum + width, 0) + 16,
              '--scenario-columns': widths.map((width) => `minmax(0, ${width}fr)`).join(' '),
            } as CSSProperties
          }
          role="table"
          aria-label="Planpositionen"
          aria-rowcount={Math.max(2, visible.length + 1)}
          aria-colcount={9}
        >
          <div className="scenario-sheet-head" role="rowgroup">
            <div className="scenario-sheet-row" role="row">
              {[
                '#',
                'Position',
                'Plan netto',
                'MwSt. %',
                'Brutto / Einnahme',
                'Bezahlt brutto',
                'Offen brutto',
                'Finanzierung brutto',
                '',
              ].map((label, index) => (
                <div
                  key={index}
                  role="columnheader"
                  className={index >= 2 && index <= 6 ? 'scenario-cell-number' : ''}
                >
                  <span className="scenario-column-title">
                    {label || <span className="scenario-visually-hidden">Aktionen</span>}
                  </span>
                  <button
                    type="button"
                    className="scenario-column-resize"
                    aria-label={(label || 'Aktionen') + ' Spaltenbreite ändern'}
                    title="Ziehen oder Pfeiltasten zum Ändern der Spaltenbreite"
                    onPointerDown={(event) => {
                      if (event.button !== 0) return;
                      event.preventDefault();
                      const cells = event.currentTarget.parentElement?.parentElement?.children;
                      const measured = cells
                        ? Array.from(cells, (cell, i) =>
                            Math.max(minimumWidths[i], (cell as HTMLElement).offsetWidth),
                          )
                        : widths;
                      const cell = event.currentTarget.parentElement!;
                      const scale = cell.getBoundingClientRect().width / cell.offsetWidth || 1;
                      drag.current = { index, x: event.clientX, widths: measured, scale };
                      event.currentTarget.setPointerCapture(event.pointerId);
                    }}
                    onPointerMove={(event) => {
                      if (!drag.current || drag.current.index !== index) return;
                      const next = [...drag.current.widths];
                      next[index] = Math.max(
                        minimumWidths[index],
                        Math.min(
                          800,
                          next[index] + (event.clientX - drag.current.x) / drag.current.scale,
                        ),
                      );
                      setWidths(next);
                    }}
                    onPointerUp={() => {
                      if (drag.current) {
                        drag.current = null;
                        saveWidths(widths);
                      }
                    }}
                    onPointerCancel={() => {
                      drag.current = null;
                    }}
                    onKeyDown={(event) => {
                      if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
                      event.preventDefault();
                      const next = [...widths];
                      next[index] =
                        event.key === 'Home'
                          ? defaultWidths[index]
                          : Math.max(
                              minimumWidths[index],
                              Math.min(800, next[index] + (event.key === 'ArrowLeft' ? -10 : 10)),
                            );
                      saveWidths(next);
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
          <div
            ref={body}
            className="scenario-table-scroll scenario-sheet-body"
            role="rowgroup"
            tabIndex={0}
            aria-label="Planpositionen scrollen"
          >
            {visible.map((line, index) => {
              const snapshot = original.get(line.id),
                paid = Number(snapshot?.paid || 0),
                due = roundScenarioMoney(Math.max(0, Number(line.amount) - paid)),
                allocated = allocationTotal(line.allocations);
              const income = line.kind === 'income';
              const rate =
                  line.tax_rate == null || line.tax_rate === '' ? null : Number(line.tax_rate),
                net = scenarioNet(line.amount, rate);
              const kind = snapshot?.source?.kind,
                SourceIcon = income
                  ? IconCashBanknote
                  : kind === 'offer'
                    ? IconFileDescription
                    : kind === 'self_work'
                      ? IconHammer
                      : kind === 'receipt'
                        ? IconReceipt
                        : IconNotes;
              return (
                <div
                  className={'scenario-sheet-row' + (income ? ' scenario-income-line' : '')}
                  role="row"
                  aria-rowindex={index + 2}
                  key={line.id}
                  data-line-id={line.id}
                >
                  <div role="cell" className="scenario-row-number">
                    {index + 1}
                  </div>
                  <div
                    role="cell"
                    className="scenario-position-name"
                    title={
                      line.title +
                      ' · ' +
                      (income ? 'Geplante Einnahme' : sourceLabels[kind] || 'Freie Planposition')
                    }
                  >
                    <SourceIcon size={14} aria-hidden="true" />
                    <span>{line.title}</span>
                  </div>
                  <div role="cell">
                    {income ? (
                      <span title="Für Einnahmen wird hier keine Umsatzsteuer berechnet">–</span>
                    ) : (
                      <ScenarioNumberInput
                        {...inputMoney}
                        className="scenario-cell-input"
                        aria-label={line.title + ' Planbetrag netto'}
                        data-sheet-column="net"
                        value={net}
                        min={Number(scenarioNet(paid, rate)) || 0}
                        placeholder="–"
                        disabled={disabled || rate === null}
                        title={
                          rate === null
                            ? 'MwSt-Satz ergänzen, um den Nettobetrag zu berechnen'
                            : undefined
                        }
                        onFocus={(event) => event.currentTarget.select()}
                        onKeyDown={(event) => navigateCell(event, 'net')}
                        onChange={(value) => {
                          if (rate !== null)
                            updateLine(line.id, { amount: scenarioGross(value, rate) });
                        }}
                      />
                    )}
                  </div>
                  <div role="cell">
                    {income ? (
                      <span>–</span>
                    ) : (
                      <ScenarioNumberInput
                        className="scenario-cell-input"
                        aria-label={line.title + ' MwSt-Satz'}
                        data-sheet-column="tax"
                        value={rate ?? ''}
                        min={0}
                        max={100}
                        decimalScale={2}
                        hideControls
                        withKeyboardEvents={false}
                        placeholder="–"
                        disabled={disabled}
                        onFocus={(event) => event.currentTarget.select()}
                        onKeyDown={(event) => navigateCell(event, 'tax')}
                        onChange={(value) =>
                          updateLine(line.id, { tax_rate: value === '' ? null : Number(value) })
                        }
                      />
                    )}
                  </div>
                  <div role="cell">
                    <ScenarioNumberInput
                      {...inputMoney}
                      className="scenario-cell-input"
                      aria-label={line.title + (income ? ' Einnahmebetrag' : ' Planbetrag brutto')}
                      data-sheet-column="gross"
                      value={line.amount}
                      min={income ? 0 : paid}
                      disabled={disabled}
                      error={!income && Number(line.amount) < paid}
                      leftSection={income ? '+' : undefined}
                      onFocus={(event) => event.currentTarget.select()}
                      onKeyDown={(event) => navigateCell(event, 'gross')}
                      onChange={(value) => updateLine(line.id, { amount: value })}
                    />
                  </div>
                  <div role="cell" className="scenario-cell-number">
                    {income ? '–' : money(paid)}
                  </div>
                  <div role="cell" className="scenario-cell-number scenario-cell-total">
                    {income ? '–' : money(due)}
                  </div>
                  <div role="cell" className="scenario-sheet-funding">
                    {income ? (
                      <Text size="xs" c="teal">
                        Geplante Einnahme
                      </Text>
                    ) : (
                      <>
                        <Button
                          variant="subtle"
                          size="compact-xs"
                          leftSection={<IconWallet size={13} />}
                          disabled={disabled}
                          aria-label={line.title + ' finanzieren'}
                          onClick={() => onFinance(line.id)}
                        >
                          {money(allocated)}
                        </Button>
                        <div className="scenario-funding-sources">
                          {Object.entries(line.allocations)
                            .filter(([, amount]) => Number(amount) > 0)
                            .map(([key, amount]) => (
                              <Text
                                key={key}
                                size="xs"
                                title={
                                  (key === 'income'
                                    ? 'Geplante Einnahmen'
                                    : accounts.find((account) => account.key === key)?.name ||
                                      key) +
                                  ': ' +
                                  money(amount)
                                }
                              >
                                <span>
                                  {key === 'income'
                                    ? 'Geplante Einnahmen'
                                    : accounts.find((account) => account.key === key)?.name || key}
                                </span>
                                <strong>{money(amount)}</strong>
                              </Text>
                            ))}
                        </div>
                        <Text
                          size="xs"
                          c={allocated > due + 0.005 ? 'red' : 'dimmed'}
                          title={
                            allocated > due + 0.005
                              ? 'Die Finanzierungsaufteilung ist höher als der offene Bruttobetrag'
                              : 'Noch keiner Finanzierungsquelle zugeordnet'
                          }
                          truncate
                        >
                          {allocated > due + 0.005
                            ? 'Zu hoch'
                            : money(Math.max(0, due - allocated)) + ' offen'}
                        </Text>
                      </>
                    )}
                  </div>
                  <div role="cell">
                    <Tooltip label="Aus Planung entfernen">
                      <ActionIcon
                        variant="subtle"
                        color="red"
                        size="sm"
                        aria-label={line.title + ' aus Planung entfernen'}
                        disabled={disabled}
                        onClick={() => onRemove(line)}
                      >
                        <IconTrash size={14} />
                      </ActionIcon>
                    </Tooltip>
                  </div>
                </div>
              );
            })}
            {!visible.length && (
              <div className="scenario-sheet-empty" role="row">
                <div role="cell" aria-colspan={9}>
                  <Text size="sm" fw={600}>
                    Noch keine Positionen eingeplant
                  </Text>
                  <Text size="xs" c="dimmed">
                    Füge Angebote, Vorhaben oder eine freie Planposition hinzu. Bereits bezahlte
                    Kosten bleiben im Ausgangsstand enthalten.
                  </Text>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      {adding && (
        <AddScenarioPosition
          candidates={lines.filter((line) => !line.enabled)}
          original={original}
          full={lines.length >= 500}
          onClose={() => setAdding(false)}
          onAdd={(value) => {
            scrollToAdded.current = true;
            onAdd(value);
            setAdding(false);
          }}
        />
      )}
    </>
  );
}

function AddScenarioPosition({
  candidates,
  original,
  full,
  onClose,
  onAdd,
}: {
  candidates: Row[];
  original: Map<string, Row>;
  full: boolean;
  onClose: () => void;
  onAdd: (value: string | string[] | ScenarioAddition) => void;
}) {
  const [mode, setMode] = useState(candidates.length ? 'project' : 'free'),
    [selected, setSelected] = useState<string[]>([]),
    [title, setTitle] = useState(''),
    [amount, setAmount] = useState<number | string>(0),
    [rate, setRate] = useState<number | string>(19);
  const ask = useConfirm(),
    dirty = selected.length > 0 || !!title || Number(amount) !== 0 || rate !== 19;
  useDirtyGuard(dirty);
  const valid =
    mode === 'project'
      ? selected.length > 0
      : !!title.trim() &&
        !full &&
        amount !== '' &&
        Number(amount) >= 0 &&
        Number.isFinite(Number(amount)) &&
        (mode === 'income' || rate === '' || (Number(rate) >= 0 && Number(rate) <= 100));
  const chosen = candidates.filter((line) => selected.includes(line.id));
  return (
    <Editor opened title="Position hinzufügen" size="lg" dirty={dirty} onClose={onClose}>
      <Stack gap="sm">
        <div className="scenario-position-modes" role="group" aria-label="Art der Planposition">
          {[
            { value: 'project', label: 'Aus Projekt' },
            { value: 'free', label: 'Freie Position' },
            { value: 'income', label: 'Einnahme' },
          ].map((item) => (
            <button
              type="button"
              key={item.value}
              aria-pressed={mode === item.value}
              onClick={() => setMode(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {mode === 'project' ? (
          <>
            <MultiSelect
              label="Angebote und Vorhaben"
              placeholder="Suchen und auswählen"
              searchable
              clearable
              hidePickedOptions
              value={selected}
              onChange={setSelected}
              data={candidates.map((line) => ({
                value: line.id,
                label:
                  line.title +
                  ' · ' +
                  (sourceLabels[original.get(line.id)?.source?.kind] || 'Planposition') +
                  ' · ' +
                  money(line.amount) +
                  ' brutto',
              }))}
              nothingFoundMessage="Keine weiteren Positionen vorhanden"
              comboboxProps={{ zIndex: 300 }}
            />
            {candidates.length > 1 && (
              <Group gap="xs">
                <Button
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => setSelected(candidates.map((line) => line.id))}
                >
                  Alle auswählen
                </Button>
                {selected.length > 0 && (
                  <Button size="compact-xs" variant="subtle" onClick={() => setSelected([])}>
                    Auswahl leeren
                  </Button>
                )}
                {chosen.length > 0 && (
                  <Text size="xs" c="dimmed">
                    {chosen.length} ausgewählt ·{' '}
                    {money(chosen.reduce((sum, line) => sum + Number(line.amount || 0), 0))} brutto
                  </Text>
                )}
              </Group>
            )}
            {chosen.length > 0 && (
              <Text size="xs" c="dimmed">
                Der bisherige Planbetrag, MwSt-Satz und die Finanzierungsaufteilung dieser Position
                bleiben erhalten. Alles lässt sich anschließend in der Tabelle kalkulieren.
              </Text>
            )}
            {!candidates.length && (
              <Text size="sm" c="dimmed">
                Alle Positionen des Ausgangsstands sind bereits eingeplant. Ergänze eine freie
                Position oder starte für neue Projektdaten ein neues Szenario.
              </Text>
            )}
          </>
        ) : (
          <>
            <TextInput
              label="Bezeichnung"
              maxLength={180}
              value={title}
              onChange={(event) => setTitle(event.currentTarget.value)}
              autoFocus
              required
            />
            <Group grow align="start">
              <ScenarioNumberInput
                {...inputMoney}
                label={mode === 'income' ? 'Geplante Einnahme (€)' : 'Planbetrag brutto (€)'}
                value={amount}
                min={0}
                onChange={setAmount}
              />
              {mode !== 'income' && (
                <ScenarioNumberInput
                  label="MwSt-Satz (%)"
                  value={rate}
                  min={0}
                  max={100}
                  decimalScale={2}
                  hideControls
                  placeholder="Unbekannt"
                  onChange={setRate}
                />
              )}
            </Group>
            <Text size="xs" c="dimmed">
              {mode === 'income'
                ? 'Zum Beispiel Förderung, Geschenk oder ein anderer geplanter Zufluss. Wird nur im Szenario als zusätzliche Finanzierungsquelle berücksichtigt; es wird kein echtes Geld gebucht.'
                : rate === ''
                  ? 'Netto bleibt offen, bis ein MwSt-Satz angegeben wird.'
                  : 'Planbetrag netto: ' + money(scenarioNet(amount, Number(rate)) || 0)}
              {mode !== 'income' &&
                '. Brutto ist die Grundlage der Kosten- und Finanzierungsplanung.'}
            </Text>
            {full && (
              <Text size="sm" c="red">
                Maximal 500 Positionen pro Szenario. Bestehende Positionen können weiterhin
                hinzugefügt werden.
              </Text>
            )}
          </>
        )}
        <Group justify="flex-end">
          <Button
            variant="default"
            onClick={async () => {
              if (!dirty || (await ask('Noch nicht hinzugefügte Position verwerfen?'))) onClose();
            }}
          >
            Schließen
          </Button>
          <Button
            disabled={!valid}
            onClick={() => {
              if (mode === 'project' && selected.length) onAdd(selected);
              else if (valid)
                onAdd({
                  title: title.trim(),
                  amount: Number(amount),
                  tax_rate: mode === 'income' || rate === '' ? null : Number(rate),
                  kind: mode === 'income' ? 'income' : 'expense',
                });
            }}
          >
            {mode === 'project' && selected.length > 1
              ? `${selected.length} Positionen hinzufügen`
              : 'Hinzufügen'}
          </Button>
        </Group>
      </Stack>
    </Editor>
  );
}
