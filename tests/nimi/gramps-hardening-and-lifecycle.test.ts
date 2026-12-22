import type { NimiAppScope, NimiAppSessionSnapshot } from '@nimiplatform/app-shell';
import type { NimiElectronLocalAppMaintenanceFailure } from '@nimiplatform/kit/shell/electron/main';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GrampsGenealogyIntegrationClient } from '../../src-electron/gramps-genealogy-companion';
import {
  clearGrampsAuthSessionWithEpoch,
  connectGrampsServerWithEpoch,
  createGrampsHostSessionState,
  disconnectGrampsServerWithEpoch,
  handleGrampsSessionInvalidated,
  handleGrampsSessionReady,
} from '../../src-electron/gramps-host-controller';
import {
  GrampsConnectionStore,
  GrampsServerOriginAllowlist,
  type GrampsSecretCipher,
  type VerifiedGrampsServerConnection,
} from '../../src-electron/gramps-proxy';
import {
  bindNimiShellLifecycle,
} from '../../src-nimi/shell-lifecycle';

function createMockCipher(available = true): GrampsSecretCipher {
  const tag = 'enc-v1:';
  return {
    isAvailable: () => available,
    encrypt: (plaintext: string) => Buffer.from(`${tag}${plaintext}`, 'utf8').toString('base64'),
    decrypt: (ciphertext: string) => {
      const decoded = Buffer.from(ciphertext, 'base64').toString('utf8');
      if (!decoded.startsWith(tag)) {
        throw new Error('Invalid ciphertext');
      }
      return decoded.slice(tag.length);
    },
  };
}

function makeFakeScope(viewKey: string): NimiAppScope {
  return {
    client: {} as NimiAppScope['client'],
    features: {
      ai: true,
      agentManagement: false,
      localAgents: false,
      modelSettings: true,
      storage: false,
    } as unknown as NimiAppScope['features'],
    signal: new AbortController().signal,
    viewKey,
  };
}

function makeDesktopSnapshot(overrides: {
  readonly identityStatus?: 'checking' | 'signed-out' | 'unavailable' | 'signed-in';
  readonly identityViewKey?: string;
  readonly runtimeStatus?: 'disconnected' | 'unavailable' | 'recovering' | 'connecting' | 'connected';
  readonly runtimeReason?: 'manual-disconnect' | 'signed-out';
  readonly scope?: NimiAppScope;
  readonly revoked?: boolean;
  readonly issueReasonCode?: string;
  readonly view?: NimiAppSessionSnapshot['view'];
}): NimiAppSessionSnapshot {
  const identityStatus = overrides.identityStatus ?? 'signed-in';
  const identity: NimiAppSessionSnapshot['identity'] =
    identityStatus === 'signed-in'
      ? {
          status: 'signed-in',
          user: { displayName: 'Archivist', accountId: 'acct-1' },
          viewKey: overrides.identityViewKey ?? 'vk-identity',
          signal: new AbortController().signal,
        }
      : { status: identityStatus };

  const runtimeStatus = overrides.runtimeStatus ?? 'disconnected';
  let runtime: NimiAppSessionSnapshot['runtime'];
  if (runtimeStatus === 'connected') {
    runtime = {
      status: 'connected',
      scope: overrides.scope ?? makeFakeScope(overrides.identityViewKey ?? 'vk-scope'),
    };
  } else if (runtimeStatus === 'recovering') {
    runtime = { status: 'recovering' };
  } else if (runtimeStatus === 'connecting') {
    runtime = { status: 'connecting', stage: 'connecting' };
  } else {
    runtime = {
      status: runtimeStatus,
      ...(overrides.runtimeReason ? { reason: overrides.runtimeReason } : {}),
    };
  }

  return {
    webView: null,
    pendingRevocation: false,
    identity,
    runtime,
    busy: 'none',
    issue: overrides.issueReasonCode
      ? {
          area: 'runtime',
          message: 'Revoked',
          reasonCode: overrides.issueReasonCode,
        }
      : null,
    revoked: overrides.revoked ?? false,
    view: overrides.view ?? (!overrides.revoked && runtime.status === 'connected'
      ? { viewKey: runtime.scope.viewKey, scope: runtime.scope } : null),
  };
}

describe('Credential protection & safeStorage fail-closed persistence', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('encrypts tokens when safeStorage is available and refuses plaintext storage when safeStorage is unavailable', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'gramps-safestorage-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    const allowlistPath = path.join(tempDir, 'proxy-allowlist.json');
    const connectionPath = path.join(tempDir, 'connection.json');

    // 1. Unavailable safeStorage: fails closed to session-only in-memory tokens (ZERO plaintext on disk)
    const unavailableCipher = createMockCipher(false);
    const allowlist1 = new GrampsServerOriginAllowlist(allowlistPath);
    const store1 = new GrampsConnectionStore(connectionPath, allowlist1, unavailableCipher);

    const saved = await store1.save({
      serverUrl: 'http://127.0.0.1:5555',
      serverName: 'Local Archive',
      requiresAuth: true,
      accessToken: 'super-secret-access-token',
      refreshToken: 'super-secret-refresh-token',
      idToken: 'super-secret-id-token',
    });

    expect(saved.sessionOnly).toBe(true);
    expect(store1.get()?.accessToken).toBe('super-secret-access-token');

    const diskContent = await readFile(connectionPath, 'utf8');
    expect(diskContent).not.toContain('super-secret-access-token');
    expect(diskContent).not.toContain('super-secret-refresh-token');
    expect(diskContent).not.toContain('super-secret-id-token');
    expect(diskContent).not.toContain('accessToken');
    expect(diskContent).not.toContain('refreshToken');
    expect(diskContent).not.toContain('idToken');

    // Fresh reload sees NO tokens and surfaces session-only-reconnect hint
    const reloadedAllowlist1 = new GrampsServerOriginAllowlist(allowlistPath);
    const reloadedStore1 = new GrampsConnectionStore(
      connectionPath,
      reloadedAllowlist1,
      unavailableCipher,
    );
    await reloadedStore1.load();
    expect(reloadedStore1.get()?.accessToken).toBeNull();
    expect(reloadedStore1.get()?.refreshToken).toBeNull();
    expect(reloadedStore1.getPublicProfile()?.authenticated).toBe(false);
    expect(reloadedStore1.getReconnectHint()?.reason).toBe('session-only-reconnect');

    // 2. Available safeStorage: writes encrypted blobs only and decrypts cleanly on reload
    const availableCipher = createMockCipher(true);
    const store2 = new GrampsConnectionStore(connectionPath, allowlist1, availableCipher);
    const savedEncrypted = await store2.save({
      serverUrl: 'http://127.0.0.1:5555',
      serverName: 'Local Archive',
      requiresAuth: true,
      accessToken: 'encrypted-access-jwt',
      refreshToken: 'encrypted-refresh-jwt',
      idToken: 'encrypted-id-jwt',
    });
    expect(savedEncrypted.sessionOnly).toBe(false);

    const encryptedDiskContent = await readFile(connectionPath, 'utf8');
    expect(encryptedDiskContent).not.toContain('encrypted-access-jwt');
    expect(encryptedDiskContent).not.toContain('encrypted-refresh-jwt');
    expect(encryptedDiskContent).not.toContain('encrypted-id-jwt');
    expect(encryptedDiskContent).toContain('accessTokenEncrypted');
    expect(encryptedDiskContent).toContain('refreshTokenEncrypted');
    expect(encryptedDiskContent).toContain('idTokenEncrypted');

    const reloadedEncrypted = new GrampsConnectionStore(
      connectionPath,
      reloadedAllowlist1,
      availableCipher,
    );
    await reloadedEncrypted.load();
    expect(reloadedEncrypted.get()?.accessToken).toBe('encrypted-access-jwt');
    expect(reloadedEncrypted.get()?.refreshToken).toBe('encrypted-refresh-jwt');
    expect(reloadedEncrypted.get()?.idToken).toBe('encrypted-id-jwt');
    expect(reloadedEncrypted.getReconnectHint()).toBeNull();

    // 3. Reloading encrypted disk payload when safeStorage becomes unavailable fails closed with hint
    const reloadedLocked = new GrampsConnectionStore(
      connectionPath,
      reloadedAllowlist1,
      unavailableCipher,
    );
    await reloadedLocked.load();
    expect(reloadedLocked.get()?.accessToken).toBeNull();
    expect(reloadedLocked.getPublicProfile()?.authenticated).toBe(false);
    expect(reloadedLocked.getReconnectHint()?.reason).toBe('encryption-unavailable');
  });

  it('rejects and immediately purges legacy plaintext secrets on load', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'gramps-legacy-purge-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    const allowlistPath = path.join(tempDir, 'proxy-allowlist.json');
    const connectionPath = path.join(tempDir, 'connection.json');

    await writeFile(
      connectionPath,
      JSON.stringify({
        serverUrl: 'http://127.0.0.1:5555',
        serverName: 'Legacy Archive',
        requiresAuth: true,
        accessToken: 'legacy-plaintext-access',
        refreshToken: 'legacy-plaintext-refresh',
        idToken: 'legacy-plaintext-id',
      }),
      'utf8',
    );

    const allowlist = new GrampsServerOriginAllowlist(allowlistPath);
    const store = new GrampsConnectionStore(connectionPath, allowlist, createMockCipher(true));
    const loaded = await store.load();

    expect(loaded?.serverOrigin).toBe('http://127.0.0.1:5555');
    expect(loaded?.accessToken).toBeNull();
    expect(loaded?.refreshToken).toBeNull();
    expect(loaded?.idToken).toBeNull();
    expect(store.getReconnectHint()?.reason).toBe('legacy-plaintext-purged');

    // Disk file was rewritten immediately with ZERO legacy plaintext secrets
    const scrubbedDisk = await readFile(connectionPath, 'utf8');
    expect(scrubbedDisk).not.toContain('legacy-plaintext-access');
    expect(scrubbedDisk).not.toContain('legacy-plaintext-refresh');
    expect(scrubbedDisk).not.toContain('legacy-plaintext-id');
    expect(scrubbedDisk).not.toContain('"accessToken"');
  });
});

describe('Windows credential store concurrency (FIFO mutex + per-canonical-path write queue)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('serializes concurrent save/clear/load/syncOrigins cleanly with zero Windows EPERM errors and zero clear resurrection', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'gramps-concurrency-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    const allowlistPath = path.join(tempDir, 'proxy-allowlist.json');
    const connectionPath = path.join(tempDir, 'connection.json');
    const cipher = createMockCipher(true);
    const allowlist = new GrampsServerOriginAllowlist(allowlistPath);
    const store = new GrampsConnectionStore(connectionPath, allowlist, cipher);

    // Wave 1: Rapid concurrent saves ending in clear() — clear MUST win with ZERO resurrection!
    const wave1: Array<Promise<unknown>> = [];
    for (let i = 0; i < 12; i += 1) {
      wave1.push(
        store.save({
          serverUrl: `http://127.0.0.1:${5500 + i}`,
          serverName: `Archive ${i}`,
          accessToken: `tok-${i}`,
          refreshToken: `ref-${i}`,
        }),
      );
      if (i % 3 === 0) {
        wave1.push(store.load());
      }
    }
    wave1.push(store.clear());

    await Promise.all(wave1);

    expect(store.get()).toBeNull();
    expect(allowlist.list()).toEqual([]);
    expect(existsSync(connectionPath)).toBe(false);
    const persistedAllowlist = JSON.parse(await readFile(allowlistPath, 'utf8')) as {
      origins: string[];
    };
    expect(persistedAllowlist.origins).toEqual([]);

    // Wave 2: Concurrent clear + multiple saves + syncOrigins ending in final save(B)
    const wave2: Array<Promise<unknown>> = [
      store.clear(),
      allowlist.syncOrigins(['http://127.0.0.1:6001']),
      store.save({
        serverUrl: 'http://127.0.0.1:6002',
        serverName: 'Archive Intermediate',
        accessToken: 'tok-mid',
      }),
      allowlist.syncOrigins(['http://127.0.0.1:6003']),
      store.clear(),
      store.save({
        serverUrl: 'http://127.0.0.1:6099',
        serverName: 'Archive Final',
        accessToken: 'tok-final',
        refreshToken: 'ref-final',
      }),
    ];
    await Promise.all(wave2);

    expect(store.get()?.serverOrigin).toBe('http://127.0.0.1:6099');
    expect(store.get()?.accessToken).toBe('tok-final');
    expect(allowlist.list()).toEqual(['http://127.0.0.1:6099']);
    expect(existsSync(connectionPath)).toBe(true);

    // ZERO leftover .tmp-* files in companion directory
    const files = await readdir(tempDir);
    expect(files.filter((f) => f.includes('.tmp-'))).toEqual([]);
  });
});

describe('connectionMutationEpoch & unconditional onSessionInvalidated', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('prevents stale slow connect(A) from resurrecting state after disconnect() or overwriting connect(B)', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'gramps-epoch-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    const allowlistPath = path.join(tempDir, 'proxy-allowlist.json');
    const connectionPath = path.join(tempDir, 'connection.json');
    const allowlist = new GrampsServerOriginAllowlist(allowlistPath);
    const store = new GrampsConnectionStore(connectionPath, allowlist, createMockCipher(true));
    const hostState = createGrampsHostSessionState();

    // Case 1: Slow connect(A) superseded by disconnect()
    let resolveVerifyA: ((value: VerifiedGrampsServerConnection) => void) | null = null;
    let notifyVerifyAStarted: (() => void) | null = null;
    const verifyAStarted = new Promise<void>((resolve) => {
      notifyVerifyAStarted = resolve;
    });
    const slowConnectA = connectGrampsServerWithEpoch(hostState, {
      connectionStore: store,
      serverUrl: 'http://127.0.0.1:5551',
      verifyServer: async ({ serverUrl }) =>
        new Promise<VerifiedGrampsServerConnection>((resolve) => {
          resolveVerifyA = resolve;
          expect(serverUrl).toBe('http://127.0.0.1:5551');
          notifyVerifyAStarted?.();
        }),
    });

    await verifyAStarted;

    await disconnectGrampsServerWithEpoch(hostState, store);
    resolveVerifyA!({
      serverUrl: 'http://127.0.0.1:5551',
      serverOrigin: 'http://127.0.0.1:5551',
      serverName: 'Stale Server A',
      grampsVersion: '5.2.4',
      webApiVersion: '2.9.1',
      databaseType: 'sqlite',
      locale: 'en',
      requiresAuth: true,
      metadataStatus: 401,
    });

    await expect(slowConnectA).rejects.toThrow(/changed while connecting/i);
    expect(store.get()).toBeNull();
    expect(allowlist.list()).toEqual([]);
    expect(existsSync(connectionPath)).toBe(false);

    // Case 2: Slow connect(A) superseded by fast connect(B)
    let resolveVerifyA2: ((value: VerifiedGrampsServerConnection) => void) | null = null;
    let notifyVerifyA2Started: (() => void) | null = null;
    const verifyA2Started = new Promise<void>((resolve) => {
      notifyVerifyA2Started = resolve;
    });
    const slowConnectA2 = connectGrampsServerWithEpoch(hostState, {
      connectionStore: store,
      serverUrl: 'http://127.0.0.1:5552',
      verifyServer: async () =>
        new Promise<VerifiedGrampsServerConnection>((resolve) => {
          resolveVerifyA2 = resolve;
          notifyVerifyA2Started?.();
        }),
    });
    await verifyA2Started;

    const connectedB = await connectGrampsServerWithEpoch(hostState, {
      connectionStore: store,
      serverUrl: 'http://127.0.0.1:5553',
      verifyServer: async () => ({
        serverUrl: 'http://127.0.0.1:5553',
        serverOrigin: 'http://127.0.0.1:5553',
        serverName: 'Active Server B',
        grampsVersion: '5.2.4',
        webApiVersion: '2.9.1',
        databaseType: 'sqlite',
        locale: 'en',
        requiresAuth: true,
        metadataStatus: 401,
      }),
    });

    await store.updateSessionTokens(
      'http://127.0.0.1:5553',
      { accessToken: 'server-b-secret' },
      connectedB.connectionId,
    );

    resolveVerifyA2!({
      serverUrl: 'http://127.0.0.1:5552',
      serverOrigin: 'http://127.0.0.1:5552',
      serverName: 'Stale Server A2',
      grampsVersion: '5.2.4',
      webApiVersion: '2.9.1',
      databaseType: 'sqlite',
      locale: 'en',
      requiresAuth: true,
      metadataStatus: 401,
    });

    await expect(slowConnectA2).rejects.toThrow(/changed while connecting/i);
    expect(store.get()?.serverOrigin).toBe('http://127.0.0.1:5553');
    expect(store.get()?.serverName).toBe('Active Server B');
    expect(store.get()?.accessToken).toBe('server-b-secret');
    expect(allowlist.list()).toEqual(['http://127.0.0.1:5553']);

    // Stale clear-auth-session referencing wrong connectionId does NOT wipe Server B tokens
    const staleClearOk = await clearGrampsAuthSessionWithEpoch(store, 'wrong-old-conn-id');
    expect(staleClearOk).toBe(false);
    expect(store.get()?.accessToken).toBe('server-b-secret');
  });

  it('unconditionally tears down companion, aborts in-flight connects, bumps epoch, and resets renderer on onSessionInvalidated regardless of cause.retryable', async () => {
    const allowlist = new GrampsServerOriginAllowlist(null, []);
    const store = new GrampsConnectionStore(null, allowlist);
    const hostState = createGrampsHostSessionState();

    const unregistered: string[] = [];
    const mockIntegration: GrampsGenealogyIntegrationClient = {
      async registerProvider() {
        return { targetRef: 'target-invalidated-test' };
      },
      async pollProvider() {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { calls: [], canceledCallIds: [] };
      },
      async completeProvider() {},
      async unregisterProvider(input) {
        unregistered.push(input.targetRef);
      },
    };

    const resetRenderer = vi.fn();

    for (const retryable of [true, false]) {
      const companion = handleGrampsSessionReady(hostState, {
        integration: mockIntegration,
        connectionStore: store,
        allowlist,
      });
      expect(companion).toBeDefined();
      expect(hostState.companion).toBe(companion);

      const inFlightAbort = new AbortController();
      hostState.activeConnectAbort = inFlightAbort;
      const epochBefore = hostState.connectionMutationEpoch;

      // Allow registerProvider to complete before invalidation
      await new Promise((resolve) => setTimeout(resolve, 15));

      const cause = {
        retryable,
        reasonCode: retryable ? 'TRANSIENT_IPC_RESET' : 'SESSION_REVOKED',
        message: 'Session invalidated',
      } as unknown as NimiElectronLocalAppMaintenanceFailure;

      handleGrampsSessionInvalidated(hostState, cause, resetRenderer);

      // Unconditional teardown: ZERO retention on retryable === true!
      expect(hostState.connectionMutationEpoch).toBe(epochBefore + 1);
      expect(inFlightAbort.signal.aborted).toBe(true);
      expect(hostState.activeConnectAbort).toBeUndefined();
      expect(hostState.companion).toBeUndefined();
    }

    expect(resetRenderer).toHaveBeenCalledTimes(2);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(unregistered).toEqual(['target-invalidated-test', 'target-invalidated-test']);
  });
});

describe('Historian session lifecycle', () => {
  it('reads the current Desktop view, pauses the stream and clears output only on an owner change', () => {
    const shell = Object.assign(new EventTarget(), {
      snapshot: makeDesktopSnapshot({ runtimeStatus: 'connected', scope: makeFakeScope('desktop-1') }),
    });
    const aborts: string[] = [];
    const clears: string[] = [];
    const keys: (string | null)[] = [];
    const dispose = bindNimiShellLifecycle(shell, {
      onAbortActiveWork: reason => aborts.push(reason),
      onClearPrivateState: reason => clears.push(reason),
      onStateUpdated: state => keys.push(state.viewKey),
    });
    expect(keys).toEqual(['desktop-1']);
    shell.snapshot = makeDesktopSnapshot({ runtimeStatus: 'recovering' });
    shell.dispatchEvent(new Event('nimi:state-change'));
    expect(aborts).toEqual(['transient-disconnect']);
    expect(clears).toEqual([]);
    shell.snapshot = makeDesktopSnapshot({ identityViewKey: 'id-2', runtimeStatus: 'connected', scope: makeFakeScope('desktop-2') });
    shell.dispatchEvent(new Event('nimi:state-change'));
    expect(clears).toEqual(['session-changed']);
    dispose();
    shell.snapshot = makeDesktopSnapshot({ revoked: true });
    shell.dispatchEvent(new Event('nimi:state-change'));
    expect(clears).toEqual(['session-changed']);
  });

  it('clears the private Historian once on a revoked first mount without a reason code', () => {
    const shell = Object.assign(new EventTarget(), { snapshot: makeDesktopSnapshot({ revoked: true }) });
    const clears: string[] = [];
    const dispose = bindNimiShellLifecycle(shell, { onClearPrivateState: reason => clears.push(reason) });
    shell.snapshot = makeDesktopSnapshot({ identityStatus: 'signed-out', revoked: true });
    shell.dispatchEvent(new Event('nimi:state-change'));
    expect(clears).toEqual(['revoked']);
    shell.snapshot = makeDesktopSnapshot({ identityStatus: 'signed-out', runtimeReason: 'signed-out' });
    shell.dispatchEvent(new Event('nimi:state-change'));
    expect(clears).toEqual(['revoked', 'signed-out']);
    dispose();
  });
});
