import React from 'react';
import {
  BookOpen,
  Calendar,
  Crosshair,
  Edit3,
  FileText,
  Home,
  MapPin,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  calculateRelationship,
  formatLifespan,
  formatPersonName,
  formatPlaceHierarchy,
  getChildren,
  getParents,
  getPersonEvents,
  getPersonNotes,
  getPersonSources,
  getSiblings,
  getSpouses,
} from '../genealogy/treeMath';
import { GENDER_LABELS, type GenealogyArchive, type Person } from '../genealogy/types';

export type QuickLinkRelation = 'parent' | 'spouse' | 'child';

interface PersonInspectorProps {
  readonly archive: GenealogyArchive;
  readonly person: Person | null;
  readonly onSelectPerson: (personId: string) => void;
  readonly onFocusInTree: (personId: string) => void;
  readonly onSetHomePerson: (personId: string) => void;
  readonly onEditPerson: (person: Person) => void;
  readonly onDeletePerson: (personId: string) => void;
  readonly onQuickAddRelative: (anchorPerson: Person, relation: QuickLinkRelation) => void;
  readonly onOpenAiHistorian: (personId: string) => void;
}

export const PersonInspector: React.FC<PersonInspectorProps> = ({
  archive,
  person,
  onSelectPerson,
  onFocusInTree,
  onSetHomePerson,
  onEditPerson,
  onDeletePerson,
  onQuickAddRelative,
  onOpenAiHistorian,
}) => {
  if (!person) {
    return (
      <aside
        className="flex h-full flex-col items-center justify-center border-l p-6 text-center"
        style={{
          borderColor: 'var(--gramps-border)',
          backgroundColor: 'var(--gramps-surface)',
          color: 'var(--gramps-ink-muted)',
        }}
      >
        <Users className="mb-2 h-8 w-8 opacity-40" />
        <p className="text-sm font-medium">Select a person to inspect their dossier</p>
      </aside>
    );
  }

  const parents = getParents(archive, person.id);
  const spouses = getSpouses(archive, person.id);
  const children = getChildren(archive, person.id);
  const siblings = getSiblings(archive, person.id);
  const events = getPersonEvents(archive, person.id);
  const notes = getPersonNotes(archive, person.id);
  const sources = getPersonSources(archive, person.id);
  const relationship = archive.homePersonId
    ? calculateRelationship(archive, archive.homePersonId, person.id)
    : null;
  const isHome = archive.homePersonId === person.id;
  const birthPlace = formatPlaceHierarchy(archive, person.birthPlaceId);
  const deathPlace = formatPlaceHierarchy(archive, person.deathPlaceId);

  const initials = `${person.givenName.charAt(0)}${person.surname.charAt(0)}`.toUpperCase() || '?';
  const accentColor =
    person.gender === 'M'
      ? 'var(--gramps-male)'
      : person.gender === 'F'
        ? 'var(--gramps-female)'
        : person.gender === 'X'
          ? 'var(--gramps-other)'
          : 'var(--gramps-unknown)';

  return (
    <aside
      data-testid="gramps-person-inspector"
      className="gramps-scroll flex h-full flex-col overflow-y-auto border-l"
      style={{
        borderColor: 'var(--gramps-border)',
        backgroundColor: 'var(--gramps-surface)',
      }}
    >
      {/* Dossier header */}
      <div className="border-b p-4" style={{ borderColor: 'var(--gramps-border)' }}>
        <div className="flex items-start gap-3">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-base font-bold text-white shadow-xs"
            style={{ backgroundColor: accentColor }}
          >
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span
                className="rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--gramps-surface-alt)',
                  color: 'var(--gramps-ink-muted)',
                }}
              >
                {person.id}
              </span>
              {isHome && (
                <span
                  className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                  style={{
                    backgroundColor: 'var(--gramps-primary-soft)',
                    color: 'var(--gramps-primary)',
                  }}
                >
                  Home Person
                </span>
              )}
              <span className="text-xs" style={{ color: 'var(--gramps-ink-muted)' }}>
                {GENDER_LABELS[person.gender]}
              </span>
            </div>
            <h2 className="gramps-serif mt-1 truncate text-lg font-bold">
              {formatPersonName(person)}
            </h2>
            {person.maidenName && (
              <p className="text-xs" style={{ color: 'var(--gramps-ink-muted)' }}>
                Birth surname: <span className="font-medium">{person.maidenName}</span>
              </p>
            )}
            <p className="mt-0.5 text-xs font-medium" style={{ color: 'var(--gramps-primary)' }}>
              {formatLifespan(person)}
              {person.occupation ? ` · ${person.occupation}` : ''}
            </p>
          </div>
        </div>

        {/* Relationship calculator pill */}
        {relationship && (
          <div
            data-testid="gramps-relationship-badge"
            className="mt-3 rounded-lg border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--gramps-surface-alt)',
              borderColor: 'var(--gramps-border)',
            }}
          >
            <div className="font-semibold" style={{ color: 'var(--gramps-ink)' }}>
              {relationship.label}
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
              {relationship.pathDescription}
            </div>
          </div>
        )}

        {/* Action buttons */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => onFocusInTree(person.id)}
            className="gramps-btn-secondary inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium"
          >
            <Crosshair className="h-3.5 w-3.5" />
            Focus in Tree
          </button>
          <button
            type="button"
            onClick={() => onOpenAiHistorian(person.id)}
            className="gramps-btn-primary inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium"
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI Biography
          </button>
          {!isHome && (
            <button
              type="button"
              onClick={() => onSetHomePerson(person.id)}
              className="gramps-btn-secondary inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs"
              title="Set as Home Person for relationship calculation"
            >
              <Home className="h-3.5 w-3.5" />
              Set Home
            </button>
          )}
          <button
            type="button"
            onClick={() => onEditPerson(person)}
            className="gramps-btn-secondary inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs"
          >
            <Edit3 className="h-3.5 w-3.5" />
            Edit
          </button>
          {archive.people.length > 1 && (
            <button
              type="button"
              onClick={() => onDeletePerson(person.id)}
              className="gramps-btn-secondary inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-red-600 dark:text-red-400"
              title="Delete person record"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Vital dates & bio */}
      <div className="space-y-4 p-4 text-xs">
        <section className="space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--gramps-ink-muted)' }}>
            Vital Facts
          </h3>
          <div className="space-y-1 rounded-lg border p-2.5" style={{ borderColor: 'var(--gramps-border)' }}>
            <div className="flex items-start gap-2">
              <Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--gramps-primary)' }} />
              <div>
                <span className="font-semibold">Born:</span>{' '}
                {person.birthDate || 'Date unknown'}
                {birthPlace ? ` · ${birthPlace}` : ''}
              </div>
            </div>
            {!person.living && (
              <div className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--gramps-ink-muted)' }} />
                <div>
                  <span className="font-semibold">Died:</span>{' '}
                  {person.deathDate || 'Date unknown'}
                  {deathPlace ? ` · ${deathPlace}` : ''}
                </div>
              </div>
            )}
            {person.biography && (
              <p className="mt-2 border-t pt-2 leading-relaxed" style={{ borderColor: 'var(--gramps-border)', color: 'var(--gramps-ink)' }}>
                {person.biography}
              </p>
            )}
          </div>
        </section>

        {/* Immediate family + quick add */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--gramps-ink-muted)' }}>
              Immediate Family
            </h3>
            <div className="flex items-center gap-1">
              {(['parent', 'spouse', 'child'] as const).map((rel) => (
                <button
                  key={rel}
                  type="button"
                  onClick={() => onQuickAddRelative(person, rel)}
                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors hover:opacity-80"
                  style={{
                    backgroundColor: 'var(--gramps-primary-soft)',
                    color: 'var(--gramps-primary)',
                  }}
                >
                  <UserPlus className="h-3 w-3" />+{rel[0]!.toUpperCase() + rel.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            {[
              { label: 'Parents', list: parents },
              { label: 'Spouses / Partners', list: spouses },
              { label: 'Children', list: children },
              { label: 'Siblings', list: siblings },
            ].map((group) => (
              <div key={group.label}>
                <div className="mb-1 text-[11px] font-medium" style={{ color: 'var(--gramps-ink-muted)' }}>
                  {group.label} ({group.list.length})
                </div>
                {group.list.length === 0 ? (
                  <div className="text-[11px] italic opacity-60">None recorded</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {group.list.map((relPerson) => (
                      <button
                        key={relPerson.id}
                        type="button"
                        onClick={() => onSelectPerson(relPerson.id)}
                        className="rounded-md border px-2 py-1 text-left text-xs transition-colors hover:opacity-90"
                        style={{
                          borderColor: 'var(--gramps-border-strong)',
                          backgroundColor: 'var(--gramps-surface-alt)',
                        }}
                      >
                        <span className="font-medium">{formatPersonName(relPerson)}</span>{' '}
                        <span className="opacity-70">({formatLifespan(relPerson)})</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Events */}
        <section className="space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--gramps-ink-muted)' }}>
            Documented Events ({events.length})
          </h3>
          {events.length === 0 ? (
            <p className="italic opacity-60">No chronological events linked yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {events.map((ev) => {
                const pl = formatPlaceHierarchy(archive, ev.placeId);
                return (
                  <li
                    key={ev.id}
                    className="rounded-md border p-2"
                    style={{ borderColor: 'var(--gramps-border)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold" style={{ color: 'var(--gramps-primary)' }}>
                        {ev.type}
                      </span>
                      <span className="font-mono text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                        {ev.date || 'Undated'}
                      </span>
                    </div>
                    <p className="mt-0.5 leading-snug">{ev.description}</p>
                    {pl && (
                      <div className="mt-1 flex items-center gap-1 text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                        <MapPin className="h-3 w-3" />
                        {pl}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Oral History Notes */}
        <section className="space-y-1.5">
          <h3 className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--gramps-ink-muted)' }}>
            <BookOpen className="h-3.5 w-3.5" />
            Oral History & Notes ({notes.length})
          </h3>
          {notes.length === 0 ? (
            <p className="italic opacity-60">No stories recorded yet. Use AI Biography to draft one.</p>
          ) : (
            <div className="space-y-2">
              {notes.map((note) => (
                <div
                  key={note.id}
                  className="rounded-md border p-2.5"
                  style={{
                    borderColor: 'var(--gramps-border)',
                    backgroundColor: 'var(--gramps-surface-alt)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{note.title}</span>
                    {note.aiGenerated && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                        style={{
                          backgroundColor: 'var(--gramps-accent-soft)',
                          color: 'var(--gramps-accent)',
                        }}
                      >
                        AI Historian
                      </span>
                    )}
                  </div>
                  <p className="mt-1 line-clamp-4 whitespace-pre-line leading-relaxed opacity-90">
                    {note.body}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Cited Sources */}
        <section className="space-y-1.5">
          <h3 className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--gramps-ink-muted)' }}>
            <FileText className="h-3.5 w-3.5" />
            Cited Sources ({sources.length})
          </h3>
          {sources.length === 0 ? (
            <p className="italic opacity-60">No primary source citations attached yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {sources.map((src) => (
                <li
                  key={src.id}
                  className="rounded-md border p-2"
                  style={{ borderColor: 'var(--gramps-border)' }}
                >
                  <div className="font-medium">{src.title}</div>
                  <div className="mt-0.5 text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                    {src.repository} · Confidence: {src.confidence}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </aside>
  );
};
