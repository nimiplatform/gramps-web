import React, { useMemo, useState } from 'react';
import { Calendar, FileText, MapPin, Plus } from 'lucide-react';
import {
  extractYear,
  formatPersonName,
  formatPlaceHierarchy,
  getPersonById,
} from '../genealogy/treeMath';
import {
  EVENT_TYPES,
  type EventType,
  type GenealogyArchive,
  type GenealogyEvent,
} from '../genealogy/types';

interface EventsTimelineViewProps {
  readonly archive: GenealogyArchive;
  readonly onSelectPerson: (personId: string) => void;
  readonly onAddEvent: (event: Omit<GenealogyEvent, 'id'>) => void;
}

export const EventsTimelineView: React.FC<EventsTimelineViewProps> = ({
  archive,
  onSelectPerson,
  onAddEvent,
}) => {
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);

  const [evType, setEvType] = useState<EventType>('Occupation');
  const [evDate, setEvDate] = useState('');
  const [evPlaceId, setEvPlaceId] = useState('');
  const [evPersonId, setEvPersonId] = useState(archive.homePersonId || archive.people[0]?.id || '');
  const [evDesc, setEvDesc] = useState('');

  const sortedEvents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return archive.events
      .filter((ev) => {
        if (typeFilter !== 'ALL' && ev.type !== typeFilter) return false;
        if (!q) return true;
        const pl = formatPlaceHierarchy(archive, ev.placeId);
        const names = ev.personIds
          .map((id) => {
            const p = getPersonById(archive, id);
            return p ? formatPersonName(p) : '';
          })
          .join(' ');
        return `${ev.type} ${ev.date} ${ev.description} ${pl} ${names}`.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const ya = extractYear(a.date) ?? 9999;
        const yb = extractYear(b.date) ?? 9999;
        if (ya !== yb) return ya - yb;
        return a.date.localeCompare(b.date);
      });
  }, [archive, typeFilter, query]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!evDesc.trim()) return;
    onAddEvent({
      type: evType,
      date: evDate.trim(),
      placeId: evPlaceId || undefined,
      personIds: evPersonId ? [evPersonId] : [],
      description: evDesc.trim(),
      citationIds: [],
    });
    setEvDate('');
    setEvPlaceId('');
    setEvDesc('');
    setShowForm(false);
  };

  return (
    <div className="gramps-scroll h-full overflow-y-auto p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="gramps-serif text-xl font-bold">Chronological Timeline & Events</h1>
          <p className="text-xs" style={{ color: 'var(--gramps-ink-muted)' }}>
            {sortedEvents.length} historical events spanning the family archive
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((s) => !s)}
          className="gramps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
        >
          <Plus className="h-4 w-4" />
          {showForm ? 'Close Form' : 'Record Event'}
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="gramps-card mb-5 space-y-3 rounded-xl p-4 text-xs">
          <h2 className="gramps-serif text-sm font-bold">Add Genealogical Event</h2>
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block space-y-1">
              <span className="font-medium">Event Type</span>
              <select
                className="gramps-input w-full text-xs"
                value={evType}
                onChange={(e) => setEvType(e.target.value as EventType)}
              >
                {EVENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Date</span>
              <input
                className="gramps-input w-full text-xs"
                placeholder="YYYY-MM-DD or 1924"
                value={evDate}
                onChange={(e) => setEvDate(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Primary Person</span>
              <select
                className="gramps-input w-full text-xs"
                value={evPersonId}
                onChange={(e) => setEvPersonId(e.target.value)}
              >
                <option value="">— None —</option>
                {archive.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatPersonName(p)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Place</span>
              <select
                className="gramps-input w-full text-xs"
                value={evPlaceId}
                onChange={(e) => setEvPlaceId(e.target.value)}
              >
                <option value="">— Unspecified —</option>
                {archive.places.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.name} ({pl.country})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium">Description *</span>
            <input
              required
              className="gramps-input w-full text-xs"
              placeholder="e.g. Apprenticed at Salmon Bay boatworks..."
              value={evDesc}
              onChange={(e) => setEvDesc(e.target.value)}
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="gramps-btn-secondary rounded-lg px-3 py-1.5"
            >
              Cancel
            </button>
            <button type="submit" className="gramps-btn-primary rounded-lg px-3.5 py-1.5 font-semibold">
              Save Event
            </button>
          </div>
        </form>
      )}

      {/* Filter bar */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <input
          type="search"
          placeholder="Filter events by person, place, year, or keyword..."
          className="gramps-input min-w-[220px] flex-1 text-xs"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="Filter event type"
          className="gramps-input text-xs"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
        >
          <option value="ALL">All Event Types</option>
          {EVENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      {/* Vertical archival timeline */}
      <div className="relative space-y-3 border-l-2 pl-5" style={{ borderColor: 'var(--gramps-border-strong)' }}>
        {sortedEvents.map((ev) => {
          const year = extractYear(ev.date);
          const place = formatPlaceHierarchy(archive, ev.placeId);
          return (
            <div key={ev.id} className="gramps-card relative rounded-xl p-3.5 text-xs">
              <span
                className="absolute top-4 -left-[27px] h-3 w-3 rounded-full border-2"
                style={{
                  backgroundColor: 'var(--gramps-primary)',
                  borderColor: 'var(--gramps-bg)',
                }}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="rounded px-2 py-0.5 font-mono text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--gramps-primary-soft)',
                      color: 'var(--gramps-primary)',
                    }}
                  >
                    {year ?? 'Undated'}
                  </span>
                  <span className="font-semibold">{ev.type}</span>
                  <span className="font-mono text-[10px] opacity-60">{ev.id}</span>
                </div>
                <span className="inline-flex items-center gap-1 font-mono text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                  <Calendar className="h-3 w-3" />
                  {ev.date || 'Date unknown'}
                </span>
              </div>

              <p className="mt-1.5 text-sm leading-snug">{ev.description}</p>

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {ev.personIds.map((pid) => {
                  const person = getPersonById(archive, pid);
                  if (!person) return null;
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => onSelectPerson(pid)}
                      className="rounded-md border px-2 py-0.5 text-[11px] font-medium hover:opacity-80"
                      style={{
                        borderColor: 'var(--gramps-border-strong)',
                        backgroundColor: 'var(--gramps-surface-alt)',
                      }}
                    >
                      {formatPersonName(person)}
                    </button>
                  );
                })}
                {place && (
                  <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                    <MapPin className="h-3 w-3" />
                    {place}
                  </span>
                )}
                {ev.citationIds.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: 'var(--gramps-accent)' }}>
                    <FileText className="h-3 w-3" />
                    {ev.citationIds.length} source{ev.citationIds.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
