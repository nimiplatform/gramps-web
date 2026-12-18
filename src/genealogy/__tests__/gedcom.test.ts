import { describe, expect, it } from 'vitest';
import {
  exportGedcom551,
  fromGedcomDate,
  mergeArchives,
  parseGedcom551,
  toGedcomDate,
} from '../gedcom';
import { createSeedArchive } from '../seedData';

describe('GEDCOM 5.5.1 parser, exporter, and roundtrip', () => {
  it('converts ISO dates to GEDCOM 5.5.1 dates and back accurately', () => {
    expect(toGedcomDate('1868-04-12')).toBe('12 APR 1868');
    expect(toGedcomDate('1921-07')).toBe('JUL 1921');
    expect(fromGedcomDate('12 APR 1868')).toBe('1868-04-12');
    expect(fromGedcomDate('JUL 1921')).toBe('1921-07');
    expect(fromGedcomDate('ABT 1850')).toBe('ABT 1850');
  });

  it('exports valid GEDCOM 5.5.1 UTF-8 and roundtrips people, families, sources, and notes', () => {
    const seed = createSeedArchive();
    const gedcom = exportGedcom551(seed);

    expect(gedcom).toContain('0 HEAD');
    expect(gedcom).toContain('2 VERS 5.5.1');
    expect(gedcom).toContain('1 CHAR UTF-8');
    expect(gedcom).toContain('0 @I0001@ INDI');
    expect(gedcom).toContain('1 NAME Henrik /Lindholm/');
    expect(gedcom).toContain('0 @F0001@ FAM');
    expect(gedcom).toContain('0 @S0001@ SOUR');
    expect(gedcom.trimEnd().endsWith('0 TRLR')).toBe(true);

    const parsed = parseGedcom551(gedcom);
    expect(parsed.warnings).toHaveLength(0);
    expect(parsed.counts.people).toBe(seed.people.length);
    expect(parsed.counts.families).toBe(seed.families.length);
    expect(parsed.counts.sources).toBe(seed.sources.length);
    expect(parsed.counts.notes).toBe(seed.notes.length);

    const henrik = parsed.archive.people.find(
      (p) => p.givenName === 'Henrik' && p.surname === 'Lindholm',
    );
    expect(henrik).toBeDefined();
    expect(henrik?.birthDate).toBe('1868-04-12');
    expect(henrik?.deathDate).toBe('1947-11-03');
    expect(henrik?.occupation).toBe('Master Shipwright & Boatbuilder');
    expect(henrik?.living).toBe(false);

    const linnea = parsed.archive.people.find((p) => p.givenName === 'Linnea');
    expect(linnea?.living).toBe(true);
  });

  it('parses CONT/CONC multiline notes and merges into existing archive without ID collisions', () => {
    const sampleGed = [
      '0 HEAD',
      '1 GEDC',
      '2 VERS 5.5.1',
      '1 CHAR UTF-8',
      '0 @I1@ INDI',
      '1 NAME Ada /Lovelace/',
      '1 SEX F',
      '1 OCCU Mathematician',
      '1 BIRT',
      '2 DATE 10 DEC 1815',
      '2 PLAC London, United Kingdom',
      '1 DEAT Y',
      '2 DATE 27 NOV 1852',
      '1 NOTE @N1@',
      '0 @I2@ INDI',
      '1 NAME William /King-Noel/',
      '1 SEX M',
      '0 @F1@ FAM',
      '1 HUSB @I2@',
      '1 WIFE @I1@',
      '1 MARR',
      '2 DATE 8 JUL 1835',
      '0 @N1@ NOTE Analytical Engine Notes',
      '1 CONT Published algorithm for computing Bernoulli numbers.',
      '1 CONC  Pioneering software work.',
      '0 TRLR',
    ].join('\n');

    const parsed = parseGedcom551(sampleGed);
    expect(parsed.counts.people).toBe(2);
    expect(parsed.counts.families).toBe(1);
    expect(parsed.archive.notes[0]?.title).toBe('Analytical Engine Notes');
    expect(parsed.archive.notes[0]?.body).toContain('Pioneering software work.');

    const base = createSeedArchive();
    const merged = mergeArchives(base, parsed.archive);
    expect(merged.people.length).toBe(base.people.length + 2);
    expect(merged.families.length).toBe(base.families.length + 1);
    expect(new Set(merged.people.map((p) => p.id)).size).toBe(merged.people.length);
    expect(merged.people.some((p) => p.givenName === 'Ada' && p.surname === 'Lovelace')).toBe(true);
  });
});
