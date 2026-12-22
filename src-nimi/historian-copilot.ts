import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiRequireRuntimeBlockedResult,
} from '@nimiplatform/app-shell';
import type { NimiLocalAppTextMessage } from '@nimiplatform/sdk';

export const HISTORIAN_SLOT_ID = 'historian';
export const DEFAULT_GRAMPS_PROXY_BASE = '/_gramps_proxy';
export const GRAMPS_CONNECTION_ID_HEADER = 'x-gramps-connection-id';

export type HistorianMode = 'biography' | 'timeline' | 'research-gaps';

export interface GrampsPersonBrief {
  readonly handle: string;
  readonly grampsId: string;
  readonly fullName: string;
  readonly birthDate: string | null;
  readonly birthPlace: string | null;
  readonly deathDate: string | null;
  readonly deathPlace: string | null;
}

export interface GrampsEventBrief {
  readonly handle: string;
  readonly grampsId: string;
  readonly type: string;
  readonly date: string | null;
  readonly placeName: string | null;
  readonly description: string | null;
}

export interface GrampsFamilyBrief {
  readonly handle: string;
  readonly grampsId: string;
  readonly fatherName: string | null;
  readonly motherName: string | null;
  readonly marriageDate: string | null;
  readonly marriagePlace: string | null;
  readonly childCount: number;
}

export interface GrampsSourceBrief {
  readonly handle: string;
  readonly grampsId: string;
  readonly title: string;
  readonly author: string | null;
  readonly pubinfo: string | null;
}

export interface GrampsCitationBrief {
  readonly handle: string;
  readonly grampsId: string;
  readonly sourceHandle: string | null;
  readonly sourceTitle: string | null;
  readonly page: string | null;
  readonly date: string | null;
}

export interface GrampsSearchHitBrief {
  readonly handle: string;
  readonly objectType: string;
  readonly grampsId: string;
  readonly label: string;
  readonly detail: string;
}

export interface LiveGenealogyContext {
  readonly serverName: string;
  readonly grampsVersion: string | null;
  readonly webApiVersion: string | null;
  readonly databaseType: string | null;
  readonly locale: string;
  readonly authenticated: boolean;
  readonly objectCounts: Record<string, number>;
  readonly focusPerson: GrampsPersonBrief | null;
  readonly people: readonly GrampsPersonBrief[];
  readonly events: readonly GrampsEventBrief[];
  readonly families: readonly GrampsFamilyBrief[];
  readonly sources?: readonly GrampsSourceBrief[];
  readonly citations?: readonly GrampsCitationBrief[];
  readonly searchQuery: string;
  readonly searchHits: readonly GrampsSearchHitBrief[];
}

export type HistorianStreamResult =
  | {
      readonly status: 'completed';
      readonly text: string;
    }
  | {
      readonly status: 'canceled';
      readonly text: string;
    }
  | {
      readonly status: 'connection-required';
      readonly blocked: NimiRequireRuntimeBlockedResult;
    }
  | {
      readonly status: 'failed';
      readonly message: string;
      readonly text: string;
    };

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asText(value: unknown, maxLen = 200): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

export function extractFocusPersonIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/person\/([^/?#]+)/iu);
  if (!match?.[1]) {
    return null;
  }
  try {
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded || null;
  } catch {
    return null;
  }
}

function parsePersonBrief(raw: unknown): GrampsPersonBrief | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const profile = asRecord(rec.profile);
  const birth = asRecord(profile?.birth);
  const death = asRecord(profile?.death);
  const given = asText(profile?.name_given, 120) ?? '';
  const surname = asText(profile?.name_surname, 120) ?? '';
  const grampsId = asText(rec.gramps_id, 64) ?? '';
  const handle = asText(rec.handle, 128) ?? '';
  const fullName = [given, surname].filter(Boolean).join(' ').trim() || grampsId || handle;
  if (!fullName) return null;
  return {
    handle,
    grampsId,
    fullName,
    birthDate: asText(birth?.date, 64),
    birthPlace: asText(birth?.place_name, 160),
    deathDate: asText(death?.date, 64),
    deathPlace: asText(death?.place_name, 160),
  };
}

function parseEventBrief(raw: unknown): GrampsEventBrief | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const profile = asRecord(rec.profile);
  const type = asText(profile?.type, 80) ?? asText(rec.type, 80) ?? 'Event';
  const handle = asText(rec.handle, 128) ?? '';
  const grampsId = asText(rec.gramps_id, 64) ?? '';
  if (!handle && !grampsId) return null;
  return {
    handle,
    grampsId,
    type,
    date: asText(profile?.date, 64),
    placeName: asText(profile?.place_name, 160) ?? asText(profile?.place, 160),
    description: asText(rec.description, 200) ?? asText(profile?.description, 200),
  };
}

function parseFamilyBrief(raw: unknown): GrampsFamilyBrief | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const profile = asRecord(rec.profile);
  const father = asRecord(profile?.father);
  const mother = asRecord(profile?.mother);
  const marriage = asRecord(profile?.marriage);
  const handle = asText(rec.handle, 128) ?? '';
  const grampsId = asText(rec.gramps_id, 64) ?? '';
  if (!handle && !grampsId) return null;
  const fatherName = [asText(father?.name_given, 80), asText(father?.name_surname, 80)]
    .filter(Boolean)
    .join(' ') || null;
  const motherName = [asText(mother?.name_given, 80), asText(mother?.name_surname, 80)]
    .filter(Boolean)
    .join(' ') || null;
  const childRefs = Array.isArray(rec.child_ref_list)
    ? rec.child_ref_list
    : Array.isArray(profile?.children)
      ? profile.children
      : [];
  return {
    handle,
    grampsId,
    fatherName,
    motherName,
    marriageDate: asText(marriage?.date, 64),
    marriagePlace: asText(marriage?.place_name, 160),
    childCount: childRefs.length,
  };
}

function parseSourceBrief(raw: unknown): GrampsSourceBrief | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const profile = asRecord(rec.profile);
  const handle = asText(rec.handle, 128) ?? '';
  const grampsId = asText(rec.gramps_id, 64) ?? '';
  const title = asText(rec.title, 180) ?? asText(profile?.title, 180) ?? grampsId ?? handle;
  if (!title) return null;
  return {
    handle,
    grampsId,
    title,
    author: asText(rec.author, 140),
    pubinfo: asText(rec.pubinfo, 160),
  };
}

function parseCitationBrief(raw: unknown): GrampsCitationBrief | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const profile = asRecord(rec.profile);
  const extended = asRecord(rec.extended);
  const extSource = asRecord(extended?.source);
  const handle = asText(rec.handle, 128) ?? '';
  const grampsId = asText(rec.gramps_id, 64) ?? '';
  if (!handle && !grampsId) return null;
  return {
    handle,
    grampsId,
    sourceHandle: asText(rec.source_handle, 128),
    sourceTitle: asText(extSource?.title, 180) ?? asText(profile?.source_title, 180),
    page: asText(rec.page, 140) ?? asText(profile?.page, 140),
    date: asText(profile?.date, 64),
  };
}

function parseSearchHitBrief(raw: unknown): GrampsSearchHitBrief | null {
  const entry = asRecord(raw);
  if (!entry) return null;
  const objectType = asText(entry.object_type, 32) ?? 'record';
  const obj = asRecord(entry.object) ?? entry;
  const profile = asRecord(obj.profile);
  const handle = asText(entry.handle, 128) ?? asText(obj.handle, 128) ?? '';
  const grampsId = asText(obj.gramps_id, 64) ?? '';
  if (!handle && !grampsId) return null;

  let label = grampsId || handle;
  let detail = '';
  if (objectType === 'person') {
    const person = parsePersonBrief(obj);
    if (person) {
      label = person.fullName;
      detail = [
        person.birthDate ? `b. ${person.birthDate}` : '',
        person.deathDate ? `d. ${person.deathDate}` : '',
        person.birthPlace || person.deathPlace || '',
      ]
        .filter(Boolean)
        .join(' · ');
    }
  } else if (objectType === 'event') {
    const ev = parseEventBrief(obj);
    if (ev) {
      label = ev.description ? `${ev.type}: ${ev.description}` : ev.type;
      detail = [ev.date, ev.placeName].filter(Boolean).join(' · ');
    }
  } else {
    label =
      asText(obj.title, 160)
      ?? asText(profile?.name, 160)
      ?? asText(obj.desc, 160)
      ?? grampsId
      ?? handle;
    detail = asText(profile?.date, 64) ?? asText(profile?.place_name, 120) ?? '';
  }

  return {
    handle,
    objectType,
    grampsId,
    label,
    detail,
  };
}

async function fetchJsonSafe(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<{ readonly status: number; readonly ok: boolean; readonly data: unknown }> {
  const res = await fetchImpl(url, { method: 'GET', headers, signal });
  const data = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, data };
}

export async function fetchLiveGenealogyContext(options: {
  readonly proxyBaseUrl?: string;
  readonly accessToken?: string | null;
  readonly connectionId?: string | null;
  readonly searchQuery?: string;
  readonly focusGrampsId?: string | null;
  readonly fallbackServerName?: string;
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
} = {}): Promise<LiveGenealogyContext> {
  const proxyBase = (options.proxyBaseUrl ?? DEFAULT_GRAMPS_PROXY_BASE).replace(/\/+$/u, '');
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const headers: Record<string, string> = { accept: 'application/json' };
  const token = options.accessToken?.trim() ?? '';
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  const connectionId = options.connectionId?.trim() ?? '';
  if (connectionId) {
    headers[GRAMPS_CONNECTION_ID_HEADER] = connectionId;
  }

  const metaRes = await fetchJsonSafe(`${proxyBase}/api/metadata/`, headers, fetchImpl, options.signal);
  if (metaRes.status === 401 || metaRes.status === 403) {
    return {
      serverName: options.fallbackServerName || 'Gramps Web Server',
      grampsVersion: null,
      webApiVersion: null,
      databaseType: null,
      locale: 'en',
      authenticated: false,
      objectCounts: {},
      focusPerson: null,
      people: [],
      events: [],
      families: [],
      sources: [],
      citations: [],
      searchQuery: (options.searchQuery ?? '').trim(),
      searchHits: [],
    };
  }

  if (!metaRes.ok) {
    const errRec = asRecord(metaRes.data);
    const errMsg = asText(errRec?.error, 200) ?? asText(errRec?.message, 200);
    throw new Error(
      errMsg || `Unable to reach Gramps Web API metadata endpoint (HTTP ${metaRes.status}).`,
    );
  }

  const metaRec = asRecord(metaRes.data) ?? {};
  const grampsObj = asRecord(metaRec.gramps);
  const webApiObj = asRecord(metaRec.gramps_webapi);
  const dbObj = asRecord(metaRec.database);
  const localeObj = asRecord(metaRec.locale);
  const rawCounts = asRecord(metaRec.object_counts);
  const objectCounts: Record<string, number> = {};
  if (rawCounts) {
    for (const [key, value] of Object.entries(rawCounts)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        objectCounts[key] = Math.trunc(value);
      }
    }
  }
  const locale = asText(localeObj?.language, 16) ?? 'en';
  const searchQuery = (options.searchQuery ?? '').trim();

  const requests: Array<Promise<{ readonly status: number; readonly ok: boolean; readonly data: unknown }>> = [
    fetchJsonSafe(
      `${proxyBase}/api/people/?locale=${encodeURIComponent(locale)}&profile=self&page=1&pagesize=25`,
      headers,
      fetchImpl,
      options.signal,
    ),
    fetchJsonSafe(
      `${proxyBase}/api/events/?locale=${encodeURIComponent(locale)}&profile=self&page=1&pagesize=25`,
      headers,
      fetchImpl,
      options.signal,
    ),
    fetchJsonSafe(
      `${proxyBase}/api/families/?locale=${encodeURIComponent(locale)}&profile=self&page=1&pagesize=15`,
      headers,
      fetchImpl,
      options.signal,
    ),
    fetchJsonSafe(
      `${proxyBase}/api/sources/?locale=${encodeURIComponent(locale)}&page=1&pagesize=15`,
      headers,
      fetchImpl,
      options.signal,
    ),
    fetchJsonSafe(
      `${proxyBase}/api/citations/?locale=${encodeURIComponent(locale)}&extend=source_handle&page=1&pagesize=15`,
      headers,
      fetchImpl,
      options.signal,
    ),
  ];

  const hasSearch = searchQuery.length > 0;
  if (hasSearch) {
    const params = new URLSearchParams({
      query: searchQuery,
      locale,
      profile: 'all',
      page: '1',
      pagesize: '20',
    });
    requests.push(
      fetchJsonSafe(`${proxyBase}/api/search/?${params.toString()}`, headers, fetchImpl, options.signal),
    );
  }

  const focusId = options.focusGrampsId?.trim() || '';
  if (focusId) {
    const params = new URLSearchParams({
      gramps_id: focusId,
      locale,
      profile: 'self',
    });
    requests.push(
      fetchJsonSafe(`${proxyBase}/api/people/?${params.toString()}`, headers, fetchImpl, options.signal),
    );
  }

  const results = await Promise.all(requests);
  const peopleRes = results[0]!;
  const eventsRes = results[1]!;
  const familiesRes = results[2]!;
  const sourcesRes = results[3]!;
  const citationsRes = results[4]!;
  const searchRes = hasSearch ? results[5] : null;
  const focusRes = focusId ? results[hasSearch ? 6 : 5] : null;

  const people = Array.isArray(peopleRes.data)
    ? peopleRes.data.map(parsePersonBrief).filter((item): item is GrampsPersonBrief => item !== null)
    : [];
  const events = Array.isArray(eventsRes.data)
    ? eventsRes.data.map(parseEventBrief).filter((item): item is GrampsEventBrief => item !== null)
    : [];
  const families = Array.isArray(familiesRes.data)
    ? familiesRes.data.map(parseFamilyBrief).filter((item): item is GrampsFamilyBrief => item !== null)
    : [];
  const sources = sourcesRes.ok && Array.isArray(sourcesRes.data)
    ? sourcesRes.data.map(parseSourceBrief).filter((item): item is GrampsSourceBrief => item !== null)
    : [];
  const citations = citationsRes.ok && Array.isArray(citationsRes.data)
    ? citationsRes.data.map(parseCitationBrief).filter((item): item is GrampsCitationBrief => item !== null)
    : [];
  const searchHits = searchRes && Array.isArray(searchRes.data)
    ? searchRes.data.map(parseSearchHitBrief).filter((item): item is GrampsSearchHitBrief => item !== null)
    : [];
  const focusList = focusRes && Array.isArray(focusRes.data)
    ? focusRes.data.map(parsePersonBrief).filter((item): item is GrampsPersonBrief => item !== null)
    : [];

  return {
    serverName: asText(dbObj?.name, 160) ?? options.fallbackServerName ?? 'Gramps Web Archive',
    grampsVersion: asText(grampsObj?.version, 64),
    webApiVersion: asText(webApiObj?.version, 64),
    databaseType: asText(dbObj?.type, 64),
    locale,
    authenticated: true,
    objectCounts,
    focusPerson: focusList[0] ?? null,
    people,
    events,
    families,
    sources,
    citations,
    searchQuery,
    searchHits,
  };
}

export function buildHistorianMessages(
  mode: HistorianMode,
  userPrompt: string,
  context: LiveGenealogyContext,
): NimiLocalAppTextMessage[] {
  const countSummary = Object.entries(context.objectCounts)
    .map(([key, value]) => `${key}: ${value}`)
    .join(', ');

  const focusBlock = context.focusPerson
    ? [
        'Currently viewed person in Gramps Web:',
        `- [${context.focusPerson.grampsId || context.focusPerson.handle}] ${context.focusPerson.fullName} | Birth: ${context.focusPerson.birthDate ?? 'not recorded'} (${context.focusPerson.birthPlace ?? 'place not recorded'}) | Death: ${context.focusPerson.deathDate ?? 'not recorded'} (${context.focusPerson.deathPlace ?? 'place not recorded'})`,
      ].join('\n')
    : 'Currently viewed person: none selected.';

  const peopleLines = context.people.length > 0
    ? context.people
        .slice(0, 20)
        .map(
          (p) =>
            `- [${p.grampsId || p.handle}] ${p.fullName} | b. ${p.birthDate ?? '?'} (${p.birthPlace ?? '?'}) | d. ${p.deathDate ?? '?'} (${p.deathPlace ?? '?'})`,
        )
        .join('\n')
    : '- (no people records loaded)';

  const eventLines = context.events.length > 0
    ? context.events
        .slice(0, 20)
        .map(
          (e) =>
            `- [${e.grampsId || e.handle}] ${e.type} | date: ${e.date ?? '?'} | place: ${e.placeName ?? '?'}${e.description ? ` | ${e.description}` : ''}`,
        )
        .join('\n')
    : '- (no event records loaded)';

  const familyLines = context.families.length > 0
    ? context.families
        .slice(0, 12)
        .map(
          (f) =>
            `- [${f.grampsId || f.handle}] ${f.fatherName ?? '?'} & ${f.motherName ?? '?'} | m. ${f.marriageDate ?? '?'} (${f.marriagePlace ?? '?'}) | children: ${f.childCount}`,
        )
        .join('\n')
    : '- (no family records loaded)';

  const sourceList = context.sources ?? [];
  const citationList = context.citations ?? [];
  const sourceLines = sourceList.length > 0
    ? [
        'Live Sources from Gramps Web API (/api/sources/):',
        ...sourceList
          .slice(0, 12)
          .map(
            (s) =>
              `- [${s.grampsId || s.handle}] ${s.title}${s.author ? ` | author: ${s.author}` : ''}${s.pubinfo ? ` | pub: ${s.pubinfo}` : ''}`,
          ),
      ].join('\n')
    : '';
  const citationLines = citationList.length > 0
    ? [
        'Live Citations from Gramps Web API (/api/citations/):',
        ...citationList
          .slice(0, 15)
          .map(
            (c) =>
              `- [${c.grampsId || c.handle}] ${c.sourceTitle ?? c.sourceHandle ?? 'Source'}${c.page ? ` | p. ${c.page}` : ''}${c.date ? ` | date: ${c.date}` : ''}`,
          ),
      ].join('\n')
    : '';

  const searchLines = context.searchHits.length > 0
    ? [
        `Live search results for "${context.searchQuery}":`,
        ...context.searchHits
          .slice(0, 15)
          .map(
            (h) =>
              `- [${h.objectType} ${h.grampsId || h.handle}] ${h.label}${h.detail ? ` — ${h.detail}` : ''}`,
          ),
      ].join('\n')
    : '';

  const modeDirective =
    mode === 'biography'
      ? 'Task: Draft a concise, well-structured biographical narrative grounded strictly in the Gramps Web records below. Cite Gramps IDs (e.g. I0001, E0002) inline for every stated fact.'
      : mode === 'timeline'
        ? 'Task: Build a chronological historical era timeline anchoring the recorded dates and places from the Gramps Web archive below, clearly separating [Archive Record] facts from [Historical Era Context] background.'
        : 'Task: Produce an actionable genealogical research-gap checklist identifying missing vital dates, unrecorded places, unresolved parent/family links, and concrete archival record types to verify next.';

  const systemText = [
    'You are the Gramps Web Genealogy Historian Copilot running in strict read-only advisory mode.',
    `Connected Gramps Web archive: "${context.serverName}" (Gramps ${context.grampsVersion ?? 'unknown'}, Web API ${context.webApiVersion ?? 'unknown'}).`,
    countSummary ? `Archive counts: ${countSummary}.` : '',
    '',
    modeDirective,
    '',
    'Strict Historical Grounding Rules:',
    '1. NEVER invent ancestors, parents, spouses, children, dates, places, occupations, or citations not present in the live Gramps Web records below.',
    '2. Explicitly label absent details as "[not recorded in archive]".',
    '3. This copilot is strictly read-only: NEVER claim that you saved, created, or modified any record in Gramps Web.',
    '4. Remind the researcher to verify any historical context against primary archival sources.',
    '',
    focusBlock,
    '',
    'Live People from Gramps Web API (/api/people/):',
    peopleLines,
    '',
    'Live Events from Gramps Web API (/api/events/):',
    eventLines,
    '',
    'Live Families from Gramps Web API (/api/families/):',
    familyLines,
    ...(sourceLines ? ['', sourceLines] : []),
    ...(citationLines ? ['', citationLines] : []),
    ...(searchLines ? ['', searchLines] : []),
  ]
    .filter((line) => line !== undefined)
    .join('\n');

  const defaultPrompt =
    mode === 'biography'
      ? context.focusPerson
        ? `Draft a grounded biographical narrative for ${context.focusPerson.fullName} (${context.focusPerson.grampsId}) using only recorded facts.`
        : 'Draft a grounded family overview biography summarizing the recorded individuals and events in this Gramps Web archive.'
      : mode === 'timeline'
        ? 'Construct a chronological timeline of the recorded events and add brief historical era context for their dates and places.'
        : 'Audit the loaded people, families, and events for missing dates, places, and genealogical research gaps, and list concrete archival follow-up checks.';

  return [
    { role: 'system', text: systemText },
    { role: 'user', text: userPrompt.trim() || defaultPrompt },
  ];
}

export async function runHistorianCopilotStream(options: {
  readonly mode: HistorianMode;
  readonly prompt: string;
  readonly context: LiveGenealogyContext;
  readonly onDelta?: (accumulatedText: string) => void;
  readonly signal?: AbortSignal;
  readonly requireRuntime?: typeof requireNimiRuntime;
}): Promise<HistorianStreamResult> {
  const requireRuntime = options.requireRuntime ?? requireNimiRuntime;
  const runtimeResult = await requireRuntime({
    feature: 'Genealogy Historian Copilot',
    action: 'ai',
    slotId: HISTORIAN_SLOT_ID,
  });

  if (isNimiConnectionRequiredResult(runtimeResult)) {
    return { status: 'connection-required', blocked: runtimeResult };
  }
  if (!runtimeResult.ok) {
    return { status: 'failed', message: 'Nimi Runtime is currently unavailable.', text: '' };
  }

  const { scope } = runtimeResult;
  if (options.signal?.aborted || scope.signal.aborted) {
    return { status: 'canceled', text: '' };
  }

  const messages = buildHistorianMessages(options.mode, options.prompt, options.context);
  const stream = await scope.client.ai.text.streamTurn({
    selection: { slotId: HISTORIAN_SLOT_ID },
    messages,
    temperature: 0.25,
    maxTokens: 1400,
  });

  let accumulated = '';
  let canceled = false;

  const cancelStream = (): void => {
    if (canceled) return;
    canceled = true;
    Promise.resolve(stream.cancel()).catch(() => undefined);
  };

  options.signal?.addEventListener('abort', cancelStream, { once: true });
  scope.signal.addEventListener('abort', cancelStream, { once: true });

  try {
    for await (const event of stream) {
      if (canceled || options.signal?.aborted || scope.signal.aborted) {
        cancelStream();
        return { status: 'canceled', text: accumulated };
      }
      if (event.type === 'delta') {
        accumulated += event.text;
        options.onDelta?.(accumulated);
      } else if (event.type === 'failed') {
        return {
          status: 'failed',
          message: event.actionHint || event.reasonCode || 'AI generation failed.',
          text: accumulated,
        };
      } else if (event.type === 'completed') {
        break;
      }
    }
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return {
      status: 'completed',
      text: accumulated,
    };
  } catch (error) {
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : 'AI generation failed.',
      text: accumulated,
    };
  } finally {
    options.signal?.removeEventListener('abort', cancelStream);
    scope.signal.removeEventListener('abort', cancelStream);
  }
}
