import {
  Alert,
  Button,
  FileInput,
  Group,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, type Row } from './core';
import { useAsyncAction } from './use-async-action';

/** Help text below the input keeps neighbouring inputs aligned. */
const BELOW: ('label' | 'input' | 'description' | 'error')[] = [
  'label',
  'input',
  'description',
  'error',
];

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*';

/**
 * Uploads receipts into the import queue. Analysis only proposes a draft; nothing is booked.
 * A foreground run continues with the review page of the first finished receipt.
 */
export function ReceiptUpload({
  opened,
  kind,
  selfWorkId,
  offerId = null,
  bridge,
  onClose,
}: {
  opened: boolean;
  kind: 'Rechnung' | 'Kassenzettel';
  selfWorkId: number | null;
  /** An accepted offer the new invoice belongs to; its review preselects the link. */
  offerId?: number | null;
  bridge: Row;
  onClose: () => void;
}) {
  const [files, setFiles] = useState<File[]>([]),
    [analysis, setAnalysis] = useState('local'),
    [processing, setProcessing] = useState('foreground'),
    [status, setStatus] = useState('');
  const action = useAsyncAction({
    onError: (e) => setStatus('Import/Analyse fehlgeschlagen: ' + (e as Error).message),
  });
  const plan = useQuery({
    queryKey: ['self-work-plan', selfWorkId],
    queryFn: () => api('/api/self-work/' + selfWorkId),
    enabled: opened && !!selfWorkId,
  }).data?.plan;
  useEffect(() => {
    if (!opened) return;
    setFiles([]);
    setStatus('');
    // "Without analysis" is a deliberate one-off choice, never carried into the next upload.
    setProcessing('foreground');
  }, [opened, kind, selfWorkId, offerId]);
  const draft = processing === 'draft',
    ai = !draft && analysis === 'ai';
  function submit() {
    if (!files.length) return setStatus('Bitte eine bis acht Dateien auswählen.');
    void action.run(async () => {
      const model = ai ? bridge.ai.selection().model : '';
      setStatus('Dateien werden für die Analyse hochgeladen …');
      const result = await bridge.imports.run({
        kind: 'receipts',
        files,
        analysisMode: draft ? 'none' : ai ? 'ai' : 'local',
        model,
        processingMode: draft ? 'background' : processing,
        fields: {
          ...(selfWorkId ? { self_work_id: String(selfWorkId) } : {}),
          ...(kind === 'Kassenzettel' ? { receipt_kind: 'Kassenzettel' } : {}),
        },
      });
      setFiles([]);
      onClose();
      if (result.background)
        notifications.show({
          message: draft
            ? 'Die Belege werden ohne Analyse als Entwürfe abgelegt. Du findest sie in der Belegübersicht und der Warteschlange.'
            : 'Die Verarbeitung läuft in der Warteschlange weiter.',
        });
      else
        bridge.imports.review(
          offerId
            ? result.jobs.map((job: Row) =>
                job.review_url
                  ? {
                      ...job,
                      review_url:
                        job.review_url +
                        (job.review_url.includes('?') ? '&' : '?') +
                        'offer_id=' +
                        offerId,
                    }
                  : job,
              )
            : result.jobs,
        );
    });
  }
  const title = plan
    ? 'Beleg zur Eigenleistung erfassen'
    : kind === 'Kassenzettel'
      ? 'Kassenzettel hochladen'
      : 'Rechnung hochladen und prüfen';
  return (
    <Modal
      opened={opened}
      onClose={() => !action.busy && onClose()}
      title={title}
      size="lg"
      centered
      closeOnClickOutside={false}
      closeOnEscape={!action.busy}
      closeButtonProps={{ 'aria-label': 'Schließen', disabled: action.busy }}
    >
      <Stack
        gap="sm"
        component="form"
        aria-label="Belege erfassen"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {plan && (
          <Alert color="blue">
            Eigenleistung: {plan.title}
            {plan.task_label ? ' · ' + plan.task_label : ''}. Zuordnung und verfügbare
            Kategorisierungsdaten werden im Entwurf vorausgefüllt.
          </Alert>
        )}
        {offerId && !plan && (
          <Alert color="blue">
            Angebot ausgewählt: Lade die Rechnung hoch und prüfe danach die Verknüpfung im Entwurf.
          </Alert>
        )}
        {kind === 'Kassenzettel' && !plan && (
          <Text size="sm" c="dimmed">
            Kassenzettel werden als Eigenleistung / Material vorbelegt. Prüfen und buchen erfolgt
            nach der Analyse; der Einkauf wird dann automatisch als bezahlt erfasst.
          </Text>
        )}
        <FileInput
          label="Dateien"
          multiple
          required
          clearable
          accept={ACCEPT}
          placeholder="Dateien auswählen"
          inputWrapperOrder={BELOW}
          description="PDF, JPG, PNG oder WEBP · bis zu 8 Dateien ohne feste Größenbegrenzung"
          value={files}
          onChange={setFiles}
        />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <Select
            label="Verarbeitung"
            allowDeselect={false}
            data={[
              { value: 'foreground', label: 'Im Vordergrund – direkt prüfen' },
              { value: 'background', label: 'Im Hintergrund – später prüfen' },
              { value: 'draft', label: 'Ohne Analyse als Entwurf speichern' },
            ]}
            value={processing}
            onChange={(value) => setProcessing(value || 'foreground')}
            inputWrapperOrder={BELOW}
            description={
              draft
                ? 'Ohne Analyse wird nur die Datei als Entwurf abgelegt; alle Felder trägst du selbst ein.'
                : processing === 'background'
                  ? 'Die Analyse läuft in der Warteschlange; du prüfst später.'
                  : 'Im Vordergrund öffnet sich die Prüfung nach der Analyse.'
            }
          />
          <Select
            label="Analyseart"
            allowDeselect={false}
            disabled={draft}
            data={[
              { value: 'local', label: 'Lokal (OCR)' },
              { value: 'ai', label: 'ChatGPT' },
            ]}
            value={analysis}
            onChange={(value) => setAnalysis(value || 'local')}
            inputWrapperOrder={BELOW}
            description={
              ai
                ? 'Bei ChatGPT werden die Dateien zur Analyse übertragen. Es wird nur ein Entwurf gespeichert. Bitte vorher im ChatGPT-Verbindungsdialog die Credit-Warnung bestätigen.'
                : 'PDF-Text und Fotos werden lokal mit OCR ausgewertet. Bei OCR-Problemen kannst du alle Felder selbst eintragen.'
            }
          />
        </SimpleGrid>
        {status && (
          <Text size="sm" role="status" c={action.failure ? 'red' : 'dimmed'}>
            {status}
          </Text>
        )}
        <Group justify="flex-end">
          <Button type="submit" loading={action.busy}>
            {draft ? 'Als Entwurf speichern' : 'Dateien analysieren'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
