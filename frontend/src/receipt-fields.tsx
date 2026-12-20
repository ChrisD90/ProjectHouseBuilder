import {
  Badge,
  Button,
  Collapse,
  Group,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
  Anchor,
} from '@mantine/core';
import type { UseFormReturnType } from '@mantine/form';
import { useDisclosure } from '@mantine/hooks';
import { money } from './core';
import { AmountInput } from './form-fields';
import {
  BILLING_HINTS,
  acceptedOffer,
  adjust,
  assignmentHint,
  chooseCompany,
  companyValue,
  layout,
  offerChoices,
  type Editor,
  type ReceiptValues,
} from './receipt-model';
import { TileInfo } from './tile-info';

/** Help text below the input keeps neighbouring inputs aligned. */
const BELOW: ('label' | 'input' | 'description' | 'error')[] = [
  'label',
  'input',
  'description',
  'error',
];

const nullable = (value: string) => value || null;
function Section({
  title,
  info,
  children,
}: {
  title: string;
  info: string;
  children: React.ReactNode;
}) {
  return (
    <Paper withBorder p="sm" component="section" aria-label={title}>
      <Group gap={4} mb="xs">
        <Title order={3} size="h5">
          {title}
        </Title>
        <TileInfo title={title} text={info} />
      </Group>
      {children}
    </Paper>
  );
}

/** Attribution and invoice data of one receipt; every change keeps the attribution consistent. */
export function ReceiptFields({
  form,
  data,
  tillSource,
  onCreateCompany,
}: {
  form: UseFormReturnType<ReceiptValues>;
  data: Editor;
  tillSource: React.ReactNode;
  onCreateCompany: () => void;
}) {
  const { receipt, context } = data,
    v = form.values,
    show = layout(v, receipt),
    offer = acceptedOffer(context, v);
  const [extras, extrasControl] = useDisclosure(false);
  const update = (patch: Partial<ReceiptValues>) =>
    form.setValues(adjust(context, receipt, form.values, { ...form.values, ...patch }));
  const text = (name: keyof ReceiptValues) => ({
    name,
    value: String(v[name] ?? ''),
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      update({ [name]: event.currentTarget.value }),
  });
  const amount = (name: keyof ReceiptValues) => ({
    name,
    value: v[name] as number | string,
    onChange: (value: number | string) => update({ [name]: value }),
    min: 0,
  });
  const choice = (name: keyof ReceiptValues) => ({
    name,
    value: nullable(String(v[name] ?? '')),
    onChange: (value: string | null) => update({ [name]: value || '' }),
  });
  const offers = offerChoices(context).map(({ item, offer: o }) => ({
    value: String(item.id),
    label: `${o.vendor} · ${o.number || 'ohne Nummer'} · ${money(o.agreed_gross ?? o.gross)}`,
  }));
  if (v.cost_item_id && !offers.some((o) => o.value === v.cost_item_id))
    offers.push({
      value: v.cost_item_id,
      label:
        context.items.find((i) => String(i.id) === v.cost_item_id)?.title ||
        'Bisherige Kostenposition',
    });
  const laborSource =
    v.labor_amount === ''
      ? 'Keine Angabe'
      : form.isDirty('labor_amount')
        ? 'Manuell'
        : receipt.labor_source === 'Erkannt'
          ? 'Erkannt · prüfen'
          : receipt.labor_source === 'Manuell'
            ? 'Manuell'
            : 'Lohnkosten erfasst';
  const extra = !show.till || extras;
  return (
    <Stack gap="sm">
      {show.till && (
        <Text size="sm" c="dimmed">
          Kassenzettel sind beim Einkauf bezahlt. Beim bestätigten Buchen wird der Gesamtbetrag als
          bezahlt erfasst und der gewählten Finanzierungsquelle zugeordnet.
        </Text>
      )}
      <Section
        title="Zuordnung"
        info={
          'Wähle ein angenommenes Angebot oder einen Betrieb aus den Stammdaten. Die Angebotsfirma wird automatisch übernommen; bei einem Betrieb kannst du das vorbelegte Gewerk anpassen.\n\n' +
          assignmentHint(context, v)
        }
      >
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <Select
            label="Zuordnungsart"
            required={!show.till}
            clearable
            placeholder={show.till ? 'Nur Kostenkategorie / noch offen' : 'Bitte auswählen'}
            data={[
              { value: 'Angebot', label: 'Angenommenes Angebot' },
              { value: 'Betrieb', label: 'Betrieb / Handwerker' },
              ...(show.ownWorkOption
                ? [{ value: 'Eigenleistung', label: 'Eigenleistung / Material' }]
                : []),
              ...(show.legacyOption
                ? [{ value: 'Kostenposition', label: 'Bisherige Kostenposition (Bestand)' }]
                : []),
            ]}
            {...choice('assignment_type')}
          />
          {show.offer && (
            <Select
              label="Angenommenes Angebot"
              required={!show.till && v.assignment_type === 'Angebot'}
              placeholder="Angebot wählen"
              searchable
              nothingFoundMessage="Kein angenommenes Angebot"
              data={offers}
              {...choice('cost_item_id')}
            />
          )}
          {show.company && (
            <Select
              label={show.till ? 'Firma aus Stammdaten' : 'Betrieb'}
              required={!show.till && v.assignment_type === 'Betrieb'}
              clearable
              searchable
              disabled={!!offer}
              placeholder={show.till ? 'Lieferant manuell eingeben' : 'Firma auswählen'}
              inputWrapperOrder={BELOW}
              description={
                show.till
                  ? 'Die Firma und ihr Gewerk werden aus den Stammdaten übernommen.'
                  : undefined
              }
              data={context.contractors.map((c) => ({ value: String(c.id), label: c.name }))}
              value={nullable(companyValue(context, v))}
              onChange={(value) => form.setValues(chooseCompany(context, form.values, value || ''))}
            />
          )}
          {show.selfWork && (
            <Select
              label="Eigenleistung"
              clearable
              placeholder="Keine konkrete Eigenleistung"
              data={data.self_work_plans.map((p) => ({ value: String(p.id), label: p.title }))}
              {...choice('self_work_id')}
            />
          )}
          {show.trade && (
            <Select
              label="Gewerk (optional)"
              clearable
              placeholder="Ohne Gewerk"
              data={data.trades}
              {...choice('trade')}
            />
          )}
          {show.supplier && (
            <TextInput
              label="Lieferant / Händler"
              required
              maxLength={200}
              inputWrapperOrder={BELOW}
              description="Erkannten Namen prüfen oder manuell ergänzen."
              {...text('supplier')}
            />
          )}
          {show.category && (
            <Select
              label="Kostenkategorie"
              allowDeselect={false}
              data={data.categories}
              {...choice('category')}
            />
          )}
          {show.budget && extra && (
            <Select
              label="Geplante Budgetposition"
              clearable
              disabled={!!offer}
              placeholder="Keine – zusätzlicher Kauf"
              data={context.budget_lines
                .filter((line) => line.active && !line.is_group)
                .map((line) => ({
                  value: String(line.id),
                  label: line.category + ' · ' + line.title,
                }))}
              {...choice('budget_line_id')}
            />
          )}
        </SimpleGrid>
        {show.createCompany && (
          <Text size="sm" mt="xs">
            Firma fehlt?{' '}
            <Anchor component="button" type="button" onClick={onCreateCompany}>
              Entwurf speichern und Firma anlegen →
            </Anchor>{' '}
            Danach kannst du hier weiterprüfen.
          </Text>
        )}
      </Section>
      <Section
        title="Rechnungsdaten"
        info={
          'Bei manueller Änderung des Bruttobetrags werden Netto und Umsatzsteuer anhand des ausgewählten Satzes berechnet. Bei gemischten Steuersätzen „manuell“ auswählen und mit dem Originalbeleg abgleichen.\n\n' +
          'Rechnungen werden zuerst gebucht; tatsächliche Zahlungen erfasst du danach unter „Zahlung“. Kassenzettel werden beim Buchen sofort als bezahlt erfasst und der gewählten Finanzierungsquelle zugeordnet. Ohne Budgetzuordnung zählen gebuchte Belege als zusätzliche Kosten.'
        }
      >
        <Stack gap="sm">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Select
              label="Belegart"
              allowDeselect={false}
              data={['Rechnung', 'Kassenzettel', 'Gutschrift']}
              {...choice('kind')}
            />
            {extra && (
              <Select
                label="Abrechnungsart"
                allowDeselect={false}
                inputWrapperOrder={BELOW}
                description={BILLING_HINTS[v.billing_type]}
                data={['Normal', 'Abschlagsrechnung', 'Schlussrechnung']}
                {...choice('billing_type')}
              />
            )}
          </SimpleGrid>
          {show.advance && (
            <AmountInput
              label="Verrechnete Abschläge (€)"
              disabled={!offer}
              inputWrapperOrder={BELOW}
              description="Nur bereits gebuchte Abschläge desselben Angebots eintragen, die im Gesamtbetrag dieser Schlussrechnung enthalten sind. So werden Abschläge nicht doppelt gezählt."
              {...amount('advance_deduction')}
            />
          )}
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput label="Rechnungs- / Bonnummer" maxLength={100} {...text('invoice_number')} />
          </SimpleGrid>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput type="date" label="Rechnungsdatum" required {...text('document_date')} />
            {extra && (
              <TextInput
                type="date"
                label="Zahlungsziel (optional)"
                inputWrapperOrder={BELOW}
                description="Wenn unbekannt, leer lassen."
                {...text('due_date')}
              />
            )}
          </SimpleGrid>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <AmountInput label="Bruttobetrag (€)" required {...amount('gross_amount')} />
            <Select
              label="USt-Satz"
              allowDeselect={false}
              data={[
                { value: '19', label: '19 % (Regelsatz)' },
                { value: '7', label: '7 % (ermäßigt)' },
                { value: '0', label: '0 % / keine ausgewiesene Umsatzsteuer' },
                { value: 'manual', label: 'Gemischte Steuersätze / manuell' },
              ]}
              {...choice('tax_rate')}
            />
            <AmountInput label="Nettobetrag (€)" {...amount('net_amount')} />
            <AmountInput label="Umsatzsteuer (€)" {...amount('vat_amount')} />
            {extra && (
              <AmountInput
                label="Lohnkosten brutto (€)"
                placeholder="Optional"
                inputWrapperOrder={BELOW}
                description="Separat für die Steuerunterlagen; die Rechnungssumme bleibt unverändert. Ohne Nachweis leer lassen – 0 € nur, wenn tatsächlich kein Arbeitsanteil enthalten ist."
                rightSectionWidth={120}
                rightSection={
                  <Badge
                    size="xs"
                    variant="light"
                    color={laborSource.startsWith('Erkannt') ? 'orange' : 'gray'}
                    aria-label={'Lohnkosten-Quelle: ' + laborSource}
                  >
                    {laborSource}
                  </Badge>
                }
                {...amount('labor_amount')}
              />
            )}
            {tillSource}
          </SimpleGrid>
        </Stack>
        {extra && (
          <Text size="xs" c="dimmed" mt="xs">
            Steuerhinweis: Material gehört nicht zum Lohnanteil. Die tatsächliche Begünstigung nach
            § 35a EStG, unbare Zahlung, Bezug des Haushalts und Förderungen bitte gesondert prüfen.
          </Text>
        )}
        {show.till && (
          <Button
            variant="subtle"
            size="xs"
            mt="xs"
            aria-expanded={extras}
            onClick={extrasControl.toggle}
          >
            {extras ? 'Weitere Angaben ausblenden' : 'Weitere Angaben anzeigen'}
          </Button>
        )}
      </Section>
      <Notes form={form} />
    </Stack>
  );
}

function Notes({ form }: { form: UseFormReturnType<ReceiptValues> }) {
  const [opened, control] = useDisclosure(!!form.values.notes);
  return (
    <div>
      <Button variant="subtle" size="xs" aria-expanded={opened} onClick={control.toggle}>
        {opened ? 'Notizen ausblenden' : 'Notizen' + (form.values.notes ? ' (vorhanden)' : '')}
      </Button>
      <Collapse in={opened}>
        <Textarea
          label="Notizen"
          name="notes"
          autosize
          minRows={2}
          maxLength={3000}
          {...form.getInputProps('notes')}
        />
      </Collapse>
    </div>
  );
}
