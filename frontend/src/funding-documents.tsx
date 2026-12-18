import { ActionBar } from './ui';
import { Alert, Anchor, Button, FileInput, Select, Stack, Text } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, Editor, ErrorBox, Row } from './core';
import { refreshAfterMutation } from './data-sync';
import { useApiAction } from './use-api-action';
import { loadForm } from './use-record-editor';
import { DocumentVersions } from './document-versions';
import { DocumentFields, emptyDocument } from './document-fields';
import { projectURL } from './project-context';
import { useDirtyGuard } from './dirty-guard';

/** Same local queue and metadata editor as documents, with a durable funding review route. */
export function FundingDocumentIntake({
  opened,
  fundingId,
  onClose,
  reviewId,
  reviewFundingId,
  onReview,
  onSaved,
  missingFunding,
}: {
  opened: boolean;
  fundingId: number | null;
  onClose: () => void;
  reviewId: number | null;
  reviewFundingId: number | null;
  onReview: (document: number | null, funding?: number | null) => void;
  onSaved: (document: Row, funding: number | null) => void;
  missingFunding?: boolean;
}) {
  const query = useQuery({
    queryKey: ['funding-document-options'],
    queryFn: () => api('/api/project-documents'),
    enabled: opened || !!reviewId,
    staleTime: 0,
  });
  const [files, setFiles] = useState<File[]>([]),
    [mode, setMode] = useState<string | null>('foreground'),
    [versionLayer, setVersionLayer] = useState(false),
    [versionBusy, setVersionBusy] = useState(false),
    [versionRevision, setVersionRevision] = useState(0);
  const { busy, failure, setFailure, run, send } = useApiAction();
  const metadata = useForm<Row>({
    initialValues: { ...emptyDocument, area: 'Energetische Planung', category: 'iSFP' },
  });
  const edit = useForm<Row>({ initialValues: emptyDocument });
  const cache = useQueryClient();
  const initialized = useRef<number | null>(null);
  const data: Row = query.data || {};
  const record = data.documents?.find((d: Row) => d.id === reviewId);
  useDirtyGuard(
    (opened && (files.length > 0 || metadata.isDirty())) || (!!reviewId && edit.isDirty()),
  );
  useEffect(() => {
    if (opened) {
      loadForm(metadata, { ...emptyDocument, area: 'Energetische Planung', category: 'iSFP' });
      setFiles([]);
      setFailure(null);
    }
  }, [opened]);
  useEffect(() => {
    if (!reviewId) {
      initialized.current = null;
      return;
    }
    if (!record || initialized.current === reviewId) return;
    loadForm(edit, { ...emptyDocument, ...record, area: 'Energetische Planung' });
    initialized.current = reviewId;
    setFailure(null);
  }, [reviewId, record]);
  async function upload() {
    if (!files.length) return;
    await run(async () => {
      const result = await (window as any).PHBReactBridge.imports.run({
        kind: 'documents',
        files,
        analysisMode: 'local',
        processingMode: mode,
        fields: {
          ...metadata.values,
          area: 'Energetische Planung',
          review_context: 'funding',
          ...(fundingId ? { funding_id: fundingId } : {}),
        },
      });
      setFiles([]);
      onClose();
      await refreshAfterMutation(cache, '/api/project-documents');
      if (!result.background && result.jobs[0]?.result_id)
        onReview(result.jobs[0].result_id, fundingId);
    });
  }
  function save() {
    if (!record) return;
    const path = '/api/project-documents/' + record.id;
    const fields = Object.fromEntries(
      Object.keys(emptyDocument).map((key) => [key, edit.values[key]]),
    );
    return send({
      request: async () => {
        try {
          return await api(path, 'PATCH', {
            ...fields,
            area: 'Energetische Planung',
            ...(reviewFundingId ? { funding_id: reviewFundingId } : {}),
          });
        } catch (e) {
          // A rejected save may follow a change elsewhere; show the current funding state.
          void cache.invalidateQueries({ queryKey: ['energy'] });
          throw e;
        }
      },
      onDone: async (result) => {
        onSaved(result.document, reviewFundingId);
        onReview(null);
        await (window as any).PHBReactBridge.imports.refresh();
      },
      refresh: path,
      success: 'Förderunterlage gespeichert.',
    });
  }
  return (
    <>
      <Editor
        opened={opened}
        title="Förderunterlagen hochladen"
        dirty={files.length > 0 || metadata.isDirty()}
        busy={busy}
        onClose={onClose}
        zIndex={260}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void upload();
          }}
        >
          <Stack>
            <Text size="sm" c="dimmed">
              Die Unterlagen bleiben hier in der Förderplanung und sind zusätzlich unter Dokumente
              verfügbar.
            </Text>
            <FileInput
              label="Dateien"
              description="Bis zu 8 Dateien. Verarbeitung lokal auf dem App-Server."
              accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.docx"
              multiple
              required
              value={files}
              onChange={(values) => {
                setFiles(values);
                if (!metadata.values.title && values[0])
                  metadata.setFieldValue('title', values[0].name.replace(/\.[^.]+$/, ''));
              }}
            />
            <DocumentFields form={metadata} options={data} fixedArea="Energetische Planung" />
            <Select
              label="Verarbeitung"
              value={mode}
              onChange={setMode}
              data={[
                { value: 'foreground', label: 'Im Vordergrund – direkt prüfen' },
                { value: 'background', label: 'Im Hintergrund – später prüfen' },
              ]}
            />
            <ErrorBox value={failure || query.error} />
            <ActionBar>
              <Button type="submit" loading={busy} disabled={query.isPending}>
                Dateien einlesen
              </Button>
            </ActionBar>
          </Stack>
        </form>
      </Editor>
      <Editor
        opened={!!reviewId}
        title="Förderunterlage prüfen"
        headerActions={
          record && (
            <DocumentVersions
              document={record}
              dirty={edit.isDirty()}
              onLayerChange={setVersionLayer}
              onBusyChange={setVersionBusy}
              onBackground={() => onReview(null)}
              onUpdated={async () => {
                initialized.current = null;
                await query.refetch();
                setVersionRevision((value) => value + 1);
                await cache.invalidateQueries({ queryKey: ['documents'] });
              }}
            />
          )
        }
        suspended={versionLayer}
        snapshotRevision={versionRevision}
        dirty={edit.isDirty()}
        changes={edit.values}
        original={edit.getInitialValues()}
        busy={busy || versionBusy}
        onClose={() => onReview(null)}
        zIndex={260}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Stack>
            {record && (
              <Anchor
                href={projectURL(
                  '/api/project-documents/' +
                    record.id +
                    (record.extension === '.docx' ? '/download' : '/preview'),
                )}
                target="_blank"
                rel="noreferrer"
              >
                Original öffnen ↗
              </Anchor>
            )}
            <Text size="sm" c="dimmed">
              Angaben prüfen und speichern. Das Original wird einmal gespeichert und in beiden
              Bereichen angezeigt.
            </Text>
            {missingFunding && (
              <Alert color="yellow">
                Die zugehörige Förderung ist nicht mehr vorhanden. Die Unterlage kann weiterhin im
                Förderbereich gespeichert werden.
                <Button variant="subtle" size="xs" onClick={() => onReview(reviewId, null)}>
                  Zuordnung entfernen
                </Button>
              </Alert>
            )}
            {record ? (
              <DocumentFields form={edit} options={data} fixedArea="Energetische Planung" />
            ) : (
              <Text size="sm">
                {query.isPending || query.isFetching
                  ? 'Unterlage wird geladen …'
                  : 'Die Unterlage ist nicht mehr vorhanden.'}
              </Text>
            )}
            <ErrorBox value={failure || query.error} />
            <ActionBar>
              <Button type="submit" loading={busy} disabled={!record || missingFunding}>
                Speichern
              </Button>
            </ActionBar>
          </Stack>
        </form>
      </Editor>
    </>
  );
}
