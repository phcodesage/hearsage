import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { slots } from './src/landing/art.ts';

/** Serves the same headers locally that Cloudflare Pages reads from public/_headers. */
const headers = Object.fromEntries(
  readFileSync('public/_headers', 'utf8')
    .split(/\n(?=\/)/)
    .filter((b) => b.trim().startsWith('/*'))
    .flatMap((b) => b.split('\n').slice(1))
    .filter((l) => l.includes(':'))
    .map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]),
);
const { 'Content-Security-Policy': _csp, ...devHeaders } = headers;

// The library asks for ONNX Runtime's GPU build, whose engine file is over the 25 MiB that
// Cloudflare Pages allows. The plain build is 14 MB and does everything used here.
const ort = fileURLToPath(new URL('./node_modules/onnxruntime-web/dist/ort.wasm.min.mjs', import.meta.url));

// Share pictures need a full address. Cloudflare Pages provides its own during a build.
const site = (process.env.SITE_URL ?? process.env.CF_PAGES_URL ?? 'https://hearsage.pages.dev').replace(/\/$/, '');

// The Fast pass stays out of every build that doesn't ask for it, so the live site can't show it early.
// The fast-pass branch asks, which gives it a test copy of its own on Cloudflare Pages.
const fast = (process.env.VITE_FAST_PASS ??= process.env.CF_PAGES_BRANCH === 'fast-pass' ? 'on' : 'off') === 'on';
const cut = (html: string, name: string) => html.replace(new RegExp(`<!--${name}-->[\\s\\S]*?<!--/${name}-->\\n?`, 'g'), '');
const only = (html: string) => cut(html, fast ? 'free-only' : 'fast').replace(/<!--\/?(fast|free-only)-->/g, '');

export default defineConfig({
  plugins: [
    react(),
    { name: 'art', transformIndexHtml: { order: 'pre', handler: (html) => only(html).replace(/<!--(\w+)-->/g, (all, key) => slots[key] ?? all).replaceAll('%SITE%', site) } },
  ],
  resolve: { alias: [{ find: /^onnxruntime-web\/webgpu$/, replacement: ort }] },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@huggingface/transformers', 'onnxruntime-web'] },
  build: { rolldownOptions: { input: ['index.html', ...(fast ? ['fast-pass.html'] : [])] }, target: 'es2022', assetsInlineLimit: 2048, chunkSizeWarningLimit: 1500 },
  server: { headers: devHeaders },
  preview: { headers },
});
