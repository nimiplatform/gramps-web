import React, { useMemo, useState } from 'react';
import {
  Check,
  Download,
  FileCode2,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import { exportGedcom551, parseGedcom551, type ParsedGedcomResult } from '../genealogy/gedcom';
import { parseArchiveJsonBackup } from '../genealogy/storage';
import type { GenealogyArchive } from '../genealogy/types';

interface GedcomModalProps {
  readonly open: boolean;
  readonly archive: GenealogyArchive;
  readonly onImportGedcom: (parsed: ParsedGedcomResult, mode: 'merge' | 'replace') => void;
  readonly onRestoreJson: (archive: GenealogyArchive) => void;
  readonly onResetSeed: () => void;
  readonly onClose: () => void;
}

function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const GedcomModal: React.FC<GedcomModalProps> = ({
  open,
  archive,
  onImportGedcom,
  onRestoreJson,
  onResetSeed,
  onClose,
}) => {
  const [gedcomInput, setGedcomInput] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parsedPreview = useMemo(() => {
    if (!gedcomInput.trim()) return null;
    try {
      return parseGedcom551(gedcomInput);
    } catch {
      return null;
    }
  }, [gedcomInput]);

  if (!open) return null;

  const handleExportGedcom = () => {
    const ged = exportGedcom551(archive);
    const slug = archive.archiveTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'family-tree';
    downloadTextFile(`${slug}.ged`, ged, 'text/plain;charset=utf-8');
    setFeedback(`Exported GEDCOM 5.5.1 (${archive.people.length} people, ${archive.families.length} families).`);
    setError(null);
  };

  const handleExportJson = () => {
    downloadTextFile(
      'gramps-web-archive-backup.json',
      JSON.stringify(archive, null, 2),
      'application/json;charset=utf-8',
    );
    setFeedback('Downloaded full JSON archive snapshot.');
    setError(null);
  };

  const handleGedcomFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setGedcomInput(text);
    setError(null);
    setFeedback(`Loaded ${file.name} (${text.split(/\r?\n/).length} lines). Review counts below to merge or replace.`);
  };

  const handleJsonRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const restored = parseArchiveJsonBackup(text);
      onRestoreJson(restored);
      setFeedback(`Restored JSON archive "${restored.archiveTitle}" (${restored.people.length} people).`);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse JSON backup.');
    }
  };

  const applyGedcom = (mode: 'merge' | 'replace') => {
    if (!parsedPreview || parsedPreview.counts.people === 0) {
      setError('Paste or upload valid GEDCOM 5.5.1 content containing at least one INDI record.');
      return;
    }
    onImportGedcom(parsedPreview, mode);
    setFeedback(
      `${mode === 'merge' ? 'Merged' : 'Replaced archive with'} ${parsedPreview.counts.people} people and ${parsedPreview.counts.families} families from GEDCOM 5.5.1.`,
    );
    setError(null);
    setGedcomInput('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="GEDCOM 5.5.1 and Local Archive"
    >
      <div
        className="gramps-card flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl"
        style={{ backgroundColor: 'var(--gramps-surface)' }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--gramps-border)' }}
        >
          <div className="flex items-center gap-2">
            <FileCode2 className="h-4.5 w-4.5" style={{ color: 'var(--gramps-primary)' }} />
            <h2 className="gramps-serif text-base font-bold">GEDCOM 5.5.1 & Local Archive</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close GEDCOM modal"
            className="rounded-md p-1 hover:opacity-70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="gramps-scroll space-y-5 overflow-y-auto p-5 text-xs">
          {feedback && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-emerald-700 dark:text-emerald-300">
              <Check className="h-4 w-4 shrink-0" />
              <span>{feedback}</span>
            </div>
          )}
          {error && (
            <div className="rounded-lg border border-red-400/50 bg-red-500/10 px-3 py-2 text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Export Section */}
          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--gramps-ink-muted)' }}>
              Export Current Tree
            </h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="gramps-gedcom-export-btn"
                onClick={handleExportGedcom}
                className="gramps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 font-semibold"
              >
                <Download className="h-3.5 w-3.5" />
                Export GEDCOM 5.5.1 (.ged)
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                className="gramps-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 font-medium"
              >
                <Download className="h-3.5 w-3.5" />
                Download JSON Snapshot
              </button>
              <label className="gramps-btn-secondary inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 font-medium">
                <Upload className="h-3.5 w-3.5" />
                Restore JSON Snapshot
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => void handleJsonRestoreFile(e)}
                />
              </label>
            </div>
          </section>

          {/* Import GEDCOM Section */}
          <section className="space-y-2.5 border-t pt-4" style={{ borderColor: 'var(--gramps-border)' }}>
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--gramps-ink-muted)' }}>
                Import GEDCOM 5.5.1 (.ged)
              </h3>
              <label className="gramps-btn-secondary inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium">
                <Upload className="h-3 w-3" />
                Choose .ged File
                <input
                  type="file"
                  accept=".ged,.gedcom,text/plain"
                  className="hidden"
                  onChange={(e) => void handleGedcomFile(e)}
                />
              </label>
            </div>

            <textarea
              rows={6}
              data-testid="gramps-gedcom-input"
              className="gramps-input w-full resize-y font-mono text-[11px]"
              placeholder={'0 HEAD\n1 GEDC\n2 VERS 5.5.1\n0 @I1@ INDI\n1 NAME Ada /Lovelace/\n1 SEX F\n1 BIRT\n2 DATE 10 DEC 1815\n0 TRLR'}
              value={gedcomInput}
              onChange={(e) => setGedcomInput(e.target.value)}
            />

            {parsedPreview && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
                style={{
                  borderColor: 'var(--gramps-border)',
                  backgroundColor: 'var(--gramps-surface-alt)',
                }}
              >
                <span>
                  Detected: <strong>{parsedPreview.counts.people}</strong> people ·{' '}
                  <strong>{parsedPreview.counts.families}</strong> families ·{' '}
                  <strong>{parsedPreview.counts.events}</strong> events ·{' '}
                  <strong>{parsedPreview.counts.places}</strong> places
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    data-testid="gramps-gedcom-merge-btn"
                    onClick={() => applyGedcom('merge')}
                    className="gramps-btn-primary rounded-md px-3 py-1 font-semibold"
                  >
                    Merge into Tree
                  </button>
                  <button
                    type="button"
                    data-testid="gramps-gedcom-replace-btn"
                    onClick={() => applyGedcom('replace')}
                    className="gramps-btn-secondary rounded-md px-3 py-1 font-medium"
                  >
                    Replace Tree
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Reset Demo Tree */}
          <section
            className="flex items-center justify-between border-t pt-4"
            style={{ borderColor: 'var(--gramps-border)' }}
          >
            <div>
              <div className="font-semibold">Reset Starter Family Archive</div>
              <p className="text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                Restore the seeded 4-generation Lindholm–Vargas Family Archive in local storage.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onResetSeed();
                setFeedback('Restored the starter Lindholm–Vargas Family Archive.');
                setError(null);
              }}
              className="gramps-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore Demo Tree
            </button>
          </section>
        </div>
      </div>
    </div>
  );
};
