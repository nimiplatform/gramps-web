import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  FilePlus2,
  Loader2,
  ScrollText,
  Sparkles,
  Square,
  UserPlus,
  X,
} from 'lucide-react';
import { SAMPLE_ORAL_HISTORY_STORY } from '../genealogy/seedData';
import { formatLifespan, formatPersonName } from '../genealogy/treeMath';
import type { GenealogyArchive } from '../genealogy/types';
import {
  HISTORIAN_SLOT_ID,
  streamAncestorBiography,
  streamStoryExtraction,
  type BiographyFocus,
  type ExtractedGenealogyDraft,
  type GeneratedBiography,
} from '../nimi/historian';

export type AiHistorianTab = 'biography' | 'extract';

interface AiHistorianDrawerProps {
  readonly open: boolean;
  readonly archive: GenealogyArchive;
  readonly activeTab: AiHistorianTab;
  readonly targetPersonId: string;
  readonly storyDraft: string;
  readonly generatedBio: GeneratedBiography | null;
  readonly extractedDraft: ExtractedGenealogyDraft | null;
  readonly onTabChange: (tab: AiHistorianTab) => void;
  readonly onTargetPersonChange: (personId: string) => void;
  readonly onStoryDraftChange: (text: string) => void;
  readonly onGeneratedBioChange: (bio: GeneratedBiography | null) => void;
  readonly onExtractedDraftChange: (draft: ExtractedGenealogyDraft | null) => void;
  readonly onSaveBiographyNote: (personId: string, bio: GeneratedBiography) => void;
  readonly onApplyExtractedDraft: (draft: ExtractedGenealogyDraft, rawStory: string) => void;
  readonly onClose: () => void;
}

export const AiHistorianDrawer: React.FC<AiHistorianDrawerProps> = ({
  open,
  archive,
  activeTab,
  targetPersonId,
  storyDraft,
  generatedBio,
  extractedDraft,
  onTabChange,
  onTargetPersonChange,
  onStoryDraftChange,
  onGeneratedBioChange,
  onExtractedDraftChange,
  onSaveBiographyNote,
  onApplyExtractedDraft,
  onClose,
}) => {
  const [focus, setFocus] = useState<BiographyFocus>('biography');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamPreview, setStreamPreview] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  if (!open) return null;

  const selectedPerson =
    archive.people.find((p) => p.id === targetPersonId) ?? archive.people[0] ?? null;

  const cancelActive = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  };

  const handleGenerateBiography = async () => {
    if (!selectedPerson) return;
    cancelActive();
    setErrorMessage(null);
    setSavedNotice(null);
    setStreamPreview('');
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const outcome = await streamAncestorBiography({
      archive,
      person: selectedPerson,
      focus,
      signal: controller.signal,
      onDelta: (_delta, acc) => setStreamPreview(acc),
    });

    if (abortRef.current === controller) {
      abortRef.current = null;
      setIsStreaming(false);
    }

    if (outcome.status === 'completed') {
      onGeneratedBioChange(outcome.biography);
      setStreamPreview('');
    } else if (outcome.status === 'connection-required') {
      // Nimi Center opens contextually; keep local workspace & drafts clean without redundant error toast.
      setStreamPreview('');
    } else if (outcome.status === 'failed') {
      setErrorMessage(outcome.message);
    }
  };

  const handleExtractStory = async () => {
    if (!storyDraft.trim()) {
      setErrorMessage('Paste an oral history paragraph or obituary first (or click Load Sample Story).');
      return;
    }
    cancelActive();
    setErrorMessage(null);
    setSavedNotice(null);
    setStreamPreview('');
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const outcome = await streamStoryExtraction({
      storyText: storyDraft,
      archive,
      signal: controller.signal,
      onDelta: (_delta, acc) => setStreamPreview(acc),
    });

    if (abortRef.current === controller) {
      abortRef.current = null;
      setIsStreaming(false);
    }

    if (outcome.status === 'completed') {
      onExtractedDraftChange(outcome.draft);
      setStreamPreview('');
    } else if (outcome.status === 'connection-required') {
      setStreamPreview('');
    } else if (outcome.status === 'failed') {
      setErrorMessage(outcome.message);
    }
  };

  const handleSaveBio = () => {
    if (!selectedPerson || !generatedBio) return;
    onSaveBiographyNote(selectedPerson.id, generatedBio);
    setSavedNotice(`Saved biography as Oral History note on ${formatPersonName(selectedPerson)}.`);
  };

  const handleApplyExtract = () => {
    if (!extractedDraft) return;
    onApplyExtractedDraft(extractedDraft, storyDraft);
    setSavedNotice(
      `Added ${extractedDraft.people.length} people, ${extractedDraft.families.length} families, and ${extractedDraft.events.length} events to the family tree.`,
    );
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/35 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI Family Historian"
        data-testid="gramps-ai-drawer"
        className="flex h-full w-full max-w-xl flex-col border-l shadow-2xl"
        style={{
          backgroundColor: 'var(--gramps-surface)',
          borderColor: 'var(--gramps-border-strong)',
        }}
      >
        {/* Header with on-demand <nimi-model-pill slot-id="historian"> */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5"
          style={{ borderColor: 'var(--gramps-border)' }}
        >
          <div className="flex items-center gap-2">
            <Sparkles className="h-4.5 w-4.5" style={{ color: 'var(--gramps-primary)' }} />
            <div>
              <h2 className="gramps-serif text-base font-bold leading-tight">
                AI Family Historian
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                On-demand genealogy biography & oral history extraction
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <nimi-model-pill slot-id={HISTORIAN_SLOT_ID}></nimi-model-pill>
            <button
              type="button"
              onClick={() => {
                cancelActive();
                onClose();
              }}
              aria-label="Close AI Historian"
              className="rounded-md p-1.5 hover:opacity-70"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Mode tabs */}
        <div
          className="flex border-b px-5 pt-2"
          style={{
            borderColor: 'var(--gramps-border)',
            backgroundColor: 'var(--gramps-surface-alt)',
          }}
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'biography'}
            data-testid="gramps-ai-tab-bio"
            onClick={() => {
              onTabChange('biography');
              setErrorMessage(null);
            }}
            className="inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors"
            style={
              activeTab === 'biography'
                ? { borderColor: 'var(--gramps-primary)', color: 'var(--gramps-primary)' }
                : { borderColor: 'transparent', color: 'var(--gramps-ink-muted)' }
            }
          >
            <BookOpen className="h-3.5 w-3.5" />
            Biography & Era Context
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'extract'}
            data-testid="gramps-ai-tab-extract"
            onClick={() => {
              onTabChange('extract');
              setErrorMessage(null);
            }}
            className="inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors"
            style={
              activeTab === 'extract'
                ? { borderColor: 'var(--gramps-primary)', color: 'var(--gramps-primary)' }
                : { borderColor: 'transparent', color: 'var(--gramps-ink-muted)' }
            }
          >
            <ScrollText className="h-3.5 w-3.5" />
            Oral History Extractor
          </button>
        </div>

        {/* Drawer body */}
        <div className="gramps-scroll flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* AI transparency / verification notice */}
          <div
            className="rounded-lg border px-3 py-2 text-[11px] leading-relaxed"
            style={{
              borderColor: 'var(--gramps-border)',
              backgroundColor: 'var(--gramps-surface-alt)',
              color: 'var(--gramps-ink-muted)',
            }}
          >
            AI-generated biographies and extracted records come from your selected Nimi model. Always verify dates, names, and historical claims against primary sources before citing them as fact.
          </div>

          {errorMessage && (
            <div
              data-testid="gramps-ai-error"
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-400/50 bg-red-500/10 px-3 py-2.5 text-xs text-red-700 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {savedNotice && (
            <div
              data-testid="gramps-ai-saved-notice"
              className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
            >
              <Check className="h-4 w-4 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          {activeTab === 'biography' ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="font-semibold">Selected Ancestor / Person</span>
                  <select
                    data-testid="gramps-ai-person-select"
                    className="gramps-input w-full text-xs"
                    value={selectedPerson?.id ?? ''}
                    onChange={(e) => {
                      onTargetPersonChange(e.target.value);
                      setSavedNotice(null);
                    }}
                  >
                    {archive.people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {formatPersonName(p)} ({formatLifespan(p)})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="font-semibold">Narrative Focus</span>
                  <select
                    className="gramps-input w-full text-xs"
                    value={focus}
                    onChange={(e) => setFocus(e.target.value as BiographyFocus)}
                  >
                    <option value="biography">Full Life Biography & Era</option>
                    <option value="era-context">Historical Era & Migration Context</option>
                    <option value="research-leads">Archival Gaps & Next Sources</option>
                  </select>
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="gramps-ai-bio-btn"
                  disabled={isStreaming || !selectedPerson}
                  onClick={() => void handleGenerateBiography()}
                  className="gramps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {isStreaming ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {isStreaming ? 'Drafting Biography...' : 'Generate Biography & Era Context'}
                </button>

                {isStreaming && (
                  <button
                    type="button"
                    onClick={cancelActive}
                    className="gramps-btn-secondary inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs"
                  >
                    <Square className="h-3 w-3" />
                    Stop
                  </button>
                )}
              </div>

              {isStreaming && streamPreview && (
                <div
                  className="rounded-lg border p-3 font-mono text-[11px] whitespace-pre-wrap opacity-80"
                  style={{
                    borderColor: 'var(--gramps-border)',
                    backgroundColor: 'var(--gramps-surface-alt)',
                  }}
                >
                  {streamPreview}
                </div>
              )}

              {generatedBio && (
                <div
                  data-testid="gramps-ai-bio-result"
                  className="space-y-4 rounded-xl border p-4"
                  style={{
                    borderColor: 'var(--gramps-border-strong)',
                    backgroundColor: 'var(--gramps-surface-alt)',
                  }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <span
                        className="rounded px-2 py-0.5 text-[10px] font-semibold"
                        style={{
                          backgroundColor: 'var(--gramps-accent-soft)',
                          color: 'var(--gramps-accent)',
                        }}
                      >
                        {generatedBio.eraLabel}
                      </span>
                      <h3 className="gramps-serif mt-1.5 text-base font-bold">
                        {generatedBio.title}
                      </h3>
                    </div>
                    <button
                      type="button"
                      data-testid="gramps-ai-save-bio-btn"
                      onClick={handleSaveBio}
                      className="gramps-btn-primary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold"
                    >
                      <FilePlus2 className="h-3.5 w-3.5" />
                      Save as Oral History Note
                    </button>
                  </div>

                  <p className="whitespace-pre-line text-sm leading-relaxed">
                    {generatedBio.narrative}
                  </p>

                  {generatedBio.eraTimeline.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider opacity-70">
                        Era Timeline
                      </h4>
                      <ul className="space-y-1.5">
                        {generatedBio.eraTimeline.map((item, idx) => (
                          <li
                            key={idx}
                            className="rounded-md border p-2"
                            style={{
                              borderColor: 'var(--gramps-border)',
                              backgroundColor: 'var(--gramps-surface)',
                            }}
                          >
                            <span className="font-mono font-bold" style={{ color: 'var(--gramps-primary)' }}>
                              {item.year}
                            </span>{' '}
                            — <span className="font-medium">{item.event}</span>
                            {item.historicalContext && (
                              <p className="mt-0.5 text-[11px] opacity-80">
                                {item.historicalContext}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {generatedBio.researchLeads.length > 0 && (
                    <div className="space-y-1">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider opacity-70">
                        Suggested Primary Source Leads
                      </h4>
                      <ul className="list-disc space-y-1 pl-4">
                        {generatedBio.researchLeads.map((lead, idx) => (
                          <li key={idx}>{lead}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="gramps-story-textarea" className="font-semibold">
                    Family Story, Oral History, or Obituary Paragraph
                  </label>
                  <button
                    type="button"
                    data-testid="gramps-ai-sample-story-btn"
                    onClick={() => {
                      onStoryDraftChange(SAMPLE_ORAL_HISTORY_STORY);
                      setErrorMessage(null);
                      setSavedNotice(null);
                    }}
                    className="text-[11px] font-semibold underline hover:opacity-80"
                    style={{ color: 'var(--gramps-accent)' }}
                  >
                    Load Sample Story
                  </button>
                </div>
                <textarea
                  id="gramps-story-textarea"
                  data-testid="gramps-ai-story-input"
                  rows={6}
                  className="gramps-input w-full resize-y text-xs leading-relaxed"
                  placeholder="Paste an oral history paragraph, letter excerpt, or obituary describing relatives, dates, marriages, and places..."
                  value={storyDraft}
                  onChange={(e) => onStoryDraftChange(e.target.value)}
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="gramps-ai-extract-btn"
                  disabled={isStreaming}
                  onClick={() => void handleExtractStory()}
                  className="gramps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {isStreaming ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {isStreaming ? 'Extracting Records...' : 'Extract Structured Records'}
                </button>

                {isStreaming && (
                  <button
                    type="button"
                    onClick={cancelActive}
                    className="gramps-btn-secondary inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs"
                  >
                    <Square className="h-3 w-3" />
                    Stop
                  </button>
                )}
              </div>

              {isStreaming && streamPreview && (
                <div
                  className="rounded-lg border p-3 font-mono text-[11px] whitespace-pre-wrap opacity-80"
                  style={{
                    borderColor: 'var(--gramps-border)',
                    backgroundColor: 'var(--gramps-surface-alt)',
                  }}
                >
                  {streamPreview}
                </div>
              )}

              {extractedDraft && (
                <div
                  data-testid="gramps-ai-extract-preview"
                  className="space-y-3 rounded-xl border p-4"
                  style={{
                    borderColor: 'var(--gramps-border-strong)',
                    backgroundColor: 'var(--gramps-surface-alt)',
                  }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="gramps-serif text-sm font-bold">
                        {extractedDraft.storyTitle}
                      </h3>
                      <p className="mt-0.5 text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                        Extracted {extractedDraft.people.length} people ·{' '}
                        {extractedDraft.families.length} families ·{' '}
                        {extractedDraft.events.length} events ·{' '}
                        {extractedDraft.places.length} places
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="gramps-ai-apply-extract-btn"
                      onClick={handleApplyExtract}
                      className="gramps-btn-primary inline-flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Add to Tree
                    </button>
                  </div>

                  {extractedDraft.people.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider opacity-70">
                        People Ready to Import
                      </div>
                      {extractedDraft.people.map((p) => (
                        <div
                          key={p.tempKey}
                          className="rounded-md border p-2.5"
                          style={{
                            borderColor: 'var(--gramps-border)',
                            backgroundColor: 'var(--gramps-surface)',
                          }}
                        >
                          <div className="font-semibold">
                            {p.givenName} {p.surname}{' '}
                            <span className="font-normal opacity-70">
                              ({p.gender} · {p.birthDate || '?'}–{p.living ? 'Living' : p.deathDate || '?'})
                            </span>
                          </div>
                          {(p.occupation || p.birthPlace) && (
                            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                              {[p.occupation, p.birthPlace].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {extractedDraft.events.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider opacity-70">
                        Events
                      </div>
                      <ul className="space-y-1">
                        {extractedDraft.events.map((ev, idx) => (
                          <li
                            key={idx}
                            className="rounded-md border px-2.5 py-1.5"
                            style={{
                              borderColor: 'var(--gramps-border)',
                              backgroundColor: 'var(--gramps-surface)',
                            }}
                          >
                            <span className="font-semibold" style={{ color: 'var(--gramps-primary)' }}>
                              {ev.type}
                            </span>{' '}
                            {ev.date ? `(${ev.date})` : ''} — {ev.description}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
