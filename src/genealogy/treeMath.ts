import type {
  Family,
  GenealogyArchive,
  GenealogyEvent,
  Person,
  Place,
  RelationshipResult,
  Source,
  StoryNote,
} from './types';

export function formatPersonName(person: Pick<Person, 'givenName' | 'surname' | 'title' | 'suffix'>): string {
  const parts = [person.title, person.givenName, person.surname, person.suffix]
    .map((p) => p?.trim() ?? '')
    .filter(Boolean);
  return parts.join(' ') || 'Unknown Person';
}

export function extractYear(dateStr?: string): number | null {
  if (!dateStr) return null;
  const match = dateStr.match(/\b(\d{4})\b/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1]!, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatLifespan(person: Pick<Person, 'birthDate' | 'deathDate' | 'living'>): string {
  const bYear = extractYear(person.birthDate);
  const dYear = extractYear(person.deathDate);
  if (bYear && dYear) return `${bYear}–${dYear}`;
  if (bYear && person.living) return `b. ${bYear}`;
  if (bYear && !person.living) return `${bYear}–?`;
  if (!bYear && dYear) return `?–${dYear}`;
  return person.living ? 'Living' : 'Dates unknown';
}

export function getPersonById(archive: GenealogyArchive, id?: string): Person | undefined {
  if (!id) return undefined;
  return archive.people.find((p) => p.id === id);
}

export function getPlaceById(archive: GenealogyArchive, id?: string): Place | undefined {
  if (!id) return undefined;
  return archive.places.find((p) => p.id === id);
}

export function formatPlaceHierarchy(archive: GenealogyArchive, placeId?: string): string {
  if (!placeId) return '';
  const chain: string[] = [];
  const visited = new Set<string>();
  let current = getPlaceById(archive, placeId);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    chain.push(current.name);
    current = current.parentPlaceId ? getPlaceById(archive, current.parentPlaceId) : undefined;
  }
  if (chain.length === 1) {
    const first = getPlaceById(archive, placeId);
    if (first && first.country && first.country.toLowerCase() !== first.name.toLowerCase()) {
      chain.push(first.country);
    }
  }
  return chain.join(', ');
}

export function getParentFamilies(archive: GenealogyArchive, personId: string): Family[] {
  return archive.families.filter((f) => f.childIds.includes(personId));
}

export function getSpouseFamilies(archive: GenealogyArchive, personId: string): Family[] {
  return archive.families.filter(
    (f) => f.partner1Id === personId || f.partner2Id === personId,
  );
}

export function getParents(archive: GenealogyArchive, personId: string): Person[] {
  const parentIds = new Set<string>();
  for (const fam of getParentFamilies(archive, personId)) {
    if (fam.partner1Id) parentIds.add(fam.partner1Id);
    if (fam.partner2Id) parentIds.add(fam.partner2Id);
  }
  return [...parentIds]
    .map((id) => getPersonById(archive, id))
    .filter((p): p is Person => Boolean(p));
}

export function getSpouses(archive: GenealogyArchive, personId: string): Person[] {
  const spouseIds = new Set<string>();
  for (const fam of getSpouseFamilies(archive, personId)) {
    if (fam.partner1Id === personId && fam.partner2Id) spouseIds.add(fam.partner2Id);
    if (fam.partner2Id === personId && fam.partner1Id) spouseIds.add(fam.partner1Id);
  }
  return [...spouseIds]
    .map((id) => getPersonById(archive, id))
    .filter((p): p is Person => Boolean(p));
}

export function getChildren(archive: GenealogyArchive, personId: string): Person[] {
  const childIds = new Set<string>();
  for (const fam of getSpouseFamilies(archive, personId)) {
    for (const cid of fam.childIds) childIds.add(cid);
  }
  return [...childIds]
    .map((id) => getPersonById(archive, id))
    .filter((p): p is Person => Boolean(p));
}

export function getSiblings(archive: GenealogyArchive, personId: string): Person[] {
  const sibIds = new Set<string>();
  for (const fam of getParentFamilies(archive, personId)) {
    for (const cid of fam.childIds) {
      if (cid !== personId) sibIds.add(cid);
    }
  }
  return [...sibIds]
    .map((id) => getPersonById(archive, id))
    .filter((p): p is Person => Boolean(p));
}

export function getPersonEvents(archive: GenealogyArchive, personId: string): GenealogyEvent[] {
  return archive.events
    .filter((ev) => ev.personIds.includes(personId))
    .sort((a, b) => {
      const ya = extractYear(a.date) ?? 9999;
      const yb = extractYear(b.date) ?? 9999;
      if (ya !== yb) return ya - yb;
      return a.date.localeCompare(b.date);
    });
}

export function getPersonNotes(archive: GenealogyArchive, personId: string): StoryNote[] {
  const person = getPersonById(archive, personId);
  const directSet = new Set(person?.noteIds ?? []);
  return archive.notes.filter(
    (note) => directSet.has(note.id) || note.personIds.includes(personId),
  );
}

export function getPersonSources(archive: GenealogyArchive, personId: string): Source[] {
  const person = getPersonById(archive, personId);
  const ids = new Set<string>(person?.citationIds ?? []);
  for (const ev of getPersonEvents(archive, personId)) {
    for (const cid of ev.citationIds) ids.add(cid);
  }
  return archive.sources.filter((s) => ids.has(s.id));
}

export function allocateNextGrampsId(
  prefix: 'I' | 'F' | 'E' | 'P' | 'S' | 'N',
  existingIds: readonly string[],
): string {
  let maxNum = 0;
  const regex = new RegExp(`^${prefix}(\\d+)$`, 'i');
  for (const id of existingIds) {
    const match = id.match(regex);
    if (match) {
      const num = Number.parseInt(match[1]!, 10);
      if (Number.isFinite(num) && num > maxNum) {
        maxNum = num;
      }
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(4, '0')}`;
}

export interface AncestorTreeNode {
  readonly person: Person;
  readonly generation: number;
  readonly parents: readonly AncestorTreeNode[];
}

export function buildAncestorTree(
  archive: GenealogyArchive,
  rootPersonId: string,
  maxGenerations: number = 4,
): AncestorTreeNode | null {
  const root = getPersonById(archive, rootPersonId);
  if (!root) return null;

  const visit = (person: Person, generation: number, path: Set<string>): AncestorTreeNode => {
    if (generation >= maxGenerations) {
      return { person, generation, parents: [] };
    }
    const nextPath = new Set(path);
    nextPath.add(person.id);
    const parentNodes = getParents(archive, person.id)
      .filter((p) => !nextPath.has(p.id))
      .slice(0, 2)
      .map((parent) => visit(parent, generation + 1, nextPath));
    return {
      person,
      generation,
      parents: parentNodes,
    };
  };

  return visit(root, 0, new Set());
}

export interface DescendantTreeNode {
  readonly person: Person;
  readonly spouses: readonly Person[];
  readonly generation: number;
  readonly children: readonly DescendantTreeNode[];
}

export function buildDescendantTree(
  archive: GenealogyArchive,
  rootPersonId: string,
  maxGenerations: number = 4,
): DescendantTreeNode | null {
  const root = getPersonById(archive, rootPersonId);
  if (!root) return null;

  const visit = (person: Person, generation: number, path: Set<string>): DescendantTreeNode => {
    const spouses = getSpouses(archive, person.id);
    if (generation >= maxGenerations) {
      return { person, spouses, generation, children: [] };
    }
    const nextPath = new Set(path);
    nextPath.add(person.id);
    const childNodes = getChildren(archive, person.id)
      .filter((c) => !nextPath.has(c.id))
      .sort((a, b) => (extractYear(a.birthDate) ?? 9999) - (extractYear(b.birthDate) ?? 9999))
      .map((child) => visit(child, generation + 1, nextPath));
    return {
      person,
      spouses,
      generation,
      children: childNodes,
    };
  };

  return visit(root, 0, new Set());
}

function collectAncestorDistances(
  archive: GenealogyArchive,
  personId: string,
): Map<string, number> {
  const distances = new Map<string, number>([[personId, 0]]);
  const queue: Array<{ id: string; depth: number }> = [{ id: personId, depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= 12) continue;
    for (const parent of getParents(archive, current.id)) {
      if (!distances.has(parent.id)) {
        distances.set(parent.id, current.depth + 1);
        queue.push({ id: parent.id, depth: current.depth + 1 });
      }
    }
  }
  return distances;
}

function formatGreatPrefix(greats: number): string {
  if (greats <= 0) return '';
  if (greats === 1) return 'Great-';
  if (greats === 2) return '2× Great-';
  return `${greats}× Great-`;
}

function ordinal(n: number): string {
  if (n === 1) return '1st';
  if (n === 2) return '2nd';
  if (n === 3) return '3rd';
  return `${n}th`;
}

/**
 * Calculates the genealogical relationship of `targetId` relative to `fromId`
 * ("target is from's <label>"). Supports direct line, collateral (siblings,
 * aunts/uncles, nieces/nephews, cousins with removals), and spouse/in-law links.
 */
export function calculateRelationship(
  archive: GenealogyArchive,
  fromId: string,
  targetId: string,
): RelationshipResult {
  const fromPerson = getPersonById(archive, fromId);
  const targetPerson = getPersonById(archive, targetId);
  if (!fromPerson || !targetPerson) {
    return { label: 'Unknown', distance: -1, pathDescription: 'Person not found in archive.' };
  }
  if (fromId === targetId) {
    return {
      label: 'Home Person (Self)',
      distance: 0,
      commonAncestorId: fromId,
      pathDescription: `${formatPersonName(fromPerson)} is the reference person.`,
    };
  }

  // Direct spouse check
  if (getSpouses(archive, fromId).some((s) => s.id === targetId)) {
    return {
      label: 'Spouse / Partner',
      distance: 1,
      pathDescription: `${formatPersonName(targetPerson)} is the partner of ${formatPersonName(fromPerson)}.`,
    };
  }

  const fromAnc = collectAncestorDistances(archive, fromId);
  const targetAnc = collectAncestorDistances(archive, targetId);

  let bestLca: { id: string; upFrom: number; upTarget: number } | null = null;
  for (const [ancId, upFrom] of fromAnc.entries()) {
    const upTarget = targetAnc.get(ancId);
    if (upTarget === undefined) continue;
    if (
      !bestLca
      || upFrom + upTarget < bestLca.upFrom + bestLca.upTarget
    ) {
      bestLca = { id: ancId, upFrom, upTarget };
    }
  }

  if (bestLca) {
    const { id: lcaId, upFrom, upTarget } = bestLca;
    const distance = upFrom + upTarget;
    const g = targetPerson.gender;
    let label = 'Relative';

    if (upTarget === 0) {
      // Target is a direct ancestor of from
      if (upFrom === 1) label = g === 'M' ? 'Father' : g === 'F' ? 'Mother' : 'Parent';
      else if (upFrom === 2) label = g === 'M' ? 'Grandfather' : g === 'F' ? 'Grandmother' : 'Grandparent';
      else {
        const prefix = formatGreatPrefix(upFrom - 2);
        const base = g === 'M' ? 'Grandfather' : g === 'F' ? 'Grandmother' : 'Grandparent';
        label = `${prefix}${base}`;
      }
    } else if (upFrom === 0) {
      // Target is a direct descendant of from
      if (upTarget === 1) label = g === 'M' ? 'Son' : g === 'F' ? 'Daughter' : 'Child';
      else if (upTarget === 2) label = g === 'M' ? 'Grandson' : g === 'F' ? 'Granddaughter' : 'Grandchild';
      else {
        const prefix = formatGreatPrefix(upTarget - 2);
        const base = g === 'M' ? 'Grandson' : g === 'F' ? 'Granddaughter' : 'Grandchild';
        label = `${prefix}${base}`;
      }
    } else if (upFrom === 1 && upTarget === 1) {
      label = g === 'M' ? 'Brother' : g === 'F' ? 'Sister' : 'Sibling';
    } else if (upTarget === 1 && upFrom >= 2) {
      const prefix = formatGreatPrefix(upFrom - 2);
      const base = g === 'M' ? 'Uncle' : g === 'F' ? 'Aunt' : 'Aunt / Uncle';
      label = `${prefix}${base}`;
    } else if (upFrom === 1 && upTarget >= 2) {
      const prefix = formatGreatPrefix(upTarget - 2);
      const base = g === 'M' ? 'Nephew' : g === 'F' ? 'Niece' : 'Niece / Nephew';
      label = `${prefix}${base}`;
    } else {
      const degree = Math.min(upFrom, upTarget) - 1;
      const removed = Math.abs(upFrom - upTarget);
      label =
        removed === 0
          ? `${ordinal(degree)} Cousin`
          : `${ordinal(degree)} Cousin ${removed}× Removed`;
    }

    const lcaPerson = getPersonById(archive, lcaId);
    const lcaDesc =
      lcaId === targetId
        ? `${upFrom} generation${upFrom === 1 ? '' : 's'} above ${formatPersonName(fromPerson)}`
        : lcaId === fromId
          ? `${upTarget} generation${upTarget === 1 ? '' : 's'} below ${formatPersonName(fromPerson)}`
          : `Common ancestor: ${lcaPerson ? formatPersonName(lcaPerson) : lcaId}`;

    return {
      label,
      distance,
      commonAncestorId: lcaId,
      pathDescription: lcaDesc,
    };
  }

  // Fallback: undirected BFS across family + spouse graph to detect in-law / marriage links
  const visited = new Set<string>([fromId]);
  const bfsQueue: Array<{ id: string; steps: number }> = [{ id: fromId, steps: 0 }];
  while (bfsQueue.length > 0) {
    const curr = bfsQueue.shift()!;
    if (curr.steps >= 10) continue;
    const neighbors = [
      ...getParents(archive, curr.id),
      ...getChildren(archive, curr.id),
      ...getSpouses(archive, curr.id),
    ];
    for (const next of neighbors) {
      if (next.id === targetId) {
        return {
          label: 'Relative by Marriage',
          distance: curr.steps + 1,
          pathDescription: `Connected through family marriage links (${curr.steps + 1} steps).`,
        };
      }
      if (!visited.has(next.id)) {
        visited.add(next.id);
        bfsQueue.push({ id: next.id, steps: curr.steps + 1 });
      }
    }
  }

  return {
    label: 'Unconnected Branch',
    distance: -1,
    pathDescription: `No recorded kinship path yet between ${formatPersonName(fromPerson)} and ${formatPersonName(targetPerson)}.`,
  };
}

export interface ArchiveStats {
  readonly peopleCount: number;
  readonly familiesCount: number;
  readonly eventsCount: number;
  readonly placesCount: number;
  readonly sourcesCount: number;
  readonly notesCount: number;
  readonly earliestYear: number | null;
  readonly latestYear: number | null;
  readonly countries: readonly string[];
  readonly maxAncestorDepth: number;
}

export function computeArchiveStats(archive: GenealogyArchive): ArchiveStats {
  const years: number[] = [];
  for (const p of archive.people) {
    const b = extractYear(p.birthDate);
    const d = extractYear(p.deathDate);
    if (b) years.push(b);
    if (d) years.push(d);
  }
  for (const e of archive.events) {
    const y = extractYear(e.date);
    if (y) years.push(y);
  }

  const countries = [...new Set(archive.places.map((p) => p.country).filter(Boolean))].sort();
  const distances = collectAncestorDistances(archive, archive.homePersonId);
  let maxDepth = 0;
  for (const d of distances.values()) {
    if (d > maxDepth) maxDepth = d;
  }

  return {
    peopleCount: archive.people.length,
    familiesCount: archive.families.length,
    eventsCount: archive.events.length,
    placesCount: archive.places.length,
    sourcesCount: archive.sources.length,
    notesCount: archive.notes.length,
    earliestYear: years.length > 0 ? Math.min(...years) : null,
    latestYear: years.length > 0 ? Math.max(...years) : null,
    countries,
    maxAncestorDepth: maxDepth + (archive.people.length > 0 ? 1 : 0),
  };
}
