import { useDisplaySettings } from './presentation';
import { installDisplay } from './runtime/display';
import { installPdfPreview } from './runtime/pdf-preview';
import { installDataChanges } from './runtime/recovery-store';
import { installRequests } from './runtime/request';
import { MantineProvider } from '@mantine/core';
import { cssVariablesResolver, theme } from './theme';
import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import { Notifications } from '@mantine/notifications';
import '@mantine/notifications/styles.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import '../../static/components.css';
import '../../static/palette.css';
import { DataSync } from './data-sync';
import { DialogProvider } from './core';
import { workspaceBase } from './project-context';
import { ProjectDashboard } from './projects';
import { App } from './shell';
import './page-styles';
import './style.css';
import '../../static/page-headers.css';
import '../../static/ui-density.css';
installRequests();
installDataChanges();
installDisplay();
installPdfPreview();
const client = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 20000, refetchOnWindowFocus: false, retry: 1 },
    mutations: { retry: false },
  },
});
function ApplicationProviders() {
  const settings = useDisplaySettings();
  const factor = settings.density === 'comfortable' ? 1 : 0.8;
  const sizedTheme = {
    ...theme,
    breakpoints: {
      xs: 36 * factor + 'em',
      sm: 48 * factor + 'em',
      md: 62 * factor + 'em',
      lg: 75 * factor + 'em',
      xl: 88 * factor + 'em',
    },
  };
  return (
    <MantineProvider
      theme={sizedTheme}
      defaultColorScheme="auto"
      cssVariablesResolver={cssVariablesResolver}
    >
      <Notifications position="bottom-right" />
      <QueryClientProvider client={client}>
        <DataSync />
        <DialogProvider>
          <RouterProvider
            router={createBrowserRouter(
              [
                {
                  path: '*',
                  element:
                    !workspaceBase && ['/', '/projekte'].includes(window.location.pathname) ? (
                      <ProjectDashboard />
                    ) : (
                      <App />
                    ),
                },
              ],
              { basename: workspaceBase || '/' },
            )}
          />
        </DialogProvider>
      </QueryClientProvider>
    </MantineProvider>
  );
}
createRoot(document.getElementById('root')!).render(<ApplicationProviders />);
