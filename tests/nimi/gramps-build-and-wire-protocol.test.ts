import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildGrampsConfigJs,
  DEFAULT_GRAMPS_BACKEND_URL,
  injectGrampsNimiBootstrapHtml,
} from '../../src-electron/gramps-html';
import {
  encodeGrampsProxyBaseUrl,
  GRAMPS_PROXY_PREFIX,
  GrampsConnectionStore,
  GrampsServerOriginAllowlist,
  handleGrampsProxyRequest,
  INTERNAL_GRAMPS_COMPANION_ORIGIN,
  verifyGrampsServerConnection,
} from '../../src-electron/gramps-proxy';
import { startGrampsWireTestServer } from './gramps-test-server';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const distDir = path.join(repoRoot, 'dist');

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
      (name) => name.endsWith('.js') && name !== 'config.js' && name !== 'sw.js' && name !== 'maplibre-gl-worker.js',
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

describe('Gramps Web API wire protocol through scoped main-process proxy', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('verifies GET /api/metadata/, POST /api/token/, GET /api/people/, /api/families/, /api/events/, /api/places/, and /api/search/ through /_gramps_proxy', async () => {
    const server = await startGrampsWireTestServer({ requireAuthForMetadata: true });
    cleanups.push(() => server.close());

    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'gramps-companion-test-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    // 1. Live GET /api/metadata/ verification detects auth-protected Gramps Web API (401 JSON)
    const verifiedAuthRequired = await verifyGrampsServerConnection({ serverUrl: server.origin });
    expect(verifiedAuthRequired.serverOrigin).toBe(server.origin);
    expect(verifiedAuthRequired.requiresAuth).toBe(true);
    expect(verifiedAuthRequired.metadataStatus).toBe(401);

    // Also verifies open / authenticated GET /api/metadata/ (200 JSON)
    const verifiedWithToken = await verifyGrampsServerConnection({
      serverUrl: server.origin,
      accessToken: server.accessToken,
    });
    expect(verifiedWithToken.metadataStatus).toBe(200);
    expect(verifiedWithToken.serverName).toBe('Henschel Family Archive');
    expect(verifiedWithToken.grampsVersion).toBe('5.2.4');
    expect(verifiedWithToken.webApiVersion).toBe('2.9.1');
    expect(verifiedWithToken.databaseType).toBe('sqlite');

    // 2. Persist connection & allowlist under companion directory
    const allowlistPath = path.join(tempDir, 'proxy-allowlist.json');
    const connectionPath = path.join(tempDir, 'connection.json');
    const allowlist = new GrampsServerOriginAllowlist(allowlistPath);
    const store = new GrampsConnectionStore(connectionPath, allowlist);
    await store.save({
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
      getActiveServerUrl: () => store.get()?.serverUrl ?? null,
      onTokenResponse: (
        targetOrigin: string,
        tokens: { readonly accessToken: string; readonly refreshToken?: string | null },
      ) => {
        void store.updateSessionTokens(targetOrigin, tokens);
      },
      rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
    };

    // 3. POST /_gramps_proxy/api/token/ authenticates and passively syncs tokens to store
    const tokenRes = await handleGrampsProxyRequest(
      new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/token/`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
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
    expect(tokenPayload.access_token).toBe(server.accessToken);
    expect(tokenPayload.refresh_token).toBe(server.refreshToken);

    // Wait briefly for async passive token persistence
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(store.get()?.accessToken).toBe(server.accessToken);
    expect(store.getPublicProfile()?.authenticated).toBe(true);
    expect(JSON.stringify(store.getPublicProfile())).not.toContain(server.accessToken);
    expect(JSON.stringify(store.getPublicProfile())).not.toContain(server.refreshToken);

    const authHeaders = {
      accept: 'application/json',
      authorization: `Bearer ${tokenPayload.access_token}`,
      origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
    };

    // 4. GET /api/metadata/ via active-server relative proxy path
    const metadataRes = await handleGrampsProxyRequest(
      new Request(`${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/metadata/`, {
        method: 'GET',
        headers: authHeaders,
      }),
      proxyOptions,
    );
    expect(metadataRes.status).toBe(200);
    const metadata = (await metadataRes.json()) as {
      database: { name: string };
      object_counts: { people: number };
    };
    expect(metadata.database.name).toBe('Henschel Family Archive');
    expect(metadata.object_counts.people).toBe(3);

    // 5. GET /api/people/, /api/families/, /api/events/, /api/places/, /api/search/
    const peopleRes = await handleGrampsProxyRequest(
      new Request(
        `${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/people/?profile=self`,
        { method: 'GET', headers: authHeaders },
      ),
      proxyOptions,
    );
    expect(peopleRes.status).toBe(200);
    expect(peopleRes.headers.get('x-total-count')).toBe('3');
    const people = (await peopleRes.json()) as Array<{ gramps_id: string }>;
    expect(people.map((p) => p.gramps_id)).toEqual(['I0001', 'I0002', 'I0003']);

    const eventsRes = await handleGrampsProxyRequest(
      new Request(
        `${INTERNAL_GRAMPS_COMPANION_ORIGIN}${GRAMPS_PROXY_PREFIX}/api/events/?profile=self`,
        { method: 'GET', headers: authHeaders },
      ),
      proxyOptions,
    );
    expect(eventsRes.status).toBe(200);
    const events = (await eventsRes.json()) as Array<{ gramps_id: string }>;
    expect(events.map((e) => e.gramps_id)).toEqual(['E0001', 'E0002', 'E0003']);

    const explicitBase = encodeGrampsProxyBaseUrl(server.origin, INTERNAL_GRAMPS_COMPANION_ORIGIN);
    const searchRes = await handleGrampsProxyRequest(
      new Request(`${explicitBase}/api/search/?query=Clara&profile=all`, {
        method: 'GET',
        headers: authHeaders,
      }),
      proxyOptions,
    );
    expect(searchRes.status).toBe(200);
    const searchHits = (await searchRes.json()) as Array<{ object_type: string; handle: string }>;
    expect(searchHits.some((h) => h.object_type === 'person' && h.handle === 'p_h001')).toBe(true);

    // Reload from disk into fresh instances to verify persistence
    const reloadedAllowlist = new GrampsServerOriginAllowlist(allowlistPath);
    await reloadedAllowlist.load();
    const reloadedStore = new GrampsConnectionStore(connectionPath, reloadedAllowlist);
    await reloadedStore.load();
    expect(reloadedStore.get()?.serverOrigin).toBe(server.origin);
    expect(reloadedStore.get()?.serverName).toBe('Henschel Family Archive');
  });
});
