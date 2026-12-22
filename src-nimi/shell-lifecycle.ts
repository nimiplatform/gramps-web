import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiScopeChangeReason,
  NimiShellElement,
} from '@nimiplatform/app-shell';

/**
 * Canonical revocation / pause reason codes emitted by `@nimiplatform/app-shell@0.27.0`.
 */
export const NIMI_REVOCATION_REASON_CODES: ReadonlySet<string> = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
]);

export type NimiShellClearReason = 'revoked' | 'signed-out' | 'session-changed';

export interface NimiShellLifecycleState {
  readonly viewKey: string | null;
  readonly lastConnectedViewKey: string | null;
  readonly connected: boolean;
  readonly retained: boolean;
  readonly revokedLatched: boolean;
}

export interface NimiShellLifecycleCallbacks {
  readonly onAbortActiveWork?: (reason: string) => void;
  readonly onClearPrivateState?: (reason: NimiShellClearReason) => void;
  readonly onStateUpdated?: (state: NimiShellLifecycleState) => void;
}

export interface NimiScopeChangeDetailLike {
  readonly scope: NimiAppScope | null;
  readonly viewKey?: string | null;
  readonly retained: boolean;
  readonly reason: NimiScopeChangeReason;
}

export function isNimiRevocationReasonCode(reasonCode: string | null | undefined): boolean {
  return typeof reasonCode === 'string' && NIMI_REVOCATION_REASON_CODES.has(reasonCode);
}

/**
 * Unified `viewKey` resolution precedence required by `@nimiplatform/app-shell@0.27.0`:
 * `ev.detail.viewKey ?? snapshot?.webView?.viewKey ?? scope?.viewKey ?? null`
 */
export function resolveNimiShellViewKey(input: {
  readonly detailViewKey?: string | null;
  readonly snapshot?: NimiAppSessionSnapshot | null;
  readonly scope?: NimiAppScope | null;
}): string | null {
  const effectiveScope =
    input.scope
    ?? input.snapshot?.webView?.scope
    ?? (input.snapshot?.runtime.status === 'connected' ? input.snapshot.runtime.scope : null);
  return input.detailViewKey ?? input.snapshot?.webView?.viewKey ?? effectiveScope?.viewKey ?? null;
}

export function isSnapshotRevoked(
  snapshot: NimiAppSessionSnapshot | null | undefined,
  explicitReasonCode?: string | null,
): boolean {
  return Boolean(
    snapshot?.pendingRevocation
    || isNimiRevocationReasonCode(snapshot?.issue?.reasonCode)
    || isNimiRevocationReasonCode(explicitReasonCode),
  );
}

export interface NimiShellLifecycleController {
  readonly getState: () => NimiShellLifecycleState;
  readonly handleRevoked: () => NimiShellLifecycleState;
  readonly handleScopeChange: (
    detail: NimiScopeChangeDetailLike,
    snapshot?: NimiAppSessionSnapshot | null,
  ) => NimiShellLifecycleState;
  readonly handleStateChange: (
    snapshot: NimiAppSessionSnapshot,
  ) => NimiShellLifecycleState;
}

export function createNimiShellLifecycleController(
  callbacks: NimiShellLifecycleCallbacks = {},
): NimiShellLifecycleController {
  let state: NimiShellLifecycleState = {
    viewKey: null,
    lastConnectedViewKey: null,
    connected: false,
    retained: false,
    revokedLatched: false,
  };

  const commit = (next: NimiShellLifecycleState): NimiShellLifecycleState => {
    state = next;
    callbacks.onStateUpdated?.(state);
    return state;
  };

  const applyRevocation = (): NimiShellLifecycleState => {
    callbacks.onAbortActiveWork?.('revoked');
    callbacks.onClearPrivateState?.('revoked');
    return commit({
      viewKey: null,
      lastConnectedViewKey: null,
      connected: false,
      retained: false,
      revokedLatched: true,
    });
  };

  const isExplicitSignedOutSnapshot = (
    snapshot: NimiAppSessionSnapshot | null | undefined,
  ): boolean =>
    Boolean(
      snapshot
      && !snapshot.pendingRevocation
      && !isSnapshotRevoked(snapshot)
      && snapshot.identity.status === 'signed-out'
      && (snapshot.runtime.status === 'disconnected' || snapshot.runtime.status === 'unavailable')
      && snapshot.runtime.reason === 'signed-out',
    );

  const applySignedOut = (): NimiShellLifecycleState => {
    callbacks.onAbortActiveWork?.('signed-out');
    callbacks.onClearPrivateState?.('signed-out');
    return commit({
      viewKey: null,
      lastConnectedViewKey: null,
      connected: false,
      retained: false,
      revokedLatched: false,
    });
  };

  const applyPassiveSignedOut = (): NimiShellLifecycleState => {
    if (state.connected || state.viewKey !== null || state.lastConnectedViewKey !== null) {
      callbacks.onAbortActiveWork?.('signed-out');
      callbacks.onClearPrivateState?.('signed-out');
    }
    return commit({
      viewKey: null,
      lastConnectedViewKey: null,
      connected: false,
      retained: false,
      revokedLatched: state.revokedLatched,
    });
  };

  const applyConnected = (
    viewKey: string | null,
    reason?: NimiScopeChangeReason,
  ): NimiShellLifecycleState => {
    const accountSwitched =
      (state.lastConnectedViewKey !== null
        && viewKey !== null
        && state.lastConnectedViewKey !== viewKey)
      || reason === 'session-changed';

    if (accountSwitched) {
      callbacks.onAbortActiveWork?.('session-changed');
      callbacks.onClearPrivateState?.('session-changed');
    }

    return commit({
      viewKey,
      lastConnectedViewKey: viewKey ?? state.lastConnectedViewKey,
      connected: true,
      retained: true,
      revokedLatched: false,
    });
  };

  const isTransientOrManualHold = (
    snapshot: NimiAppSessionSnapshot | null | undefined,
    scopeDetail?: NimiScopeChangeDetailLike,
  ): boolean => {
    if (scopeDetail) {
      if (
        scopeDetail.retained
        || scopeDetail.reason === 'transient-disconnect'
        || scopeDetail.reason === 'manual-disconnect'
      ) {
        return true;
      }
    }
    if (!snapshot) {
      return false;
    }
    if (snapshot.runtime.status === 'recovering' || snapshot.runtime.status === 'connecting') {
      return snapshot.identity.status === 'signed-in';
    }
    if (
      snapshot.runtime.status === 'disconnected'
      && snapshot.runtime.reason === 'manual-disconnect'
    ) {
      return true;
    }
    if (snapshot.webView !== null && snapshot.identity.status === 'signed-in') {
      return true;
    }
    return false;
  };

  const handleRevoked = (): NimiShellLifecycleState => applyRevocation();

  const handleScopeChange = (
    detail: NimiScopeChangeDetailLike,
    snapshot?: NimiAppSessionSnapshot | null,
  ): NimiShellLifecycleState => {
    const effectiveScope =
      detail.scope
      ?? snapshot?.webView?.scope
      ?? (snapshot?.runtime.status === 'connected' ? snapshot.runtime.scope : null);
    const resolvedViewKey = resolveNimiShellViewKey({
      detailViewKey: detail.viewKey,
      snapshot,
      scope: effectiveScope,
    });

    // 1. Revocation-first
    if (detail.reason === 'revoked' || isSnapshotRevoked(snapshot)) {
      return applyRevocation();
    }

    // 2. Explicit signed-out (`runtime.reason === 'signed-out'` without pendingRevocation)
    //    clears revocation latch and private Nimi state.
    if (
      isExplicitSignedOutSnapshot(snapshot)
      || (!snapshot && detail.reason === 'signed-out')
    ) {
      return applySignedOut();
    }

    // 2b. Non-explicit `identity: signed-out` (e.g. unexpected sign-out) preserves active revocation latch.
    if (snapshot?.identity.status === 'signed-out') {
      return applyPassiveSignedOut();
    }

    // 3. Connected scope
    if (detail.scope !== null) {
      return applyConnected(resolvedViewKey, detail.reason);
    }

    // 4. Disconnected: check whether drafts should be retained (transient/manual/Desktop recovering)
    if (isTransientOrManualHold(snapshot, detail)) {
      callbacks.onAbortActiveWork?.(detail.reason);
      return commit({
        viewKey: resolvedViewKey,
        lastConnectedViewKey: state.lastConnectedViewKey,
        connected: false,
        retained: true,
        revokedLatched: state.revokedLatched,
      });
    }

    // 5. Unretained session change / loss
    callbacks.onAbortActiveWork?.(detail.reason);
    callbacks.onClearPrivateState?.('session-changed');
    return commit({
      viewKey: resolvedViewKey,
      lastConnectedViewKey: null,
      connected: false,
      retained: false,
      revokedLatched: state.revokedLatched,
    });
  };

  const handleStateChange = (snapshot: NimiAppSessionSnapshot): NimiShellLifecycleState => {
    const activeScope =
      snapshot.runtime.status === 'connected'
        ? snapshot.runtime.scope
        : snapshot.webView?.scope ?? null;
    const resolvedViewKey = resolveNimiShellViewKey({
      snapshot,
      scope: activeScope,
    });

    // 1. Revocation-first (pendingRevocation or any canonical revocation reasonCode)
    if (isSnapshotRevoked(snapshot)) {
      return applyRevocation();
    }

    // 2. Explicit signed-out (`runtime.reason === 'signed-out'`) clears revocation latch and private state.
    if (isExplicitSignedOutSnapshot(snapshot)) {
      return applySignedOut();
    }

    // 2b. Non-explicit `identity: signed-out` (e.g. same-tick unexpected sign-out after `nimi:revoked`)
    //     MUST preserve active `revokedLatched`.
    if (snapshot.identity.status === 'signed-out') {
      return applyPassiveSignedOut();
    }

    // 3. Connected
    if (snapshot.runtime.status === 'connected') {
      return applyConnected(resolvedViewKey);
    }

    // 4. Transient / manual hold (consistent with Desktop webView === null)
    if (isTransientOrManualHold(snapshot)) {
      callbacks.onAbortActiveWork?.(
        snapshot.runtime.status === 'disconnected' && snapshot.runtime.reason === 'manual-disconnect'
          ? 'manual-disconnect'
          : 'transient-disconnect',
      );
      return commit({
        viewKey: resolvedViewKey,
        lastConnectedViewKey: state.lastConnectedViewKey,
        connected: false,
        retained: true,
        revokedLatched: state.revokedLatched,
      });
    }

    // 5. Unretained session drop while signed-in (e.g. Desktop webView === null disconnected without manual reason)
    if (state.connected || state.viewKey !== null || state.lastConnectedViewKey !== null) {
      callbacks.onAbortActiveWork?.('session-changed');
      callbacks.onClearPrivateState?.('session-changed');
    }
    return commit({
      viewKey: resolvedViewKey,
      lastConnectedViewKey: null,
      connected: false,
      retained: false,
      revokedLatched: state.revokedLatched,
    });
  };

  return {
    getState: () => state,
    handleRevoked,
    handleScopeChange,
    handleStateChange,
  };
}

export function bindNimiShellLifecycle(
  shell: NimiShellElement,
  callbacks: NimiShellLifecycleCallbacks,
): () => void {
  const controller = createNimiShellLifecycleController(callbacks);

  const onRevoked = () => {
    controller.handleRevoked();
  };
  const onScopeChange = (
    event: CustomEvent<{
      readonly scope: NimiAppScope | null;
      readonly viewKey: string | null;
      readonly retained: boolean;
      readonly reason: NimiScopeChangeReason;
    }>,
  ) => {
    controller.handleScopeChange(event.detail, shell.snapshot);
  };
  const onStateChange = (event: CustomEvent<{ readonly snapshot: NimiAppSessionSnapshot }>) => {
    if (event.detail?.snapshot) {
      controller.handleStateChange(event.detail.snapshot);
    }
  };

  shell.addEventListener('nimi:revoked', onRevoked as EventListener);
  shell.addEventListener('nimi:scope-change', onScopeChange as EventListener);
  shell.addEventListener('nimi:state-change', onStateChange as EventListener);

  if (shell.snapshot) {
    controller.handleStateChange(shell.snapshot);
  }

  return () => {
    shell.removeEventListener('nimi:revoked', onRevoked as EventListener);
    shell.removeEventListener('nimi:scope-change', onScopeChange as EventListener);
    shell.removeEventListener('nimi:state-change', onStateChange as EventListener);
  };
}
