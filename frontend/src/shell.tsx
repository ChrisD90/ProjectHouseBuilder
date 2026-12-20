import { GeneralAssistant } from './general-assistant';
import { PhotoProvider, PhotosPage } from './photos';
import {
  ActionIcon,
  Alert,
  AppShell,
  Badge,
  Burger,
  Button,
  Divider,
  Group,
  LoadingOverlay,
  NavLink,
  Progress,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
  useMantineColorScheme,
  useComputedColorScheme,
} from '@mantine/core';
import { useLocalStorage, useMediaQuery } from '@mantine/hooks';
import {
  IconBuildingBank,
  IconArrowsSplit,
  IconHome,
  IconCalendarEvent,
  IconClock,
  IconChartBar,
  IconChevronLeft,
  IconChevronRight,
  IconDatabaseExport,
  IconAddressBook,
  IconChecklist,
  IconFileDescription,
  IconFolderOpen,
  IconHammer,
  IconLayoutDashboard,
  IconSettings,
  IconFiles,
  IconLeaf,
  IconListCheck,
  IconReceipt,
  IconTools,
  IconCamera,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { lazyPage, PageBoundary } from './lazy-page';
import { GuardContext } from './dirty-guard';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useBlocker, useLocation, useNavigate } from 'react-router-dom';
import { BrandLogo } from './brand';
import { api, error, hasWrites, useConfirm } from './core';
import { fundingDocumentOnly, projectID, workspaceURL } from './project-context';
import { useServices } from './services';
import { WorkPage, WorkProvider } from './work';
import { Workshop, GlobalTools } from './companion';
import { WorkshopQuickAccess } from './workshop-quick-access';
import { ProjectTour } from './project-tour';
import { useDisplaySettings } from './presentation';
import { DocumentInbox } from './document-inbox';
import { UnpaidReceipts } from './unpaid-receipts';
import { ExpiringOffers } from './expiring-offers';
// Pages are loaded on first visit, so the start view does not download every feature.
const ReceiptPage = lazyPage(() => import('./receipt-page'), 'ReceiptPage');
const ReceiptDetail = lazyPage(() => import('./receipt-detail'), 'ReceiptDetail');
const OfferDetail = lazyPage(() => import('./offer-detail'), 'OfferDetail');
const OffersPage = lazyPage(() => import('./offer-list'), 'OffersPage');
const Costs = lazyPage(() => import('./cost-overview'), 'Costs');
const Documents = lazyPage(() => import('./document-page'), 'Documents');
const Energy = lazyPage(() => import('./energy-planning'), 'Energy');
const MasterData = lazyPage(() => import('./master-data'), 'MasterData');
const ProjectCalendar = lazyPage(() => import('./project-calendar'), 'ProjectCalendar');
const Overview = lazyPage(() => import('./dashboard'), 'Overview');
const SystemSettings = lazyPage(() => import('./system-settings'), 'SystemSettings');
const DataManagement = lazyPage(() => import('./data-management'), 'DataManagement');
const Financing = lazyPage(() => import('./financing'), 'Financing');
const FinanceScenarios = lazyPage(() => import('./finance-scenarios'), 'FinanceScenarios');
const TimeTracking = lazyPage(() => import('./time-tracking'), 'TimeTracking');
const SelfWorkPage = lazyPage(() => import('./self-work'), 'SelfWorkPage');
const items = [
  ['/uebersicht', 'Übersicht', IconLayoutDashboard],
  ['/projektunterlagen', 'Unterlagen', IconFolderOpen],
  ['/fotos', 'Fotobibliothek', IconCamera],
  ['/', 'Kalender', IconCalendarEvent],
  ['/angebote', 'Angebote', IconFileDescription],
  ['/energieplanung', 'Energetische Planung', IconLeaf],
  ['/eigenleistungen', 'Eigenleistungen', IconHammer],
  ['/aufgaben', 'To-Dos & Notizen', IconChecklist],
  ['/stunden', 'Zeiterfassung', IconClock],
  ['/projektwerkstatt', 'Projektwerkstatt', IconTools],
  ['/kosten', 'Kosten & Budget', IconChartBar],
  ['/belege', 'Rechnungen & Belege', IconReceipt],
  ['/finanzierung', 'Kredite & Eigenkapital', IconBuildingBank],
  ['/szenarien', 'Szenarien', IconArrowsSplit],
  ['/system', 'System', IconSettings],
  ['/stammdaten', 'Stammdaten', IconAddressBook],
  ['/dokumente', 'Dokumente', IconFiles],
  ['/daten', 'Daten & Backups', IconDatabaseExport],
] as const;
const navigationGroups = [
  {
    id: 'project',
    label: 'Projekt',
    paths: ['/uebersicht', '/projektunterlagen', '/fotos', '/', '/angebote', '/energieplanung'],
  },
  {
    id: 'execution',
    label: 'Ausführung',
    paths: ['/eigenleistungen', '/aufgaben', '/stunden', '/projektwerkstatt'],
  },
  {
    id: 'finance',
    label: 'Finanzen',
    paths: ['/kosten', '/belege', '/finanzierung', '/szenarien'],
  },
  { id: 'settings', label: 'Einstellungen', paths: ['/system', '/stammdaten'] },
  { id: 'data', label: 'Datenmanagement', paths: ['/dokumente', '/daten'] },
];
const native = new Set([
  '/szenarien',
  '/fotos',
  '/belege',
  '/angebote',
  '/system',
  '/uebersicht',
  '/projektwerkstatt',
  '/',
  '/projektunterlagen',
  '/aufgaben',
  '/kosten',
  '/stammdaten',
  '/energieplanung',
  '/dokumente',
  '/eigenleistungen',
  '/stunden',
  '/daten',
  '/finanzierung',
]);
function ProjectWorkProvider({ children }: { children: ReactNode }) {
  return (
    <PhotoProvider>
      <WorkProvider>{children}</WorkProvider>
    </PhotoProvider>
  );
}
export function App() {
  const displaySettings = useDisplaySettings();
  const projectInfo = useQuery({
    queryKey: ['current-project', projectID],
    queryFn: () => api('/api/projects/' + projectID),
  });
  const location = useLocation(),
    navigate = useNavigate(),
    ask = useConfirm();
  const [collapsed, setCollapsed] = useState(() => {
      try {
        return localStorage.getItem('phb-sidebar-collapsed') === '1';
      } catch {
        return false;
      }
    }),
    [mobile, setMobile] = useState(false);
  const [closedGroups, setClosedGroups] = useLocalStorage<string[]>({
    key: 'phb-sidebar-groups:' + projectID,
    defaultValue: [],
    getInitialValueInEffect: false,
  });
  const groupClosed = (id: string) => Array.isArray(closedGroups) && closedGroups.includes(id);
  const toggleGroup = (id: string) =>
    setClosedGroups((current) => {
      const valid = Array.isArray(current)
        ? current.filter(
            (value) =>
              typeof value === 'string' && navigationGroups.some((group) => group.id === value),
          )
        : [];
      return valid.includes(id) ? valid.filter((value) => value !== id) : [...valid, id];
    });
  const small = useMediaQuery(
      '(max-width:' + (displaySettings.density === 'comfortable' ? 47.99 : 38.392) + 'em)',
    ),
    mini = collapsed && !small;
  const [frames, setFrames] = useState<
      Record<string, { src: string; route: string; ready: boolean; previousSrc?: string }>
    >({}),
    [display, setDisplay] = useState<string | null>(null),
    [refreshing, setRefreshing] = useState<string | null>(null),
    [failed, setFailed] = useState<string | null>(null);
  const refs = useRef<Record<string, HTMLIFrameElement | null>>({}),
    guards = useRef<Set<() => boolean>>(new Set());
  const { colorScheme } = useMantineColorScheme();
  const logoTheme = useComputedColorScheme('light');
  const navigationPath = /^\/(angebote|belege)\/[1-9]\d*$/.test(location.pathname)
    ? '/' + location.pathname.split('/')[1]
    : location.pathname;
  const route = items.find((i) => i[0] === navigationPath),
    url = location.pathname + location.search + location.hash;
  // Preserve existing deep links into stored legacy work packages/phases.
  const legacyPlan =
    location.pathname === '/' &&
    ['legacy_schedule', 'task_id', 'phase_id', 'schedule_job', 'firmenvorschlaege'].some((key) =>
      new URLSearchParams(location.search).has(key),
    );
  const receiptDetail = Number(location.pathname.match(/^\/belege\/([1-9]\d*)$/)?.[1]) || 0;
  const offerDetail = Number(location.pathname.match(/^\/angebote\/([1-9]\d*)$/)?.[1]) || 0;
  const nativePage =
    (native.has(location.pathname) || !!receiptDetail || !!offerDetail) && !legacyPlan;
  const syncing = useRef<string | null>(null);
  const syncedRoute = useRef<string | null>(null);
  const currentURL = useRef(url);
  currentURL.current = url;
  const currentPath = useRef(location.pathname);
  currentPath.current = location.pathname;
  const go = useCallback((url: string) => navigate(url), [navigate]);
  const services = useServices(go);
  const register = useCallback((guard: () => boolean) => {
    guards.current.add(guard);
    return () => {
      guards.current.delete(guard);
    };
  }, []);
  const frameWindow = () => refs.current[currentPath.current]?.contentWindow as any;
  const busy = () => hasWrites() || services.bridge.busy() || !!frameWindow()?.PHBEmbed?.busy();
  const dirty = () => [...guards.current].some((g) => g()) || !!frameWindow()?.PHBEmbed?.dirty();
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
      syncing.current ===
      nextLocation.pathname.replace(/^\/p\/[1-9]\d*(?=\/)/, '') +
        nextLocation.search +
        nextLocation.hash
        ? false
        : busy() || (!fundingDocumentOnly(currentLocation, nextLocation) && dirty()),
    ),
    asking = useRef(false);
  useEffect(() => {
    if (blocker.state !== 'blocked' || asking.current) return;
    asking.current = true;
    (async () => {
      if (frameWindow()?.PHBEmbed?.prompting()) {
        blocker.reset();
        asking.current = false;
        return;
      }
      // The block was decided a moment ago: a write that has finished since then and left
      // nothing unsaved (an upload dialog closing on its own result) must not be asked about.
      if (!busy() && !dirty()) {
        blocker.proceed();
        asking.current = false;
        return;
      }
      if (busy()) {
        await ask({
          title: 'Vorgang läuft',
          cancel: false,
          message:
            'Bitte warte auf das Ergebnis der laufenden Verarbeitung, bevor du die Ansicht wechselst.',
        });
        blocker.reset();
      } else if (await ask('Ungespeicherte Änderungen verwerfen und die Ansicht wechseln?')) {
        frameWindow()?.PHBEmbed?.discard();
        blocker.proceed();
      } else blocker.reset();
      asking.current = false;
    })();
  }, [blocker.state]);
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (busy() || dirty()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  });
  useEffect(() => {
    try {
      localStorage.setItem('phb-sidebar-collapsed', collapsed ? '1' : '0');
    } catch {}
  }, [collapsed]);
  function refreshFrame(path: string) {
    try {
      const embedded = (refs.current[path]?.contentWindow as any)?.PHBEmbed;
      const promise = embedded?.refresh();
      if (promise) {
        setRefreshing(path);
        Promise.resolve(promise)
          .then(() => (currentPath.current === path ? embedded.activate?.() : undefined))
          .catch(error)
          .finally(() => setRefreshing((current) => (current === path ? null : current)));
      }
    } catch (e) {
      error(e);
    }
  }
  useEffect(() => {
    setMobile(false);
    setFailed(null);
    const routeWasSynced = syncedRoute.current === url;
    syncedRoute.current = null;
    document.title = (route?.[1] || 'Projekt') + ' · ProjectHouseBuilder';
    if (nativePage) {
      setDisplay(null);
      return;
    }
    if (!route) return;
    // A dialog only changed its address. Its iframe and current form are already up to date.
    if (routeWasSynced) {
      if (frames[location.pathname]?.ready) setDisplay(location.pathname);
      return;
    }
    if (frames[location.pathname]?.previousSrc === url) {
      setFrames((previous) => ({
        ...previous,
        [location.pathname]: { src: url, route: url, ready: true },
      }));
      setDisplay(location.pathname);
      return;
    }
    if (
      frames[location.pathname]?.ready &&
      (frames[location.pathname]?.route === url || frames[location.pathname]?.src === url)
    ) {
      const path = location.pathname;
      const navigation =
        frames[path]?.route !== url
          ? (refs.current[path]?.contentWindow as any)?.PHBEmbed?.navigate(url)
          : undefined;
      setFrames((previous) => ({
        ...previous,
        [location.pathname]: { ...previous[location.pathname], route: url },
      }));
      setDisplay(location.pathname);
      Promise.resolve(navigation)
        .then(() => {
          if (currentPath.current === path) refreshFrame(path);
        })
        .catch(error);
      return;
    }
    setFrames((previous) => {
      const old = previous[location.pathname];
      if (old?.route === url) return previous;
      return {
        ...previous,
        [location.pathname]: {
          src: url,
          route: url,
          ready: false,
          previousSrc: old?.ready ? old.src : old?.previousSrc,
        },
      };
    });
    if (frames[location.pathname]?.route === url && frames[location.pathname]?.ready) {
      setDisplay(location.pathname);
      refreshFrame(location.pathname);
    }
  }, [url]);
  useEffect(() => {
    try {
      localStorage.setItem('phb-color-mode-v1', colorScheme);
    } catch {}
    Object.values(refs.current).forEach((f) =>
      (f?.contentWindow as any)?.PHBUI?.setTheme(colorScheme === 'auto' ? 'system' : colorScheme),
    );
  }, [colorScheme]);
  useEffect(() => {
    Object.values(refs.current).forEach((f) => {
      try {
        f?.contentDocument?.dispatchEvent(
          new CustomEvent('phb-ai-status', { detail: services.ai }),
        );
      } catch {}
    });
  }, [services.ai]);
  useEffect(() => {
    services.bridge.ready = (source: Window, path: string) => {
      if (refs.current[path]?.contentWindow !== source) return;
      setFrames((previous) => ({
        ...previous,
        [path]: { ...previous[path], ready: true, previousSrc: undefined },
      }));
      setFailed((current) => (current === path ? null : current));
      if (currentPath.current === path) setDisplay(path);
    };
    services.bridge.theme = () => colorScheme;
    services.bridge.sync = (value: string) => {
      const path = new URL(value, window.location.origin).pathname;
      setFrames((previous) =>
        previous[path] ? { ...previous, [path]: { ...previous[path], route: value } } : previous,
      );
      if (currentPath.current === path) {
        if (currentURL.current === value) return;
        syncedRoute.current = value;
        syncing.current = value;
        Promise.resolve(navigate(value, { replace: true })).finally(() => {
          syncing.current = null;
        });
      }
    };
  }, [services.bridge, colorScheme]);
  const pending =
    !nativePage &&
    !!route &&
    (!frames[location.pathname]?.ready ||
      display !== location.pathname ||
      refreshing === location.pathname);
  return (
    <GuardContext.Provider value={register}>
      <ProjectWorkProvider>
        <AppShell
          header={{ height: { base: 72, sm: 80 } }}
          navbar={{
            width: { base: 254, sm: mini ? 88 : 254 },
            breakpoint: 'sm',
            collapsed: { mobile: !mobile },
          }}
          padding={0}
        >
          <AppShell.Navbar
            id="app-navigation"
            className="app-sidebar"
            data-collapsed={mini}
            p={mini ? 8 : 'md'}
          >
            <Group className="sidebar-top-actions" justify="space-between" gap={8} wrap="nowrap">
              <Tooltip label="Home · Alle Projekte" position="right" disabled={small || !mini}>
                {mini ? (
                  <ActionIcon
                    component="a"
                    href="/"
                    aria-label="Alle Projekte"
                    variant="subtle"
                    size={32}
                    className="sidebar-icon-button"
                  >
                    <IconHome size={20} />
                  </ActionIcon>
                ) : (
                  <Button
                    component="a"
                    href="/"
                    aria-label="Home · Alle Projekte"
                    variant="subtle"
                    size="compact-sm"
                    leftSection={<IconHome size={20} />}
                  >
                    Home
                  </Button>
                )}
              </Tooltip>
              <Tooltip
                disabled={small}
                label={
                  small
                    ? 'Navigation schließen'
                    : mini
                      ? 'Sidebar ausklappen'
                      : 'Sidebar einklappen'
                }
                position="right"
              >
                <ActionIcon
                  aria-label={
                    small
                      ? 'Navigation schließen'
                      : mini
                        ? 'Sidebar ausklappen'
                        : 'Sidebar einklappen'
                  }
                  aria-controls="app-navigation"
                  aria-expanded={small ? mobile : !mini}
                  variant="subtle"
                  size={32}
                  className="sidebar-icon-button"
                  onClick={() => (small ? setMobile(false) : setCollapsed(!collapsed))}
                >
                  {mini ? <IconChevronRight size={20} /> : <IconChevronLeft size={20} />}
                </ActionIcon>
              </Tooltip>
            </Group>
            <Divider color="var(--brand-line)" my="sm" />
            <Stack gap="xs" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
              {navigationGroups.map((group, index) => (
                <section key={group.id} aria-label={group.label}>
                  {mini ? (
                    index > 0 && <Divider color="var(--brand-line)" mb="sm" />
                  ) : (
                    <UnstyledButton
                      className="sidebar-group-toggle"
                      aria-expanded={!groupClosed(group.id)}
                      aria-controls={'sidebar-group-' + group.id}
                      data-active={
                        (groupClosed(group.id) && group.paths.includes(navigationPath)) || undefined
                      }
                      onClick={() => toggleGroup(group.id)}
                    >
                      <IconChevronRight
                        size={14}
                        className="sidebar-group-chevron"
                        data-open={!groupClosed(group.id)}
                        aria-hidden="true"
                      />
                      <Text component="span" className="sidebar-group-label" size="xs" fw={700}>
                        {group.label}
                      </Text>
                    </UnstyledButton>
                  )}
                  <div id={'sidebar-group-' + group.id} hidden={!mini && groupClosed(group.id)}>
                    {items
                      .filter(([path]) => group.paths.includes(path))
                      .map(([path, label, Icon]) => (
                        <Tooltip key={path} label={label} disabled={!mini} position="right">
                          <NavLink
                            component="a"
                            href={workspaceURL(path)}
                            onClick={(e) => {
                              if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                                e.preventDefault();
                                navigate(path);
                              }
                            }}
                            label={mini ? undefined : label}
                            leftSection={<Icon size={20} />}
                            active={navigationPath === path}
                            aria-label={label}
                            styles={{
                              root: {
                                justifyContent: mini ? 'center' : undefined,
                                padding: mini ? '8px' : '6px 12px',
                              },
                              section: { marginRight: mini ? 0 : undefined },
                            }}
                          />
                        </Tooltip>
                      ))}
                  </div>
                </section>
              ))}
            </Stack>
          </AppShell.Navbar>
          <AppShell.Header px={{ base: 15, sm: 26 }}>
            <Group h="100%" justify="space-between" wrap="nowrap">
              <Group gap="sm" wrap="nowrap" className="app-header-left">
                <Burger
                  aria-label={mobile ? 'Navigation schließen' : 'Navigation öffnen'}
                  opened={mobile}
                  onClick={() => setMobile(!mobile)}
                  hiddenFrom="sm"
                  size="sm"
                />
                <div className="header-project-identity">
                  <div className="app-header-brand">
                    <BrandLogo />
                  </div>
                  <div className="header-project-info">
                    <Text
                      className="header-project-title"
                      fw={700}
                      truncate="end"
                      title={projectInfo.data?.project?.title}
                    >
                      {projectInfo.data?.project?.title ||
                        (projectInfo.isError
                          ? 'Projekt nicht verfügbar'
                          : 'Projekt wird geladen …')}
                    </Text>
                    {projectInfo.data?.project?.archived && (
                      <Badge variant="light" color="gray" size="xs">
                        Archiviert
                      </Badge>
                    )}
                  </div>
                </div>
              </Group>
              <Group gap="xs" wrap="nowrap" className="app-header-actions">
                <GlobalTools />
                <WorkshopQuickAccess />
                <DocumentInbox bridge={services.bridge} />
                <UnpaidReceipts />
                <ExpiringOffers />
                <Tooltip label="Verarbeitung & Prüfung">
                  <Button
                    size="xs"
                    variant="default"
                    aria-label="Warteschlange"
                    leftSection={<IconListCheck size={16} />}
                    onClick={services.openQueue}
                  >
                    {services.queueLabel || (
                      <Text size="xs" visibleFrom="md">
                        Warteschlange
                      </Text>
                    )}
                  </Button>
                </Tooltip>
                <Tooltip
                  label={
                    'ChatGPT · ' +
                    (services.ai.sharing
                      ? 'Verbunden'
                      : services.ai.connected
                        ? 'Freigabe fehlt'
                        : 'Nicht verbunden') +
                    (services.ai.sharing
                      ? ' · ' + (services.modelLabel || 'Modell wird geladen')
                      : '')
                  }
                >
                  <Button
                    aria-label="ChatGPT-Verbindung"
                    size="xs"
                    variant={services.ai.sharing ? 'light' : 'default'}
                    className="chatgpt-connection-button"
                    data-icon-only={!services.ai.sharing && !services.ai.connected}
                    leftSection={
                      <img
                        src={
                          '/static/branding/logo-' +
                          (services.ai.sharing ? 'active' : 'inactive') +
                          '-' +
                          logoTheme +
                          '.svg'
                        }
                        alt=""
                        width={22}
                        height={22}
                        style={{ objectFit: 'contain' }}
                      />
                    }
                    onClick={services.openAI}
                  >
                    {(services.ai.sharing || services.ai.connected) && (
                      <span className="chatgpt-connection-caption">
                        <span>{services.ai.sharing ? 'Verbunden' : 'Freigabe fehlt'}</span>
                        {services.ai.sharing && (
                          <span className="chatgpt-model-caption">
                            {services.modelLabel || 'Modell wird geladen …'}
                          </span>
                        )}
                      </span>
                    )}
                  </Button>
                </Tooltip>
              </Group>
            </Group>
          </AppShell.Header>
          <AppShell.Main className="app-main">
            {projectInfo.error && (
              <Alert color="red" m="lg" title="Projekt nicht verfügbar">
                <Text size="sm">
                  Das Projekt wurde nicht gefunden oder konnte nicht geladen werden.
                </Text>
                <Button component="a" href="/" mt="sm" variant="light">
                  Zur Projektübersicht
                </Button>
              </Alert>
            )}
            <div
              style={{
                display: nativePage ? 'block' : 'none',
              }}
            >
              <PageBoundary resetKey={location.pathname}>
                {location.pathname === '/szenarien' ? (
                  <FinanceScenarios />
                ) : location.pathname === '/fotos' ? (
                  <PhotosPage />
                ) : location.pathname === '/uebersicht' ? (
                  <Overview />
                ) : location.pathname === '/projektwerkstatt' ? (
                  <Workshop />
                ) : location.pathname === '/' && !legacyPlan ? (
                  <ProjectCalendar />
                ) : location.pathname === '/aufgaben' ? (
                  <WorkPage />
                ) : location.pathname === '/eigenleistungen' ? (
                  <SelfWorkPage />
                ) : location.pathname === '/stunden' ? (
                  <TimeTracking />
                ) : location.pathname === '/system' ? (
                  <SystemSettings
                    onOpenAI={services.openAI}
                    connected={!!services.ai.connected}
                    sharing={!!services.ai.sharing}
                  />
                ) : location.pathname === '/stammdaten' ? (
                  <MasterData />
                ) : location.pathname === '/kosten' ? (
                  <Costs />
                ) : location.pathname === '/energieplanung' ? (
                  <Energy />
                ) : location.pathname === '/projektunterlagen' ? (
                  <Documents key="project-documents" projectOnly />
                ) : location.pathname === '/belege' ? (
                  <ReceiptPage bridge={services.bridge} />
                ) : receiptDetail ? (
                  <ReceiptDetail key={receiptDetail} id={receiptDetail} />
                ) : location.pathname === '/angebote' ? (
                  <OffersPage bridge={services.bridge} />
                ) : offerDetail ? (
                  <OfferDetail key={offerDetail} id={offerDetail} />
                ) : location.pathname === '/dokumente' ? (
                  <Documents key="document-library" />
                ) : location.pathname === '/daten' ? (
                  <DataManagement />
                ) : location.pathname === '/finanzierung' ? (
                  <Financing />
                ) : null}
              </PageBoundary>
            </div>
            {!nativePage && !route && (
              <div className="page">
                <Text>Diese Ansicht wurde nicht gefunden.</Text>
                <Button mt="md" onClick={() => navigate('/')}>
                  Zum Projektkalender
                </Button>
              </div>
            )}
            {failed === location.pathname && (
              <Alert color="red" m="lg" title="Ansicht konnte nicht geladen werden">
                <Text size="sm">
                  Die Verbindung oder ein benötigter Bestandteil der Ansicht war nicht verfügbar. Du
                  kannst erneut laden oder über die Sidebar einen anderen Bereich öffnen.
                </Text>
                <Button
                  mt="sm"
                  variant="light"
                  color="red"
                  onClick={() => {
                    setFailed(null);
                    const target = new URL(url, window.location.origin);
                    target.searchParams.set('_react_retry', String(Date.now()));
                    setFrames((previous) => ({
                      ...previous,
                      [location.pathname]: {
                        ...previous[location.pathname],
                        src: target.pathname + target.search + target.hash,
                        ready: false,
                      },
                    }));
                  }}
                >
                  Erneut laden
                </Button>
              </Alert>
            )}
            <div
              className="frame-zone"
              inert={pending}
              style={{
                display: nativePage ? 'none' : undefined,
              }}
            >
              {pending && failed !== location.pathname && (
                <Progress className="frame-progress" value={100} animated size={3} />
              )}
              {Object.entries(frames).map(([path, frame]) => (
                <div key={path} className="frame-slot" hidden={display !== path}>
                  {[
                    ...(frame.previousSrc && !frame.ready && frame.previousSrc !== frame.src
                      ? [frame.previousSrc]
                      : []),
                    frame.src,
                  ].map((src) => (
                    <iframe
                      key={src}
                      ref={
                        src === frame.src
                          ? (node) => {
                              refs.current[path] = node;
                            }
                          : undefined
                      }
                      hidden={src === frame.src && !frame.ready}
                      className="workflow-frame"
                      title={items.find((i) => i[0] === path)?.[1] || path}
                      src={classicURL(src)}
                      onLoad={(event) => {
                        const node = event.currentTarget;
                        if (refs.current[path] !== node) return;
                        try {
                          if (node.contentWindow?.location.href === 'about:blank') return;
                          if (!(node.contentWindow as any)?.PHBEmbed) setFailed(path);
                        } catch {
                          setFailed(path);
                        }
                      }}
                    />
                  ))}
                </div>
              ))}
              {pending && !display && failed !== location.pathname && (
                <LoadingOverlay visible overlayProps={{ blur: 0, backgroundOpacity: 0.8 }} />
              )}
            </div>
          </AppShell.Main>
          {projectInfo.data?.project && !projectInfo.data.project.archived && (
            <ProjectTour title={projectInfo.data.project.title} />
          )}
          <GeneralAssistant
            connected={!!services.ai.sharing}
            model={services.currentModel}
            modelLabel={services.modelLabel}
            theme={logoTheme}
          />
          {services.overlays}
        </AppShell>
      </ProjectWorkProvider>
    </GuardContext.Provider>
  );
}
function classicURL(value: string) {
  const url = new URL(value, location.origin);
  url.searchParams.set('_classic', '1');
  url.searchParams.set('_embedded', '1');
  url.searchParams.set('project_id', String(projectID));
  return url.pathname + url.search + url.hash;
}
