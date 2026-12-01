import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';
import { createRequire } from 'node:module';

const pkg = createRequire(import.meta.url)('./package.json') as { version: string };

export default defineConfig({
  // The canvas app lives under /app/; the site root is the marketing landing (../tomi-site).
  // Everything downstream follows this value — emitted asset URLs, the registration of the
  // service worker, and the manifest's start_url/scope below, which must be written out by
  // hand because they are literals in the manifest object rather than defaults.
  base: '/app/',
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // stamped into telemetry so "which version is this bug in" has an answer
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 5173, host: true },
  build: {
    target: 'es2022',
    // maps are uploaded for debugging but not advertised to the browser
    sourcemap: 'hidden',
    // a small woff2 would otherwise be inlined as a data: URL, which `font-src 'self'` blocks
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
    rollupOptions: {
      output: {
        // Everything reached by a dynamic import lands under assets/lazy/ so the service
        // worker can tell it apart from the entry chunk. Without this the precache globs
        // swallow every split chunk and a first visit downloads more than it did before the
        // splitting — the opposite of the point.
        chunkFileNames: 'assets/lazy/[name]-[hash].js',
      },
    },
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      workbox: {
        // fonts are deliberately absent: every face ships as woff2 but only the chosen
        // one is ever requested, so they are cached on demand instead of precached
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
        // the fourteen non-English dictionaries, the settings panel and the debug console are
        // fetched on demand; precaching them would put all of them back on the first visit
        globIgnores: ['**/assets/lazy/**'],
        // AI traffic must never be served from cache. Redundant now that the worker's
        // scope is /app/ and /api/ sits outside it, but a scope is a deployment detail
        // and this rule is the intent.
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /\/api\//,
            handler: 'NetworkOnly',
          },
          {
            // a lazy chunk is served from cache when it is there and refreshed in the
            // background, so a language the user has already picked opens offline
            urlPattern: /\/assets\/lazy\//,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'lazy',
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /\.woff2$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'fonts',
              expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      manifest: {
        name: 'Tomi',
        short_name: 'Tomi',
        description: 'AI companion',
        theme_color: '#211d26',
        background_color: '#110f14',
        display: 'standalone',
        orientation: 'any',
        // Both must name the sub-path. A start_url of '/' would open an installed copy on
        // the landing page instead of the app, and a scope of '/' would claim the whole
        // origin — every marketing URL would open inside the installed window.
        //
        // There is no `id`, so the identity of an installed copy is its start_url: a browser
        // that already has Tomi installed from '/' will treat this as a different app rather
        // than an update. Nothing can be done about that from here, and adding `id: '/'` now
        // would only pin the identity to a URL that no longer serves the app.
        start_url: '/app/',
        scope: '/app/',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
});
