import react from '@vitejs/plugin-react';
import type { IncomingMessage, ServerResponse } from 'http';
import path from 'path';
import { visualizer } from 'rollup-plugin-visualizer';
import { defineConfig, loadEnv, type ViteDevServer } from 'vite';
import istanbul from 'vite-plugin-istanbul';
import svgr from 'vite-plugin-svgr';
import { totalBundleSize } from 'vite-plugin-total-bundle-size';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { VITE_DEDUPED_DEPENDENCIES, VITE_OPTIMIZED_DEPENDENCIES } from './vite.dependencies';
import compatibilityPolicy from './src/application/compatibility/web-server-compatibility.json';
import publicBuildSettings from './src/config/public-build-settings.json';

const resourcesPath = path.resolve(__dirname, '../resources');
const isTest = process.env.NODE_ENV === 'test' || process.env.COVERAGE === 'true';
const webClientVersion = process.env.APPFLOWY_WEB_VERSION || compatibilityPolicy.reviewed_through_client_version;

// Namespace redirect plugin for dev mode - mirrors deploy/server.ts behavior
function namespaceRedirectPlugin(baseURL = 'http://localhost:8000') {
  return {
    name: 'namespace-redirect',
    apply: 'serve' as const,
    configureServer(server: {
      middlewares: {
        use: (
          fn: (
            req: { url?: string; method?: string },
            res: { statusCode: number; setHeader: (name: string, value: string) => void; end: () => void },
            next: () => void
          ) => void
        ) => void;
      };
    }) {
      const ignoredPrefixes = [
        '/app',
        '/login',
        '/import',
        '/after-payment',
        '/as-template',
        '/accept-invitation',
        '/404',
      ];

      server.middlewares.use(async (req, res, next) => {
        if (!req.url || req.method !== 'GET') {
          return next();
        }

        const url = new URL(req.url, 'http://localhost');
        const pathname = url.pathname;

        // Skip ignored prefixes and root
        if (pathname === '/' || ignoredPrefixes.some((prefix) => pathname.startsWith(prefix))) {
          return next();
        }

        const parts = pathname.split('/').filter(Boolean);

        // Skip if not a single-segment path (namespace only) or if it's a static asset/dev file
        const isStaticAsset = /\.(js|css|html|map|json|png|jpg|jpeg|gif|svg|woff2?|ttf)$/i.test(pathname);
        if (
          parts.length !== 1 ||
          isStaticAsset ||
          pathname.includes('@') ||
          pathname.includes('node_modules') ||
          pathname.startsWith('/src/')
        ) {
          return next();
        }

        try {
          // Fetch publish info for this namespace (same API as deploy/server.ts)
          const apiUrl = `${baseURL}/api/workspace/published/${parts[0]}`;
          const response = await fetch(apiUrl);

          if (!response.ok) {
            return next();
          }

          const data = await response.json();
          const publishInfo = data?.data?.info;

          if (publishInfo?.namespace && publishInfo?.publish_name) {
            const redirectUrl = `/${encodeURIComponent(publishInfo.namespace)}/${encodeURIComponent(
              publishInfo.publish_name
            )}`;
            res.statusCode = 302;
            res.setHeader('Location', redirectUrl);
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.end();
            return;
          }
        } catch {
          // Silently fail and let the request continue
        }

        next();
      });
    },
  };
}

// Runs the /api/link-preview serverless function in dev. Vite does not execute
// the Vercel functions under `api/`, so without this the link-preview unfurler
// only works in production and every pasted URL degrades to its raw text
// locally (no favicon / title / image). The handler uses Node's IncomingMessage
// / ServerResponse, which is exactly what the connect dev-server middleware
// passes, so we can invoke it directly.
function linkPreviewApiPlugin(configuredBaseURL?: string) {
  return {
    name: 'link-preview-api',
    apply: 'serve' as const,
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split('?')[0];
        const youtube = pathname === '/api/youtube-audio';
        const pdf = pathname === '/api/pdf-proxy';

        if (!youtube && !pdf && pathname !== '/api/link-preview') {
          return next();
        }

        const backend = youtube && configuredBaseURL ? new URL(configuredBaseURL) : undefined;
        const localCloud = backend?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(backend.hostname) && ['8000', '8100'].includes(backend.port);
        const baseURL = localCloud ? process.env.APPFLOWY_DEV_API_PROXY_TARGET || LOCAL_GATEWAY_TARGET : configuredBaseURL;

        server
          .ssrLoadModule(youtube ? '/api/youtube-audio.ts' : pdf ? '/api/pdf-proxy.ts' : '/api/link-preview.ts')
          .then((mod) =>
            (mod.default as (req: IncomingMessage, res: ServerResponse, options?: { baseURL?: string }) => Promise<void>)(
              req as IncomingMessage,
              res as ServerResponse,
              youtube ? { baseURL } : undefined
            )
          )
          .catch((error: unknown) => {
            server.config.logger.error(`[local-api] ${error instanceof Error ? error.message : String(error)}`);
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(youtube ? { code: 502, message: 'Failed to load YouTube import handler' } : { error: pdf ? 'Failed to load PDF' : 'Failed to fetch link preview' }));
          });
      });
    },
  };
}

// https://vitejs.dev/config/
const LOCAL_CLOUD_TARGET = 'http://localhost:8000';
const LOCAL_GATEWAY_TARGET = 'http://localhost:8100';
const LOCAL_BILLING_TARGET = 'http://localhost:4242';

async function isLocalGatewayRunning(): Promise<boolean> {
  try {
    const response = await fetch(`${LOCAL_GATEWAY_TARGET}/health`, { signal: AbortSignal.timeout(800) });

    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Same-origin proxies for local development. With `pnpm dev` against a
 * localhost cloud the services are separate processes: AppFlowy Cloud (:8000),
 * the gateway (:8100, the only server for the workspace usage-and-limit
 * endpoints; it proxies the rest to the cloud) and the billing service
 * (:4242). The gateway sends no CORS headers on real responses, so the browser
 * reaches them through these proxies instead; in production nginx serves all
 * of them on one domain and the client never uses the dev server.
 *
 * General API traffic is detected once when the dev server starts. Workspace
 * usage always goes to the gateway: Cloud does not implement that endpoint,
 * and the gateway may start after Vite. APPFLOWY_DEV_API_PROXY_TARGET,
 * APPFLOWY_DEV_WS_PROXY_TARGET and APPFLOWY_DEV_BILLING_PROXY_TARGET override
 * the detection. WebSocket traffic always goes to the cloud unless overridden,
 * because the gateway does not proxy it. The client sends requests here only
 * when APPFLOWY_BASE_URL uses HTTP on a loopback host at port 8000 or 8100,
 * without a path prefix, in dev mode. Other configured backends keep their URL.
 */
async function localDevProxyConfig() {
  const explicitApiTarget = process.env.APPFLOWY_DEV_API_PROXY_TARGET;
  const apiTarget = explicitApiTarget || ((await isLocalGatewayRunning()) ? LOCAL_GATEWAY_TARGET : LOCAL_CLOUD_TARGET);
  const wsTarget = process.env.APPFLOWY_DEV_WS_PROXY_TARGET || explicitApiTarget || LOCAL_CLOUD_TARGET;
  const billingTarget = process.env.APPFLOWY_DEV_BILLING_PROXY_TARGET || LOCAL_BILLING_TARGET;

  // stderr: tooling such as `loadConfigFromFile` scripts may parse the config process's stdout.
  console.warn(`[local-dev] proxying /api -> ${apiTarget}, /ws -> ${wsTarget}, /billing -> ${billingTarget}`);

  return {
    '^/api/workspace/[^/]+/usage-and-limit(?:\\?.*)?$': {
      target: explicitApiTarget || LOCAL_GATEWAY_TARGET,
      changeOrigin: true,
    },
    '/api': { target: apiTarget, changeOrigin: true },
    '/ws': { target: wsTarget, changeOrigin: true, ws: true },
    '/billing': { target: billingTarget, changeOrigin: true },
  };
}

export default defineConfig(async ({ command, mode }) => {
  // Vite evaluates this config before loading .env files into the app environment.
  const env = loadEnv(mode, process.cwd(), ['APPFLOWY_', 'PORT']);
  // Only the listed settings enter the browser. New names win even when intentionally empty.
  const browserConfig = Object.fromEntries(
    Object.entries(publicBuildSettings).map(([key, publicName]) => [key, env[publicName] ?? env[key]])
  );
  const isDev = command === 'serve';
  // Dev server only; `vite build` (production) and config loads in test mode skip the proxies.
  const localDevProxy = command === 'serve' && mode !== 'test' ? await localDevProxyConfig() : {};

  return {
    define: {
      __APPFLOWY_PUBLIC_CONFIG__: JSON.stringify(browserConfig),
      __APPFLOWY_WEB_VERSION__: JSON.stringify(webClientVersion),
    },
    plugins: [
      viteStaticCopy({ targets: ['cmaps', 'standard_fonts', 'wasm'].map((directory) => ({
        src: path.resolve(__dirname, `node_modules/pdfjs-dist/${directory}`), dest: 'pdfjs',
      })) }),
      react(),
      isDev ? namespaceRedirectPlugin(browserConfig.APPFLOWY_BASE_URL || undefined) : undefined,
      isDev ? linkPreviewApiPlugin(browserConfig.APPFLOWY_BASE_URL) : undefined,
      svgr({
        svgrOptions: {
          prettier: false,
          plugins: ['@svgr/plugin-svgo', '@svgr/plugin-jsx'],
          icon: true,
          svgoConfig: {
            multipass: true,
            plugins: [
              {
                name: 'preset-default',
                params: {
                  overrides: {
                    removeViewBox: false,
                  },
                },
              },
              {
                name: 'prefixIds',
                params: {
                  prefix: (node, { path }) => {
                    const fileName = path?.split('/')?.pop()?.split('.')?.[0];
                    return `${fileName}-`;
                  },
                },
              },
            ],
          },
          svgProps: {
            role: 'img',
          },
          replaceAttrValues: {
            '#333': 'currentColor',
            black: 'currentColor',
          },
        },
      }),
      // Local coverage flags must never instrument a distributable build.
      isDev && isTest
        ? istanbul({
            requireEnv: false,
            include: ['src/**/*'],
            exclude: ['**/__tests__/**/*', 'node_modules/**/*'],
          })
        : undefined,
      process.env.ANALYZE_MODE
        ? visualizer({
            // Reports contain the module graph and must stay outside the static web root.
            filename: 'coverage/bundle/stats.html',
            emitFile: false,
          })
        : undefined,
      process.env.ANALYZE_MODE
        ? totalBundleSize({
            fileNameRegex: /\.(js|css)$/,
            calculateGzip: false,
          })
        : undefined,
    ],
    // prevent vite from obscuring rust errors
    clearScreen: false,
    server: {
      host: '0.0.0.0', // Listen on all network interfaces (both IPv4 and IPv6)
      port: parseInt(process.env.PORT ?? env.PORT ?? '3000', 10),
      strictPort: true,
      watch: {
        ignored: ['node_modules'],
      },
      proxy: {
        // Proxy S3/MinIO presigned URL uploads to avoid CORS issues in local dev.
        // Set APPFLOWY_S3_PRESIGNED_URL_ENDPOINT=http://localhost:3000/s3 on the API server.
        '/s3': {
          target: 'http://localhost:9000',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/s3/, ''),
        },
        '/gotrue': {
          target: process.env.APPFLOWY_DEV_GOTRUE_PROXY_TARGET || 'http://localhost:9999',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/gotrue/, ''),
        },
        // Local AppFlowy Cloud, gateway and billing service (see localDevProxyConfig).
        ...localDevProxy,
      },
      cors: false,
      sourcemapIgnoreList: false,
    },
    // Vite's automatic prefix matching would also expose unrelated or newly added settings.
    // Built-in DEV, MODE and BASE_URL remain available.
    envPrefix: [],
    esbuild: {
      keepNames: isDev,
      drop: !isDev ? ['debugger'] : [],
      pure: !isDev ? ['console.log', 'console.debug'] : [],
    },
    build: {
      sourcemap: false,
      minify: 'esbuild',
      target: `esnext`,
      reportCompressedSize: true,
      chunkSizeWarningLimit: 1600,
      rollupOptions: !isDev
        ? {
            output: {
              chunkFileNames: 'static/js/[name]-[hash].js',
              entryFileNames: 'static/js/[name]-[hash].js',
              // Browsers only run a module script, such as the PDF.js worker, when it is
              // served as JavaScript, and common MIME maps (Debian's nginx mime.types and
              // deploy/routes.ts) know `.js` but not `.mjs`. Emitting `.mjs` assets as `.js`
              // keeps them loadable on any server (AppFlowy-IO/AppFlowy#9116).
              assetFileNames: ({ names }) =>
                names.some((name) => name.endsWith('.mjs'))
                  ? 'static/js/[name]-[hash].js'
                  : 'static/[ext]/[name]-[hash].[ext]',
              manualChunks(id) {
                if (
                  // id.includes('/react@') ||
                  // id.includes('/react-dom@') ||
                  id.includes('/react-is@') ||
                  id.includes('/yjs@') ||
                  id.includes('/y-indexeddb@') ||
                  id.includes('/dexie') ||
                  id.includes('/redux') ||
                  id.includes('/react-custom-scrollbars-2') ||
                  id.includes('/dayjs') ||
                  id.includes('/smooth-scroll-into-view-if-needed') ||
                  id.includes('/react-virtualized-auto-sizer') ||
                  id.includes('/react-window') ||
                  id.includes('/@popperjs') ||
                  id.includes('/@mui/material/Dialog') ||
                  id.includes('/quill-delta')
                ) {
                  return 'common';
                }
              },
            },
          }
        : {},
    },
    resolve: {
      dedupe: [...VITE_DEDUPED_DEPENDENCIES],
      alias: [
        { find: '@protobufjs/inquire', replacement: path.resolve(__dirname, 'src/shims/protobufjs-inquire.cjs') },
        { find: /^long$/, replacement: path.resolve(__dirname, 'src/shims/protobufjs-long.cjs') },
        { find: 'src/', replacement: `${__dirname}/src/` },
        { find: '@/', replacement: `${__dirname}/src/` },
      ],
    },

    optimizeDeps: {
      include: [...VITE_OPTIMIZED_DEPENDENCIES],
    },
    css: {
      preprocessorOptions: {
        scss: {
          api: 'modern-compiler',
        },
      },
    },
  };
});
