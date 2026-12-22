import type { NimiElectronLocalAppMaintenanceFailure } from '@nimiplatform/kit/shell/electron/main';
import {
  GrampsGenealogyCompanion,
  type GrampsGenealogyIntegrationClient,
} from './gramps-genealogy-companion.js';
import {
  GRAMPS_PROXY_PREFIX,
  GrampsProxyValidationError,
  toPublicGrampsConnectionProfile,
  verifyGrampsServerConnection,
  type GrampsConnectionStore,
  type GrampsServerOriginAllowlist,
  type PublicGrampsConnectionProfile,
} from './gramps-proxy.js';

export interface GrampsHostSessionState {
  connectionMutationEpoch: number;
  activeConnectAbort?: AbortController;
  companion?: GrampsGenealogyCompanion;
}

export interface GrampsConnectedPublicProfile extends PublicGrampsConnectionProfile {
  readonly proxyBaseUrl: string;
}

export function createGrampsHostSessionState(): GrampsHostSessionState {
  return {
    connectionMutationEpoch: 0,
  };
}

export async function connectGrampsServerWithEpoch(
  state: GrampsHostSessionState,
  options: {
    readonly connectionStore: GrampsConnectionStore;
    readonly serverUrl: string;
    readonly verifyServer?: typeof verifyGrampsServerConnection;
  },
): Promise<GrampsConnectedPublicProfile> {
  state.connectionMutationEpoch += 1;
  const epoch = state.connectionMutationEpoch;

  state.activeConnectAbort?.abort();
  const controller = new AbortController();
  state.activeConnectAbort = controller;

  const verifyServer = options.verifyServer ?? verifyGrampsServerConnection;

  try {
    const verified = await verifyServer({
      serverUrl: options.serverUrl,
      signal: controller.signal,
    });

    if (epoch !== state.connectionMutationEpoch || controller.signal.aborted) {
      throw new GrampsProxyValidationError(
        'Gramps Web server connection changed while connecting. Please retry.',
        409,
      );
    }

    const saved = await options.connectionStore.save(
      {
        serverUrl: verified.serverUrl,
        serverName: verified.serverName,
        grampsVersion: verified.grampsVersion,
        webApiVersion: verified.webApiVersion,
        databaseType: verified.databaseType,
        locale: verified.locale,
        requiresAuth: verified.requiresAuth,
      },
      {
        shouldCommit: () => epoch === state.connectionMutationEpoch && !controller.signal.aborted,
      },
    );

    const pub = toPublicGrampsConnectionProfile(saved);
    return {
      ...pub,
      proxyBaseUrl: GRAMPS_PROXY_PREFIX,
    };
  } finally {
    if (state.activeConnectAbort === controller) {
      state.activeConnectAbort = undefined;
    }
  }
}

export async function disconnectGrampsServerWithEpoch(
  state: GrampsHostSessionState,
  connectionStore: GrampsConnectionStore | undefined,
): Promise<void> {
  state.connectionMutationEpoch += 1;
  state.activeConnectAbort?.abort();
  state.activeConnectAbort = undefined;
  await connectionStore?.clear();
}

export async function clearGrampsAuthSessionWithEpoch(
  connectionStore: GrampsConnectionStore | undefined,
  expectedConnectionId?: string | null,
): Promise<boolean> {
  if (!connectionStore) {
    return false;
  }
  return connectionStore.clearSessionTokens(expectedConnectionId);
}

export function handleGrampsSessionReady(
  state: GrampsHostSessionState,
  options: {
    readonly integration: GrampsGenealogyIntegrationClient;
    readonly connectionStore: GrampsConnectionStore | undefined;
    readonly allowlist: GrampsServerOriginAllowlist | undefined;
    readonly fetchImpl?: typeof fetch;
    readonly onError?: (error: unknown) => void;
  },
): GrampsGenealogyCompanion | undefined {
  state.companion?.stop();
  state.companion = undefined;
  if (!options.connectionStore || !options.allowlist) {
    return undefined;
  }
  const nextCompanion = new GrampsGenealogyCompanion(
    options.integration,
    options.connectionStore,
    options.allowlist,
    options.fetchImpl,
  );
  state.companion = nextCompanion;
  nextCompanion.serve().catch((error: unknown) => {
    options.onError?.(error);
  });
  return nextCompanion;
}

/**
 * Unconditionally tears down active Nimi-bound companion sessions, aborts any in-flight
 * connect verification, bumps `connectionMutationEpoch`, and resets the renderer window.
 * NEVER retains session state based on `cause.retryable`.
 */
export function handleGrampsSessionInvalidated(
  state: GrampsHostSessionState,
  _cause: NimiElectronLocalAppMaintenanceFailure | undefined,
  resetRenderer: () => void,
): void {
  state.connectionMutationEpoch += 1;
  state.activeConnectAbort?.abort();
  state.activeConnectAbort = undefined;
  state.companion?.stop();
  state.companion = undefined;
  resetRenderer();
}
