import { registerNimiShellElements } from '@nimiplatform/app-shell/runtime';

declare const __NIMI_APP_SHELL_BOOTSTRAP__: unknown;

export const GRAMPS_APP_ID = 'io.github.nimiplatform.gramps-web';

let initialized = false;

/**
 * Registers `<nimi-shell>` custom elements once, injects `#nimi-shell-bootstrap`
 * into `<head>`, and mounts a single empty `<nimi-shell>` sibling node on
 * `document.body` outside upstream `<gramps-js>` layout chrome.
 */
export function initNimiShellForGramps(): void {
  if (initialized || typeof document === 'undefined') {
    return;
  }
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

  if (!document.querySelector('nimi-shell') && document.body) {
    const shell = document.createElement('nimi-shell');
    shell.setAttribute('app-id', GRAMPS_APP_ID);
    document.body.appendChild(shell);
  }
}
