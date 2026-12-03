import { useAsyncAction } from './use-async-action';
import { PhotoBulk } from './photo-bulk';
import { PhotoUpload, usePhotoFormats } from './photo-upload';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from '@mantine/form';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  MultiSelect,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconCamera,
  IconDownload,
  IconLink,
  IconPhoto,
  IconSearch,
  IconFilter,
  IconArrowsSort,
  IconPlus,
  IconTag,
  IconTrash,
  IconUnlink,
} from '@tabler/icons-react';
import { useNavigate } from 'react-router-dom';
import { api, ErrorBox, type Row, useConfirm, useConfirmVisible } from './core';
import { useDirtyGuard } from './shell';
import { PageHeader } from './page-layout';
import { projectID, projectURL } from './project-context';
import { displayDate } from './presentation';
import { PhotoOverlayContext } from './photo-context';
import './photos.css';
export type PhotoSource = { type: string; id: number };
type PhotoView = PhotoSource & { photoId?: number; chronology?: boolean };
const photoDay = (photo: Row) => photo.taken_on || photo.created_at.slice(0, 10);
const photoDateLabel = (photo: Row) =>
  (photo.taken_on ? 'Aufnahme: ' : 'Upload: ') + displayDate(photoDay(photo));
function usePhotos(source?: PhotoSource) {
  return useQuery({
    queryKey: ['photos', projectID, source?.type || '', source?.id || 0],
    queryFn: () =>
      api(
        '/api/photos' +
          (source
            ? '?source_type=' + encodeURIComponent(source.type) + '&source_id=' + source.id
            : ''),
      ),
    staleTime: 30000,
  });
}
function useTags() {
  return useQuery({ queryKey: ['photo-tags', projectID], queryFn: () => api('/api/photo-tags') });
}
function usePhotoChanges() {
  const cache = useQueryClient();
  return async () => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ['photos'] }),
      cache.invalidateQueries({ queryKey: ['photo-tags'] }),
      cache.invalidateQueries({ queryKey: ['photo-detail'] }),
      cache.invalidateQueries({ queryKey: ['photo-counts'] }),
    ]);
    window.dispatchEvent(new Event('phb-photos-changed'));
  };
}
export function SourcePhotos({ type, id }: { type: string; id: number }) {
  const query = useQuery({
    queryKey: ['photo-counts', projectID],
    queryFn: () => api('/api/photos/counts'),
    staleTime: 30000,
  });
  const count = query.data?.counts?.[type + ':' + id] || 0;
  return (
    <Tooltip label={'Fotos · ' + count}>
      <ActionIcon
        variant="default"
        className="phb-corner-action photo-trigger"
        aria-label={'Fotos anzeigen · ' + count}
        onClick={() =>
          window.dispatchEvent(new CustomEvent('phb-photos-open', { detail: { type, id } }))
        }
      >
        <IconCamera size={17} />
        {count > 0 && <span className="photo-count">{count}</span>}
      </ActionIcon>
    </Tooltip>
  );
}
export function SourcePhotoSection({
  type,
  id,
  title = 'Fotos',
}: PhotoSource & { title?: string }) {
  const query = usePhotos({ type, id });
  const rows: Row[] = [...(query.data?.photos || [])].sort(
    (a, b) =>
      photoDay(b).localeCompare(photoDay(a)) ||
      b.created_at.localeCompare(a.created_at) ||
      b.id - a.id,
  );
  const open = (photoId?: number) =>
    window.dispatchEvent(
      new CustomEvent('phb-photos-open', { detail: { type, id, chronology: true, photoId } }),
    );
  return (
    <Paper
      component="section"
      withBorder
      p="sm"
      className="source-photo-section"
      aria-label={title}
    >
      <Stack gap="xs">
        <Group justify="space-between" gap="sm">
          <Text component="h3" m={0} size="sm" fw={600}>
            {title}{' '}
            {rows.length > 0 && (
              <Badge variant="light" size="sm">
                {rows.length}
              </Badge>
            )}
          </Text>
          <Button
            variant="default"
            size="compact-sm"
            leftSection={<IconCamera size={15} />}
            onClick={() => open()}
          >
            Fotos hochladen / zuordnen
          </Button>
        </Group>
        <Text size="xs" c="dimmed">
          Die neuesten Aufnahmen zuerst. Das Aufnahmedatum wird aus den Bildmetadaten gelesen.
          Beschreibung und Tags kannst du ergänzen. Ohne Aufnahmedatum gilt für die Sortierung das
          Upload-Datum.
        </Text>
        <ErrorBox value={query.error} />
        {query.isPending ? (
          <Loader size="xs" />
        ) : rows.length ? (
          <>
            <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="xs">
              {rows.slice(0, 6).map((photo) => (
                <UnstyledButton
                  className="source-photo-preview"
                  key={photo.id}
                  aria-label={'Foto öffnen: ' + photo.title}
                  onClick={() => open(photo.id)}
                >
                  <img
                    src={projectURL(photo.thumbnail_url)}
                    alt={photo.title}
                    loading="lazy"
                    decoding="async"
                  />
                  <Text size="xs" fw={500} truncate>
                    {photo.title}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {photoDateLabel(photo)}
                  </Text>
                </UnstyledButton>
              ))}
            </SimpleGrid>
            {rows.length > 6 && (
              <Button variant="subtle" size="compact-xs" onClick={() => open()}>
                Alle {rows.length} Fotos ansehen
              </Button>
            )}
          </>
        ) : (
          <Text size="sm" c="dimmed">
            Noch keine Fotos zugeordnet. Halte hier den Baufortschritt dieses Raums fest.
          </Text>
        )}
      </Stack>
    </Paper>
  );
}
export function PhotoProvider({ children }: { children: ReactNode }) {
  const [source, setSource] = useState<PhotoView | null>(null),
    [inner, setInner] = useState(false);
  const confirming = useConfirmVisible();
  useEffect(() => {
    const open = (event: Event) => {
      const value = (event as CustomEvent<PhotoView>).detail;
      if (value && typeof value.type === 'string' && Number.isSafeInteger(value.id) && value.id > 0)
        setSource(value);
    };
    const close = () => setSource(null);
    window.addEventListener('phb-photos-open', open);
    window.addEventListener('phb-photos-close', close);
    return () => {
      window.removeEventListener('phb-photos-open', open);
      window.removeEventListener('phb-photos-close', close);
    };
  }, []);
  return (
    <PhotoOverlayContext.Provider value={!!source}>
      {children}
      {source && (
        <Modal
          opened
          size="min(1180px, 94vw)"
          title="Verknüpfte Fotos"
          zIndex={400}
          closeOnClickOutside={false}
          trapFocus={!inner && !confirming}
          closeOnEscape={!inner && !confirming}
          withCloseButton={!inner}
          onClose={() => {
            if (!inner) setSource(null);
          }}
        >
          <PhotoCollection
            key={source.type + ':' + source.id}
            source={source}
            initialPhotoId={source.photoId}
            initialSort={source.chronology ? 'taken_new' : 'new'}
            onLayerChange={setInner}
          />
          <Group justify="flex-end" mt="md">
            <Button variant="default" disabled={inner} onClick={() => setSource(null)}>
              Schließen
            </Button>
          </Group>
        </Modal>
      )}
    </PhotoOverlayContext.Provider>
  );
}
export function PhotosPage() {
  return (
    <div className="page">
      <PageHeader
        title="Fotobibliothek"
        description="Gemeinsame Fotos, freie Tags und Verknüpfungen im Projekt."
      />
      <PhotoCollection />
    </div>
  );
}
function PhotoCollection({
  source,
  initialPhotoId,
  initialSort = 'new',
  onLayerChange,
}: {
  source?: PhotoSource;
  initialPhotoId?: number;
  initialSort?: string;
  onLayerChange?: (value: boolean) => void;
}) {
  const [search, setSearch] = useState(''),
    [tagIds, setTagIds] = useState<string[]>([]),
    [sort, setSort] = useState<string | null>(initialSort),
    [uploadOpen, setUploadOpen] = useState(false),
    [uploadSummary, setUploadSummary] = useState<Row | null>(null),
    [pick, setPick] = useState(false),
    [bulkMode, setBulkMode] = useState(false),
    [bulkIds, setBulkIds] = useState<number[] | null>(null),
    [bulkMessage, setBulkMessage] = useState(''),
    [selected, setSelected] = useState<number[]>([]),
    [detail, setDetail] = useState<number | null>(initialPhotoId || null),
    [manageTags, setManageTags] = useState(false);
  const formats = usePhotoFormats();
  const query = usePhotos(pick ? undefined : source),
    tags = useTags(),
    changed = usePhotoChanges();
  const { busy, failure, run } = useAsyncAction({ onSuccess: changed });
  useEffect(() => {
    onLayerChange?.(detail !== null || manageTags || uploadOpen || bulkIds !== null || busy);
    return () => onLayerChange?.(false);
  }, [detail, manageTags, uploadOpen, bulkIds, busy, onLayerChange]);
  const rows: Row[] = useMemo(
    () =>
      (query.data?.photos || [])
        .filter(
          (p: Row) =>
            (!search ||
              [p.title, p.description, p.filename, ...p.tags.map((t: Row) => t.name)]
                .join(' ')
                .toLocaleLowerCase('de')
                .includes(search.toLocaleLowerCase('de'))) &&
            tagIds.every((id) => p.tags.some((t: Row) => String(t.id) === id)),
        )
        .sort((a: Row, b: Row) =>
          sort === 'taken_new'
            ? photoDay(b).localeCompare(photoDay(a)) ||
              b.created_at.localeCompare(a.created_at) ||
              b.id - a.id
            : sort === 'taken_old'
              ? photoDay(a).localeCompare(photoDay(b)) ||
                a.created_at.localeCompare(b.created_at) ||
                a.id - b.id
              : sort === 'az'
                ? a.title.localeCompare(b.title, 'de')
                : sort === 'old'
                  ? a.created_at.localeCompare(b.created_at)
                  : b.created_at.localeCompare(a.created_at),
        ),
    [query.data?.photos, search, tagIds, sort],
  );

  const [shownCount, setShownCount] = useState(60);
  const scrollRoot = useRef<HTMLDivElement>(null),
    more = useRef<HTMLButtonElement>(null);
  useEffect(() => setShownCount(60), [search, tagIds, sort, source?.type, source?.id]);
  useEffect(() => {
    if (!more.current || !scrollRoot.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setShownCount((count) => count + 60);
      },
      { root: scrollRoot.current, rootMargin: '300px' },
    );
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [shownCount, rows.length]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const selecting = pick || bulkMode;
  const visibleIds = new Set(rows.map((row) => row.id));
  const visibleSelection = selected.filter((id) => visibleIds.has(id));
  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          {source
            ? 'Fotos werden verknüpft, nicht kopiert. Das Lösen hier verändert keine anderen Zuordnungen.'
            : 'Ein Foto kann mehreren Einträgen zugeordnet sein. Tags dienen ausschließlich der Suche.'}
        </Text>
        <Group gap={6}>
          {!pick && (
            <Button
              variant="default"
              disabled={busy}
              onClick={() => {
                setBulkMode(!bulkMode);
                setSelected([]);
              }}
            >
              {bulkMode ? 'Auswahl beenden' : 'Mehrere auswählen'}
            </Button>
          )}
          <Button
            variant="default"
            size="compact-sm"
            leftSection={<IconTag size={15} />}
            disabled={busy}
            onClick={() => setManageTags(true)}
          >
            Tags verwalten
          </Button>
          {source && (
            <Button
              variant="default"
              disabled={busy}
              leftSection={<IconLink size={15} />}
              onClick={() => {
                setPick(!pick);
                setBulkMode(false);
                setBulkIds(null);
                setSelected([]);
              }}
            >
              {pick ? 'Zurück zu verknüpften Fotos' : 'Aus Bibliothek hinzufügen'}
            </Button>
          )}
          <Button
            onClick={() => setUploadOpen(true)}
            disabled={busy}
            leftSection={<IconPlus size={15} />}
          >
            Fotos hochladen
          </Button>
        </Group>
      </Group>
      <Paper withBorder p="sm">
        <Group align="end" gap="sm">
          <TextInput
            className="photo-search"
            leftSection={<IconSearch size={17} />}
            leftSectionPointerEvents="none"
            label="Fotos suchen"
            placeholder="Titel, Beschreibung oder Tag"
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              if (bulkMode) setSelected([]);
            }}
          />
          <MultiSelect
            comboboxProps={{ zIndex: 480, withinPortal: true }}
            className="photo-tag-filter"
            leftSection={<IconFilter size={17} />}
            leftSectionPointerEvents="none"
            label="Tags"
            placeholder="Alle Tags"
            searchable
            clearable
            data={(tags.data?.tags || []).map((t: Row) => ({ value: String(t.id), label: t.name }))}
            value={tagIds}
            onChange={(values) => {
              setTagIds(values);
              if (bulkMode) setSelected([]);
            }}
          />
          <Select
            comboboxProps={{ zIndex: 480, withinPortal: true }}
            label="Sortierung"
            leftSection={<IconArrowsSort size={17} />}
            leftSectionPointerEvents="none"
            data={[
              { value: 'new', label: 'Neueste zuerst' },
              { value: 'old', label: 'Älteste zuerst' },
              { value: 'taken_new', label: 'Aufnahmedatum: neueste zuerst' },
              { value: 'taken_old', label: 'Aufnahmedatum: älteste zuerst' },
              { value: 'az', label: 'Titel A–Z' },
            ]}
            value={sort}
            onChange={setSort}
            allowDeselect={false}
          />
        </Group>
      </Paper>
      <ErrorBox value={failure || query.error || tags.error} />
      {bulkMessage && (
        <Text size="sm" c="dimmed">
          {bulkMessage}
        </Text>
      )}
      {bulkMode && (
        <Group className="photo-bulk-bar" justify="space-between" aria-label="Fotoauswahl">
          <Text size="sm" fw={600}>
            {visibleSelection.length} Fotos ausgewählt
          </Text>
          <Group gap={6}>
            <Button
              variant="default"
              size="compact-sm"
              disabled={!rows.length || busy}
              onClick={() => setSelected(rows.slice(0, 500).map((row) => row.id))}
            >
              {rows.length > 500 ? 'Erste 500 Treffer auswählen' : 'Alle Treffer auswählen'}
            </Button>
            <Button
              variant="subtle"
              size="compact-sm"
              disabled={!selected.length || busy}
              onClick={() => setSelected([])}
            >
              Auswahl leeren
            </Button>
            <Button
              size="compact-sm"
              disabled={!visibleSelection.length || busy}
              onClick={() => setBulkIds([...visibleSelection])}
            >
              Auswahl bearbeiten
            </Button>
          </Group>
          <Text size="xs" c="dimmed">
            Bis zu 500 Bilder pro Vorgang. Such- oder Tagfilter ändern leert die Auswahl.
          </Text>
        </Group>
      )}

      {uploadSummary && (
        <Text size="xs" c="dimmed">
          {`${uploadSummary.created_count ?? 0} neu gespeichert · ${uploadSummary.duplicate_count ?? 0} bereits vorhanden · ${uploadSummary.skipped_count ?? 0} übersprungen`}
          {uploadSummary.optimized_count > 0 && ` · ${uploadSummary.optimized_count} komprimiert`}
        </Text>
      )}
      {query.isPending ? (
        <Loader size="sm" />
      ) : (
        <>
          <Text c="dimmed" size="xs">
            {rows.length} Fotos · Unterstützt:{' '}
            {(formats.data?.formats || []).map((format: Row) => format.label).join(', ') ||
              'Formate werden geladen …'}{' '}
            · Originale bleiben unverändert gespeichert.
          </Text>
          {pick && (
            <Group>
              <Text size="sm">{selected.length} ausgewählt</Text>
              <Button
                disabled={!selected.length || busy}
                onClick={() =>
                  void run(async () => {
                    await api('/api/photos/links', 'POST', {
                      source_type: source!.type,
                      source_id: source!.id,
                      photo_ids: selected,
                      action: 'add',
                    });
                    setPick(false);
                    setSelected([]);
                  })
                }
              >
                Auswahl verknüpfen
              </Button>
            </Group>
          )}
          <div className="photo-scroll" ref={scrollRoot}>
            <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }} spacing="sm">
              {rows.slice(0, shownCount).map((p) => (
                <Paper
                  withBorder
                  key={p.id}
                  className={
                    'photo-card' +
                    (selecting && selectedIds.has(p.id) ? ' photo-card-selected' : '')
                  }
                >
                  <UnstyledButton
                    className="photo-card-open"
                    onClick={() =>
                      selecting
                        ? setSelected(
                            selectedIds.has(p.id)
                              ? selected.filter((x) => x !== p.id)
                              : selected.length < 500
                                ? [...selected, p.id]
                                : selected,
                          )
                        : setDetail(p.id)
                    }
                    aria-label={
                      selecting ? 'Foto auswählen: ' + p.title : 'Foto öffnen: ' + p.title
                    }
                    aria-pressed={selecting ? selectedIds.has(p.id) : undefined}
                  >
                    <div className="photo-image-wrap">
                      <img
                        src={projectURL(p.thumbnail_url)}
                        alt={p.title}
                        loading="lazy"
                        decoding="async"
                      />
                      {selecting && (
                        <Checkbox
                          checked={selectedIds.has(p.id)}
                          readOnly
                          tabIndex={-1}
                          aria-hidden
                          className="photo-selection"
                        />
                      )}
                    </div>
                    <Text size="sm" fw={600} lineClamp={1} p="xs">
                      {p.title}
                    </Text>
                  </UnstyledButton>
                  <div className="photo-card-footer">
                    <Text size="xs" c="dimmed">
                      {photoDateLabel(p)} · {p.links.length} Verknüpfungen
                    </Text>
                    <Group gap={3} mt={4}>
                      {p.tags.slice(0, 3).map((t: Row) => (
                        <Badge key={t.id} size="xs" variant="light">
                          {t.name}
                        </Badge>
                      ))}
                      {p.tags.length > 3 && <Text size="xs">+{p.tags.length - 3}</Text>}
                    </Group>
                    {source && !selecting && (
                      <Button
                        variant="subtle"
                        size="compact-xs"
                        leftSection={<IconUnlink size={13} />}
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await api('/api/photos/links', 'POST', {
                              source_type: source.type,
                              source_id: source.id,
                              photo_ids: [p.id],
                              action: 'remove',
                            });
                          })
                        }
                      >
                        Hier lösen
                      </Button>
                    )}
                  </div>
                </Paper>
              ))}
            </SimpleGrid>
            {shownCount < rows.length && (
              <Button
                ref={more}
                variant="subtle"
                fullWidth
                onClick={() => setShownCount((count) => count + 60)}
              >
                Weitere Fotos anzeigen ({rows.length - shownCount})
              </Button>
            )}
            {!rows.length && (
              <Paper withBorder p="xl">
                <Stack align="center" gap="sm">
                  <IconPhoto size={30} />
                  <Text c="dimmed" size="sm">
                    Keine passenden Fotos. Lade Fotos hoch oder passe die Suche an.
                  </Text>
                </Stack>
              </Paper>
            )}
          </div>
        </>
      )}
      {bulkIds && (
        <PhotoBulk
          ids={bulkIds}
          onClose={() => setBulkIds(null)}
          onSaved={async (result) => {
            await changed();
            setBulkMessage(`${result.changed} von ${result.processed} Fotos aktualisiert.`);
            setBulkIds(null);
            setBulkMode(false);
            setSelected([]);
          }}
        />
      )}
      {uploadOpen && (
        <PhotoUpload
          source={source}
          onClose={() => setUploadOpen(false)}
          onUploaded={async (result) => {
            setUploadSummary(result.upload_summary || null);
            await changed();
          }}
        />
      )}
      {detail !== null && <PhotoDetails id={detail} onClose={() => setDetail(null)} />}
      {manageTags && <TagManager onClose={() => setManageTags(false)} />}
      {busy && <Alert>Fotos werden verarbeitet. Bitte den Abschluss abwarten.</Alert>}
    </Stack>
  );
}
function PhotoDetails({ id, onClose }: { id: number; onClose: () => void }) {
  const query = useQuery({
      queryKey: ['photo-detail', projectID, id],
      queryFn: () => api('/api/photos/' + id),
    }),
    tags = useTags(),
    sources = useQuery({
      queryKey: ['photo-sources', projectID],
      queryFn: () => api('/api/photos/sources'),
    });
  const [targets, setTargets] = useState<string[]>([]),
    [ready, setReady] = useState(false);
  const changed = usePhotoChanges(),
    ask = useConfirm(),
    confirming = useConfirmVisible(),
    navigate = useNavigate();
  const { busy, failure, run } = useAsyncAction({ onSuccess: changed });
  const form = useForm({
      initialValues: {
        title: '',
        description: '',
        tags: [] as string[],
        revision: '',
      },
    }),
    p = query.data?.photo;
  useDirtyGuard(form.isDirty());
  useEffect(() => {
    if (p && !ready) {
      const value = {
        title: p.title,
        description: p.description,
        tags: p.tags.map((t: Row) => t.name),
        revision: p.revision,
      };
      form.setValues(value);
      form.setInitialValues(value);
      setReady(true);
    }
  }, [p, ready]);
  async function close() {
    if (!busy && (!form.isDirty() || (await ask('Ungespeicherte Fotodaten verwerfen?')))) onClose();
  }
  return (
    <Modal
      opened
      title="Foto"
      size="min(1200px, 95vw)"
      zIndex={430}
      closeOnClickOutside={false}
      closeOnEscape={!busy && !confirming}
      trapFocus={!confirming}
      closeButtonProps={{ disabled: busy }}
      onClose={() => void close()}
    >
      <ErrorBox value={failure || query.error} />
      {!p || !ready ? (
        <Loader />
      ) : (
        <div className="photo-detail">
          <div className="photo-detail-image">
            <img src={projectURL(p.image_url)} alt={p.title} decoding="async" />
            <Button
              component="a"
              href={projectURL(p.original_url)}
              variant="default"
              leftSection={<IconDownload size={15} />}
              mt="sm"
            >
              Original herunterladen
            </Button>
          </div>
          <Stack gap="sm">
            <TextInput
              label="Titel"
              required
              maxLength={200}
              disabled={busy}
              {...form.getInputProps('title')}
            />
            <TextInput
              label="Aufnahmedatum"
              readOnly
              value={
                p.taken_on ? displayDate(p.taken_on) : 'Kein Aufnahmedatum in den Bildmetadaten'
              }
              description="Automatisch aus den Bildmetadaten; nicht bearbeitbar."
            />
            <Textarea
              label="Beschreibung"
              minRows={2}
              maxLength={5000}
              disabled={busy}
              {...form.getInputProps('description')}
            />
            <TagsInput
              comboboxProps={{ zIndex: 480, withinPortal: true }}
              label="Tags"
              description="Frei vergeben. Tags erstellen keine Objektverknüpfungen."
              data={(tags.data?.tags || []).map((t: Row) => t.name)}
              maxTags={50}
              disabled={busy}
              {...form.getInputProps('tags')}
            />
            <Text fw={600} size="sm">
              Verknüpfte Einträge
            </Text>
            {p.links.map((link: Row) => (
              <Group key={link.link_id} justify="space-between" wrap="nowrap">
                <UnstyledButton
                  disabled={!link.url || busy}
                  onClick={async () => {
                    if (
                      !form.isDirty() ||
                      (await ask('Ungespeicherte Fotodaten verwerfen und zum Eintrag wechseln?'))
                    ) {
                      onClose();
                      window.dispatchEvent(new Event('phb-photos-close'));
                      requestAnimationFrame(() => navigate(link.url));
                    }
                  }}
                >
                  <Text size="sm">{link.label}</Text>
                </UnstyledButton>
                <Tooltip label="Nur diese Verknüpfung lösen">
                  <ActionIcon
                    variant="default"
                    disabled={busy}
                    aria-label={'Verknüpfung lösen: ' + link.label}
                    onClick={() =>
                      void run(async () => {
                        await api('/api/photos/links', 'POST', {
                          source_type: link.type,
                          source_id: link.id,
                          photo_ids: [id],
                          action: 'remove',
                        });
                      })
                    }
                  >
                    <IconUnlink size={15} />
                  </ActionIcon>
                </Tooltip>
              </Group>
            ))}
            {!p.links.length && (
              <Text size="sm" c="dimmed">
                Noch keinem Eintrag zugeordnet.
              </Text>
            )}
            <MultiSelect
              comboboxProps={{ zIndex: 480, withinPortal: true }}
              label="Weitere Einträge auswählen"
              searchable
              clearable
              value={targets}
              onChange={setTargets}
              disabled={busy}
              data={(sources.data?.sources || [])
                .filter(Boolean)
                .map((s: Row) => ({ value: s.type + ':' + s.id, label: s.label }))}
            />
            <Button
              variant="default"
              disabled={!targets.length || busy}
              onClick={() =>
                void run(async () => {
                  await api('/api/photos/links', 'POST', {
                    sources: targets.map((value) => {
                      const [type, key] = value.split(':');
                      return { source_type: type, source_id: Number(key) };
                    }),
                    photo_ids: [id],
                    action: 'add',
                  });
                  setTargets([]);
                })
              }
            >
              Verknüpfungen hinzufügen
            </Button>
          </Stack>
        </div>
      )}
      <Group justify="space-between" mt="md">
        <Tooltip label="Das Original bleibt im Projektspeicher erhalten. Verknüpfte Fotos zuerst lösen.">
          <Button
            variant="subtle"
            color="red"
            disabled={!p || busy || !!p.links.length}
            leftSection={<IconTrash size={15} />}
            onClick={() =>
              void run(async () => {
                if (
                  !(await ask(
                    'Foto aus der Bibliothek entfernen? Das Original bleibt im Projektspeicher erhalten.',
                  ))
                )
                  return;
                await api('/api/photos/' + id, 'DELETE', { revision: p.revision });
                onClose();
              })
            }
          >
            Aus Bibliothek entfernen
          </Button>
        </Tooltip>
        <Group>
          <Button variant="default" disabled={busy} onClick={() => void close()}>
            Schließen
          </Button>
          <Button
            loading={busy}
            disabled={!ready || !form.isDirty() || !form.values.title.trim()}
            onClick={() =>
              void run(async () => {
                const result = await api('/api/photos/' + id, 'PATCH', form.values);
                const value = { ...form.values, revision: result.photo.revision };
                form.setValues(value);
                form.setInitialValues(value);
                form.resetDirty(value);
              })
            }
          >
            Speichern
          </Button>
        </Group>
      </Group>
    </Modal>
  );
}
function TagManager({ onClose }: { onClose: () => void }) {
  const query = useTags(),
    changed = usePhotoChanges(),
    ask = useConfirm(),
    confirming = useConfirmVisible();
  const [name, setName] = useState(''),
    [id, setID] = useState<number | null>(null);
  const { busy, failure, run } = useAsyncAction({ onSuccess: changed });
  const dirtyTag =
    id !== null ? name !== query.data?.tags?.find((tag: Row) => tag.id === id)?.name : !!name;
  useDirtyGuard(dirtyTag);
  return (
    <Modal
      opened
      title="Foto-Tags verwalten"
      trapFocus={!confirming}
      closeButtonProps={{ disabled: busy }}
      zIndex={460}
      closeOnClickOutside={false}
      closeOnEscape={!busy && !confirming}
      onClose={() => {
        if (!busy)
          void (async () => {
            if (!dirtyTag || (await ask('Ungespeicherte Tagänderungen verwerfen?'))) onClose();
          })();
      }}
    >
      <Stack>
        <ErrorBox value={failure || query.error} />
        <Text size="sm" c="dimmed">
          Umbenennen und Löschen betrifft nur die Tags der Fotos. Objektverknüpfungen bleiben
          unverändert.
        </Text>
        <TextInput
          label={id ? 'Tag umbenennen' : 'Neuer Tag'}
          maxLength={60}
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <Group justify="flex-end">
          {id && (
            <Button
              variant="default"
              disabled={busy}
              onClick={() => {
                setID(null);
                setName('');
              }}
            >
              Zurück
            </Button>
          )}
          <Button
            disabled={!name.trim() || busy}
            onClick={() =>
              void run(async () => {
                await api('/api/photo-tags' + (id ? '/' + id : ''), id ? 'PATCH' : 'POST', {
                  name,
                });
                setID(null);
                setName('');
              })
            }
          >
            {id ? 'Speichern' : 'Tag anlegen'}
          </Button>
        </Group>
        <div className="photo-tags-list">
          {(query.data?.tags || []).map((t: Row) => (
            <Group key={t.id} justify="space-between">
              <UnstyledButton
                disabled={busy}
                onClick={() => {
                  setID(t.id);
                  setName(t.name);
                }}
              >
                <Text size="sm">
                  {t.name}{' '}
                  <Text component="span" c="dimmed" size="xs">
                    ({t.count})
                  </Text>
                </Text>
              </UnstyledButton>
              <ActionIcon
                color="red"
                variant="subtle"
                disabled={busy}
                aria-label={'Tag löschen: ' + t.name}
                onClick={() =>
                  void run(async () => {
                    if (
                      await ask(
                        'Tag „' +
                          t.name +
                          '“ von ' +
                          t.count +
                          ' Fotos entfernen? Die Fotos und ihre Objektverknüpfungen bleiben erhalten.',
                      )
                    ) {
                      await api('/api/photo-tags/' + t.id, 'DELETE', { confirm: true });
                      if (id === t.id) {
                        setID(null);
                        setName('');
                      }
                    }
                  })
                }
              >
                <IconTrash size={15} />
              </ActionIcon>
            </Group>
          ))}
        </div>
        <Group justify="flex-end">
          <Button variant="default" disabled={busy} onClick={onClose}>
            Schließen
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
