import type {
  NimiAppSessionSnapshot,
  NimiShellElement,
} from '@nimiplatform/app-shell';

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

/** End private Historian work without disturbing the family tree connection. */
export function bindNimiShellLifecycle(
  shell: Pick<NimiShellElement, 'snapshot' | 'addEventListener' | 'removeEventListener'>,
  callbacks: NimiShellLifecycleCallbacks,
): () => void {
  let previous: NimiAppSessionSnapshot | undefined;
  let lastConnectedViewKey: string | null = null;
  const sync = () => {
    const snapshot = shell.snapshot;
    const { runtime, identity, revoked } = snapshot;
    const view = revoked ? null : snapshot.view;
    const connected = Boolean(view?.scope);
    const viewKey = view?.viewKey ?? null;
    const signedOut = identity.status === 'signed-out';
    const manual = runtime.status === 'disconnected' && runtime.reason === 'manual-disconnect';
    const retained = !revoked && identity.status === 'signed-in' && (
      !!view || manual || runtime.status === 'recovering' || runtime.status === 'connecting'
    );
    const switched = (lastConnectedViewKey !== null && viewKey !== null && lastConnectedViewKey !== viewKey)
      || (identity.status === 'signed-in' && previous?.identity.status === 'signed-in'
        && identity.viewKey !== previous.identity.viewKey);
    const clear = revoked ? (!previous?.revoked && 'revoked')
      : signedOut ? ((previous?.identity.status !== 'signed-out' || previous.revoked) && 'signed-out')
      : (switched || (!retained && lastConnectedViewKey !== null)) && 'session-changed';
    const dropped = previous?.view?.scope && previous.view.scope !== view?.scope;
    previous = snapshot;
    if (clear) {
      callbacks.onAbortActiveWork?.(clear);
      callbacks.onClearPrivateState?.(clear);
    } else if (dropped) {
      callbacks.onAbortActiveWork?.(manual ? 'manual-disconnect' : 'transient-disconnect');
    }
    if (!retained || switched) lastConnectedViewKey = null;
    if (connected) lastConnectedViewKey = viewKey;
    callbacks.onStateUpdated?.({ viewKey, lastConnectedViewKey, connected, retained, revokedLatched: revoked });
  };

  shell.addEventListener('nimi:state-change', sync);
  shell.addEventListener('nimi:ready', sync);
  if (shell.snapshot) sync();
  return () => {
    shell.removeEventListener('nimi:state-change', sync);
    shell.removeEventListener('nimi:ready', sync);
  };
}
