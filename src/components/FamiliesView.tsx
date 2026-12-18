import React, { useState } from 'react';
import { Heart, Plus, Users } from 'lucide-react';
import {
  formatLifespan,
  formatPersonName,
  formatPlaceHierarchy,
  getPersonById,
} from '../genealogy/treeMath';
import type { Family, GenealogyArchive, RelationshipType } from '../genealogy/types';

interface FamiliesViewProps {
  readonly archive: GenealogyArchive;
  readonly onSelectPerson: (personId: string) => void;
  readonly onAddFamily: (family: Omit<Family, 'id'>) => void;
}

export const FamiliesView: React.FC<FamiliesViewProps> = ({
  archive,
  onSelectPerson,
  onAddFamily,
}) => {
  const [showForm, setShowForm] = useState(false);
  const [partner1Id, setPartner1Id] = useState('');
  const [partner2Id, setPartner2Id] = useState('');
  const [relationshipType, setRelationshipType] = useState<RelationshipType>('Married');
  const [marriageDate, setMarriageDate] = useState('');
  const [marriagePlaceId, setMarriagePlaceId] = useState('');
  const [childIds, setChildIds] = useState<string[]>([]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!partner1Id && !partner2Id && childIds.length === 0) return;
    onAddFamily({
      partner1Id: partner1Id || undefined,
      partner2Id: partner2Id || undefined,
      relationshipType,
      marriageDate: marriageDate.trim() || undefined,
      marriagePlaceId: marriagePlaceId || undefined,
      childIds,
      noteIds: [],
    });
    setPartner1Id('');
    setPartner2Id('');
    setMarriageDate('');
    setMarriagePlaceId('');
    setChildIds([]);
    setShowForm(false);
  };

  const toggleChild = (id: string) => {
    setChildIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="gramps-scroll h-full overflow-y-auto p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="gramps-serif text-xl font-bold">Families</h1>
          <p className="text-xs" style={{ color: 'var(--gramps-ink-muted)' }}>
            {archive.families.length} recorded family units connecting partners and children
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((s) => !s)}
          className="gramps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
        >
          <Plus className="h-4 w-4" />
          {showForm ? 'Close Form' : 'New Family Unit'}
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="gramps-card mb-5 space-y-3 rounded-xl p-4 text-xs"
        >
          <h2 className="gramps-serif text-sm font-bold">Create Family Record</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="font-medium">Partner 1</span>
              <select
                className="gramps-input w-full text-xs"
                value={partner1Id}
                onChange={(e) => setPartner1Id(e.target.value)}
              >
                <option value="">— Unspecified —</option>
                {archive.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatPersonName(p)} ({p.id})
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Partner 2</span>
              <select
                className="gramps-input w-full text-xs"
                value={partner2Id}
                onChange={(e) => setPartner2Id(e.target.value)}
              >
                <option value="">— Unspecified —</option>
                {archive.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatPersonName(p)} ({p.id})
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Relationship Type</span>
              <select
                className="gramps-input w-full text-xs"
                value={relationshipType}
                onChange={(e) => setRelationshipType(e.target.value as RelationshipType)}
              >
                <option value="Married">Married</option>
                <option value="Civil Union">Civil Union</option>
                <option value="Unmarried">Unmarried</option>
                <option value="Unknown">Unknown</option>
              </select>
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="font-medium">Marriage Date</span>
              <input
                className="gramps-input w-full text-xs"
                placeholder="YYYY-MM-DD"
                value={marriageDate}
                onChange={(e) => setMarriageDate(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Marriage Place</span>
              <select
                className="gramps-input w-full text-xs"
                value={marriagePlaceId}
                onChange={(e) => setMarriagePlaceId(e.target.value)}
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
          <div>
            <div className="mb-1 font-medium">Children</div>
            <div className="flex flex-wrap gap-1.5">
              {archive.people.map((p) => {
                const selected = childIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggleChild(p.id)}
                    className="rounded-md border px-2 py-1 text-[11px]"
                    style={
                      selected
                        ? {
                            backgroundColor: 'var(--gramps-primary)',
                            color: 'var(--gramps-bg)',
                            borderColor: 'var(--gramps-primary)',
                          }
                        : {
                            borderColor: 'var(--gramps-border-strong)',
                            backgroundColor: 'var(--gramps-surface-alt)',
                          }
                    }
                  >
                    {formatPersonName(p)}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="gramps-btn-secondary rounded-lg px-3 py-1.5"
            >
              Cancel
            </button>
            <button type="submit" className="gramps-btn-primary rounded-lg px-3.5 py-1.5 font-semibold">
              Save Family
            </button>
          </div>
        </form>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {archive.families.map((fam) => {
          const p1 = getPersonById(archive, fam.partner1Id);
          const p2 = getPersonById(archive, fam.partner2Id);
          const children = fam.childIds
            .map((cid) => getPersonById(archive, cid))
            .filter((x): x is NonNullable<typeof x> => Boolean(x));
          const place = formatPlaceHierarchy(archive, fam.marriagePlaceId);

          return (
            <article key={fam.id} className="gramps-card rounded-xl p-4">
              <div className="mb-2 flex items-center justify-between">
                <span
                  className="rounded px-2 py-0.5 font-mono text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--gramps-surface-alt)',
                    color: 'var(--gramps-ink-muted)',
                  }}
                >
                  {fam.id}
                </span>
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: 'var(--gramps-primary-soft)',
                    color: 'var(--gramps-primary)',
                  }}
                >
                  <Heart className="h-3 w-3" />
                  {fam.relationshipType}
                  {fam.marriageDate ? ` · ${fam.marriageDate}` : ''}
                </span>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                {[p1, p2].map((partner, idx) =>
                  partner ? (
                    <button
                      key={partner.id}
                      type="button"
                      onClick={() => onSelectPerson(partner.id)}
                      className="rounded-lg border p-2.5 text-left transition-colors hover:opacity-90"
                      style={{
                        borderColor: 'var(--gramps-border)',
                        backgroundColor: 'var(--gramps-surface-alt)',
                      }}
                    >
                      <div className="gramps-serif text-sm font-bold">
                        {formatPersonName(partner)}
                      </div>
                      <div className="mt-0.5 text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                        {partner.id} · {formatLifespan(partner)}
                      </div>
                    </button>
                  ) : (
                    <div
                      key={`empty-${idx}`}
                      className="flex items-center justify-center rounded-lg border border-dashed p-2.5 text-xs italic opacity-55"
                      style={{ borderColor: 'var(--gramps-border)' }}
                    >
                      Unknown partner
                    </div>
                  ),
                )}
              </div>

              {place && (
                <p className="mt-2.5 text-xs" style={{ color: 'var(--gramps-ink-muted)' }}>
                  Union place: <span className="font-medium">{place}</span>
                </p>
              )}

              <div className="mt-3 border-t pt-2.5" style={{ borderColor: 'var(--gramps-border)' }}>
                <div
                  className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--gramps-ink-muted)' }}
                >
                  <Users className="h-3.5 w-3.5" />
                  Children ({children.length})
                </div>
                {children.length === 0 ? (
                  <p className="text-xs italic opacity-60">No children recorded</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {children.map((child) => (
                      <button
                        key={child.id}
                        type="button"
                        onClick={() => onSelectPerson(child.id)}
                        className="rounded-md border px-2 py-1 text-xs font-medium hover:opacity-85"
                        style={{
                          borderColor: 'var(--gramps-border-strong)',
                          backgroundColor: 'var(--gramps-surface)',
                        }}
                      >
                        {formatPersonName(child)}{' '}
                        <span className="opacity-65">({formatLifespan(child)})</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
