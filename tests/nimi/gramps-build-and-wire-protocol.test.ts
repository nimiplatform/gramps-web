import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jwtDecode } from 'jwt-decode';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildGrampsConfigJs,
  DEFAULT_GRAMPS_BACKEND_URL,
  injectGrampsNimiBootstrapHtml,
} from '../../src-electron/gramps-html';
import {
  encodeGrampsProxyBaseUrl,
  GRAMPS_CONNECTION_ID_HEADER,
  GRAMPS_PROXY_PREFIX,
  GrampsConnectionStore,
  GrampsServerOriginAllowlist,
  handleGrampsProxyRequest,
  INTERNAL_GRAMPS_COMPANION_ORIGIN,
  RENDERER_REFRESH_TOKEN_SENTINEL,
  verifyGrampsServerConnection,
  type GrampsSecretCipher,
} from '../../src-electron/gramps-proxy';
import { startGrampsWireTestServer } from './gramps-test-server';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const distDir = path.join(repoRoot, 'dist');

function createMockSafeStorageCipher(available = true): GrampsSecretCipher {
  const prefix = 'safeStorage-v1:';
  return {
    isAvailable: () => available,
    encrypt: (plaintext: string) =>
      Buffer.from(`${prefix}${plaintext}`, 'utf8').toString('base64'),
    decrypt: (ciphertext: string) => {
      const decoded = Buffer.from(ciphertext, 'base64').toString('utf8');
      if (!decoded.startsWith(prefix)) {
        throw new Error('Corrupt ciphertext');
      }
      return decoded.slice(prefix.length);
    },
  };
}

describe('Real upstream Gramps Web build artifacts & HTML bootstrap injection', () => {
  it('verifies built real upstream gramps-web dist/ index.html, JS bundles, config.js, and Nimi overlay assets', async () => {
    const indexPath = path.join(distDir, 'index.html');
    const configPath = path.join(distDir, 'config.js');
    const overlayJsPath = path.join(distDir, '_nimi', 'nimi-overlay.js');
    const overlayCssPath = path.join(distDir, '_nimi', 'nimi-overlay.css');

    expect(existsSync(indexPath)).toBe(true);
    expect(existsSync(configPath)).toBe(true);
    expect(existsSync(overlayJsPath)).toBe(true);
    expect(existsSync(overlayCssPath)).toBe(true);

    const rawIndexHtml = await readFile(indexPath, 'utf8');
    expect(rawIndexHtml).toContain('<gramps-js>');
    expect(rawIndexHtml).toContain('Gramps Web');

    // Upstream Rollup must have emitted real JS bundle files referencing '/_gramps_proxy'
    const jsBundles = readdirSync(distDir).filter(
      (name) =>
        name.endsWith('.js')
        && name !== 'config.js'
        && name !== 'sw.js'
        && name !== 'maplibre-gl-worker.js',
    );
    expect(jsBundles.length).toBeGreaterThan(0);

    const bundleContents = await Promise.all(
      jsBundles.map((fileName) => readFile(path.join(distDir, fileName), 'utf8')),
    );
    const hasProxyApiHost = bundleContents.some((code) => code.includes('/_gramps_proxy'));
    expect(hasProxyApiHost).toBe(true);

    // Verify Electron HTML injection adds grampsjsConfig + Nimi overlay cleanly & idempotently
    const injectedOnce = injectGrampsNimiBootstrapHtml(rawIndexHtml, {
      backendUrl: DEFAULT_GRAMPS_BACKEND_URL,
      stripServiceWorker: true,
    });
    expect(injectedOnce).toContain('window.grampsjsConfig=');
    expect(injectedOnce).toContain('backendUrl:"/_gramps_proxy"');
    expect(injectedOnce).toContain('/_nimi/nimi-overlay.css');
    expect(injectedOnce).toContain('/_nimi/nimi-overlay.js');
    expect(injectedOnce).not.toContain('navigator.serviceWorker.register');

    const injectedTwice = injectGrampsNimiBootstrapHtml(injectedOnce, {
      backendUrl: DEFAULT_GRAMPS_BACKEND_URL,
      stripServiceWorker: true,
    });
    expect(injectedTwice).toBe(injectedOnce);

    // Verify /config.js preserves backendUrl rather than clobbering grampsjsConfig to {}
    const configJs = buildGrampsConfigJs('/_gramps_proxy');
    expect(configJs).toContain('Object.assign');
    expect(configJs).toContain('"/_gramps_proxy"');

    // Verify Nimi overlay CSS enforces scrollable output box constraints
    const overlayCss = await readFile(overlayCssPath, 'utf8');
    expect(overlayCss).toContain('flex-shrink: 0;');
    expect(overlayCss).toContain('max-height: 280px;');
    expect(overlayCss).toContain('overflow-y: auto;');

    // Verify Nimi overlay JS mounts <nimi-shell> with io.github.nimiplatform.gramps-web
    const overlayJs = await readFile(overlayJsPath, 'utf8');
    expect(overlayJs).toContain('io.github.nimiplatform.gramps-web');
    expect(overlayJs).toContain('nimi-shell');
  });
});

describe('Gramps Web API wire protocol, kinship, citations & permissions through scoped main-process proxy', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('redacts real JWTs to main-process custody, searches people, reads kinship relationships & source citations, and reloads encrypted credentials', async () => {
    const server = await startGrampsWireTestServer({ requireAuthForMetadata: true });
    cleanups.push(() => server.close());

    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'gramps-companion-test-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    // 1. Live GET /api/metadata/ verification detects auth-protected Gramps Web API (401 JSON)
    const verifiedAuthRequired = await verifyGrampsServerConnection({ serverUrl: server.origin });
    expect(verifiedAuthRequired.serverOrigin).toBe(server.origin);
    expect(verifiedAuthRequired.requiresAuth).toBe(true);
    expect(verifiedAuthRequired.metadataStatus).toBe(401);

    // Also verifies authenticated GET /api/metadata/ (200 JSON)
    const verifiedWithToken = await verifyGrampsServerConnection({
      serverUrl: server.origin,
      accessToken: server.accessToken,
    });
    expect(verifiedWithToken.metadataStatus).toBe(200);
    expect(verifiedWithToken.serverName).toBe('Henschel Family Archive');
    expect(verifiedWithToken.grampsVersion).toBe('5.2.4');
    expect(verifiedWithToken.webApiVersion).toBe('2.9.1');
    expect(verifiedWithToken.databaseType).toBe('sqlite');

    // 2. Persist connection & allowlist with safeStorage cipher
    const allowlistPath = path.join(tempDir, 'proxy-allowlist.json');
    const connectionPath = path.join(tempDir, 'connection.json');
    const cipher = createMockSafeStorageCipher(true);
    const allowlist = new GrampsServerOriginAllowlist(allowlistPath);
    const store = new GrampsConnectionStore(connectionPath, allowlist, cipher);
    const saved = await store.save({
      serverUrl: verifiedWithToken.serverUrl,
      serverName: verifiedWithToken.serverName,
      grampsVersion: verifiedWithToken.grampsVersion,
      webApiVersion: verifiedWithToken.webApiVersion,
      databaseType: verifiedWithToken.databaseType,
      locale: verifiedWithToken.locale,
      requiresAuth: true,
    });

    expect(existsSync(allowlistPath)).toBe(true);
    expect(existsSync(connectionPath)).toBe(true);
    expect(allowlist.isAllowed(server.origin)).toBe(true);

    const proxyOptions = {
      allowlist,
      getActiveConnectionId: () => store.getActiveConnectionId(),
      getActiveServerBasePath: (origin: string) => store.getBasePathnameForOrigin(origin),
      getActiveServerOrigin: () => store.getActiveServerOrigin(),
      getActiveServerUrl: () => store.get()?.serverUrl ?? null,
      getAuthHeadersForOrigin: (origin: string, connId?: string | null) =>
        store.getAuthHeadersForOrigin(origin, connId),
      getRefreshAuthHeadersForOrigin: (origin: string, connId?: string | null) =>
        store.getRefreshAuthHeadersForOrigin(origin, connId),
      onTokenResponse: async (
        targetOrigin: string,
        connId: string | null,
        tokens: {
          readonly accessToken?: string | null;
          readonly refreshToken?: string | null;
          readonly idToken?: string | null;
        },
      ) => store.updateSessionTokens(targetOrigin, tokens, connId),
      redactTokenResponses: true,
      rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      requireConnectionIdForMutations: true,
    };

    // 3. POST /_gramps_proxy/api/token/ captures real secrets in main process and returns
    // ONLY redacted claims projection JWT + refresh sentinel to renderer!
    const tokenRes = await handleGrampsProxyRequest(
      new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/token/`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
          [GRAMPS_CONNECTION_ID_HEADER]: saved.connectionId,
        },
        body: JSON.stringify({
          username: server.username,
          password: server.password,
        }),
      }),
      proxyOptions,
    );
    expect(tokenRes.status).toBe(200);
    const tokenPayload = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(tokenPayload.access_token).not.toBe(server.accessToken);
    expect(tokenPayload.access_token.endsWith('.nimi-main-process-managed')).toBe(true);
    expect(tokenPayload.refresh_token).toBe(RENDERER_REFRESH_TOKEN_SENTINEL);
    expect(tokenPayload.refresh_token).not.toBe(server.refreshToken);

    // Upstream jwtDecode() still reads permissions & tree claims cleanly from redacted token
    const decodedClaims = jwtDecode<{
      sub?: string;
      tree?: string;
      permissions?: string[];
      nimi_managed?: boolean;
    }>(tokenPayload.access_token);
    expect(decodedClaims.sub).toBe(server.username);
    expect(decodedClaims.tree).toBe('tree-main');
    expect(decodedClaims.permissions).toContain('ViewPrivate');
    expect(decodedClaims.nimi_managed).toBe(true);

    // Real tokens are stored encrypted in main process, NEVER exposed in public profile or plaintext on disk
    expect(store.get()?.accessToken).toBe(server.accessToken);
    expect(store.get()?.refreshToken).toBe(server.refreshToken);
    expect(store.getPublicProfile()?.authenticated).toBe(true);
    expect(JSON.stringify(store.getPublicProfile())).not.toContain(server.accessToken);
    expect(JSON.stringify(store.getPublicProfile())).not.toContain(server.refreshToken);
    const diskRaw = await readFile(connectionPath, 'utf8');
    expect(diskRaw).not.toContain(server.accessToken);
    expect(diskRaw).not.toContain(server.refreshToken);
    expect(diskRaw).toContain('accessTokenEncrypted');
    expect(diskRaw).toContain('refreshTokenEncrypted');

    const boundHeaders = {
      accept: 'application/json',
      origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      [GRAMPS_CONNECTION_ID_HEADER]: saved.connectionId,
    };

    // 4. Search people inside connected Gramps Web service account (main process injects real Bearer JWT)
    const peopleRes = await handleGrampsProxyRequest(
      new Request(
        `${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/people/?profile=self`,
        { method: 'GET', headers: boundHeaders },
      ),
      proxyOptions,
    );
    expect(peopleRes.status).toBe(200);
    const people = (await peopleRes.json()) as Array<{ gramps_id: string }>;
    expect(people.map((p) => p.gramps_id)).toEqual(['I0001', 'I0002', 'I0003', 'I0004']);

    const explicitBase = encodeGrampsProxyBaseUrl(server.origin, INTERNAL_GRAMPS_COMPANION_ORIGIN);
    const searchPeopleRes = await handleGrampsProxyRequest(
      new Request(`${explicitBase}/api/search/?type=person&query=Clara&profile=all`, {
        method: 'GET',
        headers: boundHeaders,
      }),
      proxyOptions,
    );
    expect(searchPeopleRes.status).toBe(200);
    const searchHits = (await searchPeopleRes.json()) as Array<{
      object_type: string;
      handle: string;
    }>;
    expect(searchHits.some((h) => h.object_type === 'person' && h.handle === 'p_h001')).toBe(true);

    // 5. View kinship relationships via /api/relations/:h1/:h2, /paths, and /api/families/
    const kinshipRes = await handleGrampsProxyRequest(
      new Request(
        `${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/relations/p_h001/p_h003?locale=en`,
        { method: 'GET', headers: boundHeaders },
      ),
      proxyOptions,
    );
    expect(kinshipRes.status).toBe(200);
    const kinship = (await kinshipRes.json()) as {
      relationship_string: string;
      distance_common_orig: number;
      distance_common_other: number;
    };
    expect(kinship.relationship_string).toBe('mother');
    expect(kinship.distance_common_other).toBe(1);

    const kinshipPathsRes = await handleGrampsProxyRequest(
      new Request(
        `${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/relations/p_h002/p_h003/paths?max=5&locale=en`,
        { method: 'GET', headers: boundHeaders },
      ),
      proxyOptions,
    );
    expect(kinshipPathsRes.status).toBe(200);
    const kinshipPaths = (await kinshipPathsRes.json()) as {
      relationship_string: string;
      paths: Array<Array<{ handle: string; gramps_id: string }>>;
    };
    expect(kinshipPaths.relationship_string).toBe('father');
    expect(kinshipPaths.paths[0]?.map((n) => n.gramps_id)).toEqual(['I0002', 'I0003']);

    // 6. Verify source citations via /api/sources/, /api/citations/?extend=source_handle, and /api/search/
    const sourcesRes = await handleGrampsProxyRequest(
      new Request(
        `${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/sources/?locale=en`,
        { method: 'GET', headers: boundHeaders },
      ),
      proxyOptions,
    );
    expect(sourcesRes.status).toBe(200);
    const sources = (await sourcesRes.json()) as Array<{ gramps_id: string; title: string }>;
    expect(sources.some((s) => s.gramps_id === 'S0001' && s.title.includes('Baptism Register'))).toBe(
      true,
    );

    const citationsRes = await handleGrampsProxyRequest(
      new Request(
        `${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/citations/?extend=source_handle&locale=en`,
        { method: 'GET', headers: boundHeaders },
      ),
      proxyOptions,
    );
    expect(citationsRes.status).toBe(200);
    const citations = (await citationsRes.json()) as Array<{
      gramps_id: string;
      page: string;
      extended?: { source?: { gramps_id: string; title: string } };
    }>;
    const primaryCitation = citations.find((c) => c.gramps_id === 'C0001');
    expect(primaryCitation?.page).toBe('fol. 42, entry 118');
    expect(primaryCitation?.extended?.source?.gramps_id).toBe('S0001');

    // 7. Reload encrypted connection into fresh instances and verify full secret round-trip
    const reloadedAllowlist = new GrampsServerOriginAllowlist(allowlistPath);
    await reloadedAllowlist.load();
    const reloadedStore = new GrampsConnectionStore(connectionPath, reloadedAllowlist, cipher);
    await reloadedStore.load();
    expect(reloadedStore.get()?.serverOrigin).toBe(server.origin);
    expect(reloadedStore.get()?.serverName).toBe('Henschel Family Archive');
    expect(reloadedStore.get()?.accessToken).toBe(server.accessToken);
    expect(reloadedStore.get()?.refreshToken).toBe(server.refreshToken);
    expect(reloadedStore.getPublicProfile()?.authenticated).toBe(true);
  });

  it('enforces upstream Gramps Web service-account privacy & write permissions truthfully', async () => {
    const server = await startGrampsWireTestServer({ requireAuthForMetadata: true });
    cleanups.push(() => server.close());

    const allowlist = new GrampsServerOriginAllowlist(null, [server.origin]);
    const store = new GrampsConnectionStore(null, allowlist);
    // Connect using the limited service account (no ViewPrivate, no AddObject)
    const saved = await store.save({
      serverUrl: server.origin,
      serverName: 'Henschel Family Archive',
      requiresAuth: true,
      accessToken: server.limitedAccessToken,
    });

    const proxyOptions = {
      allowlist,
      getActiveConnectionId: () => store.getActiveConnectionId(),
      getActiveServerBasePath: (origin: string) => store.getBasePathnameForOrigin(origin),
      getActiveServerOrigin: () => store.getActiveServerOrigin(),
      getActiveServerUrl: () => store.get()?.serverUrl ?? null,
      getAuthHeadersForOrigin: (origin: string, connId?: string | null) =>
        store.getAuthHeadersForOrigin(origin, connId),
      rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      requireConnectionIdForMutations: true,
    };
    const headers = {
      accept: 'application/json',
      origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      [GRAMPS_CONNECTION_ID_HEADER]: saved.connectionId,
    };

    // Private living person I0004 and private citation C0002 must NOT be returned
    const peopleRes = await handleGrampsProxyRequest(
      new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/people/`, {
        method: 'GET',
        headers,
      }),
      proxyOptions,
    );
    expect(peopleRes.status).toBe(200);
    const people = (await peopleRes.json()) as Array<{ gramps_id: string }>;
    expect(people.map((p) => p.gramps_id)).toEqual(['I0001', 'I0002', 'I0003']);

    const citationsRes = await handleGrampsProxyRequest(
      new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/citations/`, {
        method: 'GET',
        headers,
      }),
      proxyOptions,
    );
    expect(citationsRes.status).toBe(200);
    const citations = (await citationsRes.json()) as Array<{ gramps_id: string }>;
    expect(citations.map((c) => c.gramps_id)).toEqual(['C0001']);

    // Kinship query involving private person p_h004 is rejected (404)
    const privateKinshipRes = await handleGrampsProxyRequest(
      new Request(
        `${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/relations/p_h001/p_h004`,
        { method: 'GET', headers },
      ),
      proxyOptions,
    );
    expect(privateKinshipRes.status).toBe(404);

    // Mutating request without AddObject permission fails truthfully with 403
    const createRes = await handleGrampsProxyRequest(
      new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/people/`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ gramps_id: 'I9001' }),
      }),
      proxyOptions,
    );
    expect(createRes.status).toBe(403);
  });
});
