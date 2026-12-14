import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(pkgRoot, '../..');
const distDir = path.join(pkgRoot, 'dist');
const args = new Set(process.argv.slice(2));
const isWatch = args.has('--watch');
const makeZip = args.has('--zip');

function copyRecursive(src, dst) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dst, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function copyStaticAssets() {
  fs.mkdirSync(distDir, { recursive: true });
  fs.copyFileSync(path.join(pkgRoot, 'manifest.json'), path.join(distDir, 'manifest.json'));
  copyRecursive(path.join(pkgRoot, '_locales'), path.join(distDir, '_locales'));
  copyRecursive(path.join(pkgRoot, 'assets'), path.join(distDir, 'assets'));
  for (const name of ['popup.html', 'workbench.html', 'styles.css', 'content-driver.css']) {
    fs.copyFileSync(path.join(pkgRoot, 'src', name), path.join(distDir, name));
  }
}

const buildOptions = {
  entryPoints: {
    background: path.join(pkgRoot, 'src/background.ts'),
    popup: path.join(pkgRoot, 'src/popup.ts'),
    workbench: path.join(pkgRoot, 'src/workbench.ts'),
    'content-driver': path.join(pkgRoot, 'src/content-driver.ts'),
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome120'],
  outdir: distDir,
  sourcemap: false,
  minify: false,
  logLevel: 'info',
};

// Note: content_scripts cannot use ESM syntax directly in MV3; build content-driver as IIFE separately.
const esmOptions = {
  ...buildOptions,
  entryPoints: {
    background: path.join(pkgRoot, 'src/background.ts'),
    popup: path.join(pkgRoot, 'src/popup.ts'),
    workbench: path.join(pkgRoot, 'src/workbench.ts'),
  },
};

const contentOptions = {
  entryPoints: {
    'content-driver': path.join(pkgRoot, 'src/content-driver.ts'),
  },
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome120'],
  outdir: distDir,
  sourcemap: false,
  minify: false,
  logLevel: 'info',
};

copyStaticAssets();

if (isWatch) {
  const ctx1 = await esbuild.context(esmOptions);
  const ctx2 = await esbuild.context(contentOptions);
  await Promise.all([ctx1.watch(), ctx2.watch()]);
  console.log('[agc-pilot] Watching extension sources...');
} else {
  await Promise.all([esbuild.build(esmOptions), esbuild.build(contentOptions)]);
  if (makeZip) {
    const manifest = JSON.parse(fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf-8'));
    const storeDir = path.join(repoRoot, 'store-assets');
    fs.mkdirSync(storeDir, { recursive: true });
    const zipPath = path.join(storeDir, `agc-pilot-v${manifest.version}-chrome.zip`);
    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: distDir });
    console.log(`[agc-pilot] Packaged Chrome Web Store ZIP: ${zipPath}`);
  }
}
