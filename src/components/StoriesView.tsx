import React, { useState } from 'react';
import { BookOpen, Plus, Sparkles } from 'lucide-react';
import { formatPersonName, getPersonById } from '../genealogy/treeMath';
import type { GenealogyArchive, NoteCategory, StoryNote } from '../genealogy/types';

interface StoriesViewProps {
  readonly archive: GenealogyArchive;
  readonly onSelectPerson: (personId: string) => void;
  readonly onAddNote: (note: Omit<StoryNote, 'id'>) => void;
  readonly onOpenAiExtract: () => void;
}

export const StoriesView: React.FC<StoriesViewProps> = ({
  archive,
  onSelectPerson,
  onAddNote,
  onOpenAiExtract,
}) => {
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<NoteCategory>('Oral History');
  const [era, setEra] = useState('');
  const [teller, setTeller] = useState('');
  const [personId, setPersonId] = useState(archive.homePersonId || archive.people[0]?.id || '');
  const [body, setBody] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    onAddNote({
      title: title.trim(),
      category,
      era: era.trim() || undefined,
      teller: teller.trim() || undefined,
      personIds: personId ? [personId] : [],
      recordedDate: new Date().toISOString().slice(0, 10),
      body: body.trim(),
    });
    setTitle('');
    setEra('');
    setTeller('');
    setBody('');
    setShowForm(false);
  };

  return (
    <div className="gramps-scroll h-full overflow-y-auto p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="gramps-serif text-xl font-bold">Oral History Stories & Notes</h1>
          <p className="text-xs" style={{ color: 'var(--gramps-ink-muted)' }}>
            {archive.notes.length} recorded family stories, biographies, and transcripts
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenAiExtract}
            className="gramps-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Extract from Story with AI
          </button>
          <button
            type="button"
            onClick={() => setShowForm((s) => !s)}
            className="gramps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
          >
            <Plus className="h-4 w-4" />
            {showForm ? 'Close Form' : 'Write Story'}
          </button>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="gramps-card mb-5 space-y-3 rounded-xl p-4 text-xs">
          <h2 className="gramps-serif text-sm font-bold">Record Family Story</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="font-medium">Story Title *</span>
              <input
                required
                className="gramps-input w-full text-xs"
                placeholder="e.g. Sunday Cardamom Buns at Salmon Bay"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="font-medium">Category</span>
                <select
                  className="gramps-input w-full text-xs"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as NoteCategory)}
                >
                  <option value="Oral History">Oral History</option>
                  <option value="Biography">Biography</option>
                  <option value="Research">Research</option>
                  <option value="Transcript">Transcript</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Era</span>
                <input
                  className="gramps-input w-full text-xs"
                  placeholder="e.g. 1910–1925"
                  value={era}
                  onChange={(e) => setEra(e.target.value)}
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="font-medium">Narrator / Teller</span>
              <input
                className="gramps-input w-full text-xs"
                placeholder="Who shared this memory?"
                value={teller}
                onChange={(e) => setTeller(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Linked Person</span>
              <select
                className="gramps-input w-full text-xs"
                value={personId}
                onChange={(e) => setPersonId(e.target.value)}
              >
                <option value="">— General Family Story —</option>
                {archive.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatPersonName(p)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium">Story Body *</span>
            <textarea
              required
              rows={4}
              className="gramps-input w-full resize-y text-xs"
              placeholder="Write down the family memory, letter transcript, or biographical note..."
              value={body}
              onChange={(e) => setBody(e.target.value)}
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
              Save Story
            </button>
          </div>
        </form>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {archive.notes.map((note) => (
          <article key={note.id} className="gramps-card flex flex-col rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5" style={{ color: 'var(--gramps-primary)' }} />
                <span className="font-mono" style={{ color: 'var(--gramps-ink-muted)' }}>
                  {note.id}
                </span>
                <span
                  className="rounded px-2 py-0.5 font-semibold"
                  style={{
                    backgroundColor: 'var(--gramps-primary-soft)',
                    color: 'var(--gramps-primary)',
                  }}
                >
                  {note.category}
                </span>
                {note.aiGenerated && (
                  <span
                    className="rounded px-2 py-0.5 font-semibold"
                    style={{
                      backgroundColor: 'var(--gramps-accent-soft)',
                      color: 'var(--gramps-accent)',
                    }}
                  >
                    AI Historian
                  </span>
                )}
              </div>
              <span style={{ color: 'var(--gramps-ink-muted)' }}>
                {note.era ? `${note.era} · ` : ''}
                Recorded {note.recordedDate}
              </span>
            </div>

            <h2 className="gramps-serif mt-2 text-lg font-bold">{note.title}</h2>
            {note.teller && (
              <p className="mt-0.5 text-xs italic" style={{ color: 'var(--gramps-ink-muted)' }}>
                Told by {note.teller}
              </p>
            )}

            <p className="mt-3 flex-1 whitespace-pre-line text-sm leading-relaxed opacity-95">
              {note.body}
            </p>

            {note.personIds.length > 0 && (
              <div
                className="mt-4 flex flex-wrap gap-1.5 border-t pt-3"
                style={{ borderColor: 'var(--gramps-border)' }}
              >
                {note.personIds.map((pid) => {
                  const p = getPersonById(archive, pid);
                  if (!p) return null;
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => onSelectPerson(pid)}
                      className="rounded-md border px-2 py-0.5 text-xs font-medium hover:opacity-80"
                      style={{
                        borderColor: 'var(--gramps-border-strong)',
                        backgroundColor: 'var(--gramps-surface-alt)',
                      }}
                    >
                      {formatPersonName(p)}
                    </button>
                  );
                })}
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
};
