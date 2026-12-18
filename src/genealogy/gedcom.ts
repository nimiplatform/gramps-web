import { allocateNextGrampsId, formatPlaceHierarchy } from './treeMath';
import type {
  EventType,
  Family,
  Gender,
  GenealogyArchive,
  GenealogyEvent,
  Person,
  Place,
  Source,
  StoryNote,
} from './types';

const MONTHS_GED = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
] as const;

const GED_EVENT_TAG_MAP: Readonly<Record<string, EventType>> = {
  BIRT: 'Birth',
  DEAT: 'Death',
  MARR: 'Marriage',
  DIV: 'Divorce',
  IMMI: 'Immigration',
  EMIG: 'Migration',
  OCCU: 'Occupation',
  CENS: 'Census',
  EDUC: 'Education',
  RESI: 'Residence',
  BURI: 'Burial',
  EVEN: 'Custom',
};

const EVENT_TYPE_TO_GED_TAG: Readonly<Record<EventType, string>> = {
  Birth: 'BIRT',
  Death: 'DEAT',
  Marriage: 'MARR',
  Divorce: 'DIV',
  Immigration: 'IMMI',
  Migration: 'EMIG',
  Occupation: 'OCCU',
  Census: 'CENS',
  'Military Service': 'EVEN',
  Education: 'EDUC',
  Residence: 'RESI',
  Burial: 'BURI',
  Custom: 'EVEN',
};

export function toGedcomDate(isoOrRaw?: string): string {
  if (!isoOrRaw?.trim()) return '';
  const trimmed = isoOrRaw.trim();
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const year = iso[1]!;
    const monthIdx = Number.parseInt(iso[2]!, 10) - 1;
    const day = Number.parseInt(iso[3]!, 10);
    if (monthIdx >= 0 && monthIdx < 12 && day >= 1 && day <= 31) {
      return `${day} ${MONTHS_GED[monthIdx]} ${year}`;
    }
  }
  const isoYm = trimmed.match(/^(\d{4})-(\d{2})$/);
  if (isoYm) {
    const monthIdx = Number.parseInt(isoYm[2]!, 10) - 1;
    if (monthIdx >= 0 && monthIdx < 12) {
      return `${MONTHS_GED[monthIdx]} ${isoYm[1]}`;
    }
  }
  return trimmed.toUpperCase();
}

export function fromGedcomDate(gedDate?: string): string {
  if (!gedDate?.trim()) return '';
  const trimmed = gedDate.trim();
  const dmy = trimmed.match(/^(\d{1,2})\s+([A-Z]{3})\s+(\d{4})$/i);
  if (dmy) {
    const day = String(Number.parseInt(dmy[1]!, 10)).padStart(2, '0');
    const monthIdx = MONTHS_GED.indexOf(dmy[2]!.toUpperCase() as (typeof MONTHS_GED)[number]);
    if (monthIdx >= 0) {
      return `${dmy[3]}-${String(monthIdx + 1).padStart(2, '0')}-${day}`;
    }
  }
  const my = trimmed.match(/^([A-Z]{3})\s+(\d{4})$/i);
  if (my) {
    const monthIdx = MONTHS_GED.indexOf(my[1]!.toUpperCase() as (typeof MONTHS_GED)[number]);
    if (monthIdx >= 0) {
      return `${my[2]}-${String(monthIdx + 1).padStart(2, '0')}`;
    }
  }
  return trimmed;
}

function appendWrappedText(lines: string[], level: number, tag: string, text: string): void {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  paragraphs.forEach((paragraph, pIdx) => {
    const chunkSize = 180;
    const firstSlice = paragraph.slice(0, chunkSize);
    lines.push(`${pIdx === 0 ? level : level + 1} ${pIdx === 0 ? tag : 'CONT'} ${firstSlice}`.trimEnd());
    let offset = chunkSize;
    while (offset < paragraph.length) {
      lines.push(`${level + 1} CONC ${paragraph.slice(offset, offset + chunkSize)}`);
      offset += chunkSize;
    }
  });
}

/**
 * Exports a `GenealogyArchive` to a standards-compliant UTF-8 GEDCOM 5.5.1 document.
 */
export function exportGedcom551(archive: GenealogyArchive): string {
  const lines: string[] = [];
  const today = new Date().toISOString().slice(0, 10);

  lines.push('0 HEAD');
  lines.push('1 SOUR GRAMPS_WEB_NIMI');
  lines.push('2 NAME Gramps Web (Nimi Local-First Edition)');
  lines.push('2 VERS 26.12.0');
  lines.push(`1 DATE ${toGedcomDate(today)}`);
  lines.push('1 SUBM @SUBM1@');
  lines.push('1 GEDC');
  lines.push('2 VERS 5.5.1');
  lines.push('2 FORM LINEAGE-LINKED');
  lines.push('1 CHAR UTF-8');
  lines.push(`1 NOTE ${archive.archiveTitle}`);
  lines.push('0 @SUBM1@ SUBM');
  lines.push('1 NAME Gramps Web Researcher');

  // Individuals
  for (const person of archive.people) {
    lines.push(`0 @${person.id}@ INDI`);
    const nameLine = `${person.givenName} /${person.surname}/`.trim();
    lines.push(`1 NAME ${nameLine}`);
    if (person.givenName) lines.push(`2 GIVN ${person.givenName}`);
    if (person.surname) lines.push(`2 SURN ${person.surname}`);
    if (person.maidenName) lines.push(`2 _MARNM ${person.maidenName}`);
    lines.push(`1 SEX ${person.gender}`);

    if (person.birthDate || person.birthPlaceId) {
      lines.push('1 BIRT');
      if (person.birthDate) lines.push(`2 DATE ${toGedcomDate(person.birthDate)}`);
      const bp = formatPlaceHierarchy(archive, person.birthPlaceId);
      if (bp) lines.push(`2 PLAC ${bp}`);
    }

    if (!person.living || person.deathDate || person.deathPlaceId) {
      lines.push('1 DEAT Y');
      if (person.deathDate) lines.push(`2 DATE ${toGedcomDate(person.deathDate)}`);
      const dp = formatPlaceHierarchy(archive, person.deathPlaceId);
      if (dp) lines.push(`2 PLAC ${dp}`);
    }

    if (person.occupation) {
      lines.push(`1 OCCU ${person.occupation}`);
    }

    // Extra individual events (non-birth/death/marriage)
    const extraEvents = archive.events.filter(
      (ev) =>
        ev.personIds.includes(person.id)
        && ev.type !== 'Birth'
        && ev.type !== 'Death'
        && ev.type !== 'Marriage'
        && ev.type !== 'Divorce',
    );
    for (const ev of extraEvents) {
      const gedTag = EVENT_TYPE_TO_GED_TAG[ev.type] ?? 'EVEN';
      lines.push(`1 ${gedTag}${gedTag === 'EVEN' ? '' : ''}`);
      if (gedTag === 'EVEN') lines.push(`2 TYPE ${ev.type}`);
      if (ev.date) lines.push(`2 DATE ${toGedcomDate(ev.date)}`);
      const pl = formatPlaceHierarchy(archive, ev.placeId);
      if (pl) lines.push(`2 PLAC ${pl}`);
      if (ev.description) appendWrappedText(lines, 2, 'NOTE', ev.description);
      for (const cid of ev.citationIds) {
        lines.push(`2 SOUR @${cid}@`);
      }
    }

    for (const fam of archive.families) {
      if (fam.childIds.includes(person.id)) {
        lines.push(`1 FAMC @${fam.id}@`);
      }
      if (fam.partner1Id === person.id || fam.partner2Id === person.id) {
        lines.push(`1 FAMS @${fam.id}@`);
      }
    }

    for (const cid of person.citationIds) {
      lines.push(`1 SOUR @${cid}@`);
    }
    for (const nid of person.noteIds) {
      lines.push(`1 NOTE @${nid}@`);
    }
    if (person.biography) {
      appendWrappedText(lines, 1, 'NOTE', person.biography);
    }
  }

  // Families
  for (const fam of archive.families) {
    lines.push(`0 @${fam.id}@ FAM`);
    if (fam.partner1Id) lines.push(`1 HUSB @${fam.partner1Id}@`);
    if (fam.partner2Id) lines.push(`1 WIFE @${fam.partner2Id}@`);
    for (const cid of fam.childIds) {
      lines.push(`1 CHIL @${cid}@`);
    }
    if (fam.marriageDate || fam.marriagePlaceId) {
      lines.push('1 MARR');
      if (fam.marriageDate) lines.push(`2 DATE ${toGedcomDate(fam.marriageDate)}`);
      const mp = formatPlaceHierarchy(archive, fam.marriagePlaceId);
      if (mp) lines.push(`2 PLAC ${mp}`);
    }
    if (fam.divorceDate) {
      lines.push('1 DIV');
      lines.push(`2 DATE ${toGedcomDate(fam.divorceDate)}`);
    }
    for (const nid of fam.noteIds) {
      lines.push(`1 NOTE @${nid}@`);
    }
  }

  // Sources
  for (const source of archive.sources) {
    lines.push(`0 @${source.id}@ SOUR`);
    lines.push(`1 TITL ${source.title}`);
    if (source.author) lines.push(`1 AUTH ${source.author}`);
    if (source.publicationInfo) lines.push(`1 PUBL ${source.publicationInfo}`);
    if (source.repository) lines.push(`1 REPO ${source.repository}`);
    if (source.callNumber) lines.push(`1 CALN ${source.callNumber}`);
    if (source.transcript) appendWrappedText(lines, 1, 'TEXT', source.transcript);
  }

  // Notes
  for (const note of archive.notes) {
    const header = note.title ? `${note.title}\n${note.body}` : note.body;
    appendWrappedText(lines, 0, `@${note.id}@ NOTE`, header);
  }

  lines.push('0 TRLR');
  return `${lines.join('\n')}\n`;
}

interface GedcomLine {
  readonly level: number;
  readonly xref?: string;
  readonly tag: string;
  readonly value: string;
}

interface GedcomNode {
  readonly level: number;
  readonly xref?: string;
  readonly tag: string;
  value: string;
  readonly children: GedcomNode[];
}

function parseGedcomLine(rawLine: string): GedcomLine | null {
  const cleaned = rawLine.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return null;
  const match = cleaned.match(/^(\d+)\s+(?:@([^@]+)@\s+)?([A-Z0-9_]+)(?:\s+(.*))?$/i);
  if (!match) return null;
  return {
    level: Number.parseInt(match[1]!, 10),
    xref: match[2]?.trim(),
    tag: match[3]!.toUpperCase(),
    value: match[4] ?? '',
  };
}

function parseGedcomTree(text: string): GedcomNode[] {
  const roots: GedcomNode[] = [];
  const stack: GedcomNode[] = [];

  for (const rawLine of text.replace(/\r\n/g, '\n').split('\n')) {
    const parsed = parseGedcomLine(rawLine);
    if (!parsed) continue;

    // Handle CONT/CONC text continuations directly onto parent node
    if ((parsed.tag === 'CONT' || parsed.tag === 'CONC') && stack.length > 0) {
      while (stack.length > 0 && stack[stack.length - 1]!.level >= parsed.level) {
        stack.pop();
      }
      const target = stack[stack.length - 1];
      if (target) {
        target.value += parsed.tag === 'CONT' ? `\n${parsed.value}` : parsed.value;
        continue;
      }
    }

    const node: GedcomNode = {
      level: parsed.level,
      xref: parsed.xref,
      tag: parsed.tag,
      value: parsed.value,
      children: [],
    };

    while (stack.length > 0 && stack[stack.length - 1]!.level >= node.level) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1]!.children.push(node);
    }
    stack.push(node);
  }
  return roots;
}

function stripXref(val: string): string {
  const m = val.trim().match(/^@([^@]+)@$/);
  return m ? m[1]!.trim() : '';
}

function parseGedcomName(rawName: string, givnChild?: string, surnChild?: string): {
  givenName: string;
  surname: string;
} {
  if (givnChild || surnChild) {
    return {
      givenName: givnChild?.trim() || rawName.replace(/\/.*?\//g, '').trim() || 'Unknown',
      surname: surnChild?.trim() || (rawName.match(/\/([^/]*)\//)?.[1]?.trim() ?? ''),
    };
  }
  const slashMatch = rawName.match(/^(.*?)\/([^/]*)\/(.*)$/);
  if (slashMatch) {
    return {
      givenName: slashMatch[1]!.trim() || 'Unknown',
      surname: slashMatch[2]!.trim(),
    };
  }
  const parts = rawName.trim().split(/\s+/);
  if (parts.length <= 1) {
    return { givenName: parts[0] || 'Unknown', surname: '' };
  }
  return {
    givenName: parts.slice(0, -1).join(' '),
    surname: parts[parts.length - 1]!,
  };
}

export interface ParsedGedcomResult {
  readonly archive: GenealogyArchive;
  readonly counts: {
    readonly people: number;
    readonly families: number;
    readonly events: number;
    readonly places: number;
    readonly sources: number;
    readonly notes: number;
  };
  readonly warnings: readonly string[];
}

/**
 * Parses a GEDCOM 5.5.1 document into a normalized `GenealogyArchive`.
 */
export function parseGedcom551(gedcomText: string): ParsedGedcomResult {
  const roots = parseGedcomTree(gedcomText);
  const warnings: string[] = [];

  const places: Place[] = [];
  const placeByName = new Map<string, string>();
  const ensurePlace = (rawPlace?: string): string | undefined => {
    const cleaned = rawPlace?.trim();
    if (!cleaned) return undefined;
    const key = cleaned.toLowerCase();
    const existing = placeByName.get(key);
    if (existing) return existing;
    const segments = cleaned
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const id = `P${String(places.length + 1).padStart(4, '0')}`;
    const country = segments.length > 1 ? segments[segments.length - 1]! : cleaned;
    const place: Place = {
      id,
      name: segments[0] ?? cleaned,
      type: segments.length >= 3 ? 'City' : segments.length === 2 ? 'City' : 'Country',
      country,
      notes: segments.length > 1 ? `Imported full place: ${cleaned}` : undefined,
    };
    places.push(place);
    placeByName.set(key, id);
    return id;
  };

  let archiveTitle = 'Imported GEDCOM Archive';
  const head = roots.find((r) => r.tag === 'HEAD');
  const headNote = head?.children.find((c) => c.tag === 'NOTE')?.value.trim();
  if (headNote) archiveTitle = headNote;

  const sources: Source[] = [];
  const sourceIdMap = new Map<string, string>();
  for (const node of roots.filter((r) => r.tag === 'SOUR')) {
    const newId = `S${String(sources.length + 1).padStart(4, '0')}`;
    if (node.xref) sourceIdMap.set(node.xref, newId);
    const title = node.children.find((c) => c.tag === 'TITL')?.value.trim() || `Source ${newId}`;
    const author = node.children.find((c) => c.tag === 'AUTH')?.value.trim() || 'Unknown Author';
    const publicationInfo = node.children.find((c) => c.tag === 'PUBL')?.value.trim() || '';
    const repository = node.children.find((c) => c.tag === 'REPO')?.value.trim() || 'GEDCOM Archive';
    const callNumber = node.children.find((c) => c.tag === 'CALN')?.value.trim();
    const transcript = node.children.find((c) => c.tag === 'TEXT')?.value.trim();
    sources.push({
      id: newId,
      title,
      author,
      repository,
      publicationInfo,
      callNumber,
      confidence: 'High',
      transcript,
    });
  }

  const notes: StoryNote[] = [];
  const noteIdMap = new Map<string, string>();
  const todayIso = new Date().toISOString().slice(0, 10);
  for (const node of roots.filter((r) => r.tag === 'NOTE')) {
    const newId = `N${String(notes.length + 1).padStart(4, '0')}`;
    if (node.xref) noteIdMap.set(node.xref, newId);
    const rawLines = node.value.split('\n');
    const title = rawLines.length > 1 ? rawLines[0]!.trim() : `Note ${newId}`;
    const body = rawLines.length > 1 ? rawLines.slice(1).join('\n').trim() : node.value.trim();
    notes.push({
      id: newId,
      title: title || `Note ${newId}`,
      category: 'Research',
      personIds: [],
      recordedDate: todayIso,
      body,
    });
  }

  const people: Person[] = [];
  const events: GenealogyEvent[] = [];
  const personIdMap = new Map<string, string>();
  const notePersonRefs = new Map<string, Set<string>>();

  for (const node of roots.filter((r) => r.tag === 'INDI')) {
    const newId = `I${String(people.length + 1).padStart(4, '0')}`;
    if (node.xref) personIdMap.set(node.xref, newId);

    const nameNode = node.children.find((c) => c.tag === 'NAME');
    const givn = nameNode?.children.find((c) => c.tag === 'GIVN')?.value;
    const surn = nameNode?.children.find((c) => c.tag === 'SURN')?.value;
    const maidenName = nameNode?.children.find((c) => c.tag === '_MARNM')?.value.trim();
    const { givenName, surname } = parseGedcomName(nameNode?.value ?? 'Unknown', givn, surn);

    const rawSex = node.children.find((c) => c.tag === 'SEX')?.value.trim().toUpperCase();
    const gender: Gender =
      rawSex === 'M' || rawSex === 'F' || rawSex === 'X' ? rawSex : 'U';

    const occuNode = node.children.find((c) => c.tag === 'OCCU');
    const occupation = occuNode?.value.trim() || undefined;

    let birthDate: string | undefined;
    let birthPlaceId: string | undefined;
    let deathDate: string | undefined;
    let deathPlaceId: string | undefined;
    let hasDeath = false;

    const citationIds: string[] = [];
    const noteIds: string[] = [];
    const inlineBiographies: string[] = [];

    for (const child of node.children) {
      if (child.tag === 'SOUR') {
        const ref = stripXref(child.value);
        const mapped = ref ? sourceIdMap.get(ref) : undefined;
        if (mapped && !citationIds.includes(mapped)) citationIds.push(mapped);
      } else if (child.tag === 'NOTE') {
        const ref = stripXref(child.value);
        const mapped = ref ? noteIdMap.get(ref) : undefined;
        if (mapped) {
          if (!noteIds.includes(mapped)) noteIds.push(mapped);
          const set = notePersonRefs.get(mapped) ?? new Set<string>();
          set.add(newId);
          notePersonRefs.set(mapped, set);
        } else if (child.value.trim()) {
          inlineBiographies.push(child.value.trim());
        }
      } else if (child.tag === 'BIRT') {
        birthDate = fromGedcomDate(child.children.find((c) => c.tag === 'DATE')?.value);
        birthPlaceId = ensurePlace(child.children.find((c) => c.tag === 'PLAC')?.value);
        if (birthDate || birthPlaceId) {
          events.push({
            id: `E${String(events.length + 1).padStart(4, '0')}`,
            type: 'Birth',
            date: birthDate || '',
            placeId: birthPlaceId,
            personIds: [newId],
            description: `Birth of ${givenName} ${surname}`.trim(),
            citationIds: child.children
              .filter((c) => c.tag === 'SOUR')
              .map((c) => sourceIdMap.get(stripXref(c.value)))
              .filter((x): x is string => Boolean(x)),
          });
        }
      } else if (child.tag === 'DEAT') {
        hasDeath = true;
        deathDate = fromGedcomDate(child.children.find((c) => c.tag === 'DATE')?.value);
        deathPlaceId = ensurePlace(child.children.find((c) => c.tag === 'PLAC')?.value);
        if (deathDate || deathPlaceId) {
          events.push({
            id: `E${String(events.length + 1).padStart(4, '0')}`,
            type: 'Death',
            date: deathDate || '',
            placeId: deathPlaceId,
            personIds: [newId],
            description: `Death of ${givenName} ${surname}`.trim(),
            citationIds: child.children
              .filter((c) => c.tag === 'SOUR')
              .map((c) => sourceIdMap.get(stripXref(c.value)))
              .filter((x): x is string => Boolean(x)),
          });
        }
      } else if (child.tag in GED_EVENT_TAG_MAP && child.tag !== 'OCCU') {
        const evDate = fromGedcomDate(child.children.find((c) => c.tag === 'DATE')?.value);
        const evPlaceId = ensurePlace(child.children.find((c) => c.tag === 'PLAC')?.value);
        const evTypeOverride = child.children.find((c) => c.tag === 'TYPE')?.value.trim();
        const evNote = child.children.find((c) => c.tag === 'NOTE')?.value.trim();
        const evType: EventType =
          evTypeOverride === 'Military Service'
            ? 'Military Service'
            : GED_EVENT_TAG_MAP[child.tag] ?? 'Custom';
        if (evDate || evPlaceId || evNote) {
          events.push({
            id: `E${String(events.length + 1).padStart(4, '0')}`,
            type: evType,
            date: evDate,
            placeId: evPlaceId,
            personIds: [newId],
            description: evNote || `${evType} — ${givenName} ${surname}`.trim(),
            citationIds: child.children
              .filter((c) => c.tag === 'SOUR')
              .map((c) => sourceIdMap.get(stripXref(c.value)))
              .filter((x): x is string => Boolean(x)),
          });
        }
      }
    }

    people.push({
      id: newId,
      givenName,
      surname,
      maidenName: maidenName || undefined,
      gender,
      occupation,
      living: !hasDeath,
      birthDate: birthDate || undefined,
      birthPlaceId,
      deathDate: deathDate || undefined,
      deathPlaceId,
      biography: inlineBiographies.join('\n\n') || undefined,
      tags: ['GEDCOM Import'],
      citationIds,
      noteIds,
    });
  }

  // Hydrate personIds on notes
  const hydratedNotes: StoryNote[] = notes.map((n) => ({
    ...n,
    personIds: [...(notePersonRefs.get(n.id) ?? [])],
  }));

  const families: Family[] = [];
  for (const node of roots.filter((r) => r.tag === 'FAM')) {
    const newId = `F${String(families.length + 1).padStart(4, '0')}`;
    const husbRef = stripXref(node.children.find((c) => c.tag === 'HUSB')?.value ?? '');
    const wifeRef = stripXref(node.children.find((c) => c.tag === 'WIFE')?.value ?? '');
    const partner1Id = husbRef ? personIdMap.get(husbRef) : undefined;
    const partner2Id = wifeRef ? personIdMap.get(wifeRef) : undefined;
    const childIds = node.children
      .filter((c) => c.tag === 'CHIL')
      .map((c) => personIdMap.get(stripXref(c.value)))
      .filter((id): id is string => Boolean(id));

    const marrNode = node.children.find((c) => c.tag === 'MARR');
    const marriageDate = fromGedcomDate(marrNode?.children.find((c) => c.tag === 'DATE')?.value);
    const marriagePlaceId = ensurePlace(marrNode?.children.find((c) => c.tag === 'PLAC')?.value);

    const divNode = node.children.find((c) => c.tag === 'DIV');
    const divorceDate = fromGedcomDate(divNode?.children.find((c) => c.tag === 'DATE')?.value);

    const noteIds = node.children
      .filter((c) => c.tag === 'NOTE')
      .map((c) => noteIdMap.get(stripXref(c.value)))
      .filter((id): id is string => Boolean(id));

    families.push({
      id: newId,
      partner1Id,
      partner2Id,
      relationshipType: marrNode ? 'Married' : 'Unknown',
      marriageDate: marriageDate || undefined,
      marriagePlaceId,
      divorceDate: divorceDate || undefined,
      childIds,
      noteIds,
    });

    if (marriageDate || marriagePlaceId) {
      const involved = [partner1Id, partner2Id].filter((id): id is string => Boolean(id));
      events.push({
        id: `E${String(events.length + 1).padStart(4, '0')}`,
        type: 'Marriage',
        date: marriageDate,
        placeId: marriagePlaceId,
        personIds: involved,
        familyId: newId,
        description: `Marriage (${newId})`,
        citationIds: [],
      });
    }
  }

  if (people.length === 0) {
    warnings.push('No INDI (Individual) records were found in this GEDCOM input.');
  }

  const archive: GenealogyArchive = {
    schemaVersion: 1,
    archiveTitle,
    homePersonId: people[0]?.id ?? '',
    people,
    families,
    events,
    places,
    sources,
    notes: hydratedNotes,
    updatedAt: new Date().toISOString(),
  };

  return {
    archive,
    counts: {
      people: people.length,
      families: families.length,
      events: events.length,
      places: places.length,
      sources: sources.length,
      notes: hydratedNotes.length,
    },
    warnings,
  };
}

/**
 * Merges an incoming archive (e.g., GEDCOM import) into an existing archive
 * while re-keying all Gramps IDs so zero collisions occur.
 */
export function mergeArchives(
  base: GenealogyArchive,
  incoming: GenealogyArchive,
): GenealogyArchive {
  const nextPlaces = [...base.places];
  const placeMap = new Map<string, string>();
  const existingPlaceByName = new Map(
    base.places.map((p) => [`${p.name.toLowerCase()}|${p.country.toLowerCase()}`, p.id]),
  );

  for (const p of incoming.places) {
    const key = `${p.name.toLowerCase()}|${p.country.toLowerCase()}`;
    const existingId = existingPlaceByName.get(key);
    if (existingId) {
      placeMap.set(p.id, existingId);
    } else {
      const id = allocateNextGrampsId(
        'P',
        nextPlaces.map((x) => x.id),
      );
      placeMap.set(p.id, id);
      existingPlaceByName.set(key, id);
      nextPlaces.push({ ...p, id, parentPlaceId: undefined });
    }
  }

  const nextSources = [...base.sources];
  const sourceMap = new Map<string, string>();
  for (const s of incoming.sources) {
    const id = allocateNextGrampsId(
      'S',
      nextSources.map((x) => x.id),
    );
    sourceMap.set(s.id, id);
    nextSources.push({ ...s, id });
  }

  const nextNotes = [...base.notes];
  const noteMap = new Map<string, string>();
  for (const n of incoming.notes) {
    const id = allocateNextGrampsId(
      'N',
      nextNotes.map((x) => x.id),
    );
    noteMap.set(n.id, id);
    nextNotes.push({ ...n, id });
  }

  const nextPeople = [...base.people];
  const personMap = new Map<string, string>();
  for (const p of incoming.people) {
    const id = allocateNextGrampsId(
      'I',
      nextPeople.map((x) => x.id),
    );
    personMap.set(p.id, id);
    nextPeople.push({
      ...p,
      id,
      birthPlaceId: p.birthPlaceId ? placeMap.get(p.birthPlaceId) : undefined,
      deathPlaceId: p.deathPlaceId ? placeMap.get(p.deathPlaceId) : undefined,
      citationIds: p.citationIds
        .map((c) => sourceMap.get(c))
        .filter((x): x is string => Boolean(x)),
      noteIds: p.noteIds
        .map((n) => noteMap.get(n))
        .filter((x): x is string => Boolean(x)),
    });
  }

  // Remap personIds on newly appended notes
  const finalNotes = nextNotes.map((n) => {
    const isNew = [...noteMap.values()].includes(n.id);
    if (!isNew) return n;
    return {
      ...n,
      personIds: n.personIds
        .map((pid) => personMap.get(pid))
        .filter((x): x is string => Boolean(x)),
    };
  });

  const nextFamilies = [...base.families];
  const familyMap = new Map<string, string>();
  for (const f of incoming.families) {
    const id = allocateNextGrampsId(
      'F',
      nextFamilies.map((x) => x.id),
    );
    familyMap.set(f.id, id);
    nextFamilies.push({
      ...f,
      id,
      partner1Id: f.partner1Id ? personMap.get(f.partner1Id) : undefined,
      partner2Id: f.partner2Id ? personMap.get(f.partner2Id) : undefined,
      marriagePlaceId: f.marriagePlaceId ? placeMap.get(f.marriagePlaceId) : undefined,
      childIds: f.childIds
        .map((cid) => personMap.get(cid))
        .filter((x): x is string => Boolean(x)),
      noteIds: f.noteIds
        .map((nid) => noteMap.get(nid))
        .filter((x): x is string => Boolean(x)),
    });
  }

  const nextEvents = [...base.events];
  for (const e of incoming.events) {
    const id = allocateNextGrampsId(
      'E',
      nextEvents.map((x) => x.id),
    );
    nextEvents.push({
      ...e,
      id,
      placeId: e.placeId ? placeMap.get(e.placeId) : undefined,
      familyId: e.familyId ? familyMap.get(e.familyId) : undefined,
      personIds: e.personIds
        .map((pid) => personMap.get(pid))
        .filter((x): x is string => Boolean(x)),
      citationIds: e.citationIds
        .map((cid) => sourceMap.get(cid))
        .filter((x): x is string => Boolean(x)),
    });
  }

  return {
    ...base,
    homePersonId: base.homePersonId || nextPeople[0]?.id || '',
    people: nextPeople,
    families: nextFamilies,
    events: nextEvents,
    places: nextPlaces,
    sources: nextSources,
    notes: finalNotes,
    updatedAt: new Date().toISOString(),
  };
}
