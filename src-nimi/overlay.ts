import {
  DEFAULT_GRAMPS_PROXY_BASE,
  extractFocusPersonIdFromPath,
  fetchLiveGenealogyContext,
  runHistorianCopilotStream,
  type HistorianMode,
  type LiveGenealogyContext,
} from './historian-copilot.js';
import { initNimiShellForGramps } from './shell-bootstrap.js';

interface GrampsPublicConnection {
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly serverName: string;
  readonly grampsVersion: string | null;
  readonly webApiVersion: string | null;
  readonly databaseType: string | null;
  readonly locale: string | null;
  readonly requiresAuth: boolean;
  readonly authenticated: boolean;
  readonly connectedAt: string;
  readonly proxyBaseUrl: string;
}

interface GrampsVerifiedConnection {
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly serverName: string;
  readonly grampsVersion: string | null;
  readonly webApiVersion: string | null;
  readonly databaseType: string | null;
  readonly locale: string | null;
  readonly requiresAuth: boolean;
  readonly metadataStatus: number;
}

interface GrampsNimiHostApi {
  readonly getConnection: () => Promise<GrampsPublicConnection | null>;
  readonly testConnection: (serverUrl: string) => Promise<GrampsVerifiedConnection>;
  readonly connect: (serverUrl: string) => Promise<GrampsPublicConnection>;
  readonly disconnect: () => Promise<{ readonly ok: boolean }>;
  readonly syncAuthSession: (tokens: {
    readonly accessToken?: string | null;
    readonly refreshToken?: string | null;
  }) => Promise<{ readonly ok: boolean }>;
  readonly clearAuthSession: () => Promise<{ readonly ok: boolean }>;
}

declare global {
  interface Window {
    grampsNimiHost?: GrampsNimiHostApi;
    grampsjsConfig?: Record<string, unknown>;
  }
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function readRendererAccessToken(): string | null {
  try {
    const raw = window.localStorage.getItem('access_token');
    return raw && raw.trim() && raw.trim() !== '1' ? raw.trim() : null;
  } catch {
    return null;
  }
}

function readRendererRefreshToken(): string | null {
  try {
    const raw = window.localStorage.getItem('refresh_token');
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function clearUpstreamAuthStorage(): void {
  try {
    window.localStorage.removeItem('access_token');
    window.localStorage.removeItem('access_token_expires');
    window.localStorage.removeItem('refresh_token');
    window.localStorage.removeItem('id_token');
  } catch {
    // Ignore storage access errors.
  }
}

function syncRendererTokensToMainProcess(): void {
  const host = window.grampsNimiHost;
  if (!host) return;
  const accessToken = readRendererAccessToken();
  const refreshToken = readRendererRefreshToken();
  if (accessToken || refreshToken) {
    void host.syncAuthSession({ accessToken, refreshToken }).catch(() => undefined);
  }
}

function mountGrampsCompanionOverlay(): void {
  if (document.getElementById('gramps-nimi-overlay-root')) {
    return;
  }

  const host = window.grampsNimiHost;
  const root = createEl('div');
  root.id = 'gramps-nimi-overlay-root';

  // On-demand floating trigger — leaves upstream Gramps Web's Material header/nav completely untouched.
  const fab = createEl('button', 'gramps-nimi-fab', 'Genealogy Historian');
  fab.type = 'button';
  fab.setAttribute('aria-label', 'Open Genealogy Historian Copilot');
  fab.title = 'Genealogy Historian Copilot (Alt+G)';

  // --- Server Setup / Switch Modal (zero fake demo tree) ---
  const setupBackdrop = createEl('div', 'gramps-nimi-modal-backdrop');
  setupBackdrop.hidden = true;
  setupBackdrop.setAttribute('role', 'dialog');
  setupBackdrop.setAttribute('aria-modal', 'true');
  setupBackdrop.setAttribute('aria-labelledby', 'gramps-nimi-setup-title');

  const setupCard = createEl('div', 'gramps-nimi-modal-card');
  const setupHeader = createEl('div', 'gramps-nimi-header');
  const setupTitleWrap = createEl('div');
  const setupTitle = createEl('h2', 'gramps-nimi-title', 'Connect Gramps Web Server');
  setupTitle.id = 'gramps-nimi-setup-title';
  const setupSubtitle = createEl(
    'p',
    'gramps-nimi-subtitle',
    'Connect directly to your own self-hosted Gramps Web API server (http:// LAN/loopback or https:// remote). No Python backend or demo tree is bundled.',
  );
  setupTitleWrap.append(setupTitle, setupSubtitle);
  const setupCloseBtn = createEl('button', 'gramps-nimi-close', '×');
  setupCloseBtn.type = 'button';
  setupCloseBtn.setAttribute('aria-label', 'Close Server Setup');
  setupHeader.append(setupTitleWrap, setupCloseBtn);

  const setupBody = createEl('div', 'gramps-nimi-body');
  const urlLabel = createEl('label', 'gramps-nimi-label', 'Gramps Web API Server URL');
  urlLabel.htmlFor = 'gramps-nimi-server-url-input';
  const urlInput = createEl('input', 'gramps-nimi-text-input');
  urlInput.id = 'gramps-nimi-server-url-input';
  urlInput.type = 'url';
  urlInput.setAttribute('autocomplete', 'url');
  urlInput.placeholder = 'http://127.0.0.1:5555 or https://tree.example.com';

  const setupActions = createEl('div', 'gramps-nimi-actions');
  const testBtn = createEl('button', 'gramps-nimi-btn gramps-nimi-btn-secondary', 'Test /api/metadata/');
  testBtn.type = 'button';
  const connectBtn = createEl('button', 'gramps-nimi-btn gramps-nimi-btn-primary', 'Connect Server');
  connectBtn.type = 'button';
  setupActions.append(testBtn, connectBtn);

  const setupStatus = createEl('div', 'gramps-nimi-notice');
  setupStatus.hidden = true;

  const setupHelp = createEl(
    'p',
    'gramps-nimi-hint',
    'Requests are proxied strictly to your configured origin through /_gramps_proxy. After connecting, sign in with your Gramps Web account directly inside the Gramps Web interface.',
  );

  setupBody.append(urlLabel, urlInput, setupActions, setupStatus, setupHelp);
  setupCard.append(setupHeader, setupBody);
  setupBackdrop.append(setupCard);

  // --- On-Demand Genealogy Historian Copilot Drawer (Alt+G) ---
  const drawerBackdrop = createEl('div', 'gramps-nimi-backdrop');
  drawerBackdrop.hidden = true;
  drawerBackdrop.setAttribute('role', 'dialog');
  drawerBackdrop.setAttribute('aria-modal', 'true');
  drawerBackdrop.setAttribute('aria-labelledby', 'gramps-nimi-dialog-title');

  const panel = createEl('div', 'gramps-nimi-panel');
  const header = createEl('div', 'gramps-nimi-header');
  const titleWrap = createEl('div');
  const title = createEl('h2', 'gramps-nimi-title', 'Genealogy Historian Copilot');
  title.id = 'gramps-nimi-dialog-title';
  const subtitle = createEl(
    'p',
    'gramps-nimi-subtitle',
    'Grounded biographical narratives, historical era context, and research-gap checklists from your live Gramps Web API (read-only).',
  );
  titleWrap.append(title, subtitle);

  const closeBtn = createEl('button', 'gramps-nimi-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close Genealogy Historian Copilot');
  header.append(titleWrap, closeBtn);

  const serverBar = createEl('div', 'gramps-nimi-server-bar');
  const serverBadge = createEl('span', 'gramps-nimi-server-name', 'No Gramps Web server configured');
  const serverActions = createEl('div', 'gramps-nimi-server-actions');
  const switchServerBtn = createEl('button', 'gramps-nimi-btn gramps-nimi-btn-small', 'Switch Server');
  switchServerBtn.type = 'button';
  const disconnectBtn = createEl('button', 'gramps-nimi-btn gramps-nimi-btn-small', 'Disconnect');
  disconnectBtn.type = 'button';
  disconnectBtn.hidden = true;
  serverActions.append(switchServerBtn, disconnectBtn);
  serverBar.append(serverBadge, serverActions);

  const summaryBox = createEl('div', 'gramps-nimi-summary', 'Connect a Gramps Web server to load live archive context.');

  const tabsRow = createEl('div', 'gramps-nimi-tabs');
  tabsRow.setAttribute('role', 'tablist');
  const tabDefs: ReadonlyArray<{ readonly id: HistorianMode; readonly label: string }> = [
    { id: 'biography', label: 'Biographical Narrative' },
    { id: 'timeline', label: 'Historical Timeline' },
    { id: 'research-gaps', label: 'Research Gaps' },
  ];
  const tabButtons = new Map<HistorianMode, HTMLButtonElement>();
  for (const def of tabDefs) {
    const btn = createEl('button', 'gramps-nimi-tab', def.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', def.id === 'biography' ? 'true' : 'false');
    tabsRow.append(btn);
    tabButtons.set(def.id, btn);
  }

  const body = createEl('div', 'gramps-nimi-body');

  const searchRow = createEl('div', 'gramps-nimi-search-row');
  const searchInput = createEl('input', 'gramps-nimi-text-input');
  searchInput.type = 'search';
  searchInput.placeholder = 'Optional live /api/search/ filter (surname, place, event)...';
  searchInput.setAttribute('aria-label', 'Optional Gramps Web search filter');
  const refreshContextBtn = createEl('button', 'gramps-nimi-btn gramps-nimi-btn-secondary', 'Refresh Archive');
  refreshContextBtn.type = 'button';
  searchRow.append(searchInput, refreshContextBtn);

  const presetsRow = createEl('div', 'gramps-nimi-presets');

  const promptInput = createEl('textarea', 'gramps-nimi-input');
  promptInput.rows = 3;
  promptInput.setAttribute('aria-label', 'Genealogy Historian prompt');

  const actionsRow = createEl('div', 'gramps-nimi-actions');
  const runBtn = createEl('button', 'gramps-nimi-btn gramps-nimi-btn-primary', 'Draft Narrative');
  runBtn.type = 'button';
  const cancelBtn = createEl('button', 'gramps-nimi-btn gramps-nimi-btn-secondary', 'Stop');
  cancelBtn.type = 'button';
  cancelBtn.hidden = true;
  const copyBtn = createEl('button', 'gramps-nimi-btn gramps-nimi-btn-secondary', 'Copy Draft');
  copyBtn.type = 'button';
  copyBtn.hidden = true;
  actionsRow.append(runBtn, cancelBtn, copyBtn);

  const noticeBox = createEl('div', 'gramps-nimi-notice');
  noticeBox.hidden = true;

  const outputBox = createEl('pre', 'gramps-nimi-output');
  outputBox.hidden = true;

  body.append(
    serverBar,
    summaryBox,
    tabsRow,
    searchRow,
    presetsRow,
    promptInput,
    actionsRow,
    noticeBox,
    outputBox,
  );
  panel.append(header, body);
  drawerBackdrop.append(panel);
  root.append(fab, setupBackdrop, drawerBackdrop);
  document.body.append(root);

  let mode: HistorianMode = 'biography';
  let currentConnection: GrampsPublicConnection | null = null;
  let latestContext: LiveGenealogyContext | null = null;
  let activeAbort: AbortController | null = null;

  const setSetupStatus = (message: string | null, kind: 'info' | 'ok' | 'error' = 'info') => {
    if (!message) {
      setupStatus.hidden = true;
      setupStatus.textContent = '';
      setupStatus.className = 'gramps-nimi-notice';
      return;
    }
    setupStatus.hidden = false;
    setupStatus.textContent = message;
    setupStatus.className =
      kind === 'error'
        ? 'gramps-nimi-notice gramps-nimi-notice-error'
        : kind === 'ok'
          ? 'gramps-nimi-notice gramps-nimi-notice-ok'
          : 'gramps-nimi-notice';
  };

  const setNotice = (message: string | null, isError = false) => {
    if (!message) {
      noticeBox.hidden = true;
      noticeBox.textContent = '';
      noticeBox.className = 'gramps-nimi-notice';
      return;
    }
    noticeBox.hidden = false;
    noticeBox.textContent = message;
    noticeBox.className = isError
      ? 'gramps-nimi-notice gramps-nimi-notice-error'
      : 'gramps-nimi-notice';
  };

  const updateConnectionChrome = (conn: GrampsPublicConnection | null) => {
    currentConnection = conn;
    if (!conn) {
      fab.textContent = 'Connect Gramps Server';
      fab.title = 'Connect your self-hosted Gramps Web API server';
      serverBadge.textContent = 'Not connected to a Gramps Web server';
      switchServerBtn.textContent = 'Connect Server';
      disconnectBtn.hidden = true;
    } else {
      fab.textContent = 'Genealogy Historian';
      fab.title = 'Genealogy Historian Copilot (Alt+G)';
      const versionTag = conn.webApiVersion ? ` · API ${conn.webApiVersion}` : '';
      serverBadge.textContent = `${conn.serverName} (${conn.serverOrigin}${versionTag})`;
      switchServerBtn.textContent = 'Switch Server';
      disconnectBtn.hidden = false;
    }
  };

  const openSetupModal = () => {
    drawerBackdrop.hidden = true;
    setupBackdrop.hidden = false;
    setSetupStatus(null);
    if (currentConnection?.serverUrl && !urlInput.value.trim()) {
      urlInput.value = currentConnection.serverUrl;
    }
    urlInput.focus();
  };

  const closeSetupModal = () => {
    setupBackdrop.hidden = true;
  };

  const renderPresets = () => {
    presetsRow.replaceChildren();
    const presets =
      mode === 'biography'
        ? [
            {
              label: 'Selected person bio',
              prompt: 'Draft a concise biographical narrative for the focused person citing only recorded Gramps IDs and dates.',
            },
            {
              label: 'Family lineage overview',
              prompt: 'Summarize the recorded family branches, vital dates, and places in this archive without adding unrecorded relatives.',
            },
          ]
        : mode === 'timeline'
          ? [
              {
                label: 'Chronological era timeline',
                prompt: 'Build a chronological timeline of the recorded archive events alongside brief historical era context for those regions and decades.',
              },
              {
                label: 'Migration & places context',
                prompt: 'Highlight the recorded geographic places and historical context surrounding life events in this tree.',
              },
            ]
          : [
              {
                label: 'Missing vital records',
                prompt: 'List people missing birth or death dates/places and prioritize which archival records to verify first.',
              },
              {
                label: 'Next research checklist',
                prompt: 'Identify concrete research gaps across loaded families and events, and suggest primary-source checks.',
              },
            ];

    for (const item of presets) {
      const chip = createEl('button', 'gramps-nimi-chip', item.label);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        promptInput.value = item.prompt;
        promptInput.focus();
      });
      presetsRow.append(chip);
    }
  };

  const applyMode = (nextMode: HistorianMode) => {
    mode = nextMode;
    for (const [id, btn] of tabButtons.entries()) {
      const active = id === mode;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.classList.toggle('gramps-nimi-tab-active', active);
    }
    runBtn.textContent =
      mode === 'biography'
        ? 'Draft Narrative'
        : mode === 'timeline'
          ? 'Build Era Timeline'
          : 'Audit Research Gaps';
    promptInput.placeholder =
      mode === 'biography'
        ? 'Ask for a grounded biographical narrative from your connected Gramps Web archive...'
        : mode === 'timeline'
          ? 'Ask for historical era context around recorded dates and places...'
          : 'Ask for a research-gap checklist identifying missing dates, places, or sources...';
    renderPresets();
  };

  for (const [id, btn] of tabButtons.entries()) {
    btn.addEventListener('click', () => applyMode(id));
  }

  const loadArchiveContext = async (): Promise<LiveGenealogyContext | null> => {
    if (!currentConnection) {
      summaryBox.textContent = 'No Gramps Web server configured. Click "Connect Server" to enter your server URL.';
      latestContext = null;
      return null;
    }

    summaryBox.textContent = 'Reading live records from your connected Gramps Web API...';
    try {
      const focusGrampsId = extractFocusPersonIdFromPath(window.location.pathname);
      const ctx = await fetchLiveGenealogyContext({
        proxyBaseUrl: currentConnection.proxyBaseUrl || DEFAULT_GRAMPS_PROXY_BASE,
        accessToken: readRendererAccessToken(),
        searchQuery: searchInput.value,
        focusGrampsId,
        fallbackServerName: currentConnection.serverName,
      });
      latestContext = ctx;
      if (!ctx.authenticated) {
        summaryBox.textContent =
          'Connected to Gramps Web server, but you are not signed in yet. Sign in through the Gramps Web login screen to load live people and events.';
        return ctx;
      }
      const focusTag = ctx.focusPerson
        ? ` · Focus: ${ctx.focusPerson.fullName} (${ctx.focusPerson.grampsId})`
        : '';
      const searchTag = ctx.searchQuery ? ` · Search hits: ${ctx.searchHits.length}` : '';
      summaryBox.textContent =
        `${ctx.serverName} · Loaded ${ctx.people.length} people, ${ctx.events.length} events, ${ctx.families.length} families${focusTag}${searchTag}`;
      return ctx;
    } catch (error) {
      latestContext = null;
      summaryBox.textContent =
        error instanceof Error ? error.message : 'Unable to reach connected Gramps Web API.';
      return null;
    }
  };

  testBtn.addEventListener('click', async () => {
    if (!host) {
      setSetupStatus('Desktop host bridge is unavailable.', 'error');
      return;
    }
    const rawUrl = urlInput.value.trim();
    if (!rawUrl) {
      setSetupStatus('Enter your Gramps Web API server URL first.', 'error');
      return;
    }
    testBtn.disabled = true;
    connectBtn.disabled = true;
    setSetupStatus('Testing GET /api/metadata/ ...', 'info');
    try {
      const verified = await host.testConnection(rawUrl);
      const details = [
        verified.serverName,
        verified.grampsVersion ? `Gramps ${verified.grampsVersion}` : null,
        verified.webApiVersion ? `Web API ${verified.webApiVersion}` : null,
        verified.requiresAuth ? 'Authentication required (sign in after connecting)' : 'Metadata reachable',
      ]
        .filter(Boolean)
        .join(' · ');
      setSetupStatus(`Verified live Gramps Web API (${verified.metadataStatus}): ${details}`, 'ok');
    } catch (error) {
      setSetupStatus(
        error instanceof Error ? error.message : 'Failed to verify Gramps Web server.',
        'error',
      );
    } finally {
      testBtn.disabled = false;
      connectBtn.disabled = false;
    }
  });

  connectBtn.addEventListener('click', async () => {
    if (!host) {
      setSetupStatus('Desktop host bridge is unavailable.', 'error');
      return;
    }
    const rawUrl = urlInput.value.trim();
    if (!rawUrl) {
      setSetupStatus('Enter your Gramps Web API server URL first.', 'error');
      return;
    }
    testBtn.disabled = true;
    connectBtn.disabled = true;
    setSetupStatus('Verifying server and updating proxy allowlist...', 'info');
    try {
      const previousOrigin = currentConnection?.serverOrigin;
      const connected = await host.connect(rawUrl);
      if (previousOrigin && previousOrigin !== connected.serverOrigin) {
        clearUpstreamAuthStorage();
      }
      updateConnectionChrome(connected);
      closeSetupModal();
      window.location.assign('/');
    } catch (error) {
      setSetupStatus(
        error instanceof Error ? error.message : 'Unable to connect to Gramps Web server.',
        'error',
      );
    } finally {
      testBtn.disabled = false;
      connectBtn.disabled = false;
    }
  });

  switchServerBtn.addEventListener('click', openSetupModal);

  disconnectBtn.addEventListener('click', async () => {
    if (!host) return;
    disconnectBtn.disabled = true;
    try {
      await host.disconnect();
      clearUpstreamAuthStorage();
      latestContext = null;
      updateConnectionChrome(null);
      drawerBackdrop.hidden = true;
      window.location.assign('/');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Failed to disconnect server.', true);
    } finally {
      disconnectBtn.disabled = false;
    }
  });

  refreshContextBtn.addEventListener('click', () => {
    void loadArchiveContext();
  });

  copyBtn.addEventListener('click', () => {
    const text = outputBox.textContent?.trim();
    if (!text) return;
    void navigator.clipboard?.writeText(text).then(
      () => setNotice('Copied draft to clipboard (read-only; Gramps Web tree was not modified).'),
      () => setNotice('Could not access clipboard.', true),
    );
  });

  runBtn.addEventListener('click', async () => {
    if (activeAbort) return;
    setNotice(null);

    if (!currentConnection) {
      openSetupModal();
      return;
    }

    const ctx = await loadArchiveContext();
    if (!ctx) {
      setNotice('Unable to read live records from your connected Gramps Web server.', true);
      return;
    }
    if (!ctx.authenticated) {
      setNotice('Sign in to your Gramps Web account first so the Historian Copilot can read live tree records.', true);
      return;
    }

    const controller = new AbortController();
    activeAbort = controller;
    runBtn.disabled = true;
    cancelBtn.hidden = false;
    copyBtn.hidden = true;
    outputBox.hidden = false;
    outputBox.textContent = 'Running Genealogy Historian Copilot via Nimi Runtime...';

    try {
      const result = await runHistorianCopilotStream({
        mode,
        prompt: promptInput.value,
        context: ctx,
        signal: controller.signal,
        onDelta: (text) => {
          outputBox.textContent = text;
        },
      });

      if (result.status === 'completed') {
        outputBox.textContent = result.text;
        copyBtn.hidden = !result.text.trim();
      } else if (result.status === 'connection-required') {
        outputBox.hidden = true;
        setNotice(
          'Configure the Genealogy Historian (historian) model in Nimi Center to generate drafts. Your Gramps Web session remains untouched.',
        );
      } else if (result.status === 'canceled') {
        setNotice('Generation canceled.');
      } else {
        setNotice(result.message, true);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'AI request failed.', true);
    } finally {
      activeAbort = null;
      runBtn.disabled = false;
      cancelBtn.hidden = true;
    }
  });

  cancelBtn.addEventListener('click', () => {
    activeAbort?.abort();
  });

  const openDrawer = () => {
    if (!currentConnection) {
      openSetupModal();
      return;
    }
    setupBackdrop.hidden = true;
    drawerBackdrop.hidden = false;
    setNotice(null);
    applyMode(mode);
    void loadArchiveContext();
    promptInput.focus();
  };

  const closeDrawer = () => {
    activeAbort?.abort();
    activeAbort = null;
    drawerBackdrop.hidden = true;
  };

  fab.addEventListener('click', openDrawer);
  closeBtn.addEventListener('click', closeDrawer);
  setupCloseBtn.addEventListener('click', closeSetupModal);
  drawerBackdrop.addEventListener('click', (event) => {
    if (event.target === drawerBackdrop) {
      closeDrawer();
    }
  });
  setupBackdrop.addEventListener('click', (event) => {
    if (event.target === setupBackdrop && currentConnection) {
      closeSetupModal();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.altKey && (event.key === 'g' || event.key === 'G')) {
      event.preventDefault();
      if (!drawerBackdrop.hidden) {
        closeDrawer();
      } else {
        openDrawer();
      }
    } else if (event.key === 'Escape') {
      if (!drawerBackdrop.hidden) {
        closeDrawer();
      } else if (!setupBackdrop.hidden && currentConnection) {
        closeSetupModal();
      }
    }
  });

  // Passively keep main-process integration auth tokens aligned with upstream Gramps Web login/logout.
  window.addEventListener('user:loggedout', () => {
    void host?.clearAuthSession().catch(() => undefined);
  });
  window.addEventListener('token:refreshed', () => {
    syncRendererTokensToMainProcess();
  });

  applyMode('biography');

  void (async () => {
    if (!host) {
      return;
    }
    try {
      const conn = await host.getConnection();
      updateConnectionChrome(conn);
      if (!conn) {
        openSetupModal();
      } else {
        syncRendererTokensToMainProcess();
      }
    } catch {
      updateConnectionChrome(null);
      openSetupModal();
    }
  })();
}

function boot(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || window.self !== window.top) {
    return;
  }
  initNimiShellForGramps();
  mountGrampsCompanionOverlay();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
