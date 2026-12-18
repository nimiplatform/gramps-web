import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Calendar,
  FileCode2,
  FileText,
  GitBranch,
  Heart,
  MapPin,
  Moon,
  Plus,
  Sparkles,
  Sun,
  Users,
} from 'lucide-react';
import { AiHistorianDrawer, type AiHistorianTab } from './components/AiHistorianDrawer';
import { EventsTimelineView } from './components/EventsTimelineView';
import { FamiliesView } from './components/FamiliesView';
import { FamilyTreeCanvas } from './components/FamilyTreeCanvas';
import { GedcomModal } from './components/GedcomModal';
import { PeopleView } from './components/PeopleView';
import { PersonFormModal, type PersonFormValues } from './components/PersonFormModal';
import { PersonInspector, type QuickLinkRelation } from './components/PersonInspector';
import { PlacesView } from './components/PlacesView';
import { SourcesView } from './components/SourcesView';
import { StoriesView } from './components/StoriesView';
import { mergeArchives, type ParsedGedcomResult } from './genealogy/gedcom';
import { createSeedArchive } from './genealogy/seedData';
import { loadArchive, saveArchive } from './genealogy/storage';
import { allocateNextGrampsId, computeArchiveStats, getPersonById } from './genealogy/treeMath';
import type {
  ActiveTab,
  ChartMode,
  Family,
  GenealogyArchive,
  GenealogyEvent,
  Person,
  Place,
  Source,
  StoryNote,
} from './genealogy/types';
import { attachGrampsGenealogyProvider } from './nimi/genealogy-provider';
import {
  applyExtractedGenealogy,
  type ExtractedGenealogyDraft,
  type GeneratedBiography,
} from './nimi/historian';
import { startPassiveNimiLifecycleObserver } from './nimi/runtime';

const GrampsLogo: React.FC = () => (
  <svg
    viewBox="28.87 28.87 582.26 582.26"
    className="h-7 w-7 shrink-0"
    aria-hidden="true"
  >
    <path
      d="M216.87 320H258.87M300.87 184H290.87A32 32 0 0 0 258.87 216V424A32 32 0 0 0 290.87 456H300.87M397.87 184H439.87M481.87 116H471.87A32 32 0 0 0 439.87 148V220A32 32 0 0 0 471.87 252H481.87M397.87 456H439.87M481.87 388H471.87A32 32 0 0 0 439.87 420V492A32 32 0 0 0 471.87 524H481.87"
      fill="none"
      stroke="var(--gramps-primary)"
      strokeWidth="26"
    />
    <path
      d="M102.87 268H200.87A26 26 0 0 1 226.87 294V346A26 26 0 0 1 200.87 372H102.87A26 26 0 0 1 76.87 346V294A26 26 0 0 1 102.87 268ZM311.15 143.44H387.59A20.28 20.28 0 0 1 407.87 163.72V204.28A20.28 20.28 0 0 1 387.59 224.56H311.15A20.28 20.28 0 0 1 290.87 204.28V163.72A20.28 20.28 0 0 1 311.15 143.44ZM311.15 415.44H387.59A20.28 20.28 0 0 1 407.87 435.72V476.28A20.28 20.28 0 0 1 387.59 496.56H311.15A20.28 20.28 0 0 1 290.87 476.28V435.72A20.28 20.28 0 0 1 311.15 415.44ZM487.69 84.36H547.31A15.82 15.82 0 0 1 563.13 100.18V131.82A15.82 15.82 0 0 1 547.31 147.64H487.69A15.82 15.82 0 0 1 471.87 131.82V100.18A15.82 15.82 0 0 1 487.69 84.36ZM487.69 220.36H547.31A15.82 15.82 0 0 1 563.13 236.18V267.82A15.82 15.82 0 0 1 547.31 283.64H487.69A15.82 15.82 0 0 1 471.87 267.82V236.18A15.82 15.82 0 0 1 487.69 220.36ZM487.69 356.36H547.31A15.82 15.82 0 0 1 563.13 372.18V403.82A15.82 15.82 0 0 1 547.31 419.64H487.69A15.82 15.82 0 0 1 471.87 403.82V372.18A15.82 15.82 0 0 1 487.69 356.36ZM487.69 492.36H547.31A15.82 15.82 0 0 1 563.13 508.18V539.82A15.82 15.82 0 0 1 547.31 555.64H487.69A15.82 15.82 0 0 1 471.87 539.82V508.18A15.82 15.82 0 0 1 487.69 492.36Z"
      fill="var(--gramps-primary)"
    />
  </svg>
);

const NAV_TABS: ReadonlyArray<{
  readonly id: ActiveTab;
  readonly label: string;
  readonly testId: string;
  readonly icon: React.FC<{ className?: string }>;
}> = [
  { id: 'tree', label: 'Family Tree', testId: 'gramps-tab-tree', icon: GitBranch },
  { id: 'people', label: 'People', testId: 'gramps-tab-people', icon: Users },
  { id: 'families', label: 'Families', testId: 'gramps-tab-families', icon: Heart },
  { id: 'events', label: 'Timeline', testId: 'gramps-tab-events', icon: Calendar },
  { id: 'places', label: 'Places', testId: 'gramps-tab-places', icon: MapPin },
  { id: 'sources', label: 'Sources', testId: 'gramps-tab-sources', icon: FileText },
  { id: 'stories', label: 'Stories', testId: 'gramps-tab-stories', icon: BookOpen },
];

export const App: React.FC = () => {
  const [archive, setArchive] = useState<GenealogyArchive>(() => loadArchive());
  const archiveRef = useRef(archive);
  archiveRef.current = archive;

  const [activeTab, setActiveTab] = useState<ActiveTab>('tree');
  const [chartMode, setChartMode] = useState<ChartMode>('hourglass');
  const [focusPersonId, setFocusPersonId] = useState<string>(
    () => archive.homePersonId || archive.people[0]?.id || '',
  );
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(
    () => archive.homePersonId || archive.people[0]?.id || null,
  );

  // Local theme override ('auto' respects system prefers-color-scheme)
  const [themePref, setThemePref] = useState<'auto' | 'light' | 'dark'>('auto');

  // Modals & AI Historian state (lifted so drafts survive transient disconnects!)
  const [gedcomOpen, setGedcomOpen] = useState(false);
  const [personModalState, setPersonModalState] = useState<{
    readonly open: boolean;
    readonly editing: Person | null;
    readonly quickLink: { readonly anchorPerson: Person; readonly relation: QuickLinkRelation } | null;
  }>({ open: false, editing: null, quickLink: null });

  const [aiOpen, setAiOpen] = useState(false);
  const [aiTab, setAiTab] = useState<AiHistorianTab>('biography');
  const [aiTargetPersonId, setAiTargetPersonId] = useState<string>(
    () => archive.homePersonId || archive.people[0]?.id || '',
  );
  const [aiStoryDraft, setAiStoryDraft] = useState('');
  const [aiGeneratedBio, setAiGeneratedBio] = useState<GeneratedBiography | null>(null);
  const [aiExtractedDraft, setAiExtractedDraft] = useState<ExtractedGenealogyDraft | null>(null);

  // Persist archive to localStorage automatically
  useEffect(() => {
    saveArchive(archive);
  }, [archive]);

  // Apply explicit theme attribute only when user toggles light/dark
  useEffect(() => {
    const root = document.documentElement;
    if (themePref === 'auto') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', themePref);
    }
  }, [themePref]);

  // Passive Nimi lifecycle & cross-app genealogy provider (`gramps.genealogy.v1`)
  // NEVER opens Nimi Center automatically and NEVER clears local tree state or drafts on transient disconnect!
  useEffect(() => {
    const stopLifecycle = startPassiveNimiLifecycleObserver({
      onTransientDisconnect: () => {
        // Strictly preserve local archive, selected person, open AI drawer, and story drafts.
      },
      onRevokedOrDisconnected: () => {
        // Local browser-owned genealogy records remain intact; only active Nimi streams abort.
      },
    });
    const stopProvider = attachGrampsGenealogyProvider({
      readArchive: () => archiveRef.current,
    });
    return () => {
      stopLifecycle();
      stopProvider();
    };
  }, []);

  const stats = useMemo(() => computeArchiveStats(archive), [archive]);
  const selectedPerson = useMemo(
    () => getPersonById(archive, selectedPersonId ?? undefined) ?? archive.people[0] ?? null,
    [archive, selectedPersonId],
  );

  const openAiForPerson = (personId: string, tab: AiHistorianTab = 'biography') => {
    setAiTargetPersonId(personId);
    setAiTab(tab);
    setAiOpen(true);
  };

  const handleSavePerson = (values: PersonFormValues) => {
    setArchive((prev) => {
      if (personModalState.editing) {
        const updated = prev.people.map((p) =>
          p.id === personModalState.editing!.id
            ? {
                ...p,
                givenName: values.givenName.trim(),
                surname: values.surname.trim(),
                maidenName: values.maidenName.trim() || undefined,
                gender: values.gender,
                occupation: values.occupation.trim() || undefined,
                living: values.living,
                birthDate: values.birthDate.trim() || undefined,
                birthPlaceId: values.birthPlaceId || undefined,
                deathDate: values.living ? undefined : values.deathDate.trim() || undefined,
                deathPlaceId: values.living ? undefined : values.deathPlaceId || undefined,
                biography: values.biography.trim() || undefined,
              }
            : p,
        );
        return { ...prev, people: updated, updatedAt: new Date().toISOString() };
      }

      const newId = allocateNextGrampsId(
        'I',
        prev.people.map((p) => p.id),
      );
      const newPerson: Person = {
        id: newId,
        givenName: values.givenName.trim() || 'Unknown',
        surname: values.surname.trim(),
        maidenName: values.maidenName.trim() || undefined,
        gender: values.gender,
        occupation: values.occupation.trim() || undefined,
        living: values.living,
        birthDate: values.birthDate.trim() || undefined,
        birthPlaceId: values.birthPlaceId || undefined,
        deathDate: values.living ? undefined : values.deathDate.trim() || undefined,
        deathPlaceId: values.living ? undefined : values.deathPlaceId || undefined,
        biography: values.biography.trim() || undefined,
        tags: [],
        citationIds: [],
        noteIds: [],
      };

      const nextFamilies = [...prev.families];
      const nextEvents = [...prev.events];

      if (newPerson.birthDate || newPerson.birthPlaceId) {
        nextEvents.push({
          id: allocateNextGrampsId('E', nextEvents.map((e) => e.id)),
          type: 'Birth',
          date: newPerson.birthDate ?? '',
          placeId: newPerson.birthPlaceId,
          personIds: [newId],
          description: `Birth of ${newPerson.givenName} ${newPerson.surname}`.trim(),
          citationIds: [],
        });
      }

      // Wire quick family relationship if launched via +Parent / +Spouse / +Child
      const ql = personModalState.quickLink;
      if (ql) {
        const anchorId = ql.anchorPerson.id;
        if (ql.relation === 'parent') {
          const existingIdx = nextFamilies.findIndex((f) => f.childIds.includes(anchorId));
          if (existingIdx >= 0) {
            const existing = nextFamilies[existingIdx]!;
            if (!existing.partner1Id) {
              nextFamilies[existingIdx] = { ...existing, partner1Id: newId };
            } else if (!existing.partner2Id) {
              nextFamilies[existingIdx] = { ...existing, partner2Id: newId };
            } else {
              nextFamilies.push({
                id: allocateNextGrampsId('F', nextFamilies.map((f) => f.id)),
                partner1Id: newId,
                relationshipType: 'Unknown',
                childIds: [anchorId],
                noteIds: [],
              });
            }
          } else {
            nextFamilies.push({
              id: allocateNextGrampsId('F', nextFamilies.map((f) => f.id)),
              partner1Id: newId,
              relationshipType: 'Unknown',
              childIds: [anchorId],
              noteIds: [],
            });
          }
        } else if (ql.relation === 'spouse') {
          nextFamilies.push({
            id: allocateNextGrampsId('F', nextFamilies.map((f) => f.id)),
            partner1Id: anchorId,
            partner2Id: newId,
            relationshipType: 'Married',
            childIds: [],
            noteIds: [],
          });
        } else if (ql.relation === 'child') {
          const existingIdx = nextFamilies.findIndex(
            (f) => f.partner1Id === anchorId || f.partner2Id === anchorId,
          );
          if (existingIdx >= 0) {
            const existing = nextFamilies[existingIdx]!;
            nextFamilies[existingIdx] = {
              ...existing,
              childIds: [...existing.childIds, newId],
            };
          } else {
            nextFamilies.push({
              id: allocateNextGrampsId('F', nextFamilies.map((f) => f.id)),
              partner1Id: anchorId,
              relationshipType: 'Unknown',
              childIds: [newId],
              noteIds: [],
            });
          }
        }
      }

      setSelectedPersonId(newId);
      return {
        ...prev,
        people: [...prev.people, newPerson],
        families: nextFamilies,
        events: nextEvents,
        updatedAt: new Date().toISOString(),
      };
    });
    setPersonModalState({ open: false, editing: null, quickLink: null });
  };

  const handleDeletePerson = (personId: string) => {
    setArchive((prev) => {
      if (prev.people.length <= 1) return prev;
      const nextPeople = prev.people.filter((p) => p.id !== personId);
      const nextFamilies = prev.families
        .map((f) => ({
          ...f,
          partner1Id: f.partner1Id === personId ? undefined : f.partner1Id,
          partner2Id: f.partner2Id === personId ? undefined : f.partner2Id,
          childIds: f.childIds.filter((c) => c !== personId),
        }))
        .filter((f) => f.partner1Id || f.partner2Id || f.childIds.length > 0);
      const nextEvents = prev.events
        .map((e) => ({ ...e, personIds: e.personIds.filter((id) => id !== personId) }))
        .filter((e) => e.personIds.length > 0 || e.familyId);
      const fallbackId = nextPeople[0]!.id;
      const nextHome = prev.homePersonId === personId ? fallbackId : prev.homePersonId;
      if (selectedPersonId === personId) setSelectedPersonId(fallbackId);
      if (focusPersonId === personId) setFocusPersonId(nextHome);
      return {
        ...prev,
        homePersonId: nextHome,
        people: nextPeople,
        families: nextFamilies,
        events: nextEvents,
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleAddFamily = (family: Omit<Family, 'id'>) => {
    setArchive((prev) => {
      const id = allocateNextGrampsId('F', prev.families.map((f) => f.id));
      return {
        ...prev,
        families: [...prev.families, { ...family, id }],
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleAddEvent = (event: Omit<GenealogyEvent, 'id'>) => {
    setArchive((prev) => {
      const id = allocateNextGrampsId('E', prev.events.map((e) => e.id));
      return {
        ...prev,
        events: [...prev.events, { ...event, id }],
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleAddPlace = (place: Omit<Place, 'id'>) => {
    setArchive((prev) => {
      const id = allocateNextGrampsId('P', prev.places.map((p) => p.id));
      return {
        ...prev,
        places: [...prev.places, { ...place, id }],
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleAddSource = (source: Omit<Source, 'id'>) => {
    setArchive((prev) => {
      const id = allocateNextGrampsId('S', prev.sources.map((s) => s.id));
      return {
        ...prev,
        sources: [...prev.sources, { ...source, id }],
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleAddNote = (note: Omit<StoryNote, 'id'>) => {
    setArchive((prev) => {
      const id = allocateNextGrampsId('N', prev.notes.map((n) => n.id));
      const newNote: StoryNote = { ...note, id };
      const linkedSet = new Set(note.personIds);
      const nextPeople = prev.people.map((p) =>
        linkedSet.has(p.id) ? { ...p, noteIds: [...p.noteIds, id] } : p,
      );
      return {
        ...prev,
        people: nextPeople,
        notes: [newNote, ...prev.notes],
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleSaveBiographyNote = (personId: string, bio: GeneratedBiography) => {
    const timelineLines = bio.eraTimeline.map(
      (item) => `• ${item.year}: ${item.event}${item.historicalContext ? ` (${item.historicalContext})` : ''}`,
    );
    const fullBody = [
      bio.narrative,
      timelineLines.length > 0 ? `\nEra Timeline:\n${timelineLines.join('\n')}` : '',
      bio.researchLeads.length > 0
        ? `\nSuggested Archival Leads:\n${bio.researchLeads.map((l) => `- ${l}`).join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    handleAddNote({
      title: bio.title,
      category: 'AI Historian',
      personIds: [personId],
      era: bio.eraLabel,
      teller: 'AI Family Historian (draft for verification)',
      recordedDate: new Date().toISOString().slice(0, 10),
      body: fullBody,
      aiGenerated: true,
    });
  };

  const handleApplyExtractedDraft = (draft: ExtractedGenealogyDraft, rawStory: string) => {
    const applied = applyExtractedGenealogy(archive, draft, rawStory);
    setArchive(applied.archive);
    if (applied.addedPersonIds[0]) {
      setSelectedPersonId(applied.addedPersonIds[0]);
      setFocusPersonId(applied.addedPersonIds[0]);
    }
  };

  const handleImportGedcom = (parsed: ParsedGedcomResult, mode: 'merge' | 'replace') => {
    if (mode === 'replace') {
      setArchive(parsed.archive);
      const firstId = parsed.archive.homePersonId || parsed.archive.people[0]?.id || '';
      setFocusPersonId(firstId);
      setSelectedPersonId(firstId || null);
    } else {
      const merged = mergeArchives(archive, parsed.archive);
      setArchive(merged);
    }
  };

  const handleResetSeed = () => {
    const fresh = createSeedArchive();
    setArchive(fresh);
    setFocusPersonId(fresh.homePersonId);
    setSelectedPersonId(fresh.homePersonId);
  };

  const cycleTheme = () => {
    setThemePref((prev) => (prev === 'auto' ? 'dark' : prev === 'dark' ? 'light' : 'auto'));
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Clean Gramps Web Header — ZERO permanent Nimi badges, pills, or login cards */}
      <header
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
        style={{
          backgroundColor: 'var(--gramps-surface)',
          borderColor: 'var(--gramps-border)',
        }}
      >
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setActiveTab('tree')}
            className="flex items-center gap-2.5 text-left"
          >
            <GrampsLogo />
            <div>
              <div className="flex items-center gap-2">
                <span className="gramps-serif text-base font-bold tracking-tight">
                  Gramps Web
                </span>
                <span
                  data-testid="gramps-people-count"
                  className="rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums"
                  style={{
                    backgroundColor: 'var(--gramps-primary-soft)',
                    color: 'var(--gramps-primary)',
                  }}
                >
                  {stats.peopleCount} people
                </span>
              </div>
              <div className="text-[11px]" style={{ color: 'var(--gramps-ink-muted)' }}>
                {archive.archiveTitle}
                {stats.earliestYear && stats.latestYear
                  ? ` · ${stats.earliestYear}–${stats.latestYear}`
                  : ''}
              </div>
            </div>
          </button>
        </div>

        {/* Navigation tabs */}
        <nav aria-label="Genealogy views" className="flex flex-wrap items-center gap-1">
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={tab.testId}
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(tab.id)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--gramps-primary-soft)',
                        color: 'var(--gramps-primary)',
                        fontWeight: 600,
                      }
                    : { color: 'var(--gramps-ink-muted)' }
                }
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Action controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="gramps-gedcom-btn"
            onClick={() => setGedcomOpen(true)}
            className="gramps-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium"
            title="Import or export GEDCOM 5.5.1 and JSON backups"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">GEDCOM</span>
          </button>

          <button
            type="button"
            data-testid="gramps-add-person-btn"
            onClick={() =>
              setPersonModalState({ open: true, editing: null, quickLink: null })
            }
            className="gramps-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Person</span>
          </button>

          <button
            type="button"
            data-testid="gramps-open-ai-btn"
            onClick={() =>
              openAiForPerson(selectedPerson?.id ?? archive.homePersonId, aiTab)
            }
            className="gramps-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>AI Historian</span>
          </button>

          <button
            type="button"
            onClick={cycleTheme}
            aria-label={`Switch theme (current: ${themePref})`}
            title={`Theme: ${themePref} (click to switch)`}
            className="gramps-btn-secondary rounded-lg p-1.5"
          >
            {themePref === 'dark' ? (
              <Moon className="h-3.5 w-3.5" />
            ) : (
              <Sun className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </header>

      {/* Main workspace split: Active view + Contextual Person Dossier Inspector */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        <div className="min-w-0 flex-1 overflow-hidden">
          {activeTab === 'tree' && (
            <FamilyTreeCanvas
              archive={archive}
              focusPersonId={focusPersonId}
              selectedPersonId={selectedPerson?.id ?? null}
              chartMode={chartMode}
              onChartModeChange={setChartMode}
              onSelectPerson={(id) => setSelectedPersonId(id)}
              onFocusPerson={(id) => {
                setFocusPersonId(id);
                setSelectedPersonId(id);
              }}
            />
          )}

          {activeTab === 'people' && (
            <PeopleView
              archive={archive}
              selectedPersonId={selectedPerson?.id ?? null}
              onSelectPerson={(id) => setSelectedPersonId(id)}
              onFocusInTree={(id) => {
                setFocusPersonId(id);
                setSelectedPersonId(id);
                setActiveTab('tree');
              }}
              onAddPerson={() =>
                setPersonModalState({ open: true, editing: null, quickLink: null })
              }
              onOpenAiHistorian={(id) => openAiForPerson(id, 'biography')}
            />
          )}

          {activeTab === 'families' && (
            <FamiliesView
              archive={archive}
              onSelectPerson={(id) => setSelectedPersonId(id)}
              onAddFamily={handleAddFamily}
            />
          )}

          {activeTab === 'events' && (
            <EventsTimelineView
              archive={archive}
              onSelectPerson={(id) => setSelectedPersonId(id)}
              onAddEvent={handleAddEvent}
            />
          )}

          {activeTab === 'places' && (
            <PlacesView archive={archive} onAddPlace={handleAddPlace} />
          )}

          {activeTab === 'sources' && (
            <SourcesView archive={archive} onAddSource={handleAddSource} />
          )}

          {activeTab === 'stories' && (
            <StoriesView
              archive={archive}
              onSelectPerson={(id) => setSelectedPersonId(id)}
              onAddNote={handleAddNote}
              onOpenAiExtract={() =>
                openAiForPerson(selectedPerson?.id ?? archive.homePersonId, 'extract')
              }
            />
          )}
        </div>

        {/* Right Dossier Inspector (always accessible on desktop viewports) */}
        <div className="hidden w-[340px] shrink-0 lg:block xl:w-[372px]">
          <PersonInspector
            archive={archive}
            person={selectedPerson}
            onSelectPerson={(id) => setSelectedPersonId(id)}
            onFocusInTree={(id) => {
              setFocusPersonId(id);
              setSelectedPersonId(id);
              setActiveTab('tree');
            }}
            onSetHomePerson={(id) =>
              setArchive((prev) => ({
                ...prev,
                homePersonId: id,
                updatedAt: new Date().toISOString(),
              }))
            }
            onEditPerson={(person) =>
              setPersonModalState({ open: true, editing: person, quickLink: null })
            }
            onDeletePerson={handleDeletePerson}
            onQuickAddRelative={(anchorPerson, relation) =>
              setPersonModalState({
                open: true,
                editing: null,
                quickLink: { anchorPerson, relation },
              })
            }
            onOpenAiHistorian={(id) => openAiForPerson(id, 'biography')}
          />
        </div>
      </main>

      {/* On-demand AI Family Historian Drawer */}
      <AiHistorianDrawer
        open={aiOpen}
        archive={archive}
        activeTab={aiTab}
        targetPersonId={aiTargetPersonId}
        storyDraft={aiStoryDraft}
        generatedBio={aiGeneratedBio}
        extractedDraft={aiExtractedDraft}
        onTabChange={setAiTab}
        onTargetPersonChange={setAiTargetPersonId}
        onStoryDraftChange={setAiStoryDraft}
        onGeneratedBioChange={setAiGeneratedBio}
        onExtractedDraftChange={setAiExtractedDraft}
        onSaveBiographyNote={handleSaveBiographyNote}
        onApplyExtractedDraft={handleApplyExtractedDraft}
        onClose={() => setAiOpen(false)}
      />

      {/* GEDCOM 5.5.1 & Archive Modal */}
      <GedcomModal
        open={gedcomOpen}
        archive={archive}
        onImportGedcom={handleImportGedcom}
        onRestoreJson={(restored) => {
          setArchive(restored);
          setFocusPersonId(restored.homePersonId || restored.people[0]?.id || '');
          setSelectedPersonId(restored.homePersonId || restored.people[0]?.id || null);
        }}
        onResetSeed={handleResetSeed}
        onClose={() => setGedcomOpen(false)}
      />

      {/* Add / Edit Person Modal */}
      {personModalState.open && (
        <PersonFormModal
          archive={archive}
          editingPerson={personModalState.editing}
          quickLink={personModalState.quickLink}
          onClose={() =>
            setPersonModalState({ open: false, editing: null, quickLink: null })
          }
          onSave={handleSavePerson}
        />
      )}
    </div>
  );
};
export default App;
