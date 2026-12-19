import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(appRoot, 'dist');
const requireFromApp = createRequire(path.join(appRoot, 'package.json'));
const rollupPackageJson = requireFromApp.resolve('rollup/package.json');
const rollupCli = path.join(path.dirname(rollupPackageJson), 'dist', 'bin', 'rollup');

await rm(distDir, { force: true, recursive: true });

const result = spawnSync(process.execPath, [rollupCli, '-c', 'rollup.config.js'], {
  cwd: appRoot,
  env: {
    ...process.env,
    API_URL: '/_gramps_proxy',
    NODE_ENV: 'production',
  },
  stdio: 'inherit',
  windowsHide: true,
});

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

if (!existsSync(path.join(distDir, 'index.html'))) {
  throw new Error('Upstream gramps-web Rollup build did not emit dist/index.html.');
}

// Keep dist/config.js non-destructive so injected window.grampsjsConfig.backendUrl is preserved.
await writeFile(
  path.join(distDir, 'config.js'),
  'window.grampsjsConfig = Object.assign({ backendUrl: "/_gramps_proxy" }, window.grampsjsConfig, { backendUrl: "/_gramps_proxy" });\n',
  'utf8',
);

process.stdout.write(`[gramps-web] Built real upstream Gramps Web bundle at ${distDir}\n`);
