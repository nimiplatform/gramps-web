import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  encodeGrampsProxyBaseUrl,
  GRAMPS_PROXY_PREFIX,
  GrampsServerOriginAllowlist,
  handleGrampsProxyRequest,
  INTERNAL_GRAMPS_COMPANION_ORIGIN,
  parseGrampsProxyRequestUrl,
  validateGrampsServerOrigin,
} from '../../src-electron/gramps-proxy';

describe('Gramps Web scoped main-process proxy security boundaries', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('rejects non-HTTP(S) schemes, cloud metadata endpoints, link-local hosts, embedded credentials, and control chars', () => {
    expect(validateGrampsServerOrigin('http://127.0.0.1:5555/api')).toBe('http://127.0.0.1:5555');
    expect(validateGrampsServerOrigin('http://192.168.1.50:5555')).toBe('http://192.168.1.50:5555');
    expect(validateGrampsServerOrigin('https://tree.example.com:8443')).toBe(
      'https://tree.example.com:8443',
    );
    expect(validateGrampsServerOrigin('http://[::1]:5555')).toBe('http://[::1]:5555');

    expect(() => validateGrampsServerOrigin('file:///C:/Windows/win.ini')).toThrow();
    expect(() => validateGrampsServerOrigin('ftp://127.0.0.1:21')).toThrow();
    expect(() => validateGrampsServerOrigin('http://169.254.169.254/latest/meta-data')).toThrow(
      /blocked/i,
    );
    expect(() => validateGrampsServerOrigin('http://100.100.100.200/latest/meta-data')).toThrow(
      /blocked/i,
    );
    expect(() => validateGrampsServerOrigin('http://[fd00:ec2::254]/latest')).toThrow(/blocked/i);
    expect(() =>
      validateGrampsServerOrigin('http://metadata.google.internal/computeMetadata/v1/'),
    ).toThrow(/blocked/i);
    expect(() => validateGrampsServerOrigin('http://[fe80::1]:5555')).toThrow(/blocked/i);
    expect(() => validateGrampsServerOrigin('http://user:pass@127.0.0.1:5555')).toThrow(
      /credentials/i,
    );
    expect(() => validateGrampsServerOrigin('http://127.0.0.1:5555/\u0000evil')).toThrow();
    expect(() => validateGrampsServerOrigin('https://gramps-web.invalid/')).toThrow(/blocked/i);

    const ipv6Encoded = encodeGrampsProxyBaseUrl(
      'http://[::1]:5555',
      INTERNAL_GRAMPS_COMPANION_ORIGIN,
    );
    const parsed = parseGrampsProxyRequestUrl(new URL(`${ipv6Encoded}/api/people/?pagesize=10`));
    expect(parsed.targetOrigin).toBe('http://[::1]:5555');
    expect(parsed.targetUrl.href).toBe('http://[::1]:5555/api/people/?pagesize=10');
  });

  it('rejects arbitrary unconfigured hosts and cross-site requests with 403 (0 requests forwarded), and fails closed when no server is configured', async () => {
    let unconfiguredHits = 0;
    const unconfiguredServer = http.createServer((_req, res) => {
      unconfiguredHits += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ leaked: true }));
    });
    await new Promise<void>((resolve) =>
      unconfiguredServer.listen(0, '127.0.0.1', () => resolve()),
    );
    cleanups.push(
      () => new Promise<void>((resolve) => unconfiguredServer.close(() => resolve())),
    );
    const unconfiguredPort = (unconfiguredServer.address() as { port: number }).port;
    const unconfiguredOrigin = `http://127.0.0.1:${unconfiguredPort}`;

    // Allowlist contains a different origin
    const allowlist = new GrampsServerOriginAllowlist(null, ['http://127.0.0.1:5555']);
    const unconfiguredProxyUrl = `${encodeGrampsProxyBaseUrl(
      unconfiguredOrigin,
      INTERNAL_GRAMPS_COMPANION_ORIGIN,
    )}/api/metadata/`;

    const unconfiguredRes = await handleGrampsProxyRequest(new Request(unconfiguredProxyUrl), {
      allowlist,
      rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
    });
    expect(unconfiguredRes.status).toBe(403);
    expect(unconfiguredHits).toBe(0);

    // Cross-site request to an allowlisted origin must also return 403
    const crossSiteRes = await handleGrampsProxyRequest(
      new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/metadata/`, {
        headers: {
          origin: 'https://evil.example',
          'sec-fetch-site': 'cross-site',
        },
      }),
      {
        allowlist,
        getActiveServerUrl: () => 'http://127.0.0.1:5555',
        rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      },
    );
    expect(crossSiteRes.status).toBe(403);

    // Active relative proxy path with no configured server fails closed (503)
    const unconfiguredRelativeRes = await handleGrampsProxyRequest(
      new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/metadata/`),
      {
        allowlist: new GrampsServerOriginAllowlist(null, []),
        getActiveServerUrl: () => null,
        rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      },
    );
    expect(unconfiguredRelativeRes.status).toBe(503);
  });

  it('blocks SSRF redirects to cloud metadata or unconfigured origins with 403', async () => {
    const sourceServer = http.createServer((req, res) => {
      if (req.url === '/redirect-metadata') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      }
      if (req.url === '/redirect-unconfigured') {
        res.writeHead(302, { Location: 'http://127.0.0.1:65432/secret' });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => sourceServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => sourceServer.close(() => resolve())));
    const sourcePort = (sourceServer.address() as { port: number }).port;
    const sourceOrigin = `http://127.0.0.1:${sourcePort}`;

    const allowlist = new GrampsServerOriginAllowlist(null, [sourceOrigin]);
    const proxyBase = encodeGrampsProxyBaseUrl(sourceOrigin, INTERNAL_GRAMPS_COMPANION_ORIGIN);

    const metaRes = await handleGrampsProxyRequest(new Request(`${proxyBase}/redirect-metadata`), {
      allowlist,
      rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
    });
    expect(metaRes.status).toBe(403);

    const unconfiguredRedirectRes = await handleGrampsProxyRequest(
      new Request(`${proxyBase}/redirect-unconfigured`),
      {
        allowlist,
        rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      },
    );
    expect(unconfiguredRedirectRes.status).toBe(403);
  });

  it('strips Authorization and Cookie on bodyless cross-origin redirects', async () => {
    let seenHeaders: Record<string, string | undefined> = {};

    const targetServer = http.createServer((req, res) => {
      seenHeaders = {
        authorization: req.headers.authorization,
        cookie: req.headers.cookie,
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => targetServer.close(() => resolve())));
    const targetPort = (targetServer.address() as { port: number }).port;
    const targetOrigin = `http://127.0.0.1:${targetPort}`;

    const sourceServer = http.createServer((_req, res) => {
      res.writeHead(302, { Location: `${targetOrigin}/api/metadata/` });
      res.end();
    });
    await new Promise<void>((resolve) => sourceServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => sourceServer.close(() => resolve())));
    const sourcePort = (sourceServer.address() as { port: number }).port;
    const sourceOrigin = `http://127.0.0.1:${sourcePort}`;

    const allowlist = new GrampsServerOriginAllowlist(null, [sourceOrigin, targetOrigin]);
    const proxyBase = encodeGrampsProxyBaseUrl(sourceOrigin, INTERNAL_GRAMPS_COMPANION_ORIGIN);

    const res = await handleGrampsProxyRequest(
      new Request(`${proxyBase}/api/redirect-get`, {
        method: 'GET',
        headers: {
          authorization: 'Bearer sensitive-gramps-jwt',
          cookie: 'session=sensitive-cookie',
        },
      }),
      {
        allowlist,
        rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      },
    );

    expect(res.status).toBe(200);
    expect(seenHeaders.authorization).toBeUndefined();
    expect(seenHeaders.cookie).toBeUndefined();
  });

  it('fails closed (403, 0 bytes forwarded) on cross-origin 307 and 308 POST redirects carrying a request body, while stripping credentials on 303 POST->GET', async () => {
    let targetHitCount = 0;
    let targetBytesReceived = 0;
    let lastTargetMethod: string | undefined;
    let lastTargetHeaders: Record<string, string | undefined> = {};

    const targetServer = http.createServer((req, res) => {
      targetHitCount += 1;
      lastTargetMethod = req.method;
      lastTargetHeaders = {
        authorization: req.headers.authorization,
        cookie: req.headers.cookie,
      };
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        targetBytesReceived += Buffer.concat(chunks).length;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => targetServer.close(() => resolve())));
    const targetPort = (targetServer.address() as { port: number }).port;
    const targetOrigin = `http://127.0.0.1:${targetPort}`;

    const sourceServer = http.createServer((req, res) => {
      if (req.url === '/redirect-307') {
        res.writeHead(307, { Location: `${targetOrigin}/api/token/` });
        res.end();
        return;
      }
      if (req.url === '/redirect-308') {
        res.writeHead(308, { Location: `${targetOrigin}/api/token/` });
        res.end();
        return;
      }
      if (req.url === '/redirect-303') {
        res.writeHead(303, { Location: `${targetOrigin}/api/metadata/` });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => sourceServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => sourceServer.close(() => resolve())));
    const sourcePort = (sourceServer.address() as { port: number }).port;
    const sourceOrigin = `http://127.0.0.1:${sourcePort}`;

    const allowlist = new GrampsServerOriginAllowlist(null, [sourceOrigin, targetOrigin]);
    const proxyBase = encodeGrampsProxyBaseUrl(sourceOrigin, INTERNAL_GRAMPS_COMPANION_ORIGIN);

    for (const pathSegment of ['/redirect-307', '/redirect-308']) {
      const res = await handleGrampsProxyRequest(
        new Request(`${proxyBase}${pathSegment}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer secret-gramps-jwt',
            cookie: 'session=secret',
            origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
          },
          body: JSON.stringify({ username: 'archivist', password: 'secret' }),
        }),
        {
          allowlist,
          rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
        },
      );
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('Upstream cross-origin redirect with request body is forbidden.');
    }

    // Zero hits & zero bytes forwarded to target server across both 307 and 308
    expect(targetHitCount).toBe(0);
    expect(targetBytesReceived).toBe(0);

    // Cross-origin 303 converts POST -> bodyless GET and strips Authorization & Cookie
    const seeOtherRes = await handleGrampsProxyRequest(
      new Request(`${proxyBase}/redirect-303`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer secret-gramps-jwt',
          cookie: 'session=secret',
          origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
        },
        body: JSON.stringify({ note: 'Converted to GET' }),
      }),
      {
        allowlist,
        rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      },
    );
    expect(seeOtherRes.status).toBe(200);
    expect(targetHitCount).toBe(1);
    expect(targetBytesReceived).toBe(0);
    expect(lastTargetMethod).toBe('GET');
    expect(lastTargetHeaders.authorization).toBeUndefined();
    expect(lastTargetHeaders.cookie).toBeUndefined();
  });
});
