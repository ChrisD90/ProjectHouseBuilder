import {
  Badge,
  Button,
  FileInput,
  Group,
  Modal,
  Radio,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money, useConfirm } from './core';
import { readMoney, type Offer } from './offer-model';
import { amountText } from './offer-positions';
import { projectURL } from './project-context';
import { useAsyncAction } from './use-async-action';

/**
 * Binding acceptance: either the offer as it stands or an uploaded order confirmation with
 * the final gross value. The original offer stays unchanged.
 */
export function AcceptanceDialog({
  offer,
  onClose,
  onAccepted,
}: {
  offer: Offer | null;
  onClose: () => void;
  onAccepted: (offer: Offer) => Promise<void>;
}) {
  const ask = useConfirm();
  const [mode, setMode] = useState('offer'),
    [file, setFile] = useState<File | null>(null),
    [gross, setGross] = useState(''),
    [status, setStatus] = useState('');
  const action = useAsyncAction({ onError: (e) => setStatus((e as Error).message) });
  useEffect(() => {
    if (!offer) return;
    setMode('offer');
    setFile(null);
    setGross(amountText(offer.gross));
    setStatus('');
  }, [offer?.id]);
  const confirmation = mode === 'confirmation';
  function submit() {
    if (!offer) return;
    if (confirmation && !file) return setStatus('Bitte eine PDF-Auftragsbestätigung auswählen.');
    const agreed = readMoney(gross);
    if (confirmation && (agreed === null || !Number.isFinite(agreed) || agreed <= 0))
      return setStatus('Bitte einen gültigen positiven Bruttowert eingeben.');
    void action.run(async () => {
      setStatus('');
      if (
        !(await ask(
          confirmation
            ? 'Auftragsbestätigung und endgültigen Auftragswert verbindlich festschreiben?'
            : 'Dieses Angebot mit seiner ursprünglichen Bruttosumme unverändert verbindlich annehmen?',
        ))
      )
        return;
      const data = new FormData();
      data.set('mode', mode);
      data.set('confirm', 'true');
      if (confirmation) {
        data.set('agreed_gross', String(agreed));
        data.set('confirmation', file!);
      }
      setStatus('Auftrag wird festgeschrieben und die Kosten aktualisiert …');
      const result = await api<{ offer: Offer }>(
        '/api/offers/' + offer.id + '/accept',
        'POST',
        data,
      );
      setStatus('');
      await onAccepted(result.offer);
    });
  }
  return (
    <Modal
      opened={!!offer}
      onClose={() => !action.busy && onClose()}
      title="Angebot annehmen"
      size="lg"
      centered
      closeOnClickOutside={false}
      closeOnEscape={!action.busy}
      closeButtonProps={{ 'aria-label': 'Abbrechen', disabled: action.busy }}
    >
      {offer && (
        <Stack
          gap="sm"
          component="form"
          aria-label="Angebot annehmen"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Text size="sm" c="dimmed">
            Das Originalangebot bleibt unverändert. Der bestätigte Auftragswert wird für
            Kostenplanung und Rechnungsabgleich fixiert.
          </Text>
          <Text fw={600} size="sm">
            {offer.vendor} · Angebot {offer.number || '#' + offer.id} · Bruttosumme:{' '}
            {money(offer.gross)}
          </Text>
          <Radio.Group label="Wie wurde der Auftrag bestätigt?" value={mode} onChange={setMode}>
            <Stack gap="xs" mt={6}>
              <Radio
                value="offer"
                label="Angebot unverändert übernehmen"
                description="Keine Auftragsbestätigung vorhanden. Angebotssumme 1:1 als verbindlichen Auftragswert übernehmen."
              />
              <Radio
                value="confirmation"
                label="Auftragsbestätigung hochladen"
                description="Original-PDF ablegen und endgültigen Auftragswert bei Abweichungen korrigieren."
              />
            </Stack>
          </Radio.Group>
          {confirmation && (
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <FileInput
                label="Auftragsbestätigung (PDF)"
                accept=".pdf,application/pdf"
                required
                clearable
                placeholder="PDF auswählen"
                value={file}
                onChange={setFile}
              />
              <TextInput
                label="Verbindlicher Brutto-Auftragswert (€)"
                required
                inputMode="decimal"
                value={gross}
                onChange={(event) => setGross(event.currentTarget.value)}
                description="Bitte den Betrag mit der Auftragsbestätigung vergleichen. Der Angebotspreis bleibt im Original erhalten."
              />
            </SimpleGrid>
          )}
          {status && (
            <Text size="sm" role="alert" c={action.busy ? 'dimmed' : 'red'}>
              {status}
            </Text>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={action.busy}>
              Abbrechen
            </Button>
            <Button type="submit" loading={action.busy}>
              Auftrag verbindlich annehmen
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

/** Receipts assigned to an accepted offer with the billing figures of the contract. */
export function InvoicesDialog({ offer, onClose }: { offer: Offer | null; onClose: () => void }) {
  const billing = offer?.billing,
    invoices = billing?.linked_invoices || billing?.invoices || [];
  return (
    <Modal
      opened={!!offer}
      onClose={onClose}
      title={offer ? 'Rechnungen · ' + offer.vendor : 'Rechnungen'}
      size="xl"
      centered
      closeButtonProps={{ 'aria-label': 'Schließen' }}
    >
      {offer && (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {(offer.number ? 'Angebot ' + offer.number + ' · ' : '') +
              invoices.length +
              ' zugeordnete Belege'}
          </Text>
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
            {(
              [
                ['Auftragswert', billing?.agreed ?? offer.agreed_gross],
                ['Gebucht', billing?.billed],
                ['Bezahlt', billing?.paid],
                ['Rest', billing?.remaining],
              ] as const
            ).map(([label, value]) => (
              <div className="metric" key={label}>
                <Text size="xs" c="dimmed">
                  {label}
                </Text>
                <strong>{money(value)}</strong>
              </div>
            ))}
          </SimpleGrid>
          {invoices.length ? (
            <Table.ScrollContainer minWidth={640}>
              <Table verticalSpacing={6} fz="sm" aria-label="Zugeordnete Rechnungen">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Beleg</Table.Th>
                    <Table.Th>Status / Art</Table.Th>
                    <Table.Th>Brutto</Table.Th>
                    <Table.Th>Angerechnet</Table.Th>
                    <Table.Th>Bezahlt</Table.Th>
                    <Table.Th>Aktionen</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {invoices.map((r) => (
                    <Table.Tr key={r.id}>
                      <Table.Td>
                        <Text fw={600} size="sm">
                          {r.number || r.filename || 'Rechnung #' + r.id}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {(r.supplier || offer.vendor) + ' · ' + (r.date || 'Ohne Datum')}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Badge variant="light" size="sm">
                          {r.status || 'Gebucht'}
                        </Badge>
                        <Text size="xs" c="dimmed">
                          {r.billing_type || r.kind || 'Rechnung'}
                        </Text>
                      </Table.Td>
                      <Table.Td>{money(r.gross)}</Table.Td>
                      <Table.Td>{money(r.counted)}</Table.Td>
                      <Table.Td>{money(r.paid)}</Table.Td>
                      <Table.Td>
                        <Group gap="xs" wrap="nowrap">
                          <Button
                            component="a"
                            size="compact-xs"
                            variant="default"
                            href={projectURL('/api/receipts/' + r.id + '/preview')}
                            target="_blank"
                            rel="noopener"
                          >
                            Original ansehen
                          </Button>
                          <Button
                            component={Link}
                            size="compact-xs"
                            variant="default"
                            to={'/belege/' + r.id}
                          >
                            Bearbeiten
                          </Button>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          ) : (
            <Text size="sm" c="dimmed">
              Diesem Angebot sind noch keine Rechnungen zugeordnet.
            </Text>
          )}
          <Group justify="flex-end">
            <Button component={Link} to={'/belege?offer_id=' + offer.id}>
              Neue Rechnung zuordnen
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
