import React, { useState } from 'react';
import { Globe, MapPin, Plus } from 'lucide-react';
import { formatPlaceHierarchy } from '../genealogy/treeMath';
import {
  PLACE_TYPES,
  type GenealogyArchive,
  type Place,
  type PlaceType,
} from '../genealogy/types';

interface PlacesViewProps {
  readonly archive: GenealogyArchive;
  readonly onAddPlace: (place: Omit<Place, 'id'>) => void;
}

export const PlacesView: React.FC<PlacesViewProps> = ({ archive, onAddPlace }) => {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<PlaceType>('City');
  const [country, setCountry] = useState('');
  const [parentPlaceId, setParentPlaceId] = useState('');
  const [notes, setNotes] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onAddPlace({
      name: name.trim(),
      type,
      country: country.trim() || name.trim(),
      parentPlaceId: parentPlaceId || undefined,
      notes: notes.trim() || undefined,
    });
    setName('');
    setCountry('');
    setParentPlaceId('');
    setNotes('');
    setShowForm(false);
  };

  const getUsageCount = (placeId: string) => {
    const peopleHits = archive.people.filter(
      (p) => p.birthPlaceId === placeId || p.deathPlaceId === placeId,
    ).length;
    const eventHits = archive.events.filter((e) => e.placeId === placeId).length;
    return { peopleHits, eventHits };
  };

  return (
    <div className="gramps-scroll h-full overflow-y-auto p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="gramps-serif text-xl font-bold">Hierarchical Places</h1>
          <p className="text-xs" style={{ color: 'var(--gramps-ink-muted)' }}>
            {archive.places.length} geographic locations across{' '}
            {new Set(archive.places.map((p) => p.country)).size} countries
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((s) => !s)}
          className="gramps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
        >
          <Plus className="h-4 w-4" />
          {showForm ? 'Close Form' : 'Add Place'}
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="gramps-card mb-5 space-y-3 rounded-xl p-4 text-xs">
          <h2 className="gramps-serif text-sm font-bold">Register Place</h2>
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block space-y-1">
              <span className="font-medium">Place Name *</span>
              <input
                required
                className="gramps-input w-full text-xs"
                placeholder="e.g. Astoria"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Place Type</span>
              <select
                className="gramps-input w-full text-xs"
                value={type}
                onChange={(e) => setType(e.target.value as PlaceType)}
              >
                {PLACE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Country</span>
              <input
                className="gramps-input w-full text-xs"
                placeholder="e.g. United States"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Enclosed By (Parent)</span>
              <select
                className="gramps-input w-full text-xs"
                value={parentPlaceId}
                onChange={(e) => setParentPlaceId(e.target.value)}
              >
                <option value="">— Top-level —</option>
                {archive.places.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.name} ({pl.type})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium">Historical Notes</span>
            <input
              className="gramps-input w-full text-xs"
              placeholder="Parish details, historical boundaries, or migration note..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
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
              Save Place
            </button>
          </div>
        </form>
      )}

      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
        {archive.places.map((pl) => {
          const hierarchy = formatPlaceHierarchy(archive, pl.id);
          const { peopleHits, eventHits } = getUsageCount(pl.id);
          return (
            <article key={pl.id} className="gramps-card rounded-xl p-4 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 shrink-0" style={{ color: 'var(--gramps-primary)' }} />
                  <div>
                    <h2 className="gramps-serif text-sm font-bold">{pl.name}</h2>
                    <div className="text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                      {hierarchy}
                    </div>
                  </div>
                </div>
                <span
                  className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                  style={{
                    backgroundColor: 'var(--gramps-surface-alt)',
                    color: 'var(--gramps-ink-muted)',
                  }}
                >
                  {pl.id} · {pl.type}
                </span>
              </div>

              {pl.historicalNames && pl.historicalNames.length > 0 && (
                <div className="mt-2 text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                  Formerly: <span className="italic">{pl.historicalNames.join(', ')}</span>
                </div>
              )}

              {pl.notes && <p className="mt-2 leading-relaxed opacity-90">{pl.notes}</p>}

              <div
                className="mt-3 flex items-center justify-between border-t pt-2 text-[11px]"
                style={{
                  borderColor: 'var(--gramps-border)',
                  color: 'var(--gramps-ink-muted)',
                }}
              >
                <span className="inline-flex items-center gap-1">
                  <Globe className="h-3 w-3" />
                  {pl.latitude !== undefined && pl.longitude !== undefined
                    ? `${pl.latitude.toFixed(2)}°, ${pl.longitude.toFixed(2)}°`
                    : pl.country}
                </span>
                <span>
                  {peopleHits} vital · {eventHits} events
                </span>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
