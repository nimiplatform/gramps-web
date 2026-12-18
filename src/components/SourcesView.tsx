import React, { useState } from 'react';
import { Archive, FileCheck2, Plus } from 'lucide-react';
import {
  SOURCE_CONFIDENCES,
  type GenealogyArchive,
  type Source,
  type SourceConfidence,
} from '../genealogy/types';

interface SourcesViewProps {
  readonly archive: GenealogyArchive;
  readonly onAddSource: (source: Omit<Source, 'id'>) => void;
}

export const SourcesView: React.FC<SourcesViewProps> = ({ archive, onAddSource }) => {
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [repository, setRepository] = useState('');
  const [publicationInfo, setPublicationInfo] = useState('');
  const [callNumber, setCallNumber] = useState('');
  const [confidence, setConfidence] = useState<SourceConfidence>('High');
  const [transcript, setTranscript] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onAddSource({
      title: title.trim(),
      author: author.trim() || 'Archival Record',
      repository: repository.trim() || 'Family Papers',
      publicationInfo: publicationInfo.trim(),
      callNumber: callNumber.trim() || undefined,
      confidence,
      transcript: transcript.trim() || undefined,
    });
    setTitle('');
    setAuthor('');
    setRepository('');
    setPublicationInfo('');
    setCallNumber('');
    setTranscript('');
    setShowForm(false);
  };

  return (
    <div className="gramps-scroll h-full overflow-y-auto p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="gramps-serif text-xl font-bold">Sources & Archival Citations</h1>
          <p className="text-xs" style={{ color: 'var(--gramps-ink-muted)' }}>
            {archive.sources.length} documented primary and secondary genealogical sources
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((s) => !s)}
          className="gramps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
        >
          <Plus className="h-4 w-4" />
          {showForm ? 'Close Form' : 'Add Source'}
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="gramps-card mb-5 space-y-3 rounded-xl p-4 text-xs">
          <h2 className="gramps-serif text-sm font-bold">Catalog New Source</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="font-medium">Source Title *</span>
              <input
                required
                className="gramps-input w-full text-xs"
                placeholder="e.g. 1930 United States Federal Census"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Author / Issuing Authority</span>
              <input
                className="gramps-input w-full text-xs"
                placeholder="e.g. U.S. Census Bureau"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">Repository</span>
              <input
                className="gramps-input w-full text-xs"
                placeholder="e.g. National Archives (NARA)"
                value={repository}
                onChange={(e) => setRepository(e.target.value)}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="font-medium">Call Number</span>
                <input
                  className="gramps-input w-full text-xs"
                  placeholder="Optional"
                  value={callNumber}
                  onChange={(e) => setCallNumber(e.target.value)}
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Confidence</span>
                <select
                  className="gramps-input w-full text-xs"
                  value={confidence}
                  onChange={(e) => setConfidence(e.target.value as SourceConfidence)}
                >
                  {SOURCE_CONFIDENCES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
          <label className="block space-y-1">
            <span className="font-medium">Publication / Citation Detail</span>
            <input
              className="gramps-input w-full text-xs"
              placeholder="Volume, page, roll, sheet number..."
              value={publicationInfo}
              onChange={(e) => setPublicationInfo(e.target.value)}
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium">Transcript Excerpt</span>
            <textarea
              rows={2}
              className="gramps-input w-full text-xs"
              placeholder="Key excerpt transcribed from the document..."
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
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
              Save Source
            </button>
          </div>
        </form>
      )}

      <div className="space-y-3">
        {archive.sources.map((src) => {
          const citedByPeople = archive.people.filter((p) => p.citationIds.includes(src.id)).length;
          const citedByEvents = archive.events.filter((e) => e.citationIds.includes(src.id)).length;
          return (
            <article key={src.id} className="gramps-card rounded-xl p-4 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                      style={{
                        backgroundColor: 'var(--gramps-surface-alt)',
                        color: 'var(--gramps-ink-muted)',
                      }}
                    >
                      {src.id}
                    </span>
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                      style={{
                        backgroundColor: 'var(--gramps-primary-soft)',
                        color: 'var(--gramps-primary)',
                      }}
                    >
                      <FileCheck2 className="h-3 w-3" />
                      {src.confidence} Confidence
                    </span>
                    {src.callNumber && (
                      <span className="font-mono text-[10px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                        {src.callNumber}
                      </span>
                    )}
                  </div>
                  <h2 className="gramps-serif mt-1.5 text-base font-bold">{src.title}</h2>
                </div>
                <span className="text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                  Cited by {citedByPeople} people · {citedByEvents} events
                </span>
              </div>

              <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                <span>Author: {src.author}</span>
                <span className="inline-flex items-center gap-1">
                  <Archive className="h-3 w-3" />
                  {src.repository}
                </span>
                {src.publicationInfo && <span>{src.publicationInfo}</span>}
              </div>

              {src.transcript && (
                <blockquote
                  className="mt-3 rounded-lg border-l-3 px-3 py-2 font-serif text-xs italic leading-relaxed"
                  style={{
                    borderColor: 'var(--gramps-primary)',
                    backgroundColor: 'var(--gramps-surface-alt)',
                  }}
                >
                  “{src.transcript}”
                </blockquote>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
};
