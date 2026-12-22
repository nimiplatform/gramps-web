import { copyFile, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  parseAppManifestV2,
  projectShellBootstrapFromManifest,
} from '@nimiplatform/app-tools/vite';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(appRoot, 'dist');
const nimiOutDir = path.join(outDir, '_nimi');

const manifestYaml = await readFile(path.join(appRoot, 'nimi.app.yaml'), 'utf8');
const parsedManifest = parseAppManifestV2(manifestYaml);
const isProduction =
  process.env.NODE_ENV === 'production'
  || process.env.NIMI_APP_PRODUCTION === 'true'
  || process.env.NIMI_APP_PRODUCTION === '1'
  || process.argv.includes('--production');
const shellBootstrap = projectShellBootstrapFromManifest(parsedManifest, {
  carrier: 'native',
  ...(isProduction ? {} : { shellVersion: 'dev' }),
});

await rm(nimiOutDir, { recursive: true, force: true });
await mkdir(nimiOutDir, { recursive: true });

await build({
  entryPoints: [path.join(appRoot, 'src-nimi', 'overlay.ts')],
  outfile: path.join(nimiOutDir, 'nimi-overlay.js'),
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  minify: isProduction,
  define: {
    __NIMI_APP_SHELL_BOOTSTRAP__: JSON.stringify(shellBootstrap),
  },
  logLevel: 'silent',
});

await copyFile(
  path.join(appRoot, 'src-nimi', 'overlay.css'),
  path.join(nimiOutDir, 'nimi-overlay.css'),
);

process.stdout.write(
  `[gramps-web] Built Nimi overlay bundle (${isProduction ? 'production' : 'development'}) at ${nimiOutDir}\n`,
);
