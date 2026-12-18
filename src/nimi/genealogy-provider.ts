import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiShellElement,
} from '@nimiplatform/app-shell';
import type {
  NimiAppIntegrationProvider,
  NimiIntegrationProviderOperation,
} from '@nimiplatform/sdk/app';
import { loadArchive } from '../genealogy/storage';
import {
  extractYear,
  formatLifespan,
  formatPersonName,
  formatPlaceHierarchy,
  getChildren,
  getParents,
  getPersonById,
  getPersonEvents,
  getPersonNotes,
  getPersonSources,
  getSiblings,
  getSpouses,
} from '../genealogy/treeMath';
import type { GenealogyArchive, Person } from '../genealogy/types';
import { guardNimiRuntime } from './runtime';

export const GRAMPS_GENEALOGY_INTEGRATION_ID = 'gramps.genealogy.v1';
export const GRAMPS_GENEALOGY_DISPLAY_NAME = 'Gramps Web · Family Tree & Genealogy';

export const GRAMPS_OP_LIST_PEOPLE = 'list_people';
export const GRAMPS_OP_GET_PERSON_FAMILY = 'get_person_family';
export const GRAMPS_OP_SEARCH_EVENTS = 'search_events';

export interface ListPeopleInput {
  readonly query?: string;
  readonly surname?: string;
  readonly livingOnly?: boolean;
  readonly limit?: number;
}

export interface ExportedPersonSummary {
  readonly id: string;
  readonly fullName: string;
  readonly givenName: string;
  readonly surname: string;
  readonly maidenName: string | null;
  readonly gender: string;
  readonly living: boolean;
  readonly lifespan: string;
  readonly birthDate: string | null;
  readonly birthPlace: string | null;
  readonly deathDate: string | null;
  readonly deathPlace: string | null;
  readonly occupation: string | null;
}

export interface ListPeopleOutput {
  readonly archiveTitle: string;
  readonly homePersonId: string;
  readonly totalCount: number;
  readonly returnedCount: number;
  readonly people: readonly ExportedPersonSummary[];
}

export interface GetPersonFamilyInput {
  readonly personId?: string;
  readonly name?: string;
}

export interface GetPersonFamilyOutput {
  readonly person: ExportedPersonSummary & { readonly biography: string | null };
  readonly parents: readonly ExportedPersonSummary[];
  readonly spouses: readonly ExportedPersonSummary[];
  readonly children: readonly ExportedPersonSummary[];
  readonly siblings: readonly ExportedPersonSummary[];
  readonly events: readonly {
    readonly id: string;
    readonly type: string;
    readonly date: string;
    readonly place: string | null;
    readonly description: string;
  }[];
  readonly notes: readonly {
    readonly id: string;
    readonly title: string;
    readonly category: string;
    readonly era: string | null;
  }[];
  readonly sources: readonly {
    readonly id: string;
    readonly title: string;
    readonly repository: string;
    readonly confidence: string;
  }[];
}

export interface SearchEventsInput {
  readonly query?: string;
  readonly type?: string;
  readonly fromYear?: number;
  readonly toYear?: number;
  readonly placeQuery?: string;
  readonly personId?: string;
  readonly limit?: number;
}

export interface SearchEventsOutput {
  readonly totalMatched: number;
  readonly events: readonly {
    readonly id: string;
    readonly type: string;
    readonly date: string;
    readonly year: number | null;
    readonly place: string | null;
    readonly description: string;
    readonly people: readonly { readonly id: string; readonly fullName: string }[];
  }[];
}

const PERSON_SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    fullName: { type: 'string' },
    givenName: { type: 'string' },
    surname: { type: 'string' },
    maidenName: { type: ['string', 'null'] },
    gender: { type: 'string' },
    living: { type: 'boolean' },
    lifespan: { type: 'string' },
    birthDate: { type: ['string', 'null'] },
    birthPlace: { type: ['string', 'null'] },
    deathDate: { type: ['string', 'null'] },
    deathPlace: { type: ['string', 'null'] },
    occupation: { type: ['string', 'null'] },
  },
  required: ['id', 'fullName', 'givenName', 'surname', 'gender', 'living', 'lifespan'],
};

const LIST_PEOPLE_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    query: { type: 'string', maxLength: 120 },
    surname: { type: 'string', maxLength: 80 },
    livingOnly: { type: 'boolean' },
    limit: { type: 'integer', minimum: 1, maximum: 200 },
  },
});

const LIST_PEOPLE_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    archiveTitle: { type: 'string' },
    homePersonId: { type: 'string' },
    totalCount: { type: 'integer' },
    returnedCount: { type: 'integer' },
    people: { type: 'array', items: PERSON_SUMMARY_SCHEMA },
  },
  required: ['archiveTitle', 'homePersonId', 'totalCount', 'returnedCount', 'people'],
});

const GET_PERSON_FAMILY_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    personId: { type: 'string', maxLength: 40 },
    name: { type: 'string', maxLength: 120 },
  },
});

const GET_PERSON_FAMILY_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    person: PERSON_SUMMARY_SCHEMA,
    parents: { type: 'array', items: PERSON_SUMMARY_SCHEMA },
    spouses: { type: 'array', items: PERSON_SUMMARY_SCHEMA },
    children: { type: 'array', items: PERSON_SUMMARY_SCHEMA },
    siblings: { type: 'array', items: PERSON_SUMMARY_SCHEMA },
    events: { type: 'array', items: { type: 'object' } },
    notes: { type: 'array', items: { type: 'object' } },
    sources: { type: 'array', items: { type: 'object' } },
  },
  required: ['person', 'parents', 'spouses', 'children', 'siblings', 'events', 'notes', 'sources'],
});

const SEARCH_EVENTS_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    query: { type: 'string', maxLength: 120 },
    type: { type: 'string', maxLength: 40 },
    fromYear: { type: 'integer', minimum: 1000, maximum: 2200 },
    toYear: { type: 'integer', minimum: 1000, maximum: 2200 },
    placeQuery: { type: 'string', maxLength: 120 },
    personId: { type: 'string', maxLength: 40 },
    limit: { type: 'integer', minimum: 1, maximum: 200 },
  },
});

const SEARCH_EVENTS_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    totalMatched: { type: 'integer' },
    events: { type: 'array', items: { type: 'object' } },
  },
  required: ['totalMatched', 'events'],
});

export const GRAMPS_GENEALOGY_OPERATIONS: readonly NimiIntegrationProviderOperation[] =
  Object.freeze([
    {
      name: GRAMPS_OP_LIST_PEOPLE,
      displayName: 'List people in family tree',
      description:
        'Lists individuals recorded in the Gramps Web genealogy archive with optional name, surname, or living-status filters.',
      inputSchemaJson: LIST_PEOPLE_INPUT_SCHEMA,
      outputSchemaJson: LIST_PEOPLE_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
    {
      name: GRAMPS_OP_GET_PERSON_FAMILY,
      displayName: 'Get person family & dossier',
      description:
        'Returns parents, spouses, children, siblings, life events, oral history notes, and cited sources for a given person ID or name.',
      inputSchemaJson: GET_PERSON_FAMILY_INPUT_SCHEMA,
      outputSchemaJson: GET_PERSON_FAMILY_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
    {
      name: GRAMPS_OP_SEARCH_EVENTS,
      displayName: 'Search genealogical events',
      description:
        'Searches chronological life events (births, marriages, immigrations, census, deaths) by keyword, type, year range, place, or person.',
      inputSchemaJson: SEARCH_EVENTS_INPUT_SCHEMA,
      outputSchemaJson: SEARCH_EVENTS_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
  ]);

function serializePerson(archive: GenealogyArchive, person: Person): ExportedPersonSummary {
  const birthPlace = formatPlaceHierarchy(archive, person.birthPlaceId);
  const deathPlace = formatPlaceHierarchy(archive, person.deathPlaceId);
  return {
    id: person.id,
    fullName: formatPersonName(person),
    givenName: person.givenName,
    surname: person.surname,
    maidenName: person.maidenName ?? null,
    gender: person.gender,
    living: person.living,
    lifespan: formatLifespan(person),
    birthDate: person.birthDate ?? null,
    birthPlace: birthPlace || null,
    deathDate: person.deathDate ?? null,
    deathPlace: deathPlace || null,
    occupation: person.occupation ?? null,
  };
}

export function queryPeopleList(
  archive: GenealogyArchive,
  input: ListPeopleInput = {},
): ListPeopleOutput {
  const queryNeedle = input.query?.trim().toLowerCase() ?? '';
  const surnameNeedle = input.surname?.trim().toLowerCase() ?? '';
  const limit =
    typeof input.limit === 'number' && Number.isFinite(input.limit)
      ? Math.max(1, Math.min(200, Math.trunc(input.limit)))
      : 50;

  const filtered = archive.people.filter((p) => {
    if (input.livingOnly && !p.living) return false;
    if (surnameNeedle) {
      const matchSurn =
        p.surname.toLowerCase().includes(surnameNeedle)
        || (p.maidenName?.toLowerCase().includes(surnameNeedle) ?? false);
      if (!matchSurn) return false;
    }
    if (queryNeedle) {
      const hay = [
        p.id,
        formatPersonName(p),
        p.maidenName ?? '',
        p.occupation ?? '',
        formatPlaceHierarchy(archive, p.birthPlaceId),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(queryNeedle)) return false;
    }
    return true;
  });

  const sliced = filtered.slice(0, limit).map((p) => serializePerson(archive, p));
  return {
    archiveTitle: archive.archiveTitle,
    homePersonId: archive.homePersonId,
    totalCount: filtered.length,
    returnedCount: sliced.length,
    people: sliced,
  };
}

export function queryPersonFamily(
  archive: GenealogyArchive,
  input: GetPersonFamilyInput,
): GetPersonFamilyOutput {
  let target: Person | undefined;
  if (input.personId?.trim()) {
    target = getPersonById(archive, input.personId.trim());
  } else if (input.name?.trim()) {
    const needle = input.name.trim().toLowerCase();
    target =
      archive.people.find((p) => formatPersonName(p).toLowerCase() === needle)
      ?? archive.people.find((p) => formatPersonName(p).toLowerCase().includes(needle));
  } else {
    target = getPersonById(archive, archive.homePersonId);
  }

  if (!target) {
    throw new Error('GRAMPS_PERSON_NOT_FOUND');
  }

  return {
    person: {
      ...serializePerson(archive, target),
      biography: target.biography ?? null,
    },
    parents: getParents(archive, target.id).map((p) => serializePerson(archive, p)),
    spouses: getSpouses(archive, target.id).map((p) => serializePerson(archive, p)),
    children: getChildren(archive, target.id).map((p) => serializePerson(archive, p)),
    siblings: getSiblings(archive, target.id).map((p) => serializePerson(archive, p)),
    events: getPersonEvents(archive, target.id).map((ev) => ({
      id: ev.id,
      type: ev.type,
      date: ev.date,
      place: formatPlaceHierarchy(archive, ev.placeId) || null,
      description: ev.description,
    })),
    notes: getPersonNotes(archive, target.id).map((n) => ({
      id: n.id,
      title: n.title,
      category: n.category,
      era: n.era ?? null,
    })),
    sources: getPersonSources(archive, target.id).map((s) => ({
      id: s.id,
      title: s.title,
      repository: s.repository,
      confidence: s.confidence,
    })),
  };
}

export function queryEventsSearch(
  archive: GenealogyArchive,
  input: SearchEventsInput = {},
): SearchEventsOutput {
  const queryNeedle = input.query?.trim().toLowerCase() ?? '';
  const typeNeedle = input.type?.trim().toLowerCase() ?? '';
  const placeNeedle = input.placeQuery?.trim().toLowerCase() ?? '';
  const personId = input.personId?.trim() ?? '';
  const limit =
    typeof input.limit === 'number' && Number.isFinite(input.limit)
      ? Math.max(1, Math.min(200, Math.trunc(input.limit)))
      : 50;

  const matched = archive.events
    .filter((ev) => {
      if (typeNeedle && ev.type.toLowerCase() !== typeNeedle) return false;
      if (personId && !ev.personIds.includes(personId)) return false;
      const year = extractYear(ev.date);
      if (typeof input.fromYear === 'number' && (year === null || year < input.fromYear)) {
        return false;
      }
      if (typeof input.toYear === 'number' && (year === null || year > input.toYear)) {
        return false;
      }
      const placeStr = formatPlaceHierarchy(archive, ev.placeId);
      if (placeNeedle && !placeStr.toLowerCase().includes(placeNeedle)) {
        return false;
      }
      if (queryNeedle) {
        const peopleNames = ev.personIds
          .map((pid) => {
            const p = getPersonById(archive, pid);
            return p ? formatPersonName(p) : '';
          })
          .join(' ');
        const hay = `${ev.type} ${ev.date} ${ev.description} ${placeStr} ${peopleNames}`.toLowerCase();
        if (!hay.includes(queryNeedle)) return false;
      }
      return true;
    })
    .sort((a, b) => (extractYear(a.date) ?? 9999) - (extractYear(b.date) ?? 9999));

  return {
    totalMatched: matched.length,
    events: matched.slice(0, limit).map((ev) => ({
      id: ev.id,
      type: ev.type,
      date: ev.date,
      year: extractYear(ev.date),
      place: formatPlaceHierarchy(archive, ev.placeId) || null,
      description: ev.description,
      people: ev.personIds
        .map((pid) => getPersonById(archive, pid))
        .filter((p): p is Person => Boolean(p))
        .map((p) => ({ id: p.id, fullName: formatPersonName(p) })),
    })),
  };
}

export function dispatchGrampsGenealogyOperation(
  readArchive: () => GenealogyArchive,
  operation: string,
  inputJson: string,
): unknown {
  const parsed = inputJson ? (JSON.parse(inputJson) as unknown) : {};
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('GRAMPS_INVALID_INPUT');
  }
  const obj = parsed as Record<string, unknown>;

  if (operation === GRAMPS_OP_LIST_PEOPLE) {
    return queryPeopleList(readArchive(), {
      query: typeof obj.query === 'string' ? obj.query : undefined,
      surname: typeof obj.surname === 'string' ? obj.surname : undefined,
      livingOnly: typeof obj.livingOnly === 'boolean' ? obj.livingOnly : undefined,
      limit: typeof obj.limit === 'number' ? obj.limit : undefined,
    });
  }

  if (operation === GRAMPS_OP_GET_PERSON_FAMILY) {
    return queryPersonFamily(readArchive(), {
      personId: typeof obj.personId === 'string' ? obj.personId : undefined,
      name: typeof obj.name === 'string' ? obj.name : undefined,
    });
  }

  if (operation === GRAMPS_OP_SEARCH_EVENTS) {
    return queryEventsSearch(readArchive(), {
      query: typeof obj.query === 'string' ? obj.query : undefined,
      type: typeof obj.type === 'string' ? obj.type : undefined,
      fromYear: typeof obj.fromYear === 'number' ? obj.fromYear : undefined,
      toYear: typeof obj.toYear === 'number' ? obj.toYear : undefined,
      placeQuery: typeof obj.placeQuery === 'string' ? obj.placeQuery : undefined,
      personId: typeof obj.personId === 'string' ? obj.personId : undefined,
      limit: typeof obj.limit === 'number' ? obj.limit : undefined,
    });
  }

  throw new Error('GRAMPS_UNSUPPORTED_OPERATION');
}

export async function serveGrampsGenealogyScope(
  provider: NimiAppIntegrationProvider,
  readArchive: () => GenealogyArchive,
  signal: AbortSignal,
): Promise<void> {
  const target = await provider.registerProvider({
    integrationId: GRAMPS_GENEALOGY_INTEGRATION_ID,
    displayName: GRAMPS_GENEALOGY_DISPLAY_NAME,
    skill:
      'Query individuals, multi-generation family relationships, oral history notes, and chronological life events from the user’s local Gramps Web family tree.',
    operations: [...GRAMPS_GENEALOGY_OPERATIONS],
  });

  try {
    while (!signal.aborted) {
      let batch;
      try {
        batch = await provider.pollProvider({ waitMs: 25_000 });
      } catch {
        if (signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      for (const call of batch.calls) {
        if (signal.aborted) return;
        let resultJson = '';
        let errorCode = '';
        try {
          if (call.targetRef !== target.targetRef) {
            throw new Error('GRAMPS_TARGET_MISMATCH');
          }
          const payload = dispatchGrampsGenealogyOperation(
            readArchive,
            call.operation,
            call.inputJson,
          );
          resultJson = JSON.stringify(payload);
        } catch (cause) {
          resultJson = '';
          errorCode =
            cause instanceof Error && /^GRAMPS_[A-Z_]+$/.test(cause.message)
              ? cause.message
              : 'GRAMPS_OPERATION_FAILED';
        }
        if (!signal.aborted) {
          await provider
            .completeProvider({
              callId: call.callId,
              resultJson,
              errorCode,
            })
            .catch(() => undefined);
        }
      }
    }
  } finally {
    await provider
      .unregisterProvider({ targetRef: target.targetRef })
      .catch(() => undefined);
  }
}

function extractIntegrationProvider(
  scope: NimiAppScope | null | undefined,
): NimiAppIntegrationProvider | null {
  if (!scope || scope.signal.aborted) return null;
  const candidate = (
    scope.client as { integration?: Partial<NimiAppIntegrationProvider> }
  ).integration;
  if (
    !candidate
    || typeof candidate.registerProvider !== 'function'
    || typeof candidate.pollProvider !== 'function'
    || typeof candidate.completeProvider !== 'function'
    || typeof candidate.unregisterProvider !== 'function'
  ) {
    return null;
  }
  return candidate as NimiAppIntegrationProvider;
}

/**
 * Silently checks for a connected Nimi scope (omitting `action` for integration registration)
 * and registers `gramps.genealogy.v1` if available.
 */
export async function ensureGenealogyIntegrationRegistered(
  readArchive: () => GenealogyArchive,
  signal: AbortSignal,
): Promise<boolean> {
  const guard = await guardNimiRuntime({
    feature: 'Gramps Web Cross-App Genealogy Integration',
    silent: true,
  });
  if (!guard.ok) return false;
  const provider = extractIntegrationProvider(guard.scope);
  if (!provider) return false;
  void serveGrampsGenealogyScope(provider, readArchive, signal).catch(() => undefined);
  return true;
}

/**
 * Passively attaches to `<nimi-shell>` and registers `gramps.genealogy.v1`
 * whenever a connected Runtime scope is active. Unregisters cleanly on disconnect/revoke,
 * renders zero intrusive UI, and never opens Nimi Center automatically.
 */
export function attachGrampsGenealogyProvider(
  options: {
    readonly shell?: NimiShellElement | null;
    readonly readArchive?: () => GenealogyArchive;
  } = {},
): () => void {
  const readArchive = options.readArchive ?? loadArchive;
  let disposed = false;
  let activeController: AbortController | null = null;
  let activeScopeRef: NimiAppScope | null = null;
  let boundShell: NimiShellElement | null = null;

  const stopCurrent = (): void => {
    activeController?.abort();
    activeController = null;
    activeScopeRef = null;
  };

  const startForScope = (scope: NimiAppScope | null | undefined): void => {
    if (disposed) return;
    if (!scope || scope.signal.aborted) {
      stopCurrent();
      return;
    }
    if (activeScopeRef === scope) return;
    stopCurrent();

    const provider = extractIntegrationProvider(scope);
    if (!provider) return;

    const controller = new AbortController();
    activeController = controller;
    activeScopeRef = scope;

    const onScopeAbort = () => controller.abort();
    scope.signal.addEventListener('abort', onScopeAbort, { once: true });

    void serveGrampsGenealogyScope(provider, readArchive, controller.signal)
      .catch(() => {
        // Provider unavailable or integration.provide not active on this session.
      })
      .finally(() => {
        scope.signal.removeEventListener('abort', onScopeAbort);
        if (activeController === controller) {
          activeController = null;
          activeScopeRef = null;
        }
      });
  };

  const onScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ scope?: NimiAppScope | null }>).detail;
    startForScope(detail?.scope ?? null);
  };

  const onDisconnected = (): void => {
    stopCurrent();
  };

  const onRevoked = (): void => {
    stopCurrent();
  };

  const bind = (shell: NimiShellElement): void => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
    startForScope(shell.scope);
  };

  const immediate = options.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 15_000 })
      .then((shell) => bind(shell))
      .catch(() => undefined);
  }

  return () => {
    disposed = true;
    stopCurrent();
    if (boundShell) {
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}
