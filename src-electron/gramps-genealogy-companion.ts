import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { NimiIntegrationProviderCall } from '@nimiplatform/sdk/app';
import {
  encodeGrampsProxyBaseUrl,
  GRAMPS_CONNECTION_ID_HEADER,
  handleGrampsProxyRequest,
  INTERNAL_GRAMPS_COMPANION_ORIGIN,
  type GrampsConnectionStore,
  type GrampsServerOriginAllowlist,
} from './gramps-proxy.js';

export type GrampsGenealogyIntegrationClient = Pick<
  NimiElectronAppBusinessServices['integration'],
  'registerProvider' | 'pollProvider' | 'completeProvider' | 'unregisterProvider'
>;

export const GRAMPS_GENEALOGY_INTEGRATION_ID = 'io.github.nimiplatform.gramps-web.genealogy.v1';
export const GRAMPS_GENEALOGY_INTEGRATION_DISPLAY_NAME = 'Gramps Web · Connected Genealogy Archive';
export const GENEALOGY_GET_METADATA_OP = 'genealogy.get_metadata';
export const GENEALOGY_SEARCH_RECORDS_OP = 'genealogy.search_records';

export const ALLOWED_GRAMPS_OBJECT_TYPES = [
  'person',
  'family',
  'event',
  'place',
  'source',
  'citation',
  'repository',
  'note',
  'media',
] as const;

const ALLOWED_OBJECT_TYPES_SET = new Set<string>(ALLOWED_GRAMPS_OBJECT_TYPES);

export const GRAMPS_GENEALOGY_OPERATIONS = [
  {
    name: GENEALOGY_GET_METADATA_OP,
    displayName: 'Get Gramps Web tree metadata',
    description:
      'Reads server version, family tree name, database type, locale, and record counts live from your connected Gramps Web API server.',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
  {
    name: GENEALOGY_SEARCH_RECORDS_OP,
    displayName: 'Search Gramps Web genealogy records',
    description:
      'Searches people, families, events, places, sources, citations, repositories, notes, and media live on your connected Gramps Web API server.',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 200 },
        objectTypes: {
          type: 'array',
          items: {
            type: 'string',
            enum: [...ALLOWED_GRAMPS_OBJECT_TYPES],
          },
          maxItems: ALLOWED_GRAMPS_OBJECT_TYPES.length,
        },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        locale: { type: 'string', minLength: 2, maxLength: 16 },
      },
      required: ['query'],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
] as const;

export type GrampsGenealogyOperationName = (typeof GRAMPS_GENEALOGY_OPERATIONS)[number]['name'];
const OPERATION_NAMES = new Set<string>(GRAMPS_GENEALOGY_OPERATIONS.map((op) => op.name));

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asNonEmptyString(value: unknown, maxLen = 200): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

function parseJsonObjectInput(rawInputJson: string): Record<string, unknown> {
  const trimmed = rawInputJson.trim();
  if (!trimmed) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('GRAMPS_INVALID_INPUT');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('GRAMPS_INVALID_INPUT');
  }
  return parsed as Record<string, unknown>;
}

function assertOnlyAllowedKeys(input: Record<string, unknown>, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(input)) {
    if (!allowedSet.has(key)) {
      throw new Error('GRAMPS_INVALID_INPUT');
    }
  }
}

function parseOptionalLimit(raw: unknown, defaultLimit: number): number {
  if (raw === undefined) {
    return defaultLimit;
  }
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 1 || raw > 50) {
    throw new Error('GRAMPS_INVALID_INPUT');
  }
  return raw;
}

function sanitizeObjectCounts(raw: unknown): Record<string, number> {
  const rec = asRecord(raw);
  if (!rec) return {};
  const counts: Record<string, number> = {};
  for (const [key, value] of Object.entries(rec)) {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      counts[key] = Math.trunc(value);
    }
  }
  return counts;
}

function summarizeSearchRecord(rawItem: unknown): Record<string, unknown> | null {
  const entry = asRecord(rawItem);
  if (!entry) return null;

  const objectType = asNonEmptyString(entry.object_type, 32) ?? 'unknown';
  const obj = asRecord(entry.object) ?? entry;
  const profile = asRecord(obj.profile);

  const handle = asNonEmptyString(entry.handle, 128) ?? asNonEmptyString(obj.handle, 128);
  const grampsId = asNonEmptyString(obj.gramps_id, 64);
  if (!handle && !grampsId) {
    return null;
  }

  let title = '';
  let subtitle = '';
  let birthDate: string | null = null;
  let deathDate: string | null = null;
  let eventDate: string | null = null;
  let placeName: string | null = null;

  if (objectType === 'person') {
    const given = asNonEmptyString(profile?.name_given, 120) ?? '';
    const surname = asNonEmptyString(profile?.name_surname, 120) ?? '';
    title = [given, surname].filter(Boolean).join(' ').trim() || grampsId || handle || 'Person';
    const birth = asRecord(profile?.birth);
    const death = asRecord(profile?.death);
    birthDate = asNonEmptyString(birth?.date, 64);
    deathDate = asNonEmptyString(death?.date, 64);
    placeName = asNonEmptyString(birth?.place_name, 160) ?? asNonEmptyString(death?.place_name, 160);
    const lifeSpan = [birthDate ? `b. ${birthDate}` : '', deathDate ? `d. ${deathDate}` : '']
      .filter(Boolean)
      .join(' · ');
    subtitle = [lifeSpan, placeName].filter(Boolean).join(' — ');
  } else if (objectType === 'event') {
    const typeName = asNonEmptyString(profile?.type, 80) ?? asNonEmptyString(obj.type, 80) ?? 'Event';
    const desc = asNonEmptyString(obj.description, 200) ?? asNonEmptyString(profile?.description, 200) ?? '';
    eventDate = asNonEmptyString(profile?.date, 64);
    placeName = asNonEmptyString(profile?.place_name, 160) ?? asNonEmptyString(profile?.place, 160);
    title = desc ? `${typeName}: ${desc}` : typeName;
    subtitle = [eventDate, placeName].filter(Boolean).join(' · ');
  } else if (objectType === 'family') {
    const father = asRecord(profile?.father);
    const mother = asRecord(profile?.mother);
    const fatherName = [asNonEmptyString(father?.name_given, 80), asNonEmptyString(father?.name_surname, 80)]
      .filter(Boolean)
      .join(' ');
    const motherName = [asNonEmptyString(mother?.name_given, 80), asNonEmptyString(mother?.name_surname, 80)]
      .filter(Boolean)
      .join(' ');
    title = [fatherName, motherName].filter(Boolean).join(' & ') || grampsId || 'Family';
    const marriage = asRecord(profile?.marriage);
    eventDate = asNonEmptyString(marriage?.date, 64);
    placeName = asNonEmptyString(marriage?.place_name, 160);
    subtitle = [eventDate ? `m. ${eventDate}` : '', placeName].filter(Boolean).join(' · ');
  } else if (objectType === 'place') {
    title = asNonEmptyString(profile?.name, 160) ?? asNonEmptyString(obj.title, 160) ?? grampsId ?? 'Place';
    placeName = title;
    subtitle = asNonEmptyString(profile?.type, 80) ?? '';
  } else if (objectType === 'source') {
    title =
      asNonEmptyString(obj.title, 180)
      ?? asNonEmptyString(profile?.title, 180)
      ?? grampsId
      ?? handle
      ?? 'Source';
    subtitle = [asNonEmptyString(obj.author, 140), asNonEmptyString(obj.pubinfo, 140)]
      .filter(Boolean)
      .join(' · ');
  } else if (objectType === 'citation') {
    const extended = asRecord(obj.extended);
    const sourceObj = asRecord(extended?.source);
    const sourceTitle =
      asNonEmptyString(sourceObj?.title, 160)
      ?? asNonEmptyString(profile?.source_title, 160)
      ?? asNonEmptyString(obj.title, 160);
    const page = asNonEmptyString(obj.page, 140) ?? asNonEmptyString(profile?.page, 140);
    title = sourceTitle || grampsId || handle || 'Citation';
    subtitle = [page ? `p. ${page}` : '', asNonEmptyString(profile?.date, 64)]
      .filter(Boolean)
      .join(' · ');
  } else {
    title =
      asNonEmptyString(obj.title, 180)
      ?? asNonEmptyString(obj.desc, 180)
      ?? asNonEmptyString(obj.name, 180)
      ?? asNonEmptyString(profile?.name, 180)
      ?? grampsId
      ?? handle
      ?? objectType;
    subtitle = asNonEmptyString(obj.author, 140) ?? asNonEmptyString(obj.page, 140) ?? '';
  }

  return {
    handle: handle ?? '',
    objectType,
    grampsId: grampsId ?? '',
    title,
    subtitle,
    birthDate,
    deathDate,
    eventDate,
    placeName,
    rank:
      typeof entry.rank === 'number' && Number.isFinite(entry.rank)
        ? Number(entry.rank.toFixed(4))
        : null,
  };
}

export class GrampsGenealogyCompanion {
  private readonly lifetime = new AbortController();
  private target?: string;
  private readonly active = new Map<string, AbortController>();
  private readonly integration: GrampsGenealogyIntegrationClient;
  private readonly connectionStore: GrampsConnectionStore;
  private readonly allowlist: GrampsServerOriginAllowlist;
  private readonly fetchImpl?: typeof fetch;

  constructor(
    integration: GrampsGenealogyIntegrationClient,
    connectionStore: GrampsConnectionStore,
    allowlist: GrampsServerOriginAllowlist,
    fetchImpl?: typeof fetch,
  ) {
    this.integration = integration;
    this.connectionStore = connectionStore;
    this.allowlist = allowlist;
    this.fetchImpl = fetchImpl;
  }

  getTargetRef(): string | undefined {
    return this.target;
  }

  async serve(): Promise<void> {
    if (this.lifetime.signal.aborted) {
      return;
    }
    const registration = await this.integration.registerProvider({
      integrationId: GRAMPS_GENEALOGY_INTEGRATION_ID,
      displayName: GRAMPS_GENEALOGY_INTEGRATION_DISPLAY_NAME,
      operations: [...GRAMPS_GENEALOGY_OPERATIONS],
      skill:
        'Read live family tree metadata and search people, families, events, places, and archival records on your connected Gramps Web API server. Fails closed when disconnected or unauthenticated and never exposes session tokens.',
    });
    this.target = registration.targetRef;

    try {
      while (!this.lifetime.signal.aborted) {
        const batch = await this.integration.pollProvider({ waitMs: 25_000 });
        if (this.lifetime.signal.aborted) {
          break;
        }
        for (const canceledCallId of batch.canceledCallIds) {
          this.active.get(canceledCallId)?.abort();
        }
        for (const call of batch.calls) {
          this.handleCall(call).catch(() => {
            // Invalidated sessions cannot deliver completions.
          });
        }
      }
    } finally {
      this.stop();
      if (this.target) {
        try {
          await this.integration.unregisterProvider({ targetRef: this.target });
        } catch {
          // Ignore unregister failure after session invalidation or shutdown.
        }
      }
    }
  }

  stop(): void {
    this.lifetime.abort();
    for (const controller of this.active.values()) {
      controller.abort();
    }
  }

  private async tryRefreshSession(
    serverUrl: string,
    serverOrigin: string,
    connectionId: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (!this.connectionStore.getRefreshTokenForOrigin(serverOrigin, connectionId)) {
      return false;
    }
    const proxyBase = encodeGrampsProxyBaseUrl(serverUrl, INTERNAL_GRAMPS_COMPANION_ORIGIN);
    const refreshReq = new Request(`${proxyBase}/api/token/refresh/`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
        [GRAMPS_CONNECTION_ID_HEADER]: connectionId,
      },
      signal,
    });

    let refreshed = false;
    const resp = await handleGrampsProxyRequest(refreshReq, {
      allowlist: this.allowlist,
      fetchImpl: this.fetchImpl,
      getActiveConnectionId: () => this.connectionStore.getActiveConnectionId(),
      getActiveServerBasePath: (origin) => this.connectionStore.getBasePathnameForOrigin(origin),
      getActiveServerOrigin: () => this.connectionStore.getActiveServerOrigin(),
      getRefreshAuthHeadersForOrigin: (origin, connId) =>
        this.connectionStore.getRefreshAuthHeadersForOrigin(origin, connId),
      onTokenResponse: async (origin, connId, tokens) => {
        if (!tokens.accessToken) {
          return false;
        }
        refreshed = await this.connectionStore.updateSessionTokens(
          origin,
          {
            accessToken: tokens.accessToken,
            ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
            ...(tokens.idToken ? { idToken: tokens.idToken } : {}),
          },
          connId,
        );
        return refreshed;
      },
      redactTokenResponses: true,
      rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      requireConnectionId: true,
      signal,
      timeoutMs: 15_000,
    });

    return resp.ok && refreshed;
  }

  private async requestConnectedGramps(
    apiPathWithQuery: string,
    signal: AbortSignal,
  ): Promise<{
    readonly serverName: string;
    readonly serverOrigin: string;
    readonly totalCount: number | null;
    readonly data: unknown;
  }> {
    const profile = this.connectionStore.get();
    if (!profile) {
      throw new Error('GRAMPS_NOT_CONNECTED');
    }

    if (profile.requiresAuth && !profile.accessToken && !profile.refreshToken) {
      throw new Error('GRAMPS_AUTH_REQUIRED');
    }

    const proxyBase = encodeGrampsProxyBaseUrl(profile.serverUrl, INTERNAL_GRAMPS_COMPANION_ORIGIN);
    const requestUrl = `${proxyBase}${apiPathWithQuery.startsWith('/') ? apiPathWithQuery : `/${apiPathWithQuery}`}`;
    const expectedConnectionId = profile.connectionId;

    const runFetch = () =>
      handleGrampsProxyRequest(
        new Request(requestUrl, {
          method: 'GET',
          headers: {
            accept: 'application/json',
            origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
            [GRAMPS_CONNECTION_ID_HEADER]: expectedConnectionId,
          },
          signal,
        }),
        {
          allowlist: this.allowlist,
          fetchImpl: this.fetchImpl,
          getActiveConnectionId: () => this.connectionStore.getActiveConnectionId(),
          getActiveServerBasePath: (origin) => this.connectionStore.getBasePathnameForOrigin(origin),
          getActiveServerOrigin: () => this.connectionStore.getActiveServerOrigin(),
          getAuthHeadersForOrigin: (origin, connId) =>
            this.connectionStore.getAuthHeadersForOrigin(origin, connId),
          rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
          requireConnectionId: true,
          signal,
          timeoutMs: 15_000,
        },
      );

    let resp = await runFetch();
    if (
      resp.status === 401
      && (await this.tryRefreshSession(
        profile.serverUrl,
        profile.serverOrigin,
        expectedConnectionId,
        signal,
      ))
    ) {
      resp = await runFetch();
    }

    if (resp.status === 409) {
      throw new Error('GRAMPS_NOT_CONNECTED');
    }
    if (resp.status === 401 || resp.status === 403) {
      throw new Error('GRAMPS_AUTH_REQUIRED');
    }
    if (!resp.ok) {
      throw new Error(`GRAMPS_UPSTREAM_${resp.status}`);
    }

    const rawTotal = resp.headers.get('x-total-count');
    const parsedTotal = rawTotal !== null && rawTotal.trim() !== '' ? Number(rawTotal) : Number.NaN;
    const totalCount = Number.isFinite(parsedTotal) ? Math.trunc(parsedTotal) : null;
    const data = await resp.json();

    return {
      serverName: profile.serverName,
      serverOrigin: profile.serverOrigin,
      totalCount,
      data,
    };
  }

  async executeOperation(
    operation: GrampsGenealogyOperationName,
    rawInputJson: string,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const input = parseJsonObjectInput(rawInputJson);
    signal.throwIfAborted();

    const profile = this.connectionStore.get();
    if (!profile) {
      throw new Error('GRAMPS_NOT_CONNECTED');
    }

    switch (operation) {
      case GENEALOGY_GET_METADATA_OP: {
        assertOnlyAllowedKeys(input, []);
        const { serverName, serverOrigin, data } = await this.requestConnectedGramps(
          '/api/metadata/',
          signal,
        );
        const rec = asRecord(data);
        if (!rec) {
          throw new Error('GRAMPS_UPSTREAM_502');
        }
        const grampsObj = asRecord(rec.gramps);
        const webApiObj = asRecord(rec.gramps_webapi);
        const databaseObj = asRecord(rec.database);
        const localeObj = asRecord(rec.locale);
        const serverObj = asRecord(rec.server);
        const searchObj = asRecord(rec.search);

        return {
          serverName: asNonEmptyString(databaseObj?.name, 160) ?? serverName,
          serverOrigin,
          grampsVersion: asNonEmptyString(grampsObj?.version, 64),
          webApiVersion: asNonEmptyString(webApiObj?.version, 64),
          databaseName: asNonEmptyString(databaseObj?.name, 160),
          databaseType: asNonEmptyString(databaseObj?.type, 64),
          locale: asNonEmptyString(localeObj?.language, 32),
          objectCounts: sanitizeObjectCounts(rec.object_counts),
          multiTree: serverObj?.multi_tree === true,
          searchBuilding: searchObj?.building === true,
        };
      }

      case GENEALOGY_SEARCH_RECORDS_OP: {
        assertOnlyAllowedKeys(input, ['query', 'objectTypes', 'limit', 'locale']);
        if (typeof input.query !== 'string') {
          throw new Error('GRAMPS_INVALID_INPUT');
        }
        const query = input.query.trim();
        if (!query || query.length > 200) {
          throw new Error('GRAMPS_INVALID_INPUT');
        }
        const limit = parseOptionalLimit(input.limit, 20);

        let objectTypes: string[] = [];
        if (input.objectTypes !== undefined) {
          if (
            !Array.isArray(input.objectTypes)
            || input.objectTypes.length === 0
            || input.objectTypes.length > ALLOWED_GRAMPS_OBJECT_TYPES.length
          ) {
            throw new Error('GRAMPS_INVALID_INPUT');
          }
          const validated: string[] = [];
          for (const rawType of input.objectTypes) {
            if (typeof rawType !== 'string' || !ALLOWED_OBJECT_TYPES_SET.has(rawType)) {
              throw new Error('GRAMPS_INVALID_INPUT');
            }
            validated.push(rawType);
          }
          objectTypes = validated;
        }

        let locale = profile.locale || 'en';
        if (input.locale !== undefined) {
          if (
            typeof input.locale !== 'string'
            || !/^[a-zA-Z]{2,8}(?:[-_][a-zA-Z0-9]{2,8})?$/u.test(input.locale.trim())
          ) {
            throw new Error('GRAMPS_INVALID_INPUT');
          }
          locale = input.locale.trim();
        }

        const params = new URLSearchParams({
          query,
          locale,
          profile: 'all',
          page: '1',
          pagesize: String(limit),
        });
        if (objectTypes.length > 0) {
          params.set('type', objectTypes.join(','));
        }

        const { serverName, serverOrigin, totalCount, data } = await this.requestConnectedGramps(
          `/api/search/?${params.toString()}`,
          signal,
        );
        const rawList = Array.isArray(data) ? data : [];
        const records = rawList
          .map(summarizeSearchRecord)
          .filter((item): item is Record<string, unknown> => item !== null)
          .slice(0, limit);

        return {
          serverName,
          serverOrigin,
          query,
          objectTypes,
          totalCount: totalCount ?? records.length,
          count: records.length,
          records,
        };
      }
    }
  }

  private async dispatch(
    call: NimiIntegrationProviderCall,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (
      call.targetRef !== this.target
      || !call.consumerRef
      || !OPERATION_NAMES.has(call.operation)
    ) {
      throw new Error('GRAMPS_OPERATION_UNAVAILABLE');
    }
    return this.executeOperation(
      call.operation as GrampsGenealogyOperationName,
      call.inputJson,
      signal,
    );
  }

  private async handleCall(call: NimiIntegrationProviderCall): Promise<void> {
    const controller = new AbortController();
    this.active.set(call.callId, controller);
    try {
      let resultJson = '';
      let errorCode = '';
      try {
        resultJson = JSON.stringify(await this.dispatch(call, controller.signal));
      } catch (error) {
        errorCode =
          error instanceof Error && /^GRAMPS_[A-Z0-9_]+$/u.test(error.message)
            ? error.message
            : 'GRAMPS_REQUEST_FAILED';
      }
      if (controller.signal.aborted || this.lifetime.signal.aborted) {
        return;
      }
      await this.integration.completeProvider({
        callId: call.callId,
        resultJson,
        errorCode,
      });
    } finally {
      this.active.delete(call.callId);
    }
  }
}
