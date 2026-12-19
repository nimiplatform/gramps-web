export const DEFAULT_GRAMPS_BACKEND_URL = '/_gramps_proxy';
export const NIMI_GRAMPS_CONFIG_SCRIPT_ID = 'nimi-gramps-config';
export const NIMI_OVERLAY_CSS_HREF = '/_nimi/nimi-overlay.css';
export const NIMI_OVERLAY_JS_SRC = '/_nimi/nimi-overlay.js';

function escapeInlineScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</gu, '\\u003c')
    .replace(/>/gu, '\\u003e')
    .replace(/&/gu, '\\u0026')
    .replace(/\u2028/gu, '\\u2028')
    .replace(/\u2029/gu, '\\u2029');
}

/**
 * Generates the runtime `/config.js` payload served by the Electron host so
 * upstream `gramps-web`'s `import './config.js'` preserves `backendUrl`
 * instead of clobbering `window.grampsjsConfig = {}`.
 */
export function buildGrampsConfigJs(backendUrl = DEFAULT_GRAMPS_BACKEND_URL): string {
  const safeBackendUrl = escapeInlineScriptJson(backendUrl);
  return `window.grampsjsConfig = Object.assign({ backendUrl: ${safeBackendUrl} }, window.grampsjsConfig, { backendUrl: ${safeBackendUrl} });\n`;
}

/**
 * Strips the upstream Workbox ServiceWorker registration script when serving
 * inside Electron's custom `protocol.handle()`, and idempotently injects:
 *   1. `window.grampsjsConfig = { backendUrl: '/_gramps_proxy' }`
 *   2. `/_nimi/nimi-overlay.css`
 *   3. `/_nimi/nimi-overlay.js`
 */
export function injectGrampsNimiBootstrapHtml(
  rawHtml: string,
  options: {
    readonly backendUrl?: string;
    readonly stripServiceWorker?: boolean;
  } = {},
): string {
  const backendUrl = options.backendUrl ?? DEFAULT_GRAMPS_BACKEND_URL;
  const stripServiceWorker = options.stripServiceWorker ?? true;

  let html = rawHtml;

  if (stripServiceWorker) {
    html = html.replace(
      /<script\b[^>]*>[^<]*navigator\.serviceWorker\.register\([^<]*<\/script>/giu,
      '',
    );
  }

  const configSnippet = `<script id="${NIMI_GRAMPS_CONFIG_SCRIPT_ID}">window.grampsjsConfig=Object.assign({},window.grampsjsConfig,{backendUrl:${escapeInlineScriptJson(backendUrl)}});</script>`;
  const cssSnippet = `<link rel="stylesheet" href="${NIMI_OVERLAY_CSS_HREF}">`;
  const overlaySnippet = `<script type="module" src="${NIMI_OVERLAY_JS_SRC}"></script>`;

  const headInjections: string[] = [];
  if (!html.includes(`id="${NIMI_GRAMPS_CONFIG_SCRIPT_ID}"`)) {
    headInjections.push(configSnippet);
  }
  if (!html.includes(NIMI_OVERLAY_CSS_HREF)) {
    headInjections.push(cssSnippet);
  }

  if (headInjections.length > 0) {
    if (/<\/head>/iu.test(html)) {
      html = html.replace(/<\/head>/iu, `${headInjections.join('')}</head>`);
    } else {
      html = `${headInjections.join('')}${html}`;
    }
  }

  if (!html.includes(NIMI_OVERLAY_JS_SRC)) {
    if (/<\/body>/iu.test(html)) {
      html = html.replace(/<\/body>/iu, `${overlaySnippet}</body>`);
    } else {
      html = `${html}${overlaySnippet}`;
    }
  }

  return html;
}
