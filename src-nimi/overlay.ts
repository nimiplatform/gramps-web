import {
  DEFAULT_GRAMPS_PROXY_BASE,
  extractFocusPersonIdFromPath,
  fetchLiveGenealogyContext,
  GRAMPS_CONNECTION_ID_HEADER,
  runHistorianCopilotStream,
  type HistorianMode,
  type LiveGenealogyContext,
} from './historian-copilot.js';
import { bindNimiShellLifecycle, initNimiShellForGramps } from './shell-bootstrap.js';

const RENDERER_REFRESH_TOKEN_SENTINEL = 'nimi-main-process-refresh';
const RENDERER_ID_TOKEN_SENTINEL = 'nimi-main-process-id-token';

type GrampsReconnectReason =
  | 'legacy-plaintext-purged'
  | 'encryption-unavailable'
  | 'session-only-reconnect';

interface GrampsReconnectHint {
  readonly serverUrl: string;
  readonly serverName: string;
  readonly reason: GrampsReconnectReason;
}

interface GrampsPublicConnection {
  readonly connectionId: string;
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly serverName: string;
  readonly grampsVersion: string | null;
  readonly webApiVersion: string | null;
  readonly databaseType: string | null;
  readonly locale: string | null;
  readonly requiresAuth: boolean;
  readonly authenticated: boolean;
  readonly hasRefreshSession: boolean;
  readonly hasIdSession: boolean;
  readonly sessionClaimsToken: string | null;
  readonly sessionOnly: boolean;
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
  readonly getReconnectHint: () => Promise<GrampsReconnectHint | null>;
  readonly testConnection: (serverUrl: string) => Promise<GrampsVerifiedConnection>;
  readonly connect: (serverUrl: string) => Promise<GrampsPublicConnection>;
  readonly disconnect: () => Promise<{ readonly ok: boolean }>;
  readonly clearAuthSession: (connectionId?: string) => Promise<{ readonly ok: boolean }>;
}

declare global {
  // eslint-disable-next-line no-unused-vars
  interface Window {
    grampsNimiHost?: GrampsNimiHostApi;
    grampsjsConfig?: Record<string, unknown>;
  }
}

let activeProxyConnectionId: string | null = null;
let initialConnectionResolved = false;
let initialConnectionPromise: Promise<GrampsPublicConnection | null> | null = null;
let proxyInterceptorInstalled = false;

function isSameOriginGrampsProxyUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    return (
      parsed.origin === window.location.origin
      && (parsed.pathname === DEFAULT_GRAMPS_PROXY_BASE
        || parsed.pathname.startsWith(`${DEFAULT_GRAMPS_PROXY_BASE}/`))
    );
  } catch {
    return false;
  }
}

function getInitialConnection(): Promise<GrampsPublicConnection | null> {
  if (!initialConnectionPromise) {
    const host = window.grampsNimiHost;
    if (!host) {
      initialConnectionResolved = true;
      initialConnectionPromise = Promise.resolve(null);
    } else {
      initialConnectionPromise = host
        .getConnection()
        .then((conn) => {
          activeProxyConnectionId = conn?.connectionId ?? null;
          initialConnectionResolved = true;
          return conn;
        })
        .catch(() => {
          activeProxyConnectionId = null;
          initialConnectionResolved = true;
          return null;
        });
    }
  }
  return initialConnectionPromise;
}

/**
 * Automatically attaches `X-Gramps-Connection-Id` to all same-origin `/_gramps_proxy/*`
 * `fetch()` and `XMLHttpRequest` calls made by upstream Gramps Web so main-process
 * mutating-request connection guards stay seamlessly bound without modifying upstream code.
 */
function installGrampsProxyConnectionInterceptor(): void {
  if (proxyInterceptorInstalled || typeof window === 'undefined') {
    return;
  }
  proxyInterceptorInstalled = true;

  if (typeof window.fetch === 'function') {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!isSameOriginGrampsProxyUrl(rawUrl)) {
        return nativeFetch(input, init);
      }

      if (!initialConnectionResolved) {
        await getInitialConnection();
      }
      const connId = activeProxyConnectionId;
      if (!connId) {
        return nativeFetch(input, init);
      }

      const mergedHeaders = new Headers(input instanceof Request ? input.headers : undefined);
      if (init?.headers) {
        const extra = new Headers(init.headers);
        extra.forEach((value, key) => {
          mergedHeaders.set(key, value);
        });
      }
      if (!mergedHeaders.has(GRAMPS_CONNECTION_ID_HEADER)) {
        mergedHeaders.set(GRAMPS_CONNECTION_ID_HEADER, connId);
      }

      if (input instanceof Request) {
        const nextReq = new Request(input, { ...init, headers: mergedHeaders });
        return nativeFetch(nextReq);
      }
      return nativeFetch(input, { ...init, headers: mergedHeaders });
    };
  }

  if (typeof XMLHttpRequest !== 'undefined') {
    const proxyXhrTargets = new WeakMap<XMLHttpRequest, boolean>();
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function openWithGrampsBinding(
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null,
    ): void {
      proxyXhrTargets.set(this, isSameOriginGrampsProxyUrl(String(url)));
      if (arguments.length <= 2) {
        originalOpen.call(this, method, url, true);
      } else {
        originalOpen.call(this, method, url, async ?? true, username, password);
      }
    };

    XMLHttpRequest.prototype.send = function sendWithGrampsBinding(
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ): void {
      if (proxyXhrTargets.get(this) && activeProxyConnectionId) {
        try {
          this.setRequestHeader(GRAMPS_CONNECTION_ID_HEADER, activeProxyConnectionId);
        } catch {
          // Ignore if XHR state rejects header mutation.
        }
      }
      originalSend.call(this, body);
    };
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

/**
 * Hydrates ONLY unsigned non-secret claim projections and sentinels from the main process
 * into upstream `localStorage`, and purges any stale or legacy plaintext secrets.
 */
function syncUpstreamClaimsStorageFromMain(conn: GrampsPublicConnection | null): void {
  try {
    if (!conn || !conn.authenticated || !conn.sessionClaimsToken) {
      clearUpstreamAuthStorage();
      return;
    }

    const previousAccess = window.localStorage.getItem('access_token');
    window.localStorage.setItem('access_token', conn.sessionClaimsToken);
    if (conn.hasRefreshSession) {
      window.localStorage.setItem('refresh_token', RENDERER_REFRESH_TOKEN_SENTINEL);
    } else {
      window.localStorage.removeItem('refresh_token');
    }
    if (conn.hasIdSession) {
      window.localStorage.setItem('id_token', RENDERER_ID_TOKEN_SENTINEL);
    } else {
      window.localStorage.removeItem('id_token');
    }

    if (previousAccess !== conn.sessionClaimsToken) {
      window.dispatchEvent(new CustomEvent('token:refreshed', { bubbles: true, composed: true }));
    }
  } catch {
    // Ignore storage access errors.
  }
}

function formatReconnectHintMessage(hint: GrampsReconnectHint | null): string | null {
  if (!hint) return null;
  if (hint.reason === 'legacy-plaintext-purged') {
    return `Legacy unencrypted tokens for "${hint.serverName}" were purged from local storage. Sign in again through Gramps Web.`;
  }
  if (hint.reason === 'encryption-unavailable') {
    return `OS secure storage is currently unavailable to decrypt saved tokens for "${hint.serverName}". Sign in again through Gramps Web (tokens stay session-only in memory).`;
  }
  if (hint.reason === 'session-only-reconnect') {
    return `Previous session for "${hint.serverName}" was kept in memory only. Sign in again through Gramps Web to reconnect.`;
  }
  return null;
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
    'Requests are proxied strictly to your configured origin through /_gramps_proxy. Session tokens stay inside the Electron main process (OS safeStorage encrypted, or session-only in memory when unavailable).',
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
  searchInput.placeholder = 'Optional live /api/search/ filter (surname, place, event, source)...';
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
  let currentReconnectHint: GrampsReconnectHint | null = null;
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

  const clearNimiScopedHistorianState = () => {
    activeAbort?.abort();
    activeAbort = null;
    runBtn.disabled = false;
    cancelBtn.hidden = true;
    copyBtn.hidden = true;
    outputBox.hidden = true;
    outputBox.textContent = '';
    setNotice(null);
  };

  const updateConnectionChrome = (conn: GrampsPublicConnection | null) => {
    currentConnection = conn;
    activeProxyConnectionId = conn?.connectionId ?? null;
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
      const sessionTag = conn.sessionOnly ? ' · session-only' : '';
      serverBadge.textContent = `${conn.serverName} (${conn.serverOrigin}${versionTag}${sessionTag})`;
      switchServerBtn.textContent = 'Switch Server';
      disconnectBtn.hidden = false;
    }
  };

  const openSetupModal = () => {
    drawerBackdrop.hidden = true;
    setupBackdrop.hidden = false;
    setSetupStatus(formatReconnectHintMessage(currentReconnectHint), 'info');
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
              prompt: 'Draft a concise biographical narrative for the focused person citing only recorded Gramps IDs, dates, and source citations.',
            },
            {
              label: 'Family lineage overview',
              prompt: 'Summarize the recorded family branches, kinship links, vital dates, and places in this archive without adding unrecorded relatives.',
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
                label: 'Citation & source audit',
                prompt: 'Identify concrete research gaps across loaded families, events, and source citations, and suggest primary-source checks.',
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
      return null;
    }

    summaryBox.textContent = 'Reading live records from your connected Gramps Web API...';
    try {
      const focusGrampsId = extractFocusPersonIdFromPath(window.location.pathname);
      const ctx = await fetchLiveGenealogyContext({
        proxyBaseUrl: currentConnection.proxyBaseUrl || DEFAULT_GRAMPS_PROXY_BASE,
        connectionId: currentConnection.connectionId,
        searchQuery: searchInput.value,
        focusGrampsId,
        fallbackServerName: currentConnection.serverName,
      });
      if (!ctx.authenticated) {
        const hintMessage = formatReconnectHintMessage(currentReconnectHint);
        summaryBox.textContent =
          hintMessage
          || 'Connected to Gramps Web server, but you are not signed in yet. Sign in through the Gramps Web login screen to load live people and events.';
        return ctx;
      }
      const focusTag = ctx.focusPerson
        ? ` · Focus: ${ctx.focusPerson.fullName} (${ctx.focusPerson.grampsId})`
        : '';
      const citationTag =
        ctx.citations && ctx.citations.length > 0 ? `, ${ctx.citations.length} citations` : '';
      const searchTag = ctx.searchQuery ? ` · Search hits: ${ctx.searchHits.length}` : '';
      summaryBox.textContent =
        `${ctx.serverName} · Loaded ${ctx.people.length} people, ${ctx.events.length} events, ${ctx.families.length} families${citationTag}${focusTag}${searchTag}`;
      return ctx;
    } catch (error) {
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
      const connected = await host.connect(rawUrl);
      currentReconnectHint = null;
      clearUpstreamAuthStorage();
      syncUpstreamClaimsStorageFromMain(connected);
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
      currentReconnectHint = null;
      clearUpstreamAuthStorage();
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
    loadArchiveContext().catch(() => undefined);
  });

  copyBtn.addEventListener('click', () => {
    const text = outputBox.textContent?.trim();
    if (!text) return;
    navigator.clipboard?.writeText(text).then(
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
    setNotice(formatReconnectHintMessage(currentReconnectHint));
    applyMode(mode);
    loadArchiveContext().catch(() => undefined);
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

  // Bind Nimi App Shell lifecycle events so revocation/sign-out/account-switch clears
  // Nimi-scoped Historian output while transient disconnects retain user drafts.
  const shell = initNimiShellForGramps();
  if (shell) {
    bindNimiShellLifecycle(shell, {
      onAbortActiveWork: () => {
        activeAbort?.abort();
        activeAbort = null;
      },
      onClearPrivateState: () => {
        clearNimiScopedHistorianState();
      },
    });
  }

  // Clear main-process session tokens strictly for the active connection on upstream logout.
  window.addEventListener('user:loggedout', () => {
    host?.clearAuthSession(currentConnection?.connectionId).catch(() => undefined);
  });

  applyMode('biography');

  getInitialConnection()
    .then(async (conn) => {
      currentReconnectHint = host ? await host.getReconnectHint().catch(() => null) : null;
      updateConnectionChrome(conn);
      syncUpstreamClaimsStorageFromMain(conn);
      if (!conn) {
        openSetupModal();
      }
    })
    .catch(() => {
      updateConnectionChrome(null);
      clearUpstreamAuthStorage();
      openSetupModal();
    });
}

function boot(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || window.self !== window.top) {
    return;
  }
  installGrampsProxyConnectionInterceptor();
  initNimiShellForGramps();
  mountGrampsCompanionOverlay();
}

// Install the `/_gramps_proxy` connection-id header interceptor as early as possible
// before upstream Gramps Web issues mutating API calls.
if (typeof window !== 'undefined' && window.self === window.top) {
  installGrampsProxyConnectionInterceptor();
  getInitialConnection().catch(() => undefined);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
}
