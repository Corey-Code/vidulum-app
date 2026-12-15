import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { generateLegalPages } from './scripts/generate-legal-pages.mjs';

const repoRoot = __dirname;
const webOutDir = resolve(repoRoot, 'dist-web');

/**
 * Emit / serve static Terms & Privacy HTML (no wallet JS) for Cloudflare Pages.
 * Extension builds use a different Vite config and are unaffected.
 */
function legalPagesPlugin(): Plugin {
  const writePages = (outDir: string) => {
    generateLegalPages({ repoRoot, outDir });
  };

  return {
    name: 'vidulum-legal-pages',
    configureServer(server) {
      // Generate into dist-web so middleware can read files; also keep in memory paths.
      writePages(webOutDir);
      server.middlewares.use((req, res, next) => {
        const raw = (req.url || '').split('?')[0] || '';
        const map: Record<string, string> = {
          '/terms': join(webOutDir, 'terms', 'index.html'),
          '/terms/': join(webOutDir, 'terms', 'index.html'),
          '/terms.html': join(webOutDir, 'terms.html'),
          '/privacy': join(webOutDir, 'privacy', 'index.html'),
          '/privacy/': join(webOutDir, 'privacy', 'index.html'),
          '/privacy.html': join(webOutDir, 'privacy.html'),
        };
        const file = map[raw];
        if (!file) {
          next();
          return;
        }
        try {
          const html = readFileSync(file, 'utf8');
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(html);
        } catch {
          next();
        }
      });
    },
    closeBundle() {
      writePages(webOutDir);
    },
  };
}

/**
 * Web build target (deploy to Cloudflare Pages).
 *
 * This is intentionally separate from the extension builds:
 * - Uses a normal site base path (`/`)
 * - Outputs to `dist-web/`
 * - Aliases `webextension-polyfill` to a browser-safe shim
 */
export default defineConfig({
  // In dev mode, Vite serves `${root}/index.html` at `/`.
  // Our web entry lives under src/web, so set root accordingly.
  root: resolve(__dirname, 'src/web'),
  plugins: [
    react(),
    legalPagesPlugin(),
    // Exclude Node `crypto` polyfill: WalletConnect/Reown session encryption must use
    // the browser WebCrypto path. Polyfilling `crypto` made dex.getbze.com fail
    // crypto.decode on our cosmos_getAccounts replies (Node WalletKit hybrid OK).
    nodePolyfills({ protocolImports: true, exclude: ['crypto'] }),
  ],
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
      // Do NOT alias `crypto` → crypto-browserify here. That shadow breaks
      // @walletconnect/@reown session encryption in the browser (dApps then log
      // crypto.decode / "failed to process an inbound message"). CosmJS and other
      // Node-crypto callers are covered by vite-plugin-node-polyfills below.
      'webextension-polyfill': resolve(__dirname, './src/platform/webextension-polyfill-web.ts'),
    },
    // Multiple optimized WC chunks were observed under .vite/deps; duplicate Core
    // instances break session encryption (wallet encrypts with one copy, dApp
    // cannot decode). Force a single module instance.
    dedupe: [
      '@walletconnect/core',
      '@walletconnect/types',
      '@walletconnect/utils',
      '@walletconnect/sign-client',
      '@reown/walletkit',
    ],
  },
  define: {
    global: 'globalThis',
    'process.env': {},
    // Build-time constant to distinguish web app from extension
    __IS_WEB_BUILD__: JSON.stringify(true),
    __VITE_WALLETCONNECT_PROJECT_ID__: JSON.stringify(
      process.env.VITE_WALLETCONNECT_PROJECT_ID || ''
    ),
  },
  optimizeDeps: {
    esbuildOptions: {
      define: {
        global: 'globalThis',
      },
    },
  },
  publicDir: resolve(__dirname, 'public-web'),
  build: {
    outDir: resolve(__dirname, 'dist-web'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        web: resolve(__dirname, 'src/web/index.html'),
      },
    },
  },
  base: '/',
});
