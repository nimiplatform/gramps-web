import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { ARCHIVE_STORAGE_KEY } from '../../genealogy/storage';
import {
  getActiveNimiOperationCount,
  registerActiveNimiOperation,
  setRequireRuntimeOverride,
  startPassiveNimiLifecycleObserver,
} from '../runtime';

describe('Gramps Web transient disconnect retention & non-intrusive Nimi shell contract', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    setRequireRuntimeOverride(null);
    document.querySelectorAll('nimi-shell').forEach((el) => el.remove());
  });

  it('cancels active Nimi operations on transient disconnect while invoking onTransientDisconnect only', () => {
    const shell = document.createElement('nimi-shell');
    document.body.appendChild(shell);

    const onTransient = vi.fn();
    const onRevoked = vi.fn();
    const cancelOp = vi.fn();

    const stop = startPassiveNimiLifecycleObserver({
      onTransientDisconnect: onTransient,
      onRevokedOrDisconnected: onRevoked,
    });
    const unregister = registerActiveNimiOperation(cancelOp);
    expect(getActiveNimiOperationCount()).toBe(1);

    // 1. Transient disconnect with retained: true
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: null, retained: true, reason: 'transient-disconnect' },
      }),
    );
    expect(cancelOp).toHaveBeenCalledTimes(1);
    expect(onTransient).toHaveBeenCalledTimes(1);
    expect(onRevoked).not.toHaveBeenCalled();

    // 2. Transient disconnect with scope: null and retained omitted (retained !== false)
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: null },
      }),
    );
    expect(onTransient).toHaveBeenCalledTimes(2);
    expect(onRevoked).not.toHaveBeenCalled();

    unregister();
    stop();
  });

  it('renders zero <nimi-model-pill> in main chrome and preserves local tree + story drafts across transient disconnects', () => {
    const shell = document.createElement('nimi-shell');
    document.body.appendChild(shell);

    const { container } = render(<App />);

    // Initial seeded state loads immediately with zero login wall & zero model pill in main chrome
    expect(screen.getByTestId('gramps-people-count')).toHaveTextContent('12 people');
    expect(container.querySelector('nimi-model-pill')).toBeNull();

    // Open on-demand AI Historian drawer -> <nimi-model-pill slot-id="historian"> mounts ONLY inside drawer
    fireEvent.click(screen.getByTestId('gramps-open-ai-btn'));
    const drawer = screen.getByTestId('gramps-ai-drawer');
    const pill = drawer.querySelector('nimi-model-pill');
    expect(pill).not.toBeNull();
    expect(pill?.getAttribute('slot-id')).toBe('historian');

    // Switch to Oral History Extractor and type a working draft
    fireEvent.click(screen.getByTestId('gramps-ai-tab-extract'));
    fireEvent.click(screen.getByTestId('gramps-ai-sample-story-btn'));
    const storyInput = screen.getByTestId('gramps-ai-story-input') as HTMLTextAreaElement;
    expect(storyInput.value).toContain('Ingrid Lindholm');

    // Simulate transient disconnect (retained: true)
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: null, retained: true, reason: 'transient-disconnect' },
      }),
    );

    // Local archive, people count, open AI drawer, and unsaved story draft MUST all survive intact!
    expect(screen.getByTestId('gramps-people-count')).toHaveTextContent('12 people');
    expect(screen.getByTestId('gramps-ai-drawer')).toBeInTheDocument();
    expect((screen.getByTestId('gramps-ai-story-input') as HTMLTextAreaElement).value).toContain(
      'Ingrid Lindholm',
    );
    expect(window.localStorage.getItem(ARCHIVE_STORAGE_KEY)).toContain('Henrik');
  });

  it('navigates across People and Tree tabs and persists newly added person locally', () => {
    render(<App />);
    fireEvent.click(screen.getByTestId('gramps-tab-people'));
    expect(screen.getByText('People Directory')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('gramps-add-person-btn'));
    fireEvent.change(screen.getByTestId('gramps-person-given-input'), {
      target: { value: 'Freja' },
    });
    fireEvent.change(screen.getByTestId('gramps-person-surname-input'), {
      target: { value: 'Lindholm' },
    });
    fireEvent.click(screen.getByTestId('gramps-person-save-btn'));

    expect(screen.getByTestId('gramps-people-count')).toHaveTextContent('13 people');
    expect(window.localStorage.getItem(ARCHIVE_STORAGE_KEY)).toContain('Freja');
  });

  it('runs AI Historian biography generation + save note and story extraction + add to tree end-to-end', async () => {
    const streamTurn = vi.fn();
    setRequireRuntimeOverride(async () => ({
      ok: true as const,
      scope: {
        signal: new AbortController().signal,
        client: {
          ai: { text: { streamTurn } },
        },
      } as never,
    }));

    // 1. Mock Biography response
    streamTurn.mockResolvedValueOnce({
      cancel: vi.fn(async () => undefined),
      async *[Symbol.asyncIterator]() {
        yield {
          type: 'delta' as const,
          text: JSON.stringify({
            title: 'Cartographer of the Lindholm–Vargas Line',
            eraLabel: '1961–Present · Seattle',
            narrative: 'Linnea Lindholm cataloged four generations across Europe and the Pacific Northwest.',
            eraTimeline: [
              { year: '1961', event: 'Born in Seattle', historicalContext: 'Pacific Northwest maritime boom' },
            ],
            researchLeads: ['Digitize Ballard Lutheran Church parish rolls'],
          }),
        };
        yield { type: 'completed' as const };
      },
    });

    render(<App />);
    fireEvent.click(screen.getByTestId('gramps-open-ai-btn'));
    fireEvent.click(screen.getByTestId('gramps-ai-bio-btn'));

    const saveBioBtn = await screen.findByTestId('gramps-ai-save-bio-btn');
    fireEvent.click(saveBioBtn);
    expect(await screen.findByTestId('gramps-ai-saved-notice')).toHaveTextContent(
      /Saved biography as Oral History note/,
    );

    // 2. Mock Story Extraction response
    streamTurn.mockResolvedValueOnce({
      cancel: vi.fn(async () => undefined),
      async *[Symbol.asyncIterator]() {
        yield {
          type: 'delta' as const,
          text: JSON.stringify({
            storyTitle: 'Astoria Branch',
            era: '1899–1986',
            places: [{ name: 'Astoria', country: 'United States' }],
            people: [
              { tempKey: 'p1', givenName: 'Ingrid', surname: 'Lindholm', gender: 'F', birthDate: '1899-03-14', living: false },
              { tempKey: 'p2', givenName: 'Oscar', surname: 'Halvorsen', gender: 'M', birthDate: '1895', living: false },
            ],
            families: [{ partner1Key: 'p1', partner2Key: 'p2', marriageDate: '1924-06-22', childKeys: [] }],
            events: [],
            summaryNote: 'Astoria family branch.',
          }),
        };
        yield { type: 'completed' as const };
      },
    });

    fireEvent.click(screen.getByTestId('gramps-ai-tab-extract'));
    fireEvent.click(screen.getByTestId('gramps-ai-sample-story-btn'));
    fireEvent.click(screen.getByTestId('gramps-ai-extract-btn'));

    const applyBtn = await screen.findByTestId('gramps-ai-apply-extract-btn');
    fireEvent.click(applyBtn);

    expect(screen.getByTestId('gramps-people-count')).toHaveTextContent('14 people');
  });

  it('surfaces errors cleanly via gramps-ai-error when model stream fails', async () => {
    setRequireRuntimeOverride(async () => ({
      ok: true as const,
      scope: {
        signal: new AbortController().signal,
        client: {
          ai: {
            text: {
              streamTurn: async () => ({
                cancel: async () => undefined,
                async *[Symbol.asyncIterator]() {
                  yield {
                    type: 'failed' as const,
                    reasonCode: 'MODEL_UNAVAILABLE',
                    actionHint: 'Check model in Nimi Center.',
                  };
                },
              }),
            },
          },
        },
      } as never,
    }));

    render(<App />);
    fireEvent.click(screen.getByTestId('gramps-open-ai-btn'));
    fireEvent.click(screen.getByTestId('gramps-ai-bio-btn'));

    const errBanner = await screen.findByTestId('gramps-ai-error');
    expect(errBanner).toHaveTextContent(/MODEL_UNAVAILABLE/);
  });
});
