import {
  Accordion,
  Alert,
  Anchor,
  Button,
  Checkbox,
  Code,
  FileInput,
  Group,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, Editor, useConfirm, type Row } from './core';
import { PageHeader } from './page-layout';
import { ActionBar, MultilineText } from './ui';
import { useAsyncAction } from './use-async-action';
import { projectID } from './project-context';

const RESET_PHRASE = 'ALLE DATEN LÖSCHEN';
const RESTORE_PHRASE = 'BACKUP WIEDERHERSTELLEN';

type Notice = { message: string; error?: boolean } | null;

/** Project backup, export, restore and reset. Every action applies to the open project only. */
export function DataManagement() {
  const status = useQuery({
    queryKey: ['backup-status', projectID],
    queryFn: () => api('/api/backup/status'),
  });
  const config = status.data;
  const [notice, setNotice] = useState<Notice>(null);
  const [configure, setConfigure] = useState<{ thenBackup: boolean } | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreResult, setRestoreResult] = useState<{ text: string; done: boolean } | null>(null);
  const backup = useAsyncAction({
    onError: (e) => setNotice({ message: message(e), error: true }),
  });

  async function createBackup() {
    const current = (await status.refetch()).data;
    if (!current?.configured) return setConfigure({ thenBackup: true });
    await backup.run(async () => {
      try {
        const result = await api('/api/backup/create', 'POST', {});
        setNotice({ message: 'Projektbackup erstellt und geprüft:\n' + result.filename });
      } catch (e) {
        if (/nicht eingerichtet|nicht konfiguriert/.test(message(e)))
          setConfigure({ thenBackup: true });
        throw e;
      } finally {
        void status.refetch();
      }
    });
  }

  return (
    <div className="page">
      <PageHeader
        title="Backup, Export & Datenverwaltung"
        description="Vollständige Sicherungen, einzelne Datenexporte, Wiederherstellung und Zurücksetzen – zentral an einem Ort."
      />
      <Stack gap="md" maw={980}>
        <Alert color="blue">
          Sicherungen, Wiederherstellung und Reset gelten ausschließlich für das geöffnete Projekt.
          Andere Projekte bleiben erhalten.
        </Alert>
        {notice && (
          <Alert color={notice.error ? 'red' : 'teal'} role="status" aria-label="Hinweis">
            <MultilineText size="sm">{notice.message}</MultilineText>
          </Alert>
        )}
        <Paper withBorder p="md">
          <Stack gap="sm">
            <Title order={3}>Projektbackup</Title>
            <Text size="sm">
              Alle Einträge aus Bauzeitenplan, Kosten, Angeboten, Rechnungen, Finanzierung und die
              hochgeladenen Dateien dieses Projekts gemeinsam sichern. Andere Projekte und
              Zugangsdaten werden nicht mitgesichert.
            </Text>
            <MultilineText size="sm" role="status" aria-label="Backupstatus">
              {statusText(status.data, status.error)}
            </MultilineText>
            <Group>
              <Button loading={backup.busy} onClick={() => void createBackup()}>
                Jetzt Projektbackup erstellen
              </Button>
              <Button variant="default" onClick={() => setConfigure({ thenBackup: false })}>
                Zielordner ändern
              </Button>
            </Group>
            <Text size="xs" c="dimmed">
              {config?.backend === 'postgres'
                ? 'Synology: Die App verwaltet Unterordner im eingebundenen NAS-Speicher. Für eine andere Freigabe PHB_BACKUP_DIR im Docker-Volume ändern. Terminal-Backups bleiben verfügbar.'
                : 'Wähle einen auf diesem Rechner vorhandenen Sicherungsordner. Bestehende automatische Sicherungen bleiben eingerichtet.'}
            </Text>
          </Stack>
        </Paper>
        <Paper withBorder p="md">
          <Stack gap="sm" align="flex-start">
            <Title order={3}>Dokumenteneingang</Title>
            <Text size="sm">
              Einen Ordner für dieses Projekt regelmäßig auf neue Rechnungen, Angebote und andere
              Unterlagen prüfen. Die Zuordnung und Verarbeitung startest du über den Eingangsbutton
              im Header.
            </Text>
            <Button
              variant="default"
              onClick={() => window.dispatchEvent(new Event('phb-inbox-settings'))}
            >
              Eingangsordner einstellen
            </Button>
          </Stack>
        </Paper>
        <Exports />
        <Paper withBorder p="md">
          <Stack gap="sm" align="flex-start">
            <Title order={3}>Wiederherstellen</Title>
            <Text size="sm">
              Wähle ein geprüftes Backup aus dem eingerichteten Speicher oder lade ein Backup-ZIP
              hoch. Es werden nur Sicherungen dieses Projekts angeboten. Die App prüft zunächst die
              Projektzugehörigkeit und Integrität, bevor du die Wiederherstellung ausdrücklich
              bestätigst.
            </Text>
            <Button
              variant="default"
              onClick={() => {
                void status.refetch();
                setRestoreOpen(true);
              }}
            >
              Backup wiederherstellen …
            </Button>
            <Text size="xs" c="dimmed">
              Administrative Systemsicherungen aller Projekte bleiben separat über das Terminal
              verfügbar und werden hier nicht eingespielt: auf dem Mac{' '}
              <Code>python3 backup_manager.py restore "DATEI.zip" --yes</Code>; auf der Synology
              weiterhin <Code>pg_restore</Code> und die Dokumentwiederherstellung wie in{' '}
              <Code>synology/README.md</Code>. Bei produktiven Daten vorab eine externe Kopie
              prüfen.
            </Text>
            {restoreResult && (
              <Text size="sm" role="status">
                {restoreResult.text}
                {restoreResult.done && (
                  <Anchor href={'/p/' + projectID + '/'} ml={4}>
                    Projekt öffnen →
                  </Anchor>
                )}
              </Text>
            )}
          </Stack>
        </Paper>
        <OcrDiagnosis />
        <ResetProject onNotice={setNotice} onDone={() => void status.refetch()} />
      </Stack>
      {configure && (
        <BackupTarget
          config={config}
          onClose={() => setConfigure(null)}
          onSaved={async () => {
            const thenBackup = configure.thenBackup;
            setConfigure(null);
            await status.refetch();
            setNotice({ message: 'Backupziel gespeichert.' });
            if (thenBackup) await createBackup();
          }}
        />
      )}
      <RestoreBackup
        opened={restoreOpen}
        backups={config?.backups || []}
        onClose={() => setRestoreOpen(false)}
        onFinished={(result) => {
          setRestoreResult(result);
          if (result.done)
            setNotice({
              message:
                'Dieses Projekt wurde wiederhergestellt. Andere Projekte wurden nicht verändert. Bitte die Projektansicht neu laden.',
            });
          else setNotice({ message: result.text, error: true });
          void status.refetch();
        }}
      />
    </div>
  );
}

function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

function statusText(config: Row | undefined, error: unknown) {
  if (error) return 'Backupstatus nicht verfügbar: ' + message(error);
  if (!config) return 'Backup-Konfiguration wird geladen …';
  if (!config.configured)
    return 'Noch kein Backupziel eingerichtet: ' + (config.error || 'Bitte Zielordner festlegen.');
  return [
    'Projekt: ' + (config.project_title || '#' + config.project_id),
    'Sicherungsordner: ' + config.folder,
    'Vorhandene Backups: ' + config.count,
    'Letztes: ' + (config.latest || 'noch keines'),
  ].join('\n');
}

const EXPORTS: [string, string, string][] = [
  ['/api/export.csv', 'Bauzeitenplan', 'Arbeitspakete und Termine · CSV'],
  ['/api/budget.csv', 'Kostenplan', 'Planpositionen und Prognosen · CSV'],
  ['/api/costs.csv', 'Kosten & Aufträge', 'Weitere Kostenpositionen · CSV'],
  ['/api/backup.json', 'Projektstruktur', 'Strukturierte Daten ohne Dateien · JSON'],
  [
    '/api/project-archive.zip',
    'Projektarchiv herunterladen',
    'Vollständiges Projektbackup mit allen zugehörigen Daten und Dateien',
  ],
];

function Exports() {
  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={3}>Daten exportieren</Title>
        <Text size="sm">
          Für Tabellenkalkulation oder den Austausch mit anderen Anwendungen.{' '}
          <strong>CSV und JSON enthalten keine Originaldateien.</strong> Für eine vollständige
          Sicherung einschließlich Dokumenten das geprüfte Backup oben verwenden.
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
          {EXPORTS.map(([href, title, detail]) => (
            // Plain downloads carry no project header, so the project travels as a parameter.
            <Paper
              key={href}
              withBorder
              p="sm"
              component="a"
              href={href + '?project_id=' + projectID}
              download
              c="inherit"
            >
              <Text fw={600} size="sm">
                {title}
              </Text>
              <Text size="xs" c="dimmed">
                {detail}
              </Text>
            </Paper>
          ))}
        </SimpleGrid>
      </Stack>
    </Paper>
  );
}

function BackupTarget({
  config,
  onClose,
  onSaved,
}: {
  config: Row | undefined;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const nas = config?.backend === 'postgres';
  const ask = useConfirm();
  const [folder, setFolder] = useState<string>(config?.configured ? config.relative_folder : '');
  const [keep, setKeep] = useState<number | string>(config?.keep || 30);
  const [info, setInfo] = useState('');
  const [browsing, setBrowsing] = useState<Row | null>(null);
  const [browseError, setBrowseError] = useState('');
  const save = useAsyncAction({ onError: (e) => setInfo(message(e)) });
  const picker = useAsyncAction({ onError: (e) => setInfo(message(e)) });

  async function browse(path: string) {
    try {
      setBrowsing(await api('/api/backup/folders?folder=' + encodeURIComponent(path)));
      setBrowseError('');
    } catch (e) {
      setBrowseError('Ordner können gerade nicht angezeigt werden: ' + message(e));
    }
  }
  useEffect(() => {
    if (nas) void browse(config?.configured ? config.relative_folder : '');
  }, [nas]);

  async function newSubfolder() {
    const name = await ask({
      message: 'Name für einen neuen Unterordner im aktuell geöffneten NAS-Verzeichnis:',
      initial: '',
    });
    if (name === false) return;
    const value = String(name);
    if (
      !value ||
      value === '.' ||
      value === '..' ||
      value.includes('/') ||
      value.includes('\\') ||
      value.startsWith('.')
    )
      return setInfo('Bitte einen gültigen einfachen Ordnernamen eingeben.');
    const target = (browsing?.current ? browsing.current + '/' : '') + value;
    setFolder(target);
    setInfo('Neuer Unterordner „' + target + '“ wird beim Speichern angelegt.');
  }

  return (
    <Editor opened title="Backup-Zielordner festlegen" busy={save.busy} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save.run(async () => {
            await api('/api/backup/configure', 'POST', { folder, keep: Number(keep) });
            await onSaved();
          });
        }}
      >
        <Stack gap="sm">
          <Text size="sm">
            {nas
              ? 'Der Ordner liegt innerhalb des auf der Synology bereitgestellten Backup-Volumes. Unterordner lassen sich auch neu anlegen.'
              : 'Öffne den Systemdialog auf dem Rechner, auf dem die App läuft, um einen lokalen Sicherungsordner auszuwählen.'}
          </Text>
          <TextInput
            label="Ausgewählter Backup-Zielordner"
            value={folder}
            readOnly
            required
            placeholder="Bitte über den Ordnerbrowser auswählen"
          />
          <Group>
            {!nas && (
              <Button
                variant="default"
                loading={picker.busy}
                onClick={() =>
                  void picker.run(async () => {
                    const data = await api('/api/backup/native-folder', 'POST', {});
                    if (data.cancelled) return;
                    setFolder(data.folder);
                    setInfo('Systemordner ausgewählt: ' + data.folder);
                  })
                }
              >
                System-Ordnerauswahl öffnen …
              </Button>
            )}
            {nas && (
              <Button variant="default" onClick={() => void newSubfolder()}>
                + Neuen Unterordner anlegen
              </Button>
            )}
          </Group>
          {nas && (
            <Stack gap={4}>
              <Text size="xs" c="dimmed">
                {browseError ||
                  (browsing
                    ? 'NAS-Speicher: ' + browsing.root + ' / ' + (browsing.current || '')
                    : '')}
              </Text>
              {browsing && (
                <Stack gap={2}>
                  {browsing.current && (
                    <Button
                      variant="subtle"
                      justify="flex-start"
                      onClick={() => {
                        setFolder(browsing.current);
                        setInfo('Ausgewählt: ' + browsing.current);
                      }}
                    >
                      ✓ Diesen Ordner als Backup-Ziel auswählen
                    </Button>
                  )}
                  {browsing.parent !== null && (
                    <Button
                      variant="subtle"
                      justify="flex-start"
                      onClick={() => void browse(browsing.parent)}
                    >
                      ↰ Eine Ebene höher
                    </Button>
                  )}
                  {browsing.directories.map((entry: Row) => (
                    <Button
                      key={entry.path}
                      variant="subtle"
                      justify="flex-start"
                      onClick={() => void browse(entry.path)}
                    >
                      📁 {entry.name}
                    </Button>
                  ))}
                </Stack>
              )}
            </Stack>
          )}
          <NumberInput
            label="Anzahl aufzubewahrender Sicherungen"
            min={2}
            max={1000}
            required
            value={keep}
            onChange={setKeep}
          />
          <Text size="xs" c="dimmed">
            Der Basisordner wird gemeinsam genutzt; jedes Projekt erhält darin einen eigenen
            Sicherungsordner. Bestehende Backups werden beim Wechsel nicht verschoben.
          </Text>
          {info && (
            <Text size="sm" role="status">
              {info}
            </Text>
          )}
          <ActionBar>
            <Button variant="default" onClick={onClose}>
              Abbrechen
            </Button>
            <Button type="submit" loading={save.busy}>
              Ziel speichern
            </Button>
          </ActionBar>
        </Stack>
      </form>
    </Editor>
  );
}

function RestoreBackup({
  opened,
  backups,
  onClose,
  onFinished,
}: {
  opened: boolean;
  backups: Row[];
  onClose: () => void;
  onFinished: (result: { text: string; done: boolean }) => void;
}) {
  const ask = useConfirm();
  const [filename, setFilename] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [verified, setVerified] = useState<string | null>(null);
  const [verifyInfo, setVerifyInfo] = useState('');
  const [phrase, setPhrase] = useState('');
  const [progress, setProgress] = useState('');
  const [restoring, setRestoring] = useState(false);
  const active = useRef(false);
  const verify = useAsyncAction({ onError: (e) => setVerifyInfo(message(e)) });

  function invalidate() {
    setVerified(null);
    setVerifyInfo('Bitte zuerst die Datei prüfen.');
    setPhrase('');
  }
  useEffect(() => {
    if (!opened) return;
    setFilename(null);
    setFile(null);
    setProgress('');
    invalidate();
  }, [opened]);
  useEffect(() => () => void (active.current = false), []);

  async function poll() {
    while (active.current) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (!active.current) return;
      try {
        const state = await api('/api/backup/restore/status');
        setProgress(state.message || 'Wiederherstellung wird geprüft …');
        if (state.state === 'done' || state.state === 'failed') {
          active.current = false;
          setRestoring(false);
          invalidate();
          onFinished(
            state.state === 'done'
              ? {
                  done: true,
                  text:
                    'Wiederhergestellt. Sicherheitsbackup: ' +
                    (state.result?.safety_backup || '') +
                    '. Bitte die Seite neu laden und den Projektstand kontrollieren.',
                }
              : {
                  done: false,
                  text:
                    state.message ||
                    'Wiederherstellung fehlgeschlagen. Bitte Serverprotokoll und Sicherungsstand prüfen.',
                },
          );
        }
      } catch (e) {
        setProgress('Statusabfrage fehlgeschlagen: ' + message(e));
      }
    }
  }

  async function perform() {
    if (!verified || phrase !== RESTORE_PHRASE) return;
    if (
      !(await ask(
        'Jetzt ausschließlich das geöffnete Projekt durch dessen geprüftes Projektbackup ersetzen? Andere Projekte bleiben erhalten. Vorher wird eine Sicherheitssicherung angelegt.',
      ))
    )
      return;
    setRestoring(true);
    setProgress('Wiederherstellung wird gestartet …');
    try {
      await api('/api/backup/restore', 'POST', { ref: verified, confirmation: RESTORE_PHRASE });
      active.current = true;
      void poll();
    } catch (e) {
      setRestoring(false);
      setProgress('Nicht gestartet: ' + message(e));
    }
  }

  return (
    <Editor
      opened={opened}
      title="Projekt aus Backup wiederherstellen"
      busy={restoring}
      onClose={onClose}
      size="lg"
    >
      <Stack gap="sm">
        <Text size="sm">
          <strong>Achtung:</strong> Nur der geöffnete Projektstand wird ersetzt. Andere Projekte
          bleiben unverändert. Die Anwendung legt vor der Wiederherstellung zusätzlich eine
          Sicherheitssicherung an und behält ein Projektbackup zur Rückkehr vor.
        </Text>
        <Select
          label="Vorhandenes Backup"
          placeholder="Aus Backup-Ordner auswählen"
          clearable
          data={backups.map((entry) => entry.filename)}
          value={filename}
          onChange={(value) => {
            setFilename(value);
            setFile(null);
            invalidate();
          }}
        />
        <FileInput
          label="Oder ein externes Projektbackup für dieses Projekt auswählen"
          accept=".zip,application/zip"
          clearable
          value={file}
          onChange={(value) => {
            setFile(value);
            setFilename(null);
            invalidate();
          }}
        />
        <Group>
          <Button
            variant="default"
            loading={verify.busy}
            onClick={() =>
              void verify.run(async () => {
                invalidate();
                setVerifyInfo('Sicherung und Prüfsummen werden kontrolliert …');
                let data: Row;
                if (file) {
                  const form = new FormData();
                  form.set('file', file);
                  data = await api('/api/backup/inspect', 'POST', form);
                } else if (filename) {
                  data = await api('/api/backup/inspect', 'POST', { filename });
                } else throw Error('Bitte ein Backup aus der Liste oder eine ZIP-Datei wählen.');
                setVerified(data.ref);
                setVerifyInfo(
                  'Backup geprüft ✓ · ' +
                    data.files +
                    ' Dateien · Sicherungsdatum: ' +
                    (data.created || 'unbekannt') +
                    '. Gib die Bestätigungsphrase ein.',
                );
              })
            }
          >
            Backup zuerst prüfen
          </Button>
        </Group>
        <Text size="sm" role="status" aria-label="Prüfergebnis">
          {verifyInfo}
        </Text>
        <TextInput
          label={'Zur endgültigen Bestätigung exakt ' + RESTORE_PHRASE + ' eingeben'}
          placeholder={RESTORE_PHRASE}
          autoComplete="off"
          spellCheck={false}
          value={phrase}
          onChange={(e) => setPhrase(e.currentTarget.value)}
        />
        {progress && (
          <Text size="sm" role="status" aria-live="polite">
            {progress}
          </Text>
        )}
        <ActionBar>
          <Button variant="default" onClick={onClose}>
            {restoring ? 'Wiederherstellung läuft …' : 'Schließen'}
          </Button>
          <Button
            color="red"
            disabled={restoring || !verified || phrase !== RESTORE_PHRASE}
            onClick={() => void perform()}
          >
            Geprüftes Backup wiederherstellen
          </Button>
        </ActionBar>
      </Stack>
    </Editor>
  );
}

function OcrDiagnosis() {
  const [result, setResult] = useState<{ text: string; error: boolean; info?: Row } | null>(null);
  const check = useAsyncAction({
    onError: (e) => setResult({ text: 'OCR-Diagnose fehlgeschlagen: ' + message(e), error: true }),
  });
  return (
    <Paper withBorder p="md">
      <Stack gap="sm" align="flex-start">
        <Title order={3}>Lokale OCR-Diagnose</Title>
        <Text size="sm">
          Prüft, ob auf dem Anwendungsserver Tesseract, Poppler und die deutschen und englischen
          Sprachpakete verfügbar sind. Angebote und Belege werden seitenweise gelesen; Bilder und
          gescannte PDF-Seiten nutzen OCR.
        </Text>
        <Button
          variant="default"
          loading={check.busy}
          onClick={() =>
            void check.run(async () => {
              setResult({
                text: 'Prüfe die tatsächlich installierten OCR-Werkzeuge im laufenden App-Prozess …',
                error: false,
              });
              setResult(ocrText(await api('/api/ocr/status')));
            })
          }
        >
          OCR-Verfügbarkeit prüfen
        </Button>
        {result && (
          <Text size="sm" role="status" c={result.error ? 'red' : undefined}>
            {result.text}
          </Text>
        )}
        {result?.error && result.info && (
          <OcrHelp container={result.info.environment === 'container'} />
        )}
      </Stack>
    </Paper>
  );
}

function ocrText(info: Row) {
  const versions = info.versions || {};
  const runtime =
    info.environment === 'container' ? 'Synology-/Docker-App-Container' : 'lokaler App-Server';
  if (info.ready)
    return {
      error: false,
      info,
      text:
        '✓ Lokale OCR einsatzbereit (' +
        runtime +
        '): Tesseract, Poppler und Sprachpakete ' +
        info.languages.join(', ') +
        '. ' +
        [versions.tesseract, versions.pdftoppm].filter(Boolean).join(' · '),
    };
  const reasons = [
    'Tesseract: ' + (info.tools?.tesseract ? 'vorhanden' : 'fehlt'),
    'Poppler: ' + (info.tools?.pdftoppm ? 'vorhanden' : 'fehlt'),
    'Deutsch: ' + (info.languages?.includes('deu') ? 'vorhanden' : 'fehlt'),
    'Englisch: ' + (info.languages?.includes('eng') ? 'vorhanden' : 'fehlt'),
  ];
  return {
    error: true,
    info,
    text:
      'OCR im ' +
      runtime +
      ' nicht verfügbar. ' +
      reasons.join(' · ') +
      '. ' +
      (info.reason || 'Bitte Serverinstallation prüfen.') +
      (info.environment === 'container' && !info.image_marker
        ? ' (Kein OCR-Image-Kennzeichen gefunden.)'
        : ''),
  };
}

function OcrHelp({ container }: { container: boolean }) {
  return (
    <Accordion variant="contained" w="100%">
      <Accordion.Item value="help">
        <Accordion.Control>
          OCR reparieren – Schritte für die laufende Installation
        </Accordion.Control>
        <Accordion.Panel>
          {container ? (
            <Stack gap="xs">
              <Text size="sm">
                Die Pakete stehen bereits im aktuellen Dockerfile. Fehlende Programme bedeuten
                meist, dass die laufende App noch ein älteres Image verwendet. Ein einfacher
                Neustart lädt <strong>keine</strong> neuen Pakete.
              </Text>
              <Text size="sm">
                Synology: Container Manager → Projekt → sicherstellen, dass als App-Build der
                aktuelle Projektordner mit <Code>Dockerfile</Code> und{' '}
                <Code>compose.synology.yaml</Code> verwendet wird. App-Image neu bauen und
                App-Container aus dem neuen Image erstellen, ohne Daten-Volumes zu entfernen.
              </Text>
              <Text size="sm">Alternativ im Projektordner per SSH:</Text>
              <Code block>
                {`docker compose -f compose.synology.yaml build --no-cache app
docker compose -f compose.synology.yaml up -d --no-deps app
docker compose -f compose.synology.yaml exec app sh -c 'command -v tesseract; command -v pdftoppm; tesseract --list-langs'`}
              </Code>
              <Text size="sm">
                Danach die OCR-Diagnose erneut starten. PostgreSQL- und private Daten-Volumes
                ausdrücklich beibehalten.
              </Text>
            </Stack>
          ) : (
            <Stack gap="xs">
              <Text size="sm">
                Die App beenden, den aktuellen Repository-Stand laden und im Projektordner neu
                starten. Der Start richtet fehlende OCR-Pakete passend zum Prozessor ein und prüft
                sie vor dem Serverstart:
              </Text>
              <Code block>sh start_mac_linux.sh</Code>
              <Text size="sm">
                Intel-Macs ab macOS 11 erhalten eine projektlokale Installation ohne Homebrew und
                ohne Administratorrechte. Auf Apple Silicon wird Homebrew verwendet; macOS kann
                dafür Administratorrechte und Command Line Tools anfordern. Bei der ersten
                Einrichtung ist Internet nötig. Danach die OCR-Diagnose erneut prüfen.
              </Text>
              <Text size="sm">
                Nur die OCR-Einrichtung wiederholen: <Code>sh scripts/ensure_ocr.sh</Code>. Bei
                systemweiter OCR muss ein eigener <Code>TESSDATA_PREFIX</Code> die Sprachdaten für
                Deutsch und Englisch enthalten.
              </Text>
            </Stack>
          )}
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}

function ResetProject({
  onNotice,
  onDone,
}: {
  onNotice: (notice: Notice) => void;
  onDone: () => void;
}) {
  const ask = useConfirm();
  const [understood, setUnderstood] = useState(false);
  const [text, setText] = useState('');
  const reset = useAsyncAction({
    onError: (e) => onNotice({ message: 'Keine Daten zurückgesetzt: ' + message(e), error: true }),
  });
  const ready = understood && text === RESET_PHRASE;
  return (
    <Accordion variant="contained">
      <Accordion.Item value="reset">
        <Accordion.Control>
          <Text fw={600}>Erweiterte Aktionen</Text>
          <Text size="xs" c="dimmed">
            Projekt vollständig zurücksetzen – nur bei Bedarf öffnen
          </Text>
        </Accordion.Control>
        <Accordion.Panel>
          <form
            autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              if (!ready) return;
              void reset.run(async () => {
                if (
                  !(await ask(
                    'Wirklich die Daten und Uploads ausschließlich dieses Projekts löschen? Andere Projekte bleiben erhalten. Unmittelbar vorher wird ein geprüftes Projektbackup angelegt.',
                  ))
                )
                  return;
                const result = await api('/api/data/reset', 'POST', { confirmation: text }, false, {
                  'X-PHB-Reset': '1',
                });
                onNotice({
                  message:
                    'Projekt zurückgesetzt. Das verifizierte Backup liegt unter:\n' +
                    result.backup +
                    (result.warning ? '\nAchtung: ' + result.warning : ''),
                });
                setUnderstood(false);
                setText('');
                onDone();
              });
            }}
          >
            <Stack gap="sm">
              <Title order={3}>Projekt vollständig zurücksetzen</Title>
              <Text size="sm">
                Löscht unwiderruflich <strong>alle Projektdaten</strong>: Aufgaben, Angebote,
                Kosten, Rechnungen, Finanzierungen, Firmen, eigene Kategorien und hochgeladene
                Dokumente.
              </Text>
              <Text size="sm">
                Die App legt vorher <strong>verpflichtend ein geprüftes Projektbackup</strong> im
                ausgewählten Ordner an. Ist das nicht möglich, findet kein Reset statt.
                Systemkategorien und das Datenbankschema bleiben erhalten; das Projekt bleibt
                erhalten und ist anschließend leer. Andere Projekte bleiben unverändert.
              </Text>
              <Checkbox
                label="Ich habe verstanden, dass sämtliche Einträge und Dateien ausschließlich aus dem geöffneten Projekt entfernt werden."
                checked={understood}
                onChange={(e) => setUnderstood(e.currentTarget.checked)}
              />
              <TextInput
                label={'Zur Bestätigung exakt ' + RESET_PHRASE + ' eingeben'}
                placeholder={RESET_PHRASE}
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                value={text}
                onChange={(e) => setText(e.currentTarget.value)}
              />
              <Group>
                <Button type="submit" color="red" disabled={!ready} loading={reset.busy}>
                  Projekt endgültig zurücksetzen
                </Button>
              </Group>
              <Text size="xs" c="dimmed">
                Nur bei lokalem SQLite-Betrieb verfügbar. NAS/PostgreSQL und gespeicherte Backups
                werden nicht gelöscht.
              </Text>
            </Stack>
          </form>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}
