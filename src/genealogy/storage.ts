import { createSeedArchive } from './seedData';
import type { GenealogyArchive } from './types';

export const ARCHIVE_STORAGE_KEY = 'gramps-web.nimi.archive.v1';

export function isValidArchive(candidate: unknown): candidate is GenealogyArchive {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  const rec = candidate as Record<string, unknown>;
  return (
    rec.schemaVersion === 1
    && typeof rec.archiveTitle === 'string'
    && Array.isArray(rec.people)
    && Array.isArray(rec.families)
    && Array.isArray(rec.events)
    && Array.isArray(rec.places)
    && Array.isArray(rec.sources)
    && Array.isArray(rec.notes)
  );
}

export function loadArchive(): GenealogyArchive {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createSeedArchive();
  }
  try {
    const raw = window.localStorage.getItem(ARCHIVE_STORAGE_KEY);
    if (!raw) return createSeedArchive();
    const parsed: unknown = JSON.parse(raw);
    if (isValidArchive(parsed)) {
      return parsed;
    }
  } catch {
    // Fall back to starter archive on malformed storage.
  }
  return createSeedArchive();
}

export function saveArchive(archive: GenealogyArchive): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(ARCHIVE_STORAGE_KEY, JSON.stringify(archive));
  } catch {
    // Ignore quota errors gracefully so UI edits continue in memory.
  }
}

export function parseArchiveJsonBackup(jsonText: string): GenealogyArchive {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isValidArchive(parsed)) {
    throw new Error('Invalid Gramps Web JSON archive format.');
  }
  return {
    ...parsed,
    updatedAt: new Date().toISOString(),
  };
}
