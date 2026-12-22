import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  encodeGrampsProxyBaseUrl,
  GRAMPS_CONNECTION_ID_HEADER,
  GRAMPS_PROXY_PREFIX,
  GrampsConnectionStore,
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

  it('strips main-process injected Authorization, Cookie, X-Api-Key, and credential query params on bodyless cross-origin 302 redirects', async () => {
    let sourceAuthSeen: string | undefined;
    let targetSeenHeaders: Record<string, string | undefined> = {};
    let targetSeenUrl = '';

    const targetServer = http.createServer((req, res) => {
      targetSeenUrl = req.url || '';
      targetSeenHeaders = {
        authorization: req.headers.authorization,
        cookie: req.headers.cookie,
        'x-api-key': req.headers['x-api-key'] as string | undefined,
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => targetServer.close(() => resolve())));
    const targetPort = (targetServer.address() as { port: number }).port;
    const targetOrigin = `http://127.0.0.1:${targetPort}`;

    const sourceServer = http.createServer((req, res) => {
      sourceAuthSeen = req.headers.authorization;
      res.writeHead(302, {
        Location: `${targetOrigin}/api/metadata/?page=1&token=leaked-redirect-token&api_key=secret-key`,
      });
      res.end();
    });
    await new Promise<void>((resolve) => sourceServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => sourceServer.close(() => resolve())));
    const sourcePort = (sourceServer.address() as { port: number }).port;
    const sourceOrigin = `http://127.0.0.1:${sourcePort}`;

    const allowlist = new GrampsServerOriginAllowlist(null, [sourceOrigin, targetOrigin]);
    const proxyBase = encodeGrampsProxyBaseUrl(sourceOrigin, INTERNAL_GRAMPS_COMPANION_ORIGIN);

    const res = await handleGrampsProxyRequest(
      new Request(`${proxyBase}/api/redirect-get?jwt=client-jwt&locale=en`, {
        method: 'GET',
        headers: {
          authorization: 'Bearer client-header-should-be-ignored',
          cookie: 'session=sensitive-cookie',
        },
      }),
      {
        allowlist,
        getAuthHeadersForOrigin: (origin) =>
          origin === sourceOrigin
            ? {
                authorization: 'Bearer main-process-secret-jwt',
                'x-api-key': 'main-process-api-key',
              }
            : null,
        rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      },
    );

    expect(res.status).toBe(200);
    // Hop 0 received main-process auth on configured sourceOrigin
    expect(sourceAuthSeen).toBe('Bearer main-process-secret-jwt');
    // Cross-origin hop 1 stripped ALL credential headers and credential query params!
    expect(targetSeenHeaders.authorization).toBeUndefined();
    expect(targetSeenHeaders.cookie).toBeUndefined();
    expect(targetSeenHeaders['x-api-key']).toBeUndefined();
    expect(targetSeenUrl).toBe('/api/metadata/?page=1');
  });

  it('unconditionally rejects 307 and 308 redirects (cross-origin & same-origin, POST & bodyless GET/HEAD) with 403 and 0 bytes forwarded, while stripping credentials on 303 POST->GET', async () => {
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

    let sameOriginRedirectTargetHits = 0;
    let sourceOrigin = '';
    const sourceServer = http.createServer((req, res) => {
      if (req.url === '/redirect-307-cross') {
        res.writeHead(307, { Location: `${targetOrigin}/api/token/` });
        res.end();
        return;
      }
      if (req.url === '/redirect-308-cross') {
        res.writeHead(308, { Location: `${targetOrigin}/api/token/` });
        res.end();
        return;
      }
      if (req.url === '/redirect-307-same') {
        res.writeHead(307, { Location: `${sourceOrigin}/same-target` });
        res.end();
        return;
      }
      if (req.url === '/redirect-308-same') {
        res.writeHead(308, { Location: `${sourceOrigin}/same-target` });
        res.end();
        return;
      }
      if (req.url === '/same-target') {
        sameOriginRedirectTargetHits += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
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
    sourceOrigin = `http://127.0.0.1:${sourcePort}`;

    const allowlist = new GrampsServerOriginAllowlist(null, [sourceOrigin, targetOrigin]);
    const proxyBase = encodeGrampsProxyBaseUrl(sourceOrigin, INTERNAL_GRAMPS_COMPANION_ORIGIN);
    const proxyOpts = {
      allowlist,
      getAuthHeadersForOrigin: (origin: string) =>
        origin === sourceOrigin ? { authorization: 'Bearer main-secret-jwt' } : null,
      rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
    };

    // Unconditional 307/308 rejection across POST with body AND bodyless GET/HEAD, cross-origin & same-origin
    for (const [pathSegment, method, expectedStatus] of [
      ['/redirect-307-cross', 'POST', 307],
      ['/redirect-308-cross', 'POST', 308],
      ['/redirect-307-cross', 'GET', 307],
      ['/redirect-308-cross', 'HEAD', 308],
      ['/redirect-307-same', 'POST', 307],
      ['/redirect-308-same', 'GET', 308],
    ] as const) {
      const res = await handleGrampsProxyRequest(
        new Request(`${proxyBase}${pathSegment}`, {
          method,
          headers: {
            ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
            origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
          },
          ...(method === 'POST'
            ? { body: JSON.stringify({ username: 'archivist', password: 'secret' }) }
            : {}),
        }),
        proxyOpts,
      );
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe(`Upstream ${expectedStatus} redirect is forbidden.`);
    }

    // Zero hits & zero bytes forwarded to either cross-origin or same-origin targets across ALL 307/308 cases
    expect(targetHitCount).toBe(0);
    expect(targetBytesReceived).toBe(0);
    expect(sameOriginRedirectTargetHits).toBe(0);

    // Cross-origin 303 converts POST -> bodyless GET and strips Authorization & Cookie
    const seeOtherRes = await handleGrampsProxyRequest(
      new Request(`${proxyBase}/redirect-303`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: 'session=secret',
          origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
        },
        body: JSON.stringify({ note: 'Converted to GET' }),
      }),
      proxyOpts,
    );
    expect(seeOtherRes.status).toBe(200);
    expect(targetHitCount).toBe(1);
    expect(targetBytesReceived).toBe(0);
    expect(lastTargetMethod).toBe('GET');
    expect(lastTargetHeaders.authorization).toBeUndefined();
    expect(lastTargetHeaders.cookie).toBeUndefined();
  });

  it('enforces mutating request connection-id guard (409 on missing/stale X-Gramps-Connection-Id, 0 upstream hits) and rejects stale mid-flight token responses', async () => {
    let upstreamHits = 0;
    let releaseSlowLogin: (() => void) | null = null;
    let notifySlowLoginArrived: (() => void) | null = null;
    const slowLoginArrived = new Promise<void>((resolve) => {
      notifySlowLoginArrived = resolve;
    });
    const server = http.createServer((req, res) => {
      upstreamHits += 1;
      if (req.method === 'POST' && req.url === '/api/token/') {
        const send = () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              access_token: 'late-server-a-access-token',
              refresh_token: 'late-server-a-refresh-token',
            }),
          );
        };
        releaseSlowLogin = send;
        notifySlowLoginArrived?.();
        return;
      }
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ created: true }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const port = (server.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;

    const allowlist = new GrampsServerOriginAllowlist(null, [origin]);
    const store = new GrampsConnectionStore(null, allowlist);
    const conn1 = await store.save({
      serverUrl: origin,
      serverName: 'Archive A',
      accessToken: 'tok-a',
    });

    const proxyOptions = {
      allowlist,
      getActiveConnectionId: () => store.getActiveConnectionId(),
      getActiveServerBasePath: (o: string) => store.getBasePathnameForOrigin(o),
      getActiveServerOrigin: () => store.getActiveServerOrigin(),
      getActiveServerUrl: () => store.get()?.serverUrl ?? null,
      getAuthHeadersForOrigin: (o: string, c?: string | null) =>
        store.getAuthHeadersForOrigin(o, c),
      onTokenResponse: async (
        o: string,
        c: string | null,
        tokens: { readonly accessToken?: string | null; readonly refreshToken?: string | null },
      ) => store.updateSessionTokens(o, tokens, c),
      redactTokenResponses: true,
      rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      requireConnectionIdForMutations: true,
    };

    // Missing X-Gramps-Connection-Id on POST/PUT/PATCH/DELETE -> 409 Conflict, 0 upstream hits
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const missingRes = await handleGrampsProxyRequest(
        new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/people/`, {
          method,
          headers: { 'content-type': 'application/json', origin: INTERNAL_GRAMPS_COMPANION_ORIGIN },
          body: method === 'DELETE' ? undefined : JSON.stringify({ name: 'test' }),
        }),
        proxyOptions,
      );
      expect(missingRes.status).toBe(409);

      const staleRes = await handleGrampsProxyRequest(
        new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/people/`, {
          method,
          headers: {
            'content-type': 'application/json',
            origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
            [GRAMPS_CONNECTION_ID_HEADER]: 'stale-conn-id',
          },
          body: method === 'DELETE' ? undefined : JSON.stringify({ name: 'test' }),
        }),
        proxyOptions,
      );
      expect(staleRes.status).toBe(409);
    }
    expect(upstreamHits).toBe(0);

    // Matching X-Gramps-Connection-Id on POST -> succeeds
    const validPost = await handleGrampsProxyRequest(
      new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/people/`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
          [GRAMPS_CONNECTION_ID_HEADER]: conn1.connectionId,
        },
        body: JSON.stringify({ name: 'ok' }),
      }),
      proxyOptions,
    );
    expect(validPost.status).toBe(201);
    expect(upstreamHits).toBe(1);

    // Stale X-Gramps-Connection-Id on GET also fails closed (409)
    const staleGet = await handleGrampsProxyRequest(
      new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/people/`, {
        method: 'GET',
        headers: {
          origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
          [GRAMPS_CONNECTION_ID_HEADER]: 'stale-conn-id',
        },
      }),
      proxyOptions,
    );
    expect(staleGet.status).toBe(409);

    // Mid-flight POST /api/token/ where user disconnects before upstream responds -> 409 and ZERO credential resurrection!
    const inFlightLoginPromise = handleGrampsProxyRequest(
      new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/token/`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
          [GRAMPS_CONNECTION_ID_HEADER]: conn1.connectionId,
        },
        body: JSON.stringify({ username: 'archivist', password: 'pw' }),
      }),
      proxyOptions,
    );
    // Wait until slow login reaches upstream server
    await slowLoginArrived;
    await store.clear();
    releaseSlowLogin!();

    const lateLoginRes = await inFlightLoginPromise;
    expect(lateLoginRes.status).toBe(409);
    expect(store.get()).toBeNull();
    expect(allowlist.list()).toEqual([]);
  });
});
