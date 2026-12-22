import type { NimiIntegrationProviderCall } from '@nimiplatform/sdk/app';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GENEALOGY_GET_METADATA_OP,
  GENEALOGY_SEARCH_RECORDS_OP,
  GRAMPS_GENEALOGY_INTEGRATION_ID,
  GrampsGenealogyCompanion,
  type GrampsGenealogyIntegrationClient,
} from '../../src-electron/gramps-genealogy-companion';
import {
  GrampsConnectionStore,
  GrampsServerOriginAllowlist,
  handleGrampsProxyRequest,
  INTERNAL_GRAMPS_COMPANION_ORIGIN,
} from '../../src-electron/gramps-proxy';
import {
  buildHistorianMessages,
  extractFocusPersonIdFromPath,
  fetchLiveGenealogyContext,
  HISTORIAN_SLOT_ID,
  runHistorianCopilotStream,
} from '../../src-nimi/historian-copilot';
import { startGrampsWireTestServer } from './gramps-test-server';

function createMockIntegrationClient(
  callsToDeliver: readonly NimiIntegrationProviderCall[],
): {
  readonly client: GrampsGenealogyIntegrationClient;
  readonly registered: Array<{ integrationId: string; operationNames: string[] }>;
  readonly completions: Array<{ callId: string; resultJson: string; errorCode: string }>;
  readonly unregistered: string[];
} {
  const registered: Array<{ integrationId: string; operationNames: string[] }> = [];
  const completions: Array<{ callId: string; resultJson: string; errorCode: string }> = [];
  const unregistered: string[] = [];
  let delivered = false;

  const client: GrampsGenealogyIntegrationClient = {
    async registerProvider(input) {
      registered.push({
        integrationId: input.integrationId,
        operationNames: input.operations.map((op) => op.name),
      });
      return { targetRef: 'target-gramps-1' };
    },
    async pollProvider() {
      if (!delivered) {
        delivered = true;
        return { calls: [...callsToDeliver], canceledCallIds: [] };
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
      return { calls: [], canceledCallIds: [] };
    },
    async completeProvider(input) {
      completions.push({
        callId: input.callId,
        resultJson: input.resultJson ?? '',
        errorCode: input.errorCode ?? '',
      });
    },
    async unregisterProvider(input) {
      unregistered.push(input.targetRef);
    },
  };

  return { client, registered, completions, unregistered };
}

describe('Gramps Web cross-app integration (io.github.nimiplatform.gramps-web.genealogy.v1)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('serves live genealogy.get_metadata and genealogy.search_records without leaking JWT tokens, and transparently refreshes expired access tokens', async () => {
    const server = await startGrampsWireTestServer({ requireAuthForMetadata: true });
    cleanups.push(() => server.close());

    const allowlist = new GrampsServerOriginAllowlist(null, [server.origin]);
    const store = new GrampsConnectionStore(null, allowlist);
    await store.save({
      serverUrl: server.origin,
      serverName: 'Henschel Family Archive',
      requiresAuth: true,
      accessToken: server.accessToken,
      refreshToken: server.refreshToken,
    });

    const mock = createMockIntegrationClient([]);
    const companion = new GrampsGenealogyCompanion(mock.client, store, allowlist);
    const controller = new AbortController();

    const metadataResult = await companion.executeOperation(
      GENEALOGY_GET_METADATA_OP,
      '{}',
      controller.signal,
    );
    expect(metadataResult.serverName).toBe('Henschel Family Archive');
    expect(metadataResult.grampsVersion).toBe('5.2.4');
    expect(metadataResult.webApiVersion).toBe('2.9.1');
    expect((metadataResult.objectCounts as Record<string, number>).people).toBe(4);
    expect((metadataResult.objectCounts as Record<string, number>).sources).toBe(2);
    expect((metadataResult.objectCounts as Record<string, number>).citations).toBe(2);

    const serializedMeta = JSON.stringify(metadataResult);
    expect(serializedMeta).not.toContain(server.accessToken);
    expect(serializedMeta).not.toContain(server.refreshToken);

    // Simulate expired initial access token -> companion refreshes via POST /api/token/refresh/
    server.setRejectInitialAccessToken(true);
    const searchResult = await companion.executeOperation(
      GENEALOGY_SEARCH_RECORDS_OP,
      JSON.stringify({
        query: 'Lübeck',
        objectTypes: ['person', 'event', 'source', 'citation'],
        limit: 10,
      }),
      controller.signal,
    );
    expect(searchResult.count).toBeGreaterThanOrEqual(4);
    const records = searchResult.records as Array<{
      objectType: string;
      title: string;
      subtitle: string;
    }>;
    expect(records.some((r) => r.objectType === 'person' && r.title.includes('Clara Henschel'))).toBe(
      true,
    );
    expect(records.some((r) => r.objectType === 'event')).toBe(true);
    expect(
      records.some((r) => r.objectType === 'source' && r.title.includes('Baptism Register')),
    ).toBe(true);
    expect(
      records.some((r) => r.objectType === 'citation' && r.subtitle.includes('fol. 42, entry 118')),
    ).toBe(true);

    const serializedSearch = JSON.stringify(searchResult);
    expect(serializedSearch).not.toContain(server.accessToken);
    expect(serializedSearch).not.toContain(server.refreshedAccessToken);
    expect(serializedSearch).not.toContain(server.refreshToken);
  });

  it('fails closed when disconnected, unauthenticated, or given invalid inputs', async () => {
    const allowlist = new GrampsServerOriginAllowlist(null, []);
    const store = new GrampsConnectionStore(null, allowlist);
    const mock = createMockIntegrationClient([]);
    const companion = new GrampsGenealogyCompanion(mock.client, store, allowlist);
    const controller = new AbortController();

    await expect(
      companion.executeOperation(GENEALOGY_GET_METADATA_OP, '{}', controller.signal),
    ).rejects.toThrow('GRAMPS_NOT_CONNECTED');

    await expect(
      companion.executeOperation(
        GENEALOGY_SEARCH_RECORDS_OP,
        JSON.stringify({ query: 'Clara' }),
        controller.signal,
      ),
    ).rejects.toThrow('GRAMPS_NOT_CONNECTED');

    const server = await startGrampsWireTestServer({ requireAuthForMetadata: true });
    cleanups.push(() => server.close());

    // Connected to an auth-required server without JWT tokens -> GRAMPS_AUTH_REQUIRED
    await store.save({
      serverUrl: server.origin,
      requiresAuth: true,
      accessToken: null,
      refreshToken: null,
    });

    await expect(
      companion.executeOperation(GENEALOGY_GET_METADATA_OP, '{}', controller.signal),
    ).rejects.toThrow('GRAMPS_AUTH_REQUIRED');

    await expect(
      companion.executeOperation(
        GENEALOGY_SEARCH_RECORDS_OP,
        JSON.stringify({ query: 'Clara' }),
        controller.signal,
      ),
    ).rejects.toThrow('GRAMPS_AUTH_REQUIRED');

    // Invalid inputs fail closed with GRAMPS_INVALID_INPUT
    await store.updateSessionTokens(server.origin, { accessToken: server.accessToken });

    await expect(
      companion.executeOperation(GENEALOGY_GET_METADATA_OP, '{bad-json', controller.signal),
    ).rejects.toThrow('GRAMPS_INVALID_INPUT');

    await expect(
      companion.executeOperation(
        GENEALOGY_GET_METADATA_OP,
        JSON.stringify({ extra: true }),
        controller.signal,
      ),
    ).rejects.toThrow('GRAMPS_INVALID_INPUT');

    await expect(
      companion.executeOperation(
        GENEALOGY_SEARCH_RECORDS_OP,
        JSON.stringify({ query: 'Clara', objectTypes: ['invalid_type'] }),
        controller.signal,
      ),
    ).rejects.toThrow('GRAMPS_INVALID_INPUT');

    await expect(
      companion.executeOperation(
        GENEALOGY_SEARCH_RECORDS_OP,
        JSON.stringify({ query: 'Clara', limit: 200 }),
        controller.signal,
      ),
    ).rejects.toThrow('GRAMPS_INVALID_INPUT');
  });

  it('registers provider, serves polled calls, and unregisters cleanly on stop()', async () => {
    const server = await startGrampsWireTestServer({ requireAuthForMetadata: true });
    cleanups.push(() => server.close());

    const allowlist = new GrampsServerOriginAllowlist(null, [server.origin]);
    const store = new GrampsConnectionStore(null, allowlist);
    await store.save({
      serverUrl: server.origin,
      requiresAuth: true,
      accessToken: server.accessToken,
      refreshToken: server.refreshToken,
    });

    const mock = createMockIntegrationClient([
      {
        callId: 'call-meta-1',
        targetRef: 'target-gramps-1',
        consumerRef: 'consumer-app-1',
        operation: GENEALOGY_GET_METADATA_OP,
        inputJson: '{}',
      },
      {
        callId: 'call-search-2',
        targetRef: 'target-gramps-1',
        consumerRef: 'consumer-app-1',
        operation: GENEALOGY_SEARCH_RECORDS_OP,
        inputJson: JSON.stringify({ query: 'Lübeck', limit: 5 }),
      },
      {
        callId: 'call-invalid-3',
        targetRef: 'target-gramps-1',
        consumerRef: 'consumer-app-1',
        operation: GENEALOGY_SEARCH_RECORDS_OP,
        inputJson: JSON.stringify({ query: '', unknownKey: 1 }),
      },
    ]);

    const companion = new GrampsGenealogyCompanion(mock.client, store, allowlist);
    const servePromise = companion.serve();

    await new Promise((resolve) => setTimeout(resolve, 120));
    companion.stop();
    await servePromise;

    expect(mock.registered).toEqual([
      {
        integrationId: GRAMPS_GENEALOGY_INTEGRATION_ID,
        operationNames: [GENEALOGY_GET_METADATA_OP, GENEALOGY_SEARCH_RECORDS_OP],
      },
    ]);

    const metaDone = mock.completions.find((c) => c.callId === 'call-meta-1');
    expect(metaDone?.errorCode).toBe('');
    expect(JSON.parse(metaDone?.resultJson || '{}').databaseName).toBe('Henschel Family Archive');

    const searchDone = mock.completions.find((c) => c.callId === 'call-search-2');
    expect(searchDone?.errorCode).toBe('');
    expect(JSON.parse(searchDone?.resultJson || '{}').count).toBeGreaterThan(0);

    const invalidDone = mock.completions.find((c) => c.callId === 'call-invalid-3');
    expect(invalidDone?.errorCode).toBe('GRAMPS_INVALID_INPUT');
    expect(invalidDone?.resultJson).toBe('');

    expect(mock.unregistered).toEqual(['target-gramps-1']);
  });
});

describe('AI Genealogy Historian Copilot (historian slot)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('reads live people/events/families/sources/citations/search via main-process-authenticated scoped proxy, constructs grounded prompts, and streams via historian slot', async () => {
    const server = await startGrampsWireTestServer({ requireAuthForMetadata: true });
    cleanups.push(() => server.close());

    const allowlist = new GrampsServerOriginAllowlist(null, [server.origin]);
    const store = new GrampsConnectionStore(null, allowlist);
    const saved = await store.save({
      serverUrl: server.origin,
      serverName: 'Henschel Family Archive',
      requiresAuth: true,
      accessToken: server.accessToken,
      refreshToken: server.refreshToken,
    });
    const proxyFetch: typeof fetch = async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const absoluteUrl = rawUrl.startsWith('/')
        ? `${INTERNAL_GRAMPS_COMPANION_ORIGIN}${rawUrl}`
        : rawUrl;
      return handleGrampsProxyRequest(new Request(absoluteUrl, init), {
        allowlist,
        getActiveConnectionId: () => store.getActiveConnectionId(),
        getActiveServerBasePath: (origin) => store.getBasePathnameForOrigin(origin),
        getActiveServerOrigin: () => store.getActiveServerOrigin(),
        getActiveServerUrl: () => store.get()?.serverUrl ?? null,
        getAuthHeadersForOrigin: (origin, connId) => store.getAuthHeadersForOrigin(origin, connId),
        rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      });
    };

    expect(extractFocusPersonIdFromPath('/person/I0001')).toBe('I0001');
    expect(extractFocusPersonIdFromPath('/people')).toBeNull();

    const context = await fetchLiveGenealogyContext({
      connectionId: saved.connectionId,
      focusGrampsId: 'I0001',
      searchQuery: 'Lübeck',
      fetchImpl: proxyFetch,
    });

    expect(context.authenticated).toBe(true);
    expect(context.serverName).toBe('Henschel Family Archive');
    expect(context.focusPerson?.grampsId).toBe('I0001');
    expect(context.focusPerson?.fullName).toBe('Clara Henschel');
    expect(context.people).toHaveLength(4);
    expect(context.events).toHaveLength(3);
    expect(context.families).toHaveLength(1);
    expect(context.sources).toHaveLength(2);
    expect(context.citations).toHaveLength(2);
    expect(context.searchHits.length).toBeGreaterThan(0);

    // Verify grounded prompt contents and anti-hallucination guardrails across modes
    const bioMessages = buildHistorianMessages('biography', '', context);
    expect(bioMessages).toHaveLength(2);
    expect(bioMessages[0]?.text).toContain('Clara Henschel');
    expect(bioMessages[0]?.text).toContain('1884-04-12');
    expect(bioMessages[0]?.text).toContain('Lübeck, Germany');
    expect(bioMessages[0]?.text).toContain('Lübeck Parish Baptism Register 1880-1890');
    expect(bioMessages[0]?.text).toContain('fol. 42, entry 118');
    expect(bioMessages[0]?.text).toContain('NEVER invent ancestors');
    expect(bioMessages[0]?.text).toContain('strictly read-only');
    expect(bioMessages[0]?.text).not.toContain(server.accessToken);

    const gapMessages = buildHistorianMessages('research-gaps', 'Check missing death dates', context);
    expect(gapMessages[0]?.text).toContain('Martin Henschel');
    expect(gapMessages[1]?.text).toContain('Check missing death dates');

    // Verify streaming via `historian` slot
    const deltas: string[] = [];
    const streamTurnMock = vi.fn(async (req: { selection: { slotId: string }; messages: unknown[] }) => {
      expect(req.selection.slotId).toBe(HISTORIAN_SLOT_ID);
      expect(req.messages).toHaveLength(2);
      const events = [
        { type: 'delta' as const, text: 'Clara Henschel (I0001) ' },
        { type: 'delta' as const, text: 'was born 1884-04-12 in Lübeck, Germany.' },
        { type: 'completed' as const },
      ];
      return {
        cancel: vi.fn(),
        async *[Symbol.asyncIterator]() {
          for (const ev of events) {
            yield ev;
          }
        },
      };
    });

    const requireRuntimeMock = vi.fn(async (req: { slotId?: string }) => {
      expect(req.slotId).toBe(HISTORIAN_SLOT_ID);
      return {
        ok: true as const,
        scope: {
          signal: new AbortController().signal,
          client: {
            ai: {
              text: {
                streamTurn: streamTurnMock,
              },
            },
          },
        },
      };
    });

    const result = await runHistorianCopilotStream({
      mode: 'biography',
      prompt: 'Draft a biography for Clara Henschel.',
      context,
      onDelta: (acc) => deltas.push(acc),
      requireRuntime: requireRuntimeMock as unknown as Parameters<
        typeof runHistorianCopilotStream
      >[0]['requireRuntime'],
    });

    expect(result.status).toBe('completed');
    if (result.status === 'completed') {
      expect(result.text).toBe('Clara Henschel (I0001) was born 1884-04-12 in Lübeck, Germany.');
    }
    expect(deltas).toEqual([
      'Clara Henschel (I0001) ',
      'Clara Henschel (I0001) was born 1884-04-12 in Lübeck, Germany.',
    ]);
    expect(streamTurnMock).toHaveBeenCalledTimes(1);
  });

  it('returns connection-required cleanly when Nimi Runtime is not connected', async () => {
    const context = {
      serverName: 'Henschel Family Archive',
      grampsVersion: '5.2.4',
      webApiVersion: '2.9.1',
      databaseType: 'sqlite',
      locale: 'en',
      authenticated: true,
      objectCounts: { people: 1 },
      focusPerson: null,
      people: [],
      events: [],
      families: [],
      searchQuery: '',
      searchHits: [],
    };

    const blocked = {
      ok: false as const,
      reason: 'disconnected' as const,
      reasonCode: 'NIMI_CONNECTION_REQUIRED' as const,
      prompted: true,
    };

    const result = await runHistorianCopilotStream({
      mode: 'timeline',
      prompt: 'Build timeline',
      context,
      requireRuntime: (async () => blocked) as unknown as Parameters<
        typeof runHistorianCopilotStream
      >[0]['requireRuntime'],
    });

    expect(result.status).toBe('connection-required');
  });
});
