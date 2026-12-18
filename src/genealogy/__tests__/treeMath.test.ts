import { describe, expect, it } from 'vitest';
import { createSeedArchive } from '../seedData';
import {
  allocateNextGrampsId,
  buildAncestorTree,
  buildDescendantTree,
  calculateRelationship,
  computeArchiveStats,
  formatLifespan,
  formatPlaceHierarchy,
  getChildren,
  getParents,
  getSiblings,
  getSpouses,
} from '../treeMath';

describe('Gramps treeMath & genealogy traversal', () => {
  it('traverses 4-generation ancestors accurately from Home Person Linnea (I0011)', () => {
    const archive = createSeedArchive();
    const tree = buildAncestorTree(archive, 'I0011', 4);
    expect(tree).not.toBeNull();
    expect(tree?.person.id).toBe('I0011');
    expect(tree?.parents.map((p) => p.person.id)).toEqual(['I0009', 'I0010']);

    const martinNode = tree?.parents.find((p) => p.person.id === 'I0009');
    expect(martinNode?.parents.map((p) => p.person.id)).toEqual(['I0005', 'I0007']);

    const sorenNode = martinNode?.parents.find((p) => p.person.id === 'I0005');
    expect(sorenNode?.parents.map((p) => p.person.id)).toEqual(['I0001', 'I0002']);
  });

  it('builds descendant tree with spouses and children ordered by birth year', () => {
    const archive = createSeedArchive();
    const desc = buildDescendantTree(archive, 'I0001', 4);
    expect(desc).not.toBeNull();
    expect(desc?.spouses.map((s) => s.id)).toEqual(['I0002']);
    expect(desc?.children.map((c) => c.person.id)).toEqual(['I0005', 'I0006']);
    const soren = desc?.children[0];
    expect(soren?.children.map((c) => c.person.id)).toEqual(['I0009']);
    expect(soren?.children[0]?.children.map((c) => c.person.id)).toEqual(['I0011', 'I0012']);
  });

  it('computes accurate direct, collateral, and great-generation relationships', () => {
    const archive = createSeedArchive();
    expect(calculateRelationship(archive, 'I0011', 'I0011').label).toBe('Home Person (Self)');
    expect(calculateRelationship(archive, 'I0011', 'I0009').label).toBe('Father');
    expect(calculateRelationship(archive, 'I0011', 'I0010').label).toBe('Mother');
    expect(calculateRelationship(archive, 'I0011', 'I0012').label).toBe('Brother');
    expect(calculateRelationship(archive, 'I0011', 'I0005').label).toBe('Grandfather');
    expect(calculateRelationship(archive, 'I0011', 'I0007').label).toBe('Grandmother');
    expect(calculateRelationship(archive, 'I0011', 'I0001').label).toBe('Great-Grandfather');
    expect(calculateRelationship(archive, 'I0011', 'I0002').label).toBe('Great-Grandmother');
    expect(calculateRelationship(archive, 'I0011', 'I0006').label).toBe('Great-Aunt');
    expect(calculateRelationship(archive, 'I0011', 'I0008').label).toBe('Great-Uncle');
    expect(calculateRelationship(archive, 'I0001', 'I0011').label).toBe('Great-Granddaughter');
    expect(calculateRelationship(archive, 'I0001', 'I0002').label).toBe('Spouse / Partner');
  });

  it('resolves hierarchical Gramps place chains and immediate family helpers', () => {
    const archive = createSeedArchive();
    expect(formatPlaceHierarchy(archive, 'P0007')).toBe(
      'Ballard, Seattle, Seattle, Washington, United States',
    );
    expect(formatPlaceHierarchy(archive, 'P0003')).toBe('Bergen, Norway');
    expect(getParents(archive, 'I0005').map((p) => p.id)).toEqual(['I0001', 'I0002']);
    expect(getSpouses(archive, 'I0005').map((p) => p.id)).toEqual(['I0007']);
    expect(getChildren(archive, 'I0009').map((p) => p.id)).toEqual(['I0011', 'I0012']);
    expect(getSiblings(archive, 'I0011').map((p) => p.id)).toEqual(['I0012']);
  });

  it('allocates sequential Gramps IDs and computes archive statistics', () => {
    const archive = createSeedArchive();
    expect(allocateNextGrampsId('I', archive.people.map((p) => p.id))).toBe('I0013');
    expect(allocateNextGrampsId('F', archive.families.map((f) => f.id))).toBe('F0005');
    expect(formatLifespan({ birthDate: '1868-04-12', deathDate: '1947-11-03', living: false })).toBe(
      '1868–1947',
    );
    expect(formatLifespan({ birthDate: '1961-10-09', living: true })).toBe('b. 1961');

    const stats = computeArchiveStats(archive);
    expect(stats.peopleCount).toBe(12);
    expect(stats.familiesCount).toBe(4);
    expect(stats.earliestYear).toBe(1868);
    expect(stats.maxAncestorDepth).toBe(4);
    expect(stats.countries).toContain('Norway');
    expect(stats.countries).toContain('Mexico');
  });

  it('guards against accidental ancestor cycles without infinite recursion', () => {
    const seed = createSeedArchive();
    const cyclic = {
      ...seed,
      families: [
        ...seed.families,
        {
          id: 'F9999',
          partner1Id: 'I0011',
          relationshipType: 'Unknown' as const,
          childIds: ['I0001'],
          noteIds: [],
        },
      ],
    };
    const tree = buildAncestorTree(cyclic, 'I0011', 6);
    expect(tree).not.toBeNull();
    expect(tree?.person.id).toBe('I0011');
  });
});
