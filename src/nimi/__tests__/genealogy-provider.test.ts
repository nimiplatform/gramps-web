import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NimiAppIntegrationProvider } from '@nimiplatform/sdk/app';
import { createSeedArchive } from '../../genealogy/seedData';
import {
  dispatchGrampsGenealogyOperation,
  ensureGenealogyIntegrationRegistered,
  GRAMPS_GENEALOGY_INTEGRATION_ID,
  GRAMPS_GENEALOGY_OPERATIONS,
  GRAMPS_OP_GET_PERSON_FAMILY,
  GRAMPS_OP_LIST_PEOPLE,
  GRAMPS_OP_SEARCH_EVENTS,
  serveGrampsGenealogyScope,
  type GetPersonFamilyOutput,
  type ListPeopleOutput,
  type SearchEventsOutput,
} from '../genealogy-provider';
import { setRequireRuntimeOverride, type RequireRuntimeFn } from '../runtime';

describe('Cross-App Genealogy Integration Provider (gramps.genealogy.v1)', () => {
  afterEach(() => {
    setRequireRuntimeOverride(null);
  });

  it('declares gramps.genealogy.v1 operations with retryPolicy none and supportsCancel false', () => {
    expect(GRAMPS_GENEALOGY_INTEGRATION_ID).toBe('gramps.genealogy.v1');
    expect(GRAMPS_GENEALOGY_OPERATIONS.map((op) => op.name)).toEqual([
      'list_people',
      'get_person_family',
      'search_events',
    ]);
    for (const op of GRAMPS_GENEALOGY_OPERATIONS) {
      expect(op.retryPolicy).toBe('none');
      expect(op.supportsCancel).toBe(false);
      expect(op.effect).toBe('read');
    }
  });

  it('dispatches list_people, get_person_family, and search_events accurately', () => {
    const archive = createSeedArchive();
    const readArchive = () => archive;

    const listRes = dispatchGrampsGenealogyOperation(
      readArchive,
      GRAMPS_OP_LIST_PEOPLE,
      JSON.stringify({ surname: 'Vargas' }),
    ) as ListPeopleOutput;
    expect(listRes.totalCount).toBe(4);
    expect(listRes.people.some((p) => p.fullName === 'Mateo Vargas')).toBe(true);

    const famRes = dispatchGrampsGenealogyOperation(
      readArchive,
      GRAMPS_OP_GET_PERSON_FAMILY,
      JSON.stringify({ personId: 'I0005' }),
    ) as GetPersonFamilyOutput;
    expect(famRes.person.fullName).toBe('Soren Lindholm');
    expect(famRes.parents.map((p) => p.id)).toEqual(['I0001', 'I0002']);
    expect(famRes.spouses.map((p) => p.id)).toEqual(['I0007']);
    expect(famRes.children.map((p) => p.id)).toEqual(['I0009']);
    expect(famRes.siblings.map((p) => p.id)).toEqual(['I0006']);

    const byNameRes = dispatchGrampsGenealogyOperation(
      readArchive,
      GRAMPS_OP_GET_PERSON_FAMILY,
      JSON.stringify({ name: 'Henrik Lindholm' }),
    ) as GetPersonFamilyOutput;
    expect(byNameRes.person.id).toBe('I0001');

    const evRes = dispatchGrampsGenealogyOperation(
      readArchive,
      GRAMPS_OP_SEARCH_EVENTS,
      JSON.stringify({ fromYear: 1890, toYear: 1900, placeQuery: 'Ballard' }),
    ) as SearchEventsOutput;
    expect(evRes.totalMatched).toBeGreaterThanOrEqual(3);
    expect(evRes.events.every((e) => (e.year ?? 0) >= 1890 && (e.year ?? 0) <= 1900)).toBe(true);

    expect(() =>
      dispatchGrampsGenealogyOperation(
        readArchive,
        GRAMPS_OP_GET_PERSON_FAMILY,
        JSON.stringify({ personId: 'I9999' }),
      ),
    ).toThrow('GRAMPS_PERSON_NOT_FOUND');

    expect(() =>
      dispatchGrampsGenealogyOperation(readArchive, 'unknown_op', '{}'),
    ).toThrow('GRAMPS_UNSUPPORTED_OPERATION');
  });

  it('filters search_events by event type and personId cleanly', () => {
    const archive = createSeedArchive();
    const res = dispatchGrampsGenealogyOperation(
      () => archive,
      GRAMPS_OP_SEARCH_EVENTS,
      JSON.stringify({ type: 'Immigration', personId: 'I0001' }),
    ) as SearchEventsOutput;
    expect(res.totalMatched).toBe(1);
    expect(res.events[0]?.year).toBe(1893);
    expect(res.events[0]?.people[0]?.fullName).toBe('Henrik Lindholm');
  });

  it('registers, polls, completes calls, and unregisters cleanly on abort', async () => {
    const archive = createSeedArchive();
    const controller = new AbortController();
    let polled = 0;

    const registerProvider = vi.fn(async () => ({ targetRef: 'target-gramps-1' }));
    const pollProvider = vi.fn(async () => {
      polled += 1;
      if (polled === 1) {
        return {
          calls: [
            {
              callId: 'call-1',
              targetRef: 'target-gramps-1',
              operation: GRAMPS_OP_LIST_PEOPLE,
              inputJson: JSON.stringify({ livingOnly: true }),
            },
          ],
          canceledCallIds: [],
        };
      }
      controller.abort();
      return { calls: [], canceledCallIds: [] };
    });
    const completeProvider = vi.fn(
      async (_input: { callId: string; resultJson: string; errorCode: string }) => ({}),
    );
    const unregisterProvider = vi.fn(async (_input: { targetRef: string }) => ({}));

    const provider = {
      registerProvider,
      pollProvider,
      completeProvider,
      unregisterProvider,
    } as unknown as NimiAppIntegrationProvider;

    await serveGrampsGenealogyScope(provider, () => archive, controller.signal);

    expect(registerProvider).toHaveBeenCalledWith(
      expect.objectContaining({ integrationId: 'gramps.genealogy.v1' }),
    );
    expect(completeProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'call-1',
        errorCode: '',
      }),
    );
    const completedArg = completeProvider.mock.calls[0]?.[0] as
      | { resultJson: string }
      | undefined;
    const parsedResult = JSON.parse(completedArg?.resultJson ?? '{}') as ListPeopleOutput;
    expect(parsedResult.people.every((p) => p.living)).toBe(true);
    expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target-gramps-1' });
  });

  it('omits action when checking runtime for integration registration', async () => {
    const guardSpy = vi.fn<RequireRuntimeFn>(async () => ({
      ok: false as const,
      reason: 'disconnected' as const,
      reasonCode: 'NIMI_CONNECTION_REQUIRED' as const,
      prompted: false,
    }));
    setRequireRuntimeOverride(guardSpy);

    const registered = await ensureGenealogyIntegrationRegistered(
      createSeedArchive,
      new AbortController().signal,
    );
    expect(registered).toBe(false);
    expect(guardSpy).toHaveBeenCalledWith({
      feature: 'Gramps Web Cross-App Genealogy Integration',
      silent: true,
    });
    const firstArg = (guardSpy.mock.calls[0]?.[0] ?? {}) as Record<string, unknown>;
    expect('action' in firstArg).toBe(false);
  });
});
