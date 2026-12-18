import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === 'serve' ? '/' : '/static/react/',
  build: {
    outDir: '../static/react',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Libraries change rarely; separate chunks stay cached across app updates.
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id))
            return 'vendor-react';
          if (
            /node_modules\/(@mantine|@floating-ui|react-number-format|react-remove-scroll|react-transition-group)/.test(
              id,
            )
          )
            return 'vendor-mantine';
          if (id.includes('node_modules/@tanstack/')) return 'vendor-query';
          return undefined;
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:5055',
      '/auth': 'http://127.0.0.1:5055',
      '/static': 'http://127.0.0.1:5055',
      '^/p/': { target: 'http://127.0.0.1:5055', bypass: () => '/index.html' },
      '/projekte': { target: 'http://127.0.0.1:5055', bypass: () => '/index.html' },
      '^/(?:$|\\?|kosten(?:\\?|$)|angebote(?:\\?|$)|belege(?:\\?|$)|finanzierung(?:\\?|$)|energieplanung(?:\\?|$)|stammdaten(?:\\?|$)|projektunterlagen(?:\\?|$)|dokumente(?:\\?|$)|aufgaben(?:\\?|$)|eigenleistungen(?:\\?|$)|stunden(?:\\?|$)|daten(?:\\?|$))':
        {
          target: 'http://127.0.0.1:5055',
          // Only retained workflow documents go to Flask. React navigation stays in Vite.
          bypass(request) {
            return new URL(request.url || '/', 'http://127.0.0.1').searchParams.get('_classic') ===
              '1'
              ? undefined
              : '/index.html';
          },
        },
    },
  },
}));
