import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

function localVercelApiPlugin(): Plugin {
  return {
    name: 'fairshare-local-api',
    configureServer(server) {
      const env = loadEnv(server.config.mode, server.config.root, '');
      for (const [k, v] of Object.entries(env)) {
        if (process.env[k] === undefined) {
          process.env[k] = v;
        }
      }

      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url || '').split('?')[0];
        if (pathname !== '/api/rides' && pathname !== '/api/media') {
          return next();
        }
        try {
          const modPath = pathname === '/api/rides' ? '/api/rides.ts' : '/api/media.ts';
          const mod = await server.ssrLoadModule(modPath);
          await mod.default(req, res);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Local API handler error',
            })
          );
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [
    localVercelApiPlugin(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'favicon.png',
        'logo.png',
        'sw-notifications.js',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-maskable.png',
      ],
      workbox: {
        importScripts: ['/sw-notifications.js'],
        navigateFallbackDenylist: [/^\/api\//, /^\/_vercel\//],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\/(planet\/[^/]+\/|fonts\/|sprites\/|natural_earth\/)/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'openfreemap-tiles-v1',
              expiration: {
                maxEntries: 180,
                maxAgeSeconds: 60 * 60 * 24 * 7,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\/(styles\/|planet$)/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'openfreemap-styles-v1',
              expiration: {
                maxEntries: 12,
                maxAgeSeconds: 60 * 60 * 24 * 3,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
      manifest: {
        name: 'FairShare',
        short_name: 'FairShare',
        description:
          'Split Grab, Bolt, inDrive, AirAsia & Maxim rides with verified APU students to campus.',
        theme_color: '#059669',
        background_color: '#f3f6f4',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        categories: ['travel', 'transportation', 'social'],
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
  optimizeDeps: {
    include: ['tesseract.js'],
  },
  build: {
    target: 'esnext',
    rollupOptions: {
      output: {
        manualChunks: {
          maplibre: ['maplibre-gl'],
        },
      },
    },
  },
});
