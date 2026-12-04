import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild-wasm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');
const ASSETS_OUT = path.join(DIST_DIR, 'assets');

function shortHash(buf) {
  return createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

function fmtKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} kB`;
}

async function main() {
  const t0 = Date.now();
  rmSync(DIST_DIR, { recursive: true, force: true });
  mkdirSync(ASSETS_OUT, { recursive: true });

  // 1. Tek sıkıştırılmış & tree-shaken JS bundle (Three.js + tüm oyun modülleri)
  const jsResult = await esbuild.build({
    entryPoints: [path.join(PROJECT_ROOT, 'src', 'main.ts')],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    sourcemap: false,
    write: false,
    legalComments: 'none',
    logLevel: 'warning',
  });

  const jsBuf = Buffer.from(jsResult.outputFiles[0].contents);
  const jsName = `app-${shortHash(jsBuf)}.js`;
  writeFileSync(path.join(ASSETS_OUT, jsName), jsBuf);

  // 2. Tek sıkıştırılmış CSS bundle
  const cssResult = await esbuild.build({
    entryPoints: [path.join(PROJECT_ROOT, 'src', 'style.css')],
    bundle: true,
    minify: true,
    sourcemap: false,
    write: false,
    legalComments: 'none',
    logLevel: 'warning',
  });

  const cssBuf = Buffer.from(cssResult.outputFiles[0].contents);
  const cssName = `app-${shortHash(cssBuf)}.css`;
  writeFileSync(path.join(ASSETS_OUT, cssName), cssBuf);

  // 3. Prodüksiyon dist/index.html -> tek hash'li JS + CSS bundle'ına işaret eder
  const htmlRaw = readFileSync(path.join(PROJECT_ROOT, 'index.html'), 'utf-8');
  const prodHtml = htmlRaw
    .replace('href="/src/style.css"', `href="/assets/${cssName}"`)
    .replace('src="/src/main.ts"', `src="/assets/${jsName}"`);
  writeFileSync(path.join(DIST_DIR, 'index.html'), prodHtml, 'utf-8');

  const jsGz = gzipSync(jsBuf, { level: 6 }).length;
  const cssGz = gzipSync(cssBuf, { level: 6 }).length;
  const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
  console.log(`✓ Bundle hazır (${elapsed}s)`);
  console.log(`  dist/assets/${jsName}   ${fmtKb(jsBuf.length)} │ gzip: ${fmtKb(jsGz)}`);
  console.log(`  dist/assets/${cssName}  ${fmtKb(cssBuf.length)} │ gzip: ${fmtKb(cssGz)}`);
}

main().catch((err) => {
  console.error('❌ Bundle hatası:', err);
  process.exit(1);
});
