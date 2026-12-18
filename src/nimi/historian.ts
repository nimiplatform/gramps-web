import type {
  NimiLocalAppTextMessage,
  NimiLocalAppTextTurnEvent,
  NimiLocalAppTextTurnInput,
} from '@nimiplatform/sdk/app';
import {
  allocateNextGrampsId,
  formatLifespan,
  formatPersonName,
  formatPlaceHierarchy,
  getChildren,
  getParents,
  getPersonEvents,
  getPersonNotes,
  getPersonSources,
  getSpouses,
} from '../genealogy/treeMath';
import {
  EVENT_TYPES,
  type EventType,
  type Family,
  type Gender,
  type GenealogyArchive,
  type GenealogyEvent,
  type Person,
  type Place,
  type StoryNote,
} from '../genealogy/types';
import {
  guardNimiRuntime,
  isNimiConnectionRequiredResult,
  registerActiveNimiOperation,
  type NimiRequireRuntimeBlockedResult,
} from './runtime';

export const HISTORIAN_SLOT_ID = 'historian';

export type BiographyFocus = 'biography' | 'era-context' | 'research-leads';

export interface EraMilestone {
  readonly year: string;
  readonly event: string;
  readonly historicalContext: string;
}

export interface GeneratedBiography {
  readonly title: string;
  readonly eraLabel: string;
  readonly narrative: string;
  readonly eraTimeline: readonly EraMilestone[];
  readonly researchLeads: readonly string[];
}

export interface ExtractedPlaceDraft {
  readonly name: string;
  readonly country: string;
}

export interface ExtractedPersonDraft {
  readonly tempKey: string;
  readonly givenName: string;
  readonly surname: string;
  readonly maidenName?: string;
  readonly gender: Gender;
  readonly occupation?: string;
  readonly living: boolean;
  readonly birthDate?: string;
  readonly birthPlace?: string;
  readonly deathDate?: string;
  readonly deathPlace?: string;
  readonly biography?: string;
}

export interface ExtractedFamilyDraft {
  readonly partner1Key?: string;
  readonly partner2Key?: string;
  readonly marriageDate?: string;
  readonly marriagePlace?: string;
  readonly childKeys: readonly string[];
}

export interface ExtractedEventDraft {
  readonly type: EventType;
  readonly date: string;
  readonly place?: string;
  readonly personKeys: readonly string[];
  readonly description: string;
}

export interface ExtractedGenealogyDraft {
  readonly storyTitle: string;
  readonly era?: string;
  readonly people: readonly ExtractedPersonDraft[];
  readonly families: readonly ExtractedFamilyDraft[];
  readonly events: readonly ExtractedEventDraft[];
  readonly places: readonly ExtractedPlaceDraft[];
  readonly summaryNote: string;
}

export type BiographyOutcome =
  | { readonly status: 'completed'; readonly biography: GeneratedBiography; readonly rawText: string }
  | { readonly status: 'cancelled'; readonly partialText: string }
  | { readonly status: 'connection-required'; readonly blocked: NimiRequireRuntimeBlockedResult }
  | { readonly status: 'failed'; readonly message: string; readonly partialText: string };

export type StoryExtractionOutcome =
  | { readonly status: 'completed'; readonly draft: ExtractedGenealogyDraft; readonly rawText: string }
  | { readonly status: 'cancelled'; readonly partialText: string }
  | { readonly status: 'connection-required'; readonly blocked: NimiRequireRuntimeBlockedResult }
  | { readonly status: 'failed'; readonly message: string; readonly partialText: string };

type RawStreamOutcome =
  | { readonly status: 'completed'; readonly text: string }
  | { readonly status: 'cancelled'; readonly partialText: string }
  | { readonly status: 'connection-required'; readonly blocked: NimiRequireRuntimeBlockedResult }
  | { readonly status: 'failed'; readonly message: string; readonly partialText: string };

const VALID_EVENT_TYPES = new Set<EventType>(EVENT_TYPES);

async function runHistorianTextStream(input: {
  readonly feature: string;
  readonly messages: NimiLocalAppTextMessage[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
}): Promise<RawStreamOutcome> {
  const guard = await guardNimiRuntime({
    feature: input.feature,
    action: 'ai',
    slotId: HISTORIAN_SLOT_ID,
  });
  if (!guard.ok) {
    return { status: 'connection-required', blocked: guard };
  }

  const scope = guard.scope;
  if (scope.signal.aborted || input.signal?.aborted) {
    return { status: 'cancelled', partialText: '' };
  }

  let cancelled = false;
  let streamCancel: (() => Promise<void>) | null = null;
  const triggerCancel = () => {
    if (cancelled) return;
    cancelled = true;
    void streamCancel?.().catch(() => undefined);
  };

  const unregister = registerActiveNimiOperation(triggerCancel);
  const onCallerAbort = () => triggerCancel();
  const onScopeAbort = () => triggerCancel();
  input.signal?.addEventListener('abort', onCallerAbort, { once: true });
  scope.signal.addEventListener('abort', onScopeAbort, { once: true });

  let accumulated = '';
  let sawTerminal = false;

  try {
    const turnInput: NimiLocalAppTextTurnInput = {
      selection: { slotId: HISTORIAN_SLOT_ID },
      messages: input.messages,
      ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
      ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
    };

    const stream = await scope.client.ai.text.streamTurn(turnInput);
    streamCancel = () => stream.cancel();

    if (cancelled || scope.signal.aborted || input.signal?.aborted) {
      await stream.cancel().catch(() => undefined);
      return { status: 'cancelled', partialText: accumulated };
    }

    for await (const event of stream as AsyncIterable<NimiLocalAppTextTurnEvent>) {
      if (cancelled || scope.signal.aborted || input.signal?.aborted) {
        await stream.cancel().catch(() => undefined);
        return { status: 'cancelled', partialText: accumulated };
      }
      if (event.type === 'delta') {
        accumulated += event.text;
        input.onDelta?.(event.text, accumulated);
      } else if (event.type === 'completed') {
        sawTerminal = true;
        return { status: 'completed', text: accumulated };
      } else if (event.type === 'failed') {
        sawTerminal = true;
        const message = event.actionHint
          ? `${event.reasonCode}: ${event.actionHint}`
          : `AI Family Historian failed (${event.reasonCode})`;
        return { status: 'failed', message, partialText: accumulated };
      }
    }

    if (!sawTerminal) {
      if (cancelled) {
        return { status: 'cancelled', partialText: accumulated };
      }
      if (accumulated.trim().length > 0) {
        return { status: 'completed', text: accumulated };
      }
      return {
        status: 'failed',
        message: 'Stream ended before returning historical output.',
        partialText: accumulated,
      };
    }

    return { status: 'completed', text: accumulated };
  } catch (error) {
    if (cancelled || scope.signal.aborted || input.signal?.aborted) {
      return { status: 'cancelled', partialText: accumulated };
    }
    if (isNimiConnectionRequiredResult(error)) {
      return { status: 'connection-required', blocked: error };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
      partialText: accumulated,
    };
  } finally {
    unregister();
    input.signal?.removeEventListener('abort', onCallerAbort);
    scope.signal.removeEventListener('abort', onScopeAbort);
  }
}

export function extractJsonValue(rawText: string): unknown {
  const fencedMatches = [...rawText.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (const match of fencedMatches) {
    const body = match[1]?.trim();
    if (!body) continue;
    try {
      return JSON.parse(body);
    } catch {
      // Try next code fence.
    }
  }

  const trimmed = rawText.trim();
  const objStart = trimmed.indexOf('{');
  const arrStart = trimmed.indexOf('[');
  const candidates: string[] = [];
  if (objStart >= 0 && trimmed.lastIndexOf('}') > objStart) {
    candidates.push(trimmed.slice(objStart, trimmed.lastIndexOf('}') + 1));
  }
  if (arrStart >= 0 && trimmed.lastIndexOf(']') > arrStart) {
    candidates.push(trimmed.slice(arrStart, trimmed.lastIndexOf(']') + 1));
  }
  candidates.sort((a, b) => b.length - a.length);

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try next slice.
    }
  }
  return null;
}

function normalizeStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((x) => x.trim());
}

function normalizeGender(val: unknown): Gender {
  if (typeof val !== 'string') return 'U';
  const cleaned = val.trim().toUpperCase();
  if (cleaned === 'M' || cleaned === 'MALE') return 'M';
  if (cleaned === 'F' || cleaned === 'FEMALE') return 'F';
  if (cleaned === 'X' || cleaned === 'OTHER' || cleaned === 'NON-BINARY') return 'X';
  return 'U';
}

function normalizeEventType(val: unknown): EventType {
  if (typeof val !== 'string') return 'Custom';
  const trimmed = val.trim();
  if (VALID_EVENT_TYPES.has(trimmed as EventType)) {
    return trimmed as EventType;
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('birth') || lower === 'born') return 'Birth';
  if (lower.includes('death') || lower.includes('died') || lower.includes('pass')) return 'Death';
  if (lower.includes('marr') || lower.includes('wed')) return 'Marriage';
  if (lower.includes('divorc')) return 'Divorce';
  if (lower.includes('immig') || lower.includes('sail') || lower.includes('emig')) return 'Immigration';
  if (lower.includes('migrat') || lower.includes('reloc') || lower.includes('moved')) return 'Migration';
  if (lower.includes('occup') || lower.includes('work') || lower.includes('career')) return 'Occupation';
  if (lower.includes('census')) return 'Census';
  if (lower.includes('milit') || lower.includes('war')) return 'Military Service';
  if (lower.includes('educ') || lower.includes('school') || lower.includes('univ')) return 'Education';
  if (lower.includes('resid') || lower.includes('lived')) return 'Residence';
  if (lower.includes('burial') || lower.includes('inter')) return 'Burial';
  return 'Custom';
}

// ---------------------------------------------------------------------------
// 1. Narrative Biography & Era Context Generator
// ---------------------------------------------------------------------------

export function buildBiographyMessages(input: {
  readonly archive: GenealogyArchive;
  readonly person: Person;
  readonly focus: BiographyFocus;
}): NimiLocalAppTextMessage[] {
  const { archive, person, focus } = input;
  const fullName = formatPersonName(person);
  const birthPlace = formatPlaceHierarchy(archive, person.birthPlaceId);
  const deathPlace = formatPlaceHierarchy(archive, person.deathPlaceId);
  const parents = getParents(archive, person.id).map((p) => `${formatPersonName(p)} (${formatLifespan(p)})`);
  const spouses = getSpouses(archive, person.id).map((p) => `${formatPersonName(p)} (${formatLifespan(p)})`);
  const children = getChildren(archive, person.id).map((p) => `${formatPersonName(p)} (${formatLifespan(p)})`);
  const events = getPersonEvents(archive, person.id).map(
    (ev) => `- ${ev.date || 'Date unknown'} [${ev.type}]${ev.placeId ? ` at ${formatPlaceHierarchy(archive, ev.placeId)}` : ''}: ${ev.description}`,
  );
  const sources = getPersonSources(archive, person.id).map(
    (s) => `- ${s.title} (${s.repository}${s.pageOrEntry ? `, ${s.pageOrEntry}` : ''})`,
  );
  const notes = getPersonNotes(archive, person.id)
    .slice(0, 3)
    .map((n) => `- ${n.title}: ${n.body.slice(0, 220)}`);

  const focusDirective =
    focus === 'era-context'
      ? 'Emphasize historical context of the places and decades this person lived through (maritime trade, migrations, civic history) alongside their documented life events.'
      : focus === 'research-leads'
        ? 'Write a concise factual sketch, then focus heavily on concrete archival research leads, census years, and record repositories to fill gaps.'
        : 'Write a warm, historically accurate biographical narrative grounded strictly in the provided family records and realistic period context without inventing unverified relatives or dates.';

  const systemPrompt = [
    'You are Gramps Web AI Family Historian, a meticulous archival genealogist and historical biographer.',
    focusDirective,
    'Never fabricate unrecorded children, spouses, or exact dates; clearly distinguish recorded family facts from general historical era context.',
    'Respond ONLY with a single JSON object matching this schema:',
    '{',
    '  "title": "Biographical title (<= 80 chars)",',
    '  "eraLabel": "e.g. 1868–1947 · Baltic to Puget Sound",',
    '  "narrative": "2-3 polished paragraphs separated by blank lines.",',
    '  "eraTimeline": [',
    '    { "year": "1893", "event": "Life milestone", "historicalContext": "Brief era backdrop" }',
    '  ],',
    '  "researchLeads": ["Concrete next archival record to search 1", "Lead 2"]',
    '}',
  ].join('\n');

  const userPrompt = [
    `Person: ${fullName} (${person.id})`,
    `Lifespan: ${formatLifespan(person)}`,
    `Birth: ${person.birthDate || 'Unknown'}${birthPlace ? ` in ${birthPlace}` : ''}`,
    person.living
      ? 'Status: Living'
      : `Death: ${person.deathDate || 'Unknown'}${deathPlace ? ` in ${deathPlace}` : ''}`,
    person.maidenName ? `Birth/Maiden Surname: ${person.maidenName}` : null,
    person.occupation ? `Occupation: ${person.occupation}` : null,
    person.biography ? `Existing Summary: ${person.biography}` : null,
    parents.length > 0 ? `Parents: ${parents.join('; ')}` : null,
    spouses.length > 0 ? `Spouses/Partners: ${spouses.join('; ')}` : null,
    children.length > 0 ? `Children: ${children.join('; ')}` : null,
    events.length > 0 ? `Documented Events:\n${events.join('\n')}` : 'Documented Events: none yet.',
    sources.length > 0 ? `Cited Sources:\n${sources.join('\n')}` : null,
    notes.length > 0 ? `Existing Family Notes:\n${notes.join('\n')}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  return [
    { role: 'system', text: systemPrompt },
    { role: 'user', text: userPrompt },
  ];
}

export function parseBiographyOutput(
  rawText: string,
  person: Person,
): GeneratedBiography {
  const fullName = formatPersonName(person);
  const parsed = extractJsonValue(rawText);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const rec = parsed as Record<string, unknown>;
    const title =
      typeof rec.title === 'string' && rec.title.trim()
        ? rec.title.trim()
        : `Historical Biography of ${fullName}`;
    const eraLabel =
      typeof rec.eraLabel === 'string' && rec.eraLabel.trim()
        ? rec.eraLabel.trim()
        : formatLifespan(person);
    const narrative =
      typeof rec.narrative === 'string' && rec.narrative.trim()
        ? rec.narrative.trim()
        : rawText.trim();

    const eraTimeline: EraMilestone[] = [];
    if (Array.isArray(rec.eraTimeline)) {
      for (const item of rec.eraTimeline) {
        if (!item || typeof item !== 'object') continue;
        const m = item as Record<string, unknown>;
        const year = String(m.year ?? '').trim();
        const event = typeof m.event === 'string' ? m.event.trim() : '';
        const historicalContext =
          typeof m.historicalContext === 'string' ? m.historicalContext.trim() : '';
        if (year || event) {
          eraTimeline.push({
            year: year || 'Era',
            event: event || historicalContext,
            historicalContext,
          });
        }
      }
    }

    const researchLeads = normalizeStringArray(rec.researchLeads).slice(0, 6);
    return {
      title,
      eraLabel,
      narrative,
      eraTimeline,
      researchLeads,
    };
  }

  return {
    title: `Historical Biography of ${fullName}`,
    eraLabel: formatLifespan(person),
    narrative: rawText.trim() || `Biographical notes prepared for ${fullName}.`,
    eraTimeline: [],
    researchLeads: [],
  };
}

export async function streamAncestorBiography(input: {
  readonly archive: GenealogyArchive;
  readonly person: Person;
  readonly focus: BiographyFocus;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
}): Promise<BiographyOutcome> {
  const messages = buildBiographyMessages(input);
  const result = await runHistorianTextStream({
    feature: 'AI Family Historian — Narrative Biography',
    messages,
    temperature: 0.45,
    maxTokens: 1400,
    signal: input.signal,
    onDelta: input.onDelta,
  });

  if (result.status !== 'completed') return result;

  return {
    status: 'completed',
    biography: parseBiographyOutput(result.text, input.person),
    rawText: result.text,
  };
}

// ---------------------------------------------------------------------------
// 2. Natural-Language Oral History / Obituary -> Structured Genealogy Extractor
// ---------------------------------------------------------------------------

export function buildStoryExtractionMessages(input: {
  readonly storyText: string;
  readonly existingPeopleSummary?: string;
}): NimiLocalAppTextMessage[] {
  const systemPrompt = [
    'You are Gramps Web Oral History & Obituary Structured Extractor.',
    'Read the provided family story, oral history transcript, or obituary and extract structured genealogy records.',
    'Assign each extracted person a short unique tempKey (e.g. "p1", "p2", "p3") and link families and events using those exact tempKeys.',
    'Use ISO dates (YYYY-MM-DD) when day/month/year are known, or YYYY when only a year is known.',
    'Respond ONLY with a single JSON object matching this exact schema:',
    '{',
    '  "storyTitle": "Concise archival title for this story",',
    '  "era": "e.g. 1899–1986",',
    '  "places": [{ "name": "Astoria, Oregon", "country": "United States" }],',
    '  "people": [',
    '    {',
    '      "tempKey": "p1",',
    '      "givenName": "Ingrid",',
    '      "surname": "Lindholm",',
    '      "maidenName": "",',
    '      "gender": "F",',
    '      "occupation": "Cannery Bookkeeper",',
    '      "living": false,',
    '      "birthDate": "1899-03-14",',
    '      "birthPlace": "Bergen, Norway",',
    '      "deathDate": "1986-11-08",',
    '      "deathPlace": "Astoria, Oregon",',
    '      "biography": "Concise 1-sentence bio grounded in the story."',
    '    }',
    '  ],',
    '  "families": [',
    '    {',
    '      "partner1Key": "p1",',
    '      "partner2Key": "p2",',
    '      "marriageDate": "1924-06-22",',
    '      "marriagePlace": "Astoria, Oregon",',
    '      "childKeys": ["p3"]',
    '    }',
    '  ],',
    '  "events": [',
    '    {',
    '      "type": "Immigration",',
    '      "date": "1921",',
    '      "place": "Astoria, Oregon",',
    '      "personKeys": ["p1"],',
    '      "description": "Sailed from Bergen to New York and traveled west to Astoria."',
    '    }',
    '  ],',
    '  "summaryNote": "1-2 sentence summary of the extracted branch."',
    '}',
  ].join('\n');

  const userPrompt = [
    input.existingPeopleSummary
      ? `Existing archive surnames/people for context:\n${input.existingPeopleSummary}`
      : null,
    `Oral history / obituary text to extract:\n${input.storyText.trim()}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return [
    { role: 'system', text: systemPrompt },
    { role: 'user', text: userPrompt },
  ];
}

export function parseExtractedGenealogy(
  rawText: string,
  originalStory: string = '',
): ExtractedGenealogyDraft {
  const parsed = extractJsonValue(rawText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Could not parse structured JSON records from AI Historian response.');
  }
  const rec = parsed as Record<string, unknown>;

  const places: ExtractedPlaceDraft[] = [];
  if (Array.isArray(rec.places)) {
    for (const item of rec.places) {
      if (typeof item === 'string' && item.trim()) {
        const parts = item.split(',').map((s) => s.trim()).filter(Boolean);
        places.push({
          name: parts[0] ?? item.trim(),
          country: parts.length > 1 ? parts[parts.length - 1]! : 'Unknown',
        });
      } else if (item && typeof item === 'object') {
        const p = item as Record<string, unknown>;
        const name = typeof p.name === 'string' ? p.name.trim() : '';
        if (!name) continue;
        const country =
          typeof p.country === 'string' && p.country.trim() ? p.country.trim() : 'Unknown';
        places.push({ name, country });
      }
    }
  }

  const people: ExtractedPersonDraft[] = [];
  const validKeys = new Set<string>();
  if (Array.isArray(rec.people)) {
    rec.people.forEach((item, idx) => {
      if (!item || typeof item !== 'object') return;
      const p = item as Record<string, unknown>;
      const givenName = typeof p.givenName === 'string' ? p.givenName.trim() : '';
      const surname = typeof p.surname === 'string' ? p.surname.trim() : '';
      if (!givenName && !surname) return;
      const tempKey =
        typeof p.tempKey === 'string' && p.tempKey.trim()
          ? p.tempKey.trim()
          : `p${idx + 1}`;
      validKeys.add(tempKey);
      const deathDate = typeof p.deathDate === 'string' && p.deathDate.trim() ? p.deathDate.trim() : undefined;
      const living = typeof p.living === 'boolean' ? p.living : !deathDate;
      people.push({
        tempKey,
        givenName: givenName || 'Unknown',
        surname,
        maidenName:
          typeof p.maidenName === 'string' && p.maidenName.trim() ? p.maidenName.trim() : undefined,
        gender: normalizeGender(p.gender),
        occupation:
          typeof p.occupation === 'string' && p.occupation.trim() ? p.occupation.trim() : undefined,
        living,
        birthDate:
          typeof p.birthDate === 'string' && p.birthDate.trim() ? p.birthDate.trim() : undefined,
        birthPlace:
          typeof p.birthPlace === 'string' && p.birthPlace.trim() ? p.birthPlace.trim() : undefined,
        deathDate,
        deathPlace:
          typeof p.deathPlace === 'string' && p.deathPlace.trim() ? p.deathPlace.trim() : undefined,
        biography:
          typeof p.biography === 'string' && p.biography.trim() ? p.biography.trim() : undefined,
      });
    });
  }

  const families: ExtractedFamilyDraft[] = [];
  if (Array.isArray(rec.families)) {
    for (const item of rec.families) {
      if (!item || typeof item !== 'object') continue;
      const f = item as Record<string, unknown>;
      const partner1Key =
        typeof f.partner1Key === 'string' && validKeys.has(f.partner1Key.trim())
          ? f.partner1Key.trim()
          : undefined;
      const partner2Key =
        typeof f.partner2Key === 'string' && validKeys.has(f.partner2Key.trim())
          ? f.partner2Key.trim()
          : undefined;
      const childKeys = normalizeStringArray(f.childKeys).filter((k) => validKeys.has(k));
      if (!partner1Key && !partner2Key && childKeys.length === 0) continue;
      families.push({
        partner1Key,
        partner2Key,
        marriageDate:
          typeof f.marriageDate === 'string' && f.marriageDate.trim()
            ? f.marriageDate.trim()
            : undefined,
        marriagePlace:
          typeof f.marriagePlace === 'string' && f.marriagePlace.trim()
            ? f.marriagePlace.trim()
            : undefined,
        childKeys,
      });
    }
  }

  const events: ExtractedEventDraft[] = [];
  if (Array.isArray(rec.events)) {
    for (const item of rec.events) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      const description = typeof e.description === 'string' ? e.description.trim() : '';
      const date = typeof e.date === 'string' ? e.date.trim() : '';
      if (!description && !date) continue;
      const personKeys = normalizeStringArray(e.personKeys).filter((k) => validKeys.has(k));
      events.push({
        type: normalizeEventType(e.type),
        date,
        place: typeof e.place === 'string' && e.place.trim() ? e.place.trim() : undefined,
        personKeys,
        description: description || `${normalizeEventType(e.type)} (${date})`,
      });
    }
  }

  const storyTitle =
    typeof rec.storyTitle === 'string' && rec.storyTitle.trim()
      ? rec.storyTitle.trim()
      : 'Extracted Oral History';
  const era = typeof rec.era === 'string' && rec.era.trim() ? rec.era.trim() : undefined;
  const summaryNote =
    typeof rec.summaryNote === 'string' && rec.summaryNote.trim()
      ? rec.summaryNote.trim()
      : originalStory.trim().slice(0, 200) || 'Extracted family records.';

  return {
    storyTitle,
    era,
    people,
    families,
    events,
    places,
    summaryNote,
  };
}

export async function streamStoryExtraction(input: {
  readonly storyText: string;
  readonly archive: GenealogyArchive;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
}): Promise<StoryExtractionOutcome> {
  const existingSummary = input.archive.people
    .slice(0, 15)
    .map((p) => `${p.id}: ${formatPersonName(p)} (${formatLifespan(p)})`)
    .join('\n');

  const messages = buildStoryExtractionMessages({
    storyText: input.storyText,
    existingPeopleSummary: existingSummary,
  });

  const result = await runHistorianTextStream({
    feature: 'AI Family Historian — Oral History Extractor',
    messages,
    temperature: 0.2,
    maxTokens: 1500,
    signal: input.signal,
    onDelta: input.onDelta,
  });

  if (result.status !== 'completed') return result;

  try {
    const draft = parseExtractedGenealogy(result.text, input.storyText);
    if (draft.people.length === 0 && draft.events.length === 0) {
      return {
        status: 'failed',
        message: 'No structured people or events were extracted from the text.',
        partialText: result.text,
      };
    }
    return {
      status: 'completed',
      draft,
      rawText: result.text,
    };
  } catch (err) {
    return {
      status: 'failed',
      message: err instanceof Error ? err.message : 'Failed to parse extracted records.',
      partialText: result.text,
    };
  }
}

export interface ApplyExtractionResult {
  readonly archive: GenealogyArchive;
  readonly addedPersonIds: readonly string[];
  readonly addedFamilyIds: readonly string[];
  readonly addedEventIds: readonly string[];
  readonly addedPlaceIds: readonly string[];
  readonly addedNoteId: string;
}

/**
 * Commits an `ExtractedGenealogyDraft` into an existing `GenealogyArchive` with
 * deduplicated places, non-colliding Gramps IDs, and an attached Oral History note.
 */
export function applyExtractedGenealogy(
  archive: GenealogyArchive,
  draft: ExtractedGenealogyDraft,
  rawStoryText: string,
): ApplyExtractionResult {
  const nextPlaces: Place[] = [...archive.places];
  const addedPlaceIds: string[] = [];

  const ensurePlaceId = (placeLabel?: string, fallbackCountry?: string): string | undefined => {
    const cleaned = placeLabel?.trim();
    if (!cleaned) return undefined;
    const segments = cleaned.split(',').map((s) => s.trim()).filter(Boolean);
    const primaryName = segments[0] ?? cleaned;
    const country =
      fallbackCountry
      || (segments.length > 1 ? segments[segments.length - 1]! : 'Unknown');
    const existing = nextPlaces.find(
      (p) =>
        p.name.toLowerCase() === primaryName.toLowerCase()
        || p.name.toLowerCase() === cleaned.toLowerCase(),
    );
    if (existing) return existing.id;

    const id = allocateNextGrampsId(
      'P',
      nextPlaces.map((p) => p.id),
    );
    nextPlaces.push({
      id,
      name: primaryName,
      type: 'City',
      country,
      notes: cleaned !== primaryName ? `Recorded place: ${cleaned}` : undefined,
    });
    addedPlaceIds.push(id);
    return id;
  };

  for (const pl of draft.places) {
    ensurePlaceId(pl.name, pl.country);
  }

  const nextNotes: StoryNote[] = [...archive.notes];
  const noteId = allocateNextGrampsId(
    'N',
    nextNotes.map((n) => n.id),
  );

  const nextPeople: Person[] = [...archive.people];
  const addedPersonIds: string[] = [];
  const tempKeyToPersonId = new Map<string, string>();

  for (const p of draft.people) {
    const id = allocateNextGrampsId(
      'I',
      nextPeople.map((x) => x.id),
    );
    tempKeyToPersonId.set(p.tempKey, id);
    addedPersonIds.push(id);
    const birthPlaceId = ensurePlaceId(p.birthPlace);
    const deathPlaceId = ensurePlaceId(p.deathPlace);
    nextPeople.push({
      id,
      givenName: p.givenName,
      surname: p.surname,
      maidenName: p.maidenName,
      gender: p.gender,
      occupation: p.occupation,
      living: p.living,
      birthDate: p.birthDate,
      birthPlaceId,
      deathDate: p.deathDate,
      deathPlaceId,
      biography: p.biography,
      tags: ['Oral History Extract'],
      citationIds: [],
      noteIds: [noteId],
    });
  }

  const nextFamilies: Family[] = [...archive.families];
  const addedFamilyIds: string[] = [];
  for (const f of draft.families) {
    const id = allocateNextGrampsId(
      'F',
      nextFamilies.map((x) => x.id),
    );
    const partner1Id = f.partner1Key ? tempKeyToPersonId.get(f.partner1Key) : undefined;
    const partner2Id = f.partner2Key ? tempKeyToPersonId.get(f.partner2Key) : undefined;
    const childIds = f.childKeys
      .map((k) => tempKeyToPersonId.get(k))
      .filter((x): x is string => Boolean(x));
    const marriagePlaceId = ensurePlaceId(f.marriagePlace);

    nextFamilies.push({
      id,
      partner1Id,
      partner2Id,
      relationshipType: f.marriageDate || f.marriagePlace ? 'Married' : 'Unknown',
      marriageDate: f.marriageDate,
      marriagePlaceId,
      childIds,
      noteIds: [noteId],
    });
    addedFamilyIds.push(id);
  }

  const nextEvents: GenealogyEvent[] = [...archive.events];
  const addedEventIds: string[] = [];

  // Add Birth / Death events from newly extracted people if not duplicated
  for (const p of draft.people) {
    const personId = tempKeyToPersonId.get(p.tempKey);
    if (!personId) continue;
    const fullName = `${p.givenName} ${p.surname}`.trim();
    if (p.birthDate || p.birthPlace) {
      const id = allocateNextGrampsId('E', nextEvents.map((e) => e.id));
      nextEvents.push({
        id,
        type: 'Birth',
        date: p.birthDate || '',
        placeId: ensurePlaceId(p.birthPlace),
        personIds: [personId],
        description: `Birth of ${fullName}`,
        citationIds: [],
      });
      addedEventIds.push(id);
    }
    if (p.deathDate || p.deathPlace) {
      const id = allocateNextGrampsId('E', nextEvents.map((e) => e.id));
      nextEvents.push({
        id,
        type: 'Death',
        date: p.deathDate || '',
        placeId: ensurePlaceId(p.deathPlace),
        personIds: [personId],
        description: `Death of ${fullName}`,
        citationIds: [],
      });
      addedEventIds.push(id);
    }
  }

  // Add explicit extracted events
  for (const ev of draft.events) {
    const mappedPeople = ev.personKeys
      .map((k) => tempKeyToPersonId.get(k))
      .filter((x): x is string => Boolean(x));
    const isDuplicateVital =
      (ev.type === 'Birth' || ev.type === 'Death')
      && mappedPeople.length === 1
      && nextEvents.some(
        (existing) =>
          existing.type === ev.type
          && existing.personIds.includes(mappedPeople[0]!),
      );
    if (isDuplicateVital) continue;

    const id = allocateNextGrampsId('E', nextEvents.map((e) => e.id));
    nextEvents.push({
      id,
      type: ev.type,
      date: ev.date,
      placeId: ensurePlaceId(ev.place),
      personIds: mappedPeople.length > 0 ? mappedPeople : addedPersonIds.slice(0, 1),
      description: ev.description,
      citationIds: [],
    });
    addedEventIds.push(id);
  }

  const storyNote: StoryNote = {
    id: noteId,
    title: draft.storyTitle,
    category: 'Oral History',
    personIds: addedPersonIds,
    era: draft.era,
    recordedDate: new Date().toISOString().slice(0, 10),
    body: rawStoryText.trim() || draft.summaryNote,
    aiGenerated: true,
  };
  nextNotes.unshift(storyNote);

  return {
    archive: {
      ...archive,
      people: nextPeople,
      families: nextFamilies,
      events: nextEvents,
      places: nextPlaces,
      notes: nextNotes,
      updatedAt: new Date().toISOString(),
    },
    addedPersonIds,
    addedFamilyIds,
    addedEventIds,
    addedPlaceIds,
    addedNoteId: noteId,
  };
}
