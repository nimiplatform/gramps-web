import type { NimiShellElement } from '@nimiplatform/app-shell';
import { registerNimiShellElements } from '@nimiplatform/app-shell/runtime';

export {
  bindNimiShellLifecycle,
  createNimiShellLifecycleController,
  isNimiRevocationReasonCode,
  isSnapshotRevoked,
  NIMI_REVOCATION_REASON_CODES,
  resolveNimiShellViewKey,
  type NimiScopeChangeDetailLike,
  type NimiShellClearReason,
  type NimiShellLifecycleCallbacks,
  type NimiShellLifecycleController,
  type NimiShellLifecycleState,
} from './shell-lifecycle.js';

declare const __NIMI_APP_SHELL_BOOTSTRAP__: unknown;

export const GRAMPS_APP_ID = 'io.github.nimiplatform.gramps-web';

let initialized = false;

/**
 * Registers `<nimi-shell>` custom elements once, injects `#nimi-shell-bootstrap`
 * into `<head>`, and mounts a single empty `<nimi-shell>` sibling node on
 * `document.body` outside upstream `<gramps-js>` layout chrome.
 */
export function initNimiShellForGramps(): NimiShellElement | null {
  if (typeof document === 'undefined') {
    return null;
  }
  if (!initialized) {
    initialized = true;

    if (
      !document.getElementById('nimi-shell-bootstrap')
      && typeof __NIMI_APP_SHELL_BOOTSTRAP__ !== 'undefined'
    ) {
      const script = document.createElement('script');
      script.type = 'application/json';
      script.id = 'nimi-shell-bootstrap';
      script.textContent = JSON.stringify(__NIMI_APP_SHELL_BOOTSTRAP__);
      document.head.appendChild(script);
    }

    registerNimiShellElements();
  }

  let shell = document.querySelector('nimi-shell') as NimiShellElement | null;
  if (!shell && document.body) {
    shell = document.createElement('nimi-shell') as NimiShellElement;
    shell.setAttribute('app-id', GRAMPS_APP_ID);
    document.body.appendChild(shell);
  }
  return shell;
}
