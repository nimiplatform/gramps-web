import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSeedArchive, SAMPLE_ORAL_HISTORY_STORY } from '../../genealogy/seedData';
import {
  applyExtractedGenealogy,
  HISTORIAN_SLOT_ID,
  parseBiographyOutput,
  parseExtractedGenealogy,
  streamAncestorBiography,
  streamStoryExtraction,
} from '../historian';
import {
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  setRequireRuntimeOverride,
} from '../runtime';

function makeMockStream(chunks: string[]) {
  return {
    cancel: vi.fn(async () => undefined),
    async *[Symbol.asyncIterator]() {
      for (const text of chunks) {
        yield { type: 'delta' as const, text };
      }
      yield { type: 'completed' as const };
    },
  };
}

describe('AI Family Historian parser, applier, and Nimi stream wiring', () => {
  afterEach(() => {
    setRequireRuntimeOverride(null);
  });

  it('parses fenced JSON oral history extraction and applies records cleanly to archive', () => {
    const rawResponse = [
      'Here are the structured genealogy records:',
      '```json',
      JSON.stringify({
        storyTitle: 'Ingrid Lindholm & Oscar Halvorsen in Astoria',
        era: '1899–1986',
        places: [
          { name: 'Astoria', country: 'United States' },
          { name: 'Bergen', country: 'Norway' },
        ],
        people: [
          {
            tempKey: 'p1',
            givenName: 'Ingrid',
            surname: 'Lindholm',
            gender: 'F',
            occupation: 'Cannery Bookkeeper',
            living: false,
            birthDate: '1899-03-14',
            birthPlace: 'Bergen, Norway',
            deathDate: '1986-11-08',
            deathPlace: 'Astoria, Oregon',
          },
          {
            tempKey: 'p2',
            givenName: 'Oscar',
            surname: 'Halvorsen',
            gender: 'M',
            occupation: 'Columbia River Pilot',
            living: false,
            birthDate: '1895',
          },
          {
            tempKey: 'p3',
            givenName: 'Signe',
            surname: 'Halvorsen',
            gender: 'F',
            occupation: 'Marine Librarian',
            living: false,
            birthDate: '1927',
            birthPlace: 'Astoria, Oregon',
          },
        ],
        families: [
          {
            partner1Key: 'p1',
            partner2Key: 'p2',
            marriageDate: '1924-06-22',
            marriagePlace: 'Astoria, Oregon',
            childKeys: ['p3'],
          },
        ],
        events: [
          {
            type: 'Immigration',
            date: '1921',
            place: 'Astoria, Oregon',
            personKeys: ['p1'],
            description: 'Sailed from Bergen to New York and traveled west to Astoria.',
          },
        ],
        summaryNote: 'Pacific Northwest branch of Ingrid Lindholm and Oscar Halvorsen.',
      }),
      '```',
    ].join('\n');

    const draft = parseExtractedGenealogy(rawResponse, SAMPLE_ORAL_HISTORY_STORY);
    expect(draft.people).toHaveLength(3);
    expect(draft.families).toHaveLength(1);
    expect(draft.events[0]?.type).toBe('Immigration');

    const base = createSeedArchive();
    const applied = applyExtractedGenealogy(base, draft, SAMPLE_ORAL_HISTORY_STORY);
    expect(applied.addedPersonIds).toHaveLength(3);
    expect(applied.archive.people.length).toBe(base.people.length + 3);
    expect(applied.archive.families.length).toBe(base.families.length + 1);
    // Bergen already existed in seed archive so only Astoria should be newly created
    expect(applied.archive.places.filter((p) => p.name === 'Bergen')).toHaveLength(1);
    expect(applied.archive.places.some((p) => p.name === 'Astoria')).toBe(true);
    expect(applied.archive.notes[0]?.id).toBe(applied.addedNoteId);
    expect(applied.archive.notes[0]?.aiGenerated).toBe(true);
  });

  it('parses both structured JSON and plain prose biography responses', () => {
    const archive = createSeedArchive();
    const henrik = archive.people[0]!;

    const jsonBio = parseBiographyOutput(
      JSON.stringify({
        title: 'From Hanseatic Slips to Salmon Bay',
        eraLabel: '1868–1947 · Baltic to Puget Sound',
        narrative: 'Henrik Lindholm grew up in Lübeck before building cedar boats in Ballard.',
        eraTimeline: [
          { year: '1893', event: 'Sailed aboard SS Patricia', historicalContext: 'Panic of 1893' },
        ],
        researchLeads: ['Search Lübeck guild apprentice rolls (1882–1888)'],
      }),
      henrik,
    );
    expect(jsonBio.title).toBe('From Hanseatic Slips to Salmon Bay');
    expect(jsonBio.eraTimeline).toHaveLength(1);
    expect(jsonBio.researchLeads).toHaveLength(1);

    const proseBio = parseBiographyOutput('Henrik built cedar fishing vessels in Ballard.', henrik);
    expect(proseBio.title).toContain('Henrik Lindholm');
    expect(proseBio.narrative).toContain('cedar fishing vessels');
  });

  it('streams biography and story extraction through historian slot and handles connection-required', async () => {
    const archive = createSeedArchive();
    const henrik = archive.people[0]!;

    // 1. Disconnected -> connection-required
    setRequireRuntimeOverride(async () => ({
      ok: false,
      reason: 'disconnected',
      reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
      prompted: true,
      slotId: HISTORIAN_SLOT_ID,
    }));

    const blocked = await streamAncestorBiography({
      archive,
      person: henrik,
      focus: 'biography',
    });
    expect(blocked.status).toBe('connection-required');

    // 2. Connected -> streams from slotId 'historian'
    const streamTurn = vi.fn(async () =>
      makeMockStream([
        '{"title":"Master Shipwright of Ballard","eraLabel":"1868–1947","narrative":"Grounded life story.","eraTimeline":[],"researchLeads":["1910 Census"]}',
      ]),
    );
    const guardSpy = vi.fn(async () => ({
      ok: true as const,
      scope: {
        signal: new AbortController().signal,
        client: {
          ai: { text: { streamTurn } },
        },
      } as never,
    }));
    setRequireRuntimeOverride(guardSpy);

    const bioRes = await streamAncestorBiography({
      archive,
      person: henrik,
      focus: 'era-context',
    });
    expect(bioRes.status).toBe('completed');
    expect(guardSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ai', slotId: 'historian' }),
    );
    expect(streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({ selection: { slotId: 'historian' } }),
    );

    // 3. Story extraction stream
    streamTurn.mockResolvedValueOnce(
      makeMockStream([
        JSON.stringify({
          storyTitle: 'Bergen Branch',
          people: [{ tempKey: 'p1', givenName: 'Ingrid', surname: 'Lindholm', gender: 'F' }],
          families: [],
          events: [],
          places: [],
          summaryNote: 'Summary',
        }),
      ]),
    );
    const extractRes = await streamStoryExtraction({
      storyText: SAMPLE_ORAL_HISTORY_STORY,
      archive,
    });
    expect(extractRes.status).toBe('completed');
    if (extractRes.status === 'completed') {
      expect(extractRes.draft.people[0]?.givenName).toBe('Ingrid');
    }
  });

  it('rejects non-JSON story extraction output cleanly with an actionable error', () => {
    expect(() => parseExtractedGenealogy('This response has no JSON payload.')).toThrow(
      /Could not parse structured JSON/,
    );
  });
});
