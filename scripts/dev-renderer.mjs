import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(appRoot, 'dist');
const port = 4461;

if (!existsSync(path.join(distDir, 'index.html'))) {
  const upstreamRes = spawnSync(
    process.execPath,
    [path.join(appRoot, 'scripts', 'build-upstream.mjs')],
    { cwd: appRoot, stdio: 'inherit', windowsHide: true },
  );
  if (upstreamRes.status !== 0) {
    process.exit(upstreamRes.status ?? 1);
  }
}

const overlayRes = spawnSync(
  process.execPath,
  [path.join(appRoot, 'scripts', 'build-overlay.mjs')],
  { cwd: appRoot, stdio: 'inherit', windowsHide: true },
);
if (overlayRes.status !== 0) {
  process.exit(overlayRes.status ?? 1);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

function injectDevHtml(rawHtml) {
  let html = rawHtml.replace(
    /<script\b[^>]*>[^<]*navigator\.serviceWorker\.register\([^<]*<\/script>/giu,
    '',
  );
  if (!html.includes('id="nimi-gramps-config"')) {
    html = html.replace(
      /<\/head>/iu,
      '<script id="nimi-gramps-config">window.grampsjsConfig=Object.assign({},window.grampsjsConfig,{backendUrl:"/_gramps_proxy"});</script><link rel="stylesheet" href="/_nimi/nimi-overlay.css"></head>',
    );
  }
  if (!html.includes('/_nimi/nimi-overlay.js')) {
    html = html.replace(
      /<\/body>/iu,
      '<script type="module" src="/_nimi/nimi-overlay.js"></script></body>',
    );
  }
  return html;
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
  if (reqUrl.pathname === '/config.js') {
    res.writeHead(200, {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/javascript; charset=utf-8',
    });
    res.end(
      'window.grampsjsConfig = Object.assign({ backendUrl: "/_gramps_proxy" }, window.grampsjsConfig, { backendUrl: "/_gramps_proxy" });\n',
    );
    return;
  }

  let pathname;
  try {
    pathname = reqUrl.pathname === '/' ? '/index.html' : decodeURIComponent(reqUrl.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  if (pathname === '/index.html') {
    const rawHtml = readFileSync(path.join(distDir, 'index.html'), 'utf8');
    res.writeHead(200, {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/html; charset=utf-8',
    });
    res.end(injectDevHtml(rawHtml));
    return;
  }

  const candidate = path.resolve(distDir, `.${pathname}`);
  const within =
    process.platform === 'win32'
      ? candidate.toLowerCase().startsWith(`${distDir.toLowerCase()}${path.sep}`)
      : candidate.startsWith(`${distDir}${path.sep}`);
  if (within && existsSync(candidate) && statSync(candidate).isFile()) {
    const ext = path.extname(candidate).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    createReadStream(candidate).pipe(res);
    return;
  }

  const lastSegment = pathname.split('/').pop() ?? '';
  if (
    req.method === 'GET'
    && !pathname.startsWith('/_nimi/')
    && !pathname.startsWith('/_gramps_proxy')
    && !lastSegment.includes('.')
  ) {
    const rawHtml = readFileSync(path.join(distDir, 'index.html'), 'utf8');
    res.writeHead(200, {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/html; charset=utf-8',
    });
    res.end(injectDevHtml(rawHtml));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`[gramps-web] Dev renderer server listening on http://127.0.0.1:${port}\n`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
