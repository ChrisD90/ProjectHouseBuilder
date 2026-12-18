import {
  Anchor,
  Button,
  FileInput,
  Group,
  Loader,
  Paper,
  Select,
  Stack,
  Tabs,
  Text,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconPlus, IconSearch } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Editor, ErrorBox, Row, api } from './core';
import { DocumentFields, emptyDocument } from './document-fields';
import { PageHeader } from './page-layout';
import { projectURL } from './project-context';
import { useDirtyGuard } from './dirty-guard';
import { refreshAfterMutation } from './data-sync';
import { useApiAction } from './use-api-action';
import { loadForm, useRecordEditor } from './use-record-editor';
import {
  ActionBar,
  DocumentPreview,
  SearchField,
  useViewState,
  useDialogRouteCleanup,
  FilterSelect,
  FilterSummary,
} from './ui';
import { DocumentVersions } from './document-versions';
import { SourceWork } from './work';
import { DocumentCards } from './document-cards';
import { SortSelect } from './list-sorting';
import { sortProjectDocuments } from './document-sorting';
export function Documents({ projectOnly = false }: { projectOnly?: boolean }) {
  const documentPath = projectOnly ? '/projektunterlagen' : '/dokumente';
  const query = useQuery({
    queryKey: ['documents', projectOnly ? 'project' : 'library'],
    staleTime: 0,
    queryFn: async () => {
      const [docs, library] = await Promise.all([
        api('/api/project-documents?documents_only=1'),
        projectOnly
          ? Promise.resolve<Row>({ documents: [] })
          : api('/api/document-library?documents_only=1'),
      ]);
      return { ...docs, library: library.documents || library.entries || [] };
    },
  });
  const cache = useQueryClient(),
    navigate = useNavigate(),
    [params] = useSearchParams();
  const [search, setSearch] = useViewState('search', ''),
    [sort, setSort] = useViewState('sort', 'newest'),
    [category, setCategory] = useState<string | null>(null),
    [area, setArea] = useState<string | null>(null),
    [tab, setTab] = useState<string | null>('project'),
    [source, setSource] = useState<string | null>(null),
    [upload, setUpload] = useState(false),
    [files, setFiles] = useState<File[]>([]),
    [mode, setMode] = useState<string | null>('foreground'),
    [versionLayer, setVersionLayer] = useState(false),
    [versionBusy, setVersionBusy] = useState(false),
    [versionRevision, setVersionRevision] = useState(0);
  const { busy, failure, setFailure, run, send } = useApiAction();
  const editor = useRecordEditor<Row>({ empty: emptyDocument }),
    { form: edit, opened, record } = editor;
  const metadata = useForm<Row>({ initialValues: emptyDocument });
  useDialogRouteCleanup(opened || upload, [
    'document_id',
    'document_version',
    'upload',
    'area',
    'return_to',
  ]);
  const uploadRoute = useRef('');
  const data: Row = query.data || {};
  useEffect(() => {
    const token = params.toString();
    if (params.get('upload') === '1' && data.areas && uploadRoute.current !== token) {
      uploadRoute.current = token;
      const area = data.areas.includes(params.get('area')) ? params.get('area') : 'Allgemein';
      const values = {
        ...emptyDocument,
        area,
        category: area === 'Energetische Planung' ? 'iSFP' : emptyDocument.category,
      };
      loadForm(metadata, values);
      setArea(area);
      setUpload(true);
    }
  }, [data.areas, params]);
  useDirtyGuard(upload && (files.length > 0 || metadata.isDirty()));
  function open(row: Row) {
    setFailure(null);
    editor.open(row);
  }
  useEffect(() => {
    const id = Number(params.get('document_id'));
    const row = data.documents?.find((d: Row) => d.id === id);
    if (row && (!opened || record?.id !== id)) open(row);
  }, [data.documents, params.get('document_id')]);
  const documents: Row[] = (data.documents || []).filter(
    (d: Row) =>
      (!area || d.area === area) &&
      (!projectOnly || !category || d.category === category) &&
      [d.title, d.filename, d.category, d.tags, d.description].some((v) =>
        String(v || '')
          .toLowerCase()
          .includes(search.toLowerCase()),
      ),
  );
  const library: Row[] = (data.library || []).filter(
    (d: Row) =>
      d.source !== 'Projektdokumente' &&
      (!source || d.source === source) &&
      [d.title, d.filename, d.type, d.source, d.status, d.description].some((v) =>
        String(v || '')
          .toLowerCase()
          .includes(search.toLowerCase()),
      ),
  );
  function save(remove = false) {
    if (!record) return;
    const path = '/api/project-documents/' + record.id;
    return send({
      confirm: remove ? 'Dieses Projektdokument endgültig löschen?' : undefined,
      request: () =>
        api(
          path,
          remove ? 'DELETE' : 'PATCH',
          remove
            ? undefined
            : Object.fromEntries(Object.keys(emptyDocument).map((key) => [key, edit.values[key]])),
        ),
      onDone: async () => {
        editor.close();
        await (window as any).PHBReactBridge.imports.refresh();
      },
      refresh: path,
      success: remove ? 'Dokument gelöscht.' : 'Dokument gespeichert.',
    }).then((done) => {
      if (done && params.get('return_to') === 'energy') navigate('/energieplanung');
    });
  }
  async function submit() {
    if (!files.length) return;
    await run(async () => {
      const result = await (window as any).PHBReactBridge.imports.run({
        kind: 'documents',
        files,
        analysisMode: 'local',
        processingMode: mode,
        fields: metadata.values,
      });
      setUpload(false);
      setFiles([]);
      await refreshAfterMutation(cache, '/api/project-documents');
      if (result.background && params.get('return_to') === 'energy') navigate('/energieplanung');
      if (!result.background && result.jobs[0]?.result_id)
        setTimeout(
          () =>
            navigate(
              documentPath +
                '?document_id=' +
                result.jobs[0].result_id +
                (params.get('return_to') === 'energy' ? '&return_to=energy' : ''),
            ),
          0,
        );
    });
  }
  return (
    <div className="page">
      <PageHeader
        title={projectOnly ? 'Projektunterlagen' : 'Dokumente'}
        description={
          projectOnly
            ? 'Pläne, Genehmigungen und wichtige Unterlagen für dein Projekt.'
            : 'Projektunterlagen und Originalbelege an einem Ort.'
        }
      >
        <Button
          leftSection={<IconPlus size={17} />}
          onClick={() => {
            loadForm(metadata, {
              ...emptyDocument,
              area: area || data.areas?.[0] || 'Allgemein',
              category: area === 'Energetische Planung' ? 'iSFP' : emptyDocument.category,
            });
            setFiles([]);
            setFailure(null);
            setUpload(true);
          }}
        >
          Dokumente hochladen
        </Button>
      </PageHeader>
      <ErrorBox value={query.error} />
      {query.isPending && <Loader />}
      {projectOnly ? (
        <>
          <Paper withBorder p="md" mb="lg" className="collection-toolbar">
            <Group className="project-document-toolbar" align="end">
              <SearchField
                className="project-document-search"
                aria-label="Projektunterlagen suchen"
                placeholder="Projektunterlagen suchen"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <FilterSelect
                aria-label="Kategorie"
                placeholder="Alle Kategorien"
                clearable
                data={data.categories || []}
                value={category}
                onChange={setCategory}
              />
              <FilterSelect
                aria-label="Bereich"
                placeholder="Alle Bereiche"
                clearable
                data={data.areas || []}
                value={area}
                onChange={setArea}
              />
              <SortSelect
                value={sort}
                onChange={setSort}
                extra={[
                  { value: 'size-desc', label: 'Größte Dateien' },
                  { value: 'size-asc', label: 'Kleinste Dateien' },
                ]}
              />
            </Group>
            <FilterSummary
              count={Number(!!search.trim()) + Number(!!category) + Number(!!area)}
              onReset={() => {
                setSearch('');
                setCategory(null);
                setArea(null);
              }}
            />
          </Paper>
          <Paper withBorder p="sm" className="collection-content">
            <div className="phb-scroll-region collection-scroll">
              <DocumentCards documents={sortProjectDocuments(documents, sort)} onOpen={open} />
            </div>
          </Paper>
        </>
      ) : (
        <Tabs value={tab} onChange={setTab}>
          <Paper withBorder p="md" mb="lg" className="collection-toolbar">
            <Tabs.List mb="lg">
              <Tabs.Tab value="project">Projektunterlagen</Tabs.Tab>
              <Tabs.Tab value="linked">Angebote, Rechnungen & Kreditunterlagen</Tabs.Tab>
            </Tabs.List>
            <Group align="end">
              <SearchField
                aria-label="Dokumente suchen"
                placeholder="Dokumente suchen"
                leftSection={<IconSearch size={16} />}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                flex={1}
                miw={200}
              />
              {tab === 'project' ? (
                <>
                  <FilterSelect
                    aria-label="Bereich"
                    placeholder="Alle Bereiche"
                    clearable
                    data={data.areas || []}
                    value={area}
                    onChange={setArea}
                  />
                </>
              ) : (
                <FilterSelect
                  aria-label="Dokumentquelle"
                  placeholder="Alle Bereiche"
                  clearable
                  data={
                    [
                      ...new Set(
                        (data.library || [])
                          .filter((d: Row) => d.source !== 'Projektdokumente')
                          .map((d: Row) => d.source),
                      ),
                    ] as string[]
                  }
                  value={source}
                  onChange={setSource}
                />
              )}
            </Group>
            <FilterSummary
              count={Number(!!search.trim()) + Number(!!area) + Number(!!source)}
              onReset={() => {
                setSearch('');
                setArea(null);
                setSource(null);
              }}
            />
          </Paper>
          <Paper withBorder p="md" className="collection-content">
            <div className="phb-scroll-region collection-scroll">
              <Tabs.Panel value="project">
                <Stack>
                  {documents.map((d) => (
                    <Paper withBorder p="md" key={d.id}>
                      <Group justify="space-between">
                        <div>
                          <Text fw={600} size="sm">
                            {d.title}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {[d.category, d.area, d.filename].filter(Boolean).join(' · ')}
                          </Text>
                        </div>
                      </Group>
                      {d.description && (
                        <Text size="sm" mt="xs">
                          {d.description}
                        </Text>
                      )}
                      <Group mt="sm">
                        {['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.txt'].includes(
                          d.extension,
                        ) && (
                          <Button
                            variant="light"
                            size="xs"
                            component="a"
                            href={projectURL('/api/project-documents/' + d.id + '/preview')}
                            target="_blank"
                          >
                            Ansehen
                          </Button>
                        )}
                        <Button
                          variant="default"
                          size="xs"
                          component="a"
                          href={projectURL('/api/project-documents/' + d.id + '/download')}
                        >
                          Herunterladen
                        </Button>
                        <Button variant="subtle" size="xs" onClick={() => open(d)}>
                          Bearbeiten
                        </Button>
                      </Group>
                    </Paper>
                  ))}
                  {!query.isPending && !query.isError && !documents.length && (
                    <Text c="dimmed" size="sm">
                      Keine passenden Projektdokumente.
                    </Text>
                  )}
                </Stack>
              </Tabs.Panel>
              <Tabs.Panel value="linked">
                <Text size="xs" c="dimmed" mb="md">
                  Originale bleiben in ihrem Fachbereich. Eine Änderung erfolgt dort.
                </Text>
                <Stack>
                  {library.map((d) => (
                    <Paper withBorder p="md" key={d.id}>
                      <Group justify="space-between">
                        <div>
                          <Text size="sm" fw={600}>
                            {d.title}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {d.source} · {d.type} · {d.status}
                          </Text>
                        </div>
                        <Button variant="subtle" size="xs" onClick={() => navigate(d.module_url)}>
                          Im Bereich öffnen
                        </Button>
                      </Group>
                      <Group mt="sm">
                        {d.view_url && (
                          <Anchor size="xs" href={projectURL(d.view_url)} target="_blank">
                            Original ansehen
                          </Anchor>
                        )}
                        <Anchor size="xs" href={projectURL(d.download_url)}>
                          Herunterladen
                        </Anchor>
                      </Group>
                    </Paper>
                  ))}
                  {!query.isPending && !query.isError && !library.length && (
                    <Text size="sm" c="dimmed">
                      Keine passenden Originalbelege.
                    </Text>
                  )}
                </Stack>
              </Tabs.Panel>
            </div>
          </Paper>
        </Tabs>
      )}
      <Editor
        photoSource={record?.id ? { type: 'document', id: record.id } : null}
        {...editor.editorProps}
        title="Dokument pflegen"
        headerActions={
          record && (
            <DocumentVersions
              document={record}
              dirty={edit.isDirty()}
              initialVersion={Number(params.get('document_version')) || null}
              onLayerChange={setVersionLayer}
              onBusyChange={setVersionBusy}
              onBackground={editor.close}
              onUpdated={async () => {
                const response = await api('/api/project-documents');
                const fresh = response.documents.find((row: Row) => row.id === record.id);
                if (fresh) {
                  open(fresh);
                  setVersionRevision((value) => value + 1);
                }
                await cache.invalidateQueries({ queryKey: ['documents'] });
              }}
            />
          )
        }
        suspended={versionLayer}
        snapshotRevision={versionRevision}
        busy={busy || versionBusy}
        onClose={editor.close}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Stack>
            {record &&
              /\.(pdf|png|jpe?g|jpe|jfif|webp|heic|heif|avif|gif|tiff?|bmp|dib|ico|jp2|j2k|jpf|jpx)$/i.test(
                record.original_name || record.filename || '',
              ) && (
                <DocumentPreview
                  url={projectURL(
                    '/api/project-documents/' +
                      record.id +
                      '/versions/' +
                      (record.current_version || 1) +
                      '/preview',
                  )}
                  title="Vorschau des Dokuments"
                  image={!/\.pdf$/i.test(record.original_name || record.filename || '')}
                />
              )}
            <DocumentFields form={edit} options={data} />
            {record && <SourceWork type="document" id={record.id} />}
            <Text size="xs" c="dimmed">
              Frühere Fassungen bleiben in der Versionshistorie erhalten. Für ChatGPT wird nur die
              ausdrücklich ausgewählte aktuelle Fassung verwendet.
            </Text>
            <ErrorBox value={failure} />
            <ActionBar>
              <Button
                variant="subtle"
                color="red"
                mr="auto"
                disabled={busy}
                onClick={() => void save(true)}
              >
                Löschen
              </Button>
              <Button type="submit" loading={busy}>
                Speichern
              </Button>
            </ActionBar>
          </Stack>
        </form>
      </Editor>
      <Editor
        opened={upload}
        title="Dokumente hochladen"
        dirty={files.length > 0 || metadata.isDirty()}
        busy={busy}
        onClose={() => setUpload(false)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Stack>
            <FileInput
              label="Dateien"
              description="Bis zu 8 Dateien. Dateien werden lokal eingelesen."
              accept=".pdf,.txt,.docx"
              multiple
              required
              value={files}
              onChange={(values) => {
                setFiles(values);
                if (!metadata.values.title && values[0])
                  metadata.setFieldValue('title', values[0].name.replace(/\.[^.]+$/, ''));
              }}
            />
            <DocumentFields form={metadata} options={data} />
            <Select
              label="Verarbeitung"
              value={mode}
              onChange={setMode}
              data={[
                {
                  value: 'foreground',
                  label: 'Im Vordergrund – direkt prüfen',
                },
                {
                  value: 'background',
                  label: 'Im Hintergrund – später prüfen',
                },
              ]}
            />
            <ErrorBox value={failure} />
            <ActionBar>
              <Button type="submit" loading={busy}>
                Dateien einlesen
              </Button>
            </ActionBar>
          </Stack>
        </form>
      </Editor>
    </div>
  );
}
