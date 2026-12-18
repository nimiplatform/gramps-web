import React, { useMemo, useState } from 'react';
import { Crosshair, Plus, Search, Sparkles } from 'lucide-react';
import {
  extractYear,
  formatLifespan,
  formatPersonName,
  formatPlaceHierarchy,
  getPersonEvents,
} from '../genealogy/treeMath';
import { GENDER_LABELS, type GenealogyArchive, type Person } from '../genealogy/types';

interface PeopleViewProps {
  readonly archive: GenealogyArchive;
  readonly selectedPersonId: string | null;
  readonly onSelectPerson: (personId: string) => void;
  readonly onFocusInTree: (personId: string) => void;
  readonly onAddPerson: () => void;
  readonly onOpenAiHistorian: (personId: string) => void;
}

export const PeopleView: React.FC<PeopleViewProps> = ({
  archive,
  selectedPersonId,
  onSelectPerson,
  onFocusInTree,
  onAddPerson,
  onOpenAiHistorian,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'living' | 'deceased'>('all');
  const [surnameFilter, setSurnameFilter] = useState<string>('all');

  const surnames = useMemo(
    () =>
      [...new Set(archive.people.map((p) => p.surname).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [archive.people],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return archive.people
      .filter((p) => {
        if (statusFilter === 'living' && !p.living) return false;
        if (statusFilter === 'deceased' && p.living) return false;
        if (surnameFilter !== 'all' && p.surname !== surnameFilter) return false;
        if (!q) return true;
        const hay = [
          p.id,
          formatPersonName(p),
          p.maidenName ?? '',
          p.occupation ?? '',
          formatPlaceHierarchy(archive, p.birthPlaceId),
          ...p.tags,
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        const ya = extractYear(a.birthDate) ?? 9999;
        const yb = extractYear(b.birthDate) ?? 9999;
        if (ya !== yb) return ya - yb;
        return formatPersonName(a).localeCompare(formatPersonName(b));
      });
  }, [archive, search, statusFilter, surnameFilter]);

  const genderDot = (person: Person) =>
    person.gender === 'M'
      ? 'var(--gramps-male)'
      : person.gender === 'F'
        ? 'var(--gramps-female)'
        : person.gender === 'X'
          ? 'var(--gramps-other)'
          : 'var(--gramps-unknown)';

  return (
    <div className="gramps-scroll flex h-full flex-col overflow-y-auto p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="gramps-serif text-xl font-bold">People Directory</h1>
          <p className="text-xs" style={{ color: 'var(--gramps-ink-muted)' }}>
            Showing {filtered.length} of {archive.people.length} recorded individuals sorted chronologically by birth year
          </p>
        </div>
        <button
          type="button"
          onClick={onAddPerson}
          className="gramps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
        >
          <Plus className="h-4 w-4" />
          Add Person
        </button>
      </div>

      {/* Filters */}
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2"
            style={{ color: 'var(--gramps-ink-muted)' }}
          />
          <input
            type="search"
            data-testid="gramps-people-search"
            placeholder="Search name, Gramps ID, occupation, birthplace..."
            className="gramps-input w-full pl-8"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <select
          aria-label="Filter by living status"
          className="gramps-input text-xs"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'living' | 'deceased')}
        >
          <option value="all">All Statuses</option>
          <option value="living">Living</option>
          <option value="deceased">Deceased</option>
        </select>

        <select
          aria-label="Filter by surname"
          className="gramps-input text-xs"
          value={surnameFilter}
          onChange={(e) => setSurnameFilter(e.target.value)}
        >
          <option value="all">All Surnames</option>
          {surnames.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {/* People table */}
      <div className="gramps-card overflow-hidden rounded-xl">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr
                className="border-b text-[11px] font-semibold uppercase tracking-wider"
                style={{
                  borderColor: 'var(--gramps-border)',
                  backgroundColor: 'var(--gramps-surface-alt)',
                  color: 'var(--gramps-ink-muted)',
                }}
              >
                <th className="px-3.5 py-2.5">ID</th>
                <th className="px-3.5 py-2.5">Name</th>
                <th className="px-3.5 py-2.5">Lifespan</th>
                <th className="px-3.5 py-2.5">Birthplace</th>
                <th className="px-3.5 py-2.5">Occupation</th>
                <th className="px-3.5 py-2.5 text-center">Events</th>
                <th className="px-3.5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((person) => {
                const selected = selectedPersonId === person.id;
                const evCount = getPersonEvents(archive, person.id).length;
                const birthPlace = formatPlaceHierarchy(archive, person.birthPlaceId);
                return (
                  <tr
                    key={person.id}
                    data-testid={`gramps-person-row-${person.id}`}
                    onClick={() => onSelectPerson(person.id)}
                    className="cursor-pointer border-b transition-colors"
                    style={{
                      borderColor: 'var(--gramps-border)',
                      backgroundColor: selected ? 'var(--gramps-primary-soft)' : undefined,
                    }}
                  >
                    <td className="px-3.5 py-2.5 font-mono text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                      {person.id}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: genderDot(person) }}
                          title={GENDER_LABELS[person.gender]}
                        />
                        <div>
                          <div className="gramps-serif text-sm font-semibold">
                            {formatPersonName(person)}
                            {archive.homePersonId === person.id && (
                              <span
                                className="ml-1.5 rounded px-1.5 py-0.5 font-sans text-[10px] font-semibold"
                                style={{
                                  backgroundColor: 'var(--gramps-primary-soft)',
                                  color: 'var(--gramps-primary)',
                                }}
                              >
                                HOME
                              </span>
                            )}
                          </div>
                          {person.maidenName && (
                            <div className="text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                              née {person.maidenName}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 font-medium" style={{ color: 'var(--gramps-primary)' }}>
                      {formatLifespan(person)}
                    </td>
                    <td className="px-3.5 py-2.5" style={{ color: 'var(--gramps-ink-muted)' }}>
                      {birthPlace || '—'}
                    </td>
                    <td className="px-3.5 py-2.5">{person.occupation || '—'}</td>
                    <td className="px-3.5 py-2.5 text-center font-mono">{evCount}</td>
                    <td className="px-3.5 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => onFocusInTree(person.id)}
                          className="gramps-btn-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[11px]"
                          title="Open in Family Tree"
                        >
                          <Crosshair className="h-3 w-3" />
                          Tree
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenAiHistorian(person.id)}
                          className="gramps-btn-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[11px]"
                          title="Generate AI Biography"
                        >
                          <Sparkles className="h-3 w-3" />
                          Bio
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm" style={{ color: 'var(--gramps-ink-muted)' }}>
                    No people match the current search filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
