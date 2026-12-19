import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const GRAMPS_PROXY_PREFIX = '/_gramps_proxy';
export const INTERNAL_GRAMPS_COMPANION_ORIGIN = 'https://gramps-web.invalid';

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

const BLOCKED_METADATA_HOSTS = new Set([
  '0.0.0.0',
  '100.100.100.200',
  '169.254.169.254',
  '169.254.170.2',
  '::',
  '[::]',
  '[::ffff:169.254.169.254]',
  '[::ffff:a9fe:a9fe]',
  '[::ffff:a9fe:aa02]',
  '[fd00:ec2::254]',
  'fd00:ec2::254',
  'gramps-web.invalid',
  'instance-data',
  'metadata',
  'metadata.google.internal',
]);

const ALLOWED_METHODS = new Set(['DELETE', 'GET', 'HEAD', 'PATCH', 'POST', 'PUT']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 3;

export const CREDENTIAL_REQUEST_HEADERS = [
  'authorization',
  'cookie',
] as const;

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'accept-language',
  ...CREDENTIAL_REQUEST_HEADERS,
  'cache-control',
  'content-type',
  'if-modified-since',
  'if-none-match',
  'if-range',
  'range',
] as const;

const STRIPPED_RESPONSE_HEADERS = new Set([
  'clear-site-data',
  'connection',
  'content-security-policy',
  'content-security-policy-report-only',
  'keep-alive',
  'location',
  'proxy-authenticate',
  'proxy-authorization',
  'set-cookie',
  'set-cookie2',
  'strict-transport-security',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'x-frame-options',
]);

export interface GrampsSecretCipher {
  readonly isAvailable: () => boolean;
  readonly encrypt: (plaintext: string) => string;
  readonly decrypt: (ciphertext: string) => string;
}

export interface GrampsConnectionProfile {
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly serverName: string;
  readonly grampsVersion: string | null;
  readonly webApiVersion: string | null;
  readonly databaseType: string | null;
  readonly locale: string | null;
  readonly requiresAuth: boolean;
  readonly accessToken: string | null;
  readonly refreshToken: string | null;
  readonly connectedAt: string;
}

export interface PublicGrampsConnectionProfile {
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
}

export interface VerifiedGrampsServerConnection {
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

export interface GrampsProxyHandlerOptions {
  readonly allowlist: GrampsServerOriginAllowlist;
  readonly fetchImpl?: typeof fetch;
  readonly getActiveServerUrl?: () => string | null | undefined;
  readonly getAuthHeadersForOrigin?: (origin: string) => Record<string, string> | null;
  readonly onTokenResponse?: (
    targetOrigin: string,
    tokens: { readonly accessToken: string; readonly refreshToken?: string | null },
  ) => void;
  readonly rendererOrigin: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface ParsedGrampsProxyTarget {
  readonly targetOrigin: string;
  readonly targetUrl: URL;
}

export class GrampsProxyValidationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'GrampsProxyValidationError';
    this.statusCode = statusCode;
  }
}

export function validateGrampsToken(rawToken: unknown): string | null {
  if (rawToken === null || rawToken === undefined || rawToken === '') {
    return null;
  }
  if (typeof rawToken !== 'string') {
    throw new GrampsProxyValidationError('Gramps session token must be a string.');
  }
  const trimmed = rawToken.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.length > 8192 || hasControlChars(trimmed)) {
    throw new GrampsProxyValidationError('Gramps session token contains invalid characters.');
  }
  return trimmed;
}

export function validateGrampsServerOrigin(rawUrl: string): string {
  if (typeof rawUrl !== 'string') {
    throw new GrampsProxyValidationError('Gramps Web server URL must be a string.');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || hasControlChars(trimmed)) {
    throw new GrampsProxyValidationError(
      'Gramps Web server URL is empty or contains invalid characters.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new GrampsProxyValidationError(
      'Gramps Web server URL must be a valid absolute HTTP(S) URL.',
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new GrampsProxyValidationError(
      'Only http:// and https:// Gramps Web server URLs are allowed.',
    );
  }

  if (parsed.username || parsed.password) {
    throw new GrampsProxyValidationError('Gramps Web server URL must not embed credentials.');
  }

  if (isBlockedHostname(parsed.hostname)) {
    throw new GrampsProxyValidationError(
      `Gramps Web server host "${parsed.hostname}" is blocked by security policy.`,
      403,
    );
  }

  if (isGrampsProxyPathname(parsed.pathname)) {
    throw new GrampsProxyValidationError(
      'Gramps Web server URL cannot target the local proxy path.',
    );
  }

  return parsed.origin;
}

export function normalizeGrampsServerUrl(rawUrl: string): string {
  const origin = validateGrampsServerOrigin(rawUrl);
  const parsed = new URL(rawUrl.trim());
  if (parsed.search || parsed.hash) {
    throw new GrampsProxyValidationError(
      'Gramps Web server URL must not contain query parameters or hash fragments.',
    );
  }
  const cleanSubpath = parsed.pathname.replace(/\/+$/u, '').replace(/\/api$/iu, '');
  const subpath = cleanSubpath === '/' ? '' : cleanSubpath;
  return `${origin}${subpath}`;
}

export function toPublicGrampsConnectionProfile(
  profile: GrampsConnectionProfile,
): PublicGrampsConnectionProfile {
  return {
    serverUrl: profile.serverUrl,
    serverOrigin: profile.serverOrigin,
    serverName: profile.serverName,
    grampsVersion: profile.grampsVersion,
    webApiVersion: profile.webApiVersion,
    databaseType: profile.databaseType,
    locale: profile.locale,
    requiresAuth: profile.requiresAuth,
    authenticated: Boolean(profile.accessToken),
    connectedAt: profile.connectedAt,
  };
}

export class GrampsServerOriginAllowlist {
  private readonly origins = new Set<string>();
  private readonly storageFilePath: null | string;

  constructor(storageFilePath: null | string = null, initialUrls: readonly string[] = []) {
    this.storageFilePath = storageFilePath;
    for (const rawUrl of initialUrls) {
      try {
        this.origins.add(validateGrampsServerOrigin(rawUrl));
      } catch {
        // Ignore invalid initial entries.
      }
    }
  }

  async allowOrigin(rawUrl: string): Promise<string> {
    const canonical = validateGrampsServerOrigin(rawUrl);
    if (!this.origins.has(canonical)) {
      this.origins.add(canonical);
      await this.persist();
    }
    return canonical;
  }

  async clear(): Promise<void> {
    this.origins.clear();
    await this.persist();
  }

  isAllowed(origin: string): boolean {
    try {
      const canonical = validateGrampsServerOrigin(origin);
      return this.origins.has(canonical);
    } catch {
      return false;
    }
  }

  list(): readonly string[] {
    return [...this.origins].sort();
  }

  async load(): Promise<void> {
    if (!this.storageFilePath) {
      return;
    }
    try {
      const raw = await readFile(this.storageFilePath, 'utf8');
      const parsed = JSON.parse(raw) as { origins?: unknown };
      if (!Array.isArray(parsed?.origins)) {
        return;
      }
      this.origins.clear();
      for (const item of parsed.origins) {
        if (typeof item !== 'string') {
          continue;
        }
        try {
          this.origins.add(validateGrampsServerOrigin(item));
        } catch {
          // Skip invalid or retired origins.
        }
      }
    } catch {
      // Allowlist file does not exist yet on fresh install.
    }
  }

  async syncOrigins(rawUrls: readonly string[]): Promise<readonly string[]> {
    const next = new Set<string>();
    for (const item of rawUrls) {
      if (typeof item !== 'string' || !item.trim()) {
        continue;
      }
      next.add(validateGrampsServerOrigin(item));
    }
    this.origins.clear();
    for (const origin of next) {
      this.origins.add(origin);
    }
    await this.persist();
    return this.list();
  }

  private async persist(): Promise<void> {
    if (!this.storageFilePath) {
      return;
    }
    const dir = path.dirname(this.storageFilePath);
    await mkdir(dir, { mode: 0o700, recursive: true });
    await writeFile(
      this.storageFilePath,
      `${JSON.stringify({ origins: this.list() }, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
  }
}

interface StoredGrampsConnectionPayload {
  readonly serverUrl?: unknown;
  readonly serverName?: unknown;
  readonly grampsVersion?: unknown;
  readonly webApiVersion?: unknown;
  readonly databaseType?: unknown;
  readonly locale?: unknown;
  readonly requiresAuth?: unknown;
  readonly accessToken?: unknown;
  readonly accessTokenEncrypted?: unknown;
  readonly refreshToken?: unknown;
  readonly refreshTokenEncrypted?: unknown;
  readonly connectedAt?: unknown;
}

function cleanOptionalText(value: unknown, maxLen = 160): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.slice(0, maxLen);
}

export class GrampsConnectionStore {
  private profile: GrampsConnectionProfile | null = null;

  constructor(
    private readonly storageFilePath: string | null,
    private readonly allowlist: GrampsServerOriginAllowlist,
    private readonly cipher?: GrampsSecretCipher,
  ) {}

  get(): GrampsConnectionProfile | null {
    return this.profile;
  }

  getPublicProfile(): PublicGrampsConnectionProfile | null {
    return this.profile ? toPublicGrampsConnectionProfile(this.profile) : null;
  }

  getAuthHeadersForOrigin(origin: string): Record<string, string> | null {
    if (!this.profile?.accessToken) {
      return null;
    }
    try {
      const canonical = validateGrampsServerOrigin(origin);
      if (canonical !== this.profile.serverOrigin) {
        return null;
      }
      return {
        authorization: `Bearer ${this.profile.accessToken}`,
      };
    } catch {
      return null;
    }
  }

  getRefreshTokenForOrigin(origin: string): string | null {
    if (!this.profile?.refreshToken) {
      return null;
    }
    try {
      const canonical = validateGrampsServerOrigin(origin);
      return canonical === this.profile.serverOrigin ? this.profile.refreshToken : null;
    } catch {
      return null;
    }
  }

  async load(): Promise<GrampsConnectionProfile | null> {
    if (!this.storageFilePath) {
      return this.profile;
    }
    try {
      const raw = await readFile(this.storageFilePath, 'utf8');
      const parsed = JSON.parse(raw) as StoredGrampsConnectionPayload;
      const serverUrl = normalizeGrampsServerUrl(
        typeof parsed?.serverUrl === 'string' ? parsed.serverUrl : '',
      );
      const serverOrigin = new URL(serverUrl).origin;

      const accessToken = this.decodeSecret(parsed.accessTokenEncrypted, parsed.accessToken);
      const refreshToken = this.decodeSecret(parsed.refreshTokenEncrypted, parsed.refreshToken);

      this.profile = {
        serverUrl,
        serverOrigin,
        serverName: cleanOptionalText(parsed.serverName, 160) ?? new URL(serverOrigin).host,
        grampsVersion: cleanOptionalText(parsed.grampsVersion, 64),
        webApiVersion: cleanOptionalText(parsed.webApiVersion, 64),
        databaseType: cleanOptionalText(parsed.databaseType, 64),
        locale: cleanOptionalText(parsed.locale, 32),
        requiresAuth: parsed.requiresAuth === true,
        accessToken,
        refreshToken,
        connectedAt: cleanOptionalText(parsed.connectedAt, 64) ?? new Date().toISOString(),
      };
      await this.allowlist.syncOrigins([serverOrigin]);
      return this.profile;
    } catch {
      this.profile = null;
      return null;
    }
  }

  async save(input: {
    readonly serverUrl: string;
    readonly serverName?: string | null;
    readonly grampsVersion?: string | null;
    readonly webApiVersion?: string | null;
    readonly databaseType?: string | null;
    readonly locale?: string | null;
    readonly requiresAuth?: boolean;
    readonly accessToken?: string | null;
    readonly refreshToken?: string | null;
    readonly connectedAt?: string;
  }): Promise<GrampsConnectionProfile> {
    const serverUrl = normalizeGrampsServerUrl(input.serverUrl);
    const serverOrigin = new URL(serverUrl).origin;
    const accessToken = validateGrampsToken(input.accessToken);
    const refreshToken = validateGrampsToken(input.refreshToken);

    const next: GrampsConnectionProfile = {
      serverUrl,
      serverOrigin,
      serverName: cleanOptionalText(input.serverName, 160) ?? new URL(serverOrigin).host,
      grampsVersion: cleanOptionalText(input.grampsVersion, 64),
      webApiVersion: cleanOptionalText(input.webApiVersion, 64),
      databaseType: cleanOptionalText(input.databaseType, 64),
      locale: cleanOptionalText(input.locale, 32),
      requiresAuth: Boolean(input.requiresAuth),
      accessToken,
      refreshToken,
      connectedAt: cleanOptionalText(input.connectedAt, 64) ?? new Date().toISOString(),
    };

    this.profile = next;
    await this.allowlist.syncOrigins([serverOrigin]);
    await this.persistCurrent();
    return next;
  }

  async updateSessionTokens(
    targetOrigin: string,
    tokens: {
      readonly accessToken?: string | null;
      readonly refreshToken?: string | null;
    },
  ): Promise<boolean> {
    if (!this.profile) {
      return false;
    }
    let canonical: string;
    try {
      canonical = validateGrampsServerOrigin(targetOrigin);
    } catch {
      return false;
    }
    if (canonical !== this.profile.serverOrigin) {
      return false;
    }
    const nextAccess =
      tokens.accessToken !== undefined
        ? validateGrampsToken(tokens.accessToken)
        : this.profile.accessToken;
    const nextRefresh =
      tokens.refreshToken !== undefined
        ? validateGrampsToken(tokens.refreshToken)
        : this.profile.refreshToken;
    if (nextAccess === this.profile.accessToken && nextRefresh === this.profile.refreshToken) {
      return true;
    }
    this.profile = {
      ...this.profile,
      accessToken: nextAccess,
      refreshToken: nextRefresh,
    };
    await this.persistCurrent();
    return true;
  }

  async clearSessionTokens(): Promise<void> {
    if (!this.profile) {
      return;
    }
    if (!this.profile.accessToken && !this.profile.refreshToken) {
      return;
    }
    this.profile = {
      ...this.profile,
      accessToken: null,
      refreshToken: null,
    };
    await this.persistCurrent();
  }

  async clear(): Promise<void> {
    this.profile = null;
    await this.allowlist.clear();
    if (this.storageFilePath) {
      await rm(this.storageFilePath, { force: true });
    }
  }

  private decodeSecret(encryptedValue: unknown, plaintextValue: unknown): string | null {
    if (
      typeof encryptedValue === 'string'
      && encryptedValue.trim()
      && this.cipher?.isAvailable()
    ) {
      try {
        return validateGrampsToken(this.cipher.decrypt(encryptedValue));
      } catch {
        return null;
      }
    }
    if (typeof plaintextValue === 'string' && plaintextValue.trim()) {
      try {
        return validateGrampsToken(plaintextValue);
      } catch {
        return null;
      }
    }
    return null;
  }

  private async persistCurrent(): Promise<void> {
    if (!this.storageFilePath || !this.profile) {
      return;
    }
    const dir = path.dirname(this.storageFilePath);
    await mkdir(dir, { mode: 0o700, recursive: true });
    const canEncrypt = Boolean(this.cipher?.isAvailable());
    const accessSecret = this.profile.accessToken
      ? canEncrypt
        ? { accessTokenEncrypted: this.cipher!.encrypt(this.profile.accessToken) }
        : { accessToken: this.profile.accessToken }
      : {};
    const refreshSecret = this.profile.refreshToken
      ? canEncrypt
        ? { refreshTokenEncrypted: this.cipher!.encrypt(this.profile.refreshToken) }
        : { refreshToken: this.profile.refreshToken }
      : {};
    const diskPayload = {
      serverUrl: this.profile.serverUrl,
      serverName: this.profile.serverName,
      grampsVersion: this.profile.grampsVersion,
      webApiVersion: this.profile.webApiVersion,
      databaseType: this.profile.databaseType,
      locale: this.profile.locale,
      requiresAuth: this.profile.requiresAuth,
      ...accessSecret,
      ...refreshSecret,
      connectedAt: this.profile.connectedAt,
    };
    await writeFile(
      this.storageFilePath,
      `${JSON.stringify(diskPayload, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
  }
}

export function encodeGrampsProxyBaseUrl(rawServerUrl: string, proxyOrigin: string): string {
  const trimmed = rawServerUrl.trim();
  const normalizedProxyOrigin = new URL(proxyOrigin).origin;
  const existingPrefix = `${normalizedProxyOrigin}${GRAMPS_PROXY_PREFIX}/`;
  if (trimmed.startsWith(existingPrefix)) {
    return trimmed.replace(/\/+$/u, '');
  }

  const normalizedServerUrl = normalizeGrampsServerUrl(trimmed);
  const parsed = new URL(normalizedServerUrl);
  const scheme = parsed.protocol === 'https:' ? 'https' : 'http';
  const hostSegment = parsed.hostname.includes(':')
    ? encodeURIComponent(parsed.host)
    : parsed.host;
  const cleanSubpath = parsed.pathname.replace(/\/+$/u, '');
  const subpath = cleanSubpath === '/' ? '' : cleanSubpath;

  return `${normalizedProxyOrigin}${GRAMPS_PROXY_PREFIX}/${scheme}/${hostSegment}${subpath}`;
}

export function isGrampsProxyPathname(pathname: string): boolean {
  return pathname === GRAMPS_PROXY_PREFIX || pathname.startsWith(`${GRAMPS_PROXY_PREFIX}/`);
}

export function parseGrampsProxyRequestUrl(
  requestUrl: URL,
  activeServerUrl?: string | null,
): ParsedGrampsProxyTarget {
  const rawHref = requestUrl.href;
  if (hasControlChars(rawHref)) {
    throw new GrampsProxyValidationError('Proxy request URL contains control characters.');
  }

  const prefixWithSlash = `${GRAMPS_PROXY_PREFIX}/`;
  if (!requestUrl.pathname.startsWith(prefixWithSlash)) {
    throw new GrampsProxyValidationError('Invalid Gramps Web proxy path prefix.');
  }

  const remainder = requestUrl.pathname.slice(prefixWithSlash.length);
  const segments = remainder.split('/');
  const firstSegment = segments[0] ?? '';

  // Form 1: Explicit target origin `/_gramps_proxy/<http|https>/<host>/<rest>`
  if (firstSegment === 'http' || firstSegment === 'https') {
    const rawHostSegment = segments[1] ?? '';
    if (!rawHostSegment) {
      throw new GrampsProxyValidationError('Proxy target host segment is missing.');
    }

    let decodedHost: string;
    try {
      decodedHost = decodeURIComponent(rawHostSegment);
    } catch {
      throw new GrampsProxyValidationError(
        'Proxy target host segment has invalid percent-encoding.',
      );
    }

    if (!decodedHost || hasControlChars(decodedHost) || /[\\/?#@\s]/u.test(decodedHost)) {
      throw new GrampsProxyValidationError(
        'Proxy target host segment contains forbidden characters.',
      );
    }

    let candidateBase: URL;
    try {
      candidateBase = new URL(`${firstSegment}://${decodedHost}`);
    } catch {
      throw new GrampsProxyValidationError('Proxy target host is not a valid origin.');
    }

    if (
      candidateBase.host.toLowerCase() !== decodedHost.toLowerCase()
      || candidateBase.pathname !== '/'
    ) {
      throw new GrampsProxyValidationError(
        'Proxy target host failed canonical host verification.',
      );
    }

    const targetOrigin = validateGrampsServerOrigin(candidateBase.origin);
    const restSegments = segments.slice(2);
    const restPath = restSegments.length > 0 ? `/${restSegments.join('/')}` : '/';

    const targetUrl = new URL(targetOrigin);
    targetUrl.pathname = restPath;
    targetUrl.search = requestUrl.search;

    if (targetUrl.origin !== targetOrigin) {
      throw new GrampsProxyValidationError('Resolved target URL escaped target origin.');
    }

    return { targetOrigin, targetUrl };
  }

  // Reject scheme-like first segments that are neither http nor https
  if (['ftp', 'file', 'ws', 'wss', 'data', 'javascript'].includes(firstSegment.toLowerCase())) {
    throw new GrampsProxyValidationError('Proxy scheme segment must be http or https.');
  }

  // Form 2: Configured active-server relative path `/_gramps_proxy/api/...`
  if (!activeServerUrl || !activeServerUrl.trim()) {
    throw new GrampsProxyValidationError(
      'No Gramps Web API server is configured yet.',
      503,
    );
  }

  const normalizedBase = normalizeGrampsServerUrl(activeServerUrl);
  const baseParsed = new URL(normalizedBase);
  const targetOrigin = validateGrampsServerOrigin(baseParsed.origin);
  const baseSubpath = baseParsed.pathname.replace(/\/+$/u, '');
  const relativePath = remainder ? `/${remainder}` : '/';
  const joinedPath = baseSubpath && baseSubpath !== '/'
    ? `${baseSubpath}${relativePath}`
    : relativePath;

  const targetUrl = new URL(targetOrigin);
  targetUrl.pathname = joinedPath;
  targetUrl.search = requestUrl.search;

  if (targetUrl.origin !== targetOrigin) {
    throw new GrampsProxyValidationError('Resolved target URL escaped target origin.');
  }

  return { targetOrigin, targetUrl };
}

export async function handleGrampsProxyRequest(
  request: Request,
  options: GrampsProxyHandlerOptions,
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const secFetchSite = request.headers.get('sec-fetch-site');
  const requestOrigin = request.headers.get('origin');

  if (
    secFetchSite === 'cross-site'
    || (requestOrigin !== null && requestOrigin !== options.rendererOrigin)
  ) {
    return Response.json(
      { error: 'Cross-origin access to Gramps Web proxy is forbidden.' },
      { status: 403 },
    );
  }

  const method = request.method.toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }
  if (!ALLOWED_METHODS.has(method)) {
    return Response.json({ error: `Unsupported HTTP method: ${method}` }, { status: 405 });
  }

  let parsedTarget: ParsedGrampsProxyTarget;
  try {
    parsedTarget = parseGrampsProxyRequestUrl(
      new URL(request.url),
      options.getActiveServerUrl?.() ?? null,
    );
  } catch (error) {
    const status = error instanceof GrampsProxyValidationError ? error.statusCode : 400;
    const message = error instanceof Error ? error.message : 'Invalid Gramps Web proxy URL.';
    return Response.json({ error: message }, { status });
  }

  if (!options.allowlist.isAllowed(parsedTarget.targetOrigin)) {
    return Response.json(
      { error: 'Target Gramps Web server origin is not authorized.' },
      { status: 403 },
    );
  }

  const forwardedHeaders = new Headers();
  for (const headerName of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(headerName);
    if (value && !hasControlChars(value)) {
      forwardedHeaders.set(headerName, value);
    }
  }

  if (!forwardedHeaders.has('authorization') && options.getAuthHeadersForOrigin) {
    const activeAuthHeaders = options.getAuthHeadersForOrigin(parsedTarget.targetOrigin);
    if (activeAuthHeaders) {
      for (const [key, value] of Object.entries(activeAuthHeaders)) {
        if (value && !hasControlChars(value)) {
          forwardedHeaders.set(key, value);
        }
      }
    }
  }

  forwardedHeaders.set('accept-encoding', 'identity');

  const signals: AbortSignal[] = [request.signal];
  if (options.signal) {
    signals.push(options.signal);
  }
  if (options.timeoutMs && options.timeoutMs > 0) {
    signals.push(AbortSignal.timeout(options.timeoutMs));
  }
  const combinedSignal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

  const hasBody = method !== 'GET' && method !== 'HEAD';
  const bufferedBody = hasBody && request.body ? await request.arrayBuffer() : undefined;

  let currentUrl = parsedTarget.targetUrl;
  let currentMethod = method;
  let currentBody = bufferedBody;
  let upstream: Response | undefined;

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      upstream = await fetchImpl(currentUrl, {
        headers: forwardedHeaders,
        method: currentMethod,
        ...(currentBody !== undefined && currentMethod !== 'GET' && currentMethod !== 'HEAD'
          ? { body: currentBody }
          : {}),
        redirect: 'manual',
        signal: combinedSignal,
      });

      if (!REDIRECT_STATUSES.has(upstream.status)) {
        break;
      }

      const locationHeader = upstream.headers.get('location');
      void upstream.body?.cancel().catch(() => undefined);

      if (!locationHeader || hop === MAX_REDIRECT_HOPS) {
        return Response.json(
          { error: 'Upstream Gramps Web server returned an invalid or excessive redirect.' },
          { status: 502 },
        );
      }

      let nextUrl: URL;
      try {
        nextUrl = new URL(locationHeader, currentUrl);
        validateGrampsServerOrigin(nextUrl.origin);
      } catch (error) {
        const status = error instanceof GrampsProxyValidationError ? error.statusCode : 403;
        return Response.json(
          { error: 'Upstream redirect target was blocked by security policy.' },
          { status },
        );
      }

      if (!options.allowlist.isAllowed(nextUrl.origin)) {
        return Response.json(
          { error: 'Upstream redirect to an unconfigured server origin is forbidden.' },
          { status: 403 },
        );
      }

      if (
        upstream.status === 303
        || ((upstream.status === 301 || upstream.status === 302) && currentMethod === 'POST')
      ) {
        currentMethod = 'GET';
        currentBody = undefined;
        forwardedHeaders.delete('content-type');
      }

      if (nextUrl.origin !== currentUrl.origin) {
        if (currentBody !== undefined || (currentMethod !== 'GET' && currentMethod !== 'HEAD')) {
          return Response.json(
            { error: 'Upstream cross-origin redirect with request body is forbidden.' },
            { status: 403 },
          );
        }
        for (const headerName of CREDENTIAL_REQUEST_HEADERS) {
          forwardedHeaders.delete(headerName);
        }
      }

      currentUrl = nextUrl;
    }
  } catch (error) {
    if (combinedSignal?.aborted) {
      return new Response(null, { status: 499 });
    }
    return Response.json(
      {
        error:
          error instanceof Error
            ? `Unable to reach Gramps Web server: ${error.message}`
            : 'Unable to reach Gramps Web server.',
      },
      { status: 502 },
    );
  }

  if (!upstream) {
    return Response.json({ error: 'No response from Gramps Web server.' }, { status: 502 });
  }

  const hadContentEncoding = upstream.headers.has('content-encoding');
  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (STRIPPED_RESPONSE_HEADERS.has(lower) || lower.startsWith('access-control-')) {
      return;
    }
    if (hadContentEncoding && (lower === 'content-encoding' || lower === 'content-length')) {
      return;
    }
    responseHeaders.set(key, value);
  });

  responseHeaders.set('x-content-type-options', 'nosniff');
  if (!isMediaContentType(responseHeaders.get('content-type'))) {
    responseHeaders.set('content-security-policy', "sandbox; default-src 'none'");
  }

  const statusWithoutBody =
    upstream.status === 204 || upstream.status === 205 || upstream.status === 304;

  // Passively capture JWT session tokens from POST /api/token/ or /api/token/refresh/
  // strictly for the target origin so main-process integration.provide stays in sync.
  const isTokenEndpoint =
    currentMethod === 'POST'
    && upstream.status === 200
    && /\/api\/token(?:\/refresh)?\/?$/iu.test(currentUrl.pathname)
    && Boolean(options.onTokenResponse);

  if (isTokenEndpoint && !statusWithoutBody) {
    const rawText = await upstream.text();
    try {
      const parsed = JSON.parse(rawText) as {
        access_token?: unknown;
        refresh_token?: unknown;
      };
      if (typeof parsed?.access_token === 'string' && parsed.access_token.trim()) {
        options.onTokenResponse?.(currentUrl.origin, {
          accessToken: parsed.access_token.trim(),
          ...(typeof parsed.refresh_token === 'string' && parsed.refresh_token.trim()
            ? { refreshToken: parsed.refresh_token.trim() }
            : {}),
        });
      }
    } catch {
      // Ignore non-JSON bodies; pass original payload through untouched.
    }
    return new Response(rawText, {
      headers: responseHeaders,
      status: upstream.status,
    });
  }

  return new Response(statusWithoutBody ? null : upstream.body, {
    headers: responseHeaders,
    status: upstream.status,
  });
}

export async function verifyGrampsServerConnection(options: {
  readonly serverUrl: string;
  readonly accessToken?: string | null;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}): Promise<VerifiedGrampsServerConnection> {
  const serverUrl = normalizeGrampsServerUrl(options.serverUrl);
  const serverOrigin = new URL(serverUrl).origin;
  const accessToken = validateGrampsToken(options.accessToken);

  const allowlist = new GrampsServerOriginAllowlist(null, [serverOrigin]);
  const proxyBase = encodeGrampsProxyBaseUrl(serverUrl, INTERNAL_GRAMPS_COMPANION_ORIGIN);
  const proxyOptions: GrampsProxyHandlerOptions = {
    allowlist,
    fetchImpl: options.fetchImpl,
    getAuthHeadersForOrigin: accessToken
      ? (origin) => (origin === serverOrigin ? { authorization: `Bearer ${accessToken}` } : null)
      : undefined,
    rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
    timeoutMs: options.timeoutMs ?? 15_000,
  };

  const metadataRes = await handleGrampsProxyRequest(
    new Request(`${proxyBase}/api/metadata/`, {
      headers: {
        accept: 'application/json',
        origin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
      },
      method: 'GET',
    }),
    proxyOptions,
  );

  const contentType = (metadataRes.headers.get('content-type') || '').toLowerCase();
  const payload = await safeReadJson(metadataRes);

  if (metadataRes.status === 401 || metadataRes.status === 403) {
    const looksLikeJsonApi =
      contentType.includes('application/json')
      || (payload !== null && typeof payload === 'object');
    if (!looksLikeJsonApi) {
      throw new GrampsProxyValidationError(
        `Server rejected GET /api/metadata/ with HTTP ${metadataRes.status} (non-JSON response).`,
        metadataRes.status,
      );
    }
    return {
      serverUrl,
      serverOrigin,
      serverName: new URL(serverOrigin).host,
      grampsVersion: null,
      webApiVersion: null,
      databaseType: null,
      locale: null,
      requiresAuth: true,
      metadataStatus: metadataRes.status,
    };
  }

  if (!metadataRes.ok) {
    const detail = extractErrorMessage(payload);
    throw new GrampsProxyValidationError(
      `Gramps Web API metadata check failed (HTTP ${metadataRes.status})${detail ? `: ${detail}` : ''}.`,
      metadataRes.status,
    );
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new GrampsProxyValidationError(
      'GET /api/metadata/ did not return a valid Gramps Web API JSON object.',
      502,
    );
  }

  const record = payload as Record<string, unknown>;
  const grampsObj = asRecord(record.gramps);
  const webApiObj = asRecord(record.gramps_webapi);
  const databaseObj = asRecord(record.database);
  const localeObj = asRecord(record.locale);
  const serverObj = asRecord(record.server);

  if (!grampsObj && !webApiObj && !databaseObj && !serverObj) {
    throw new GrampsProxyValidationError(
      'Endpoint responded to GET /api/metadata/, but it does not match the Gramps Web API metadata schema.',
      502,
    );
  }

  return {
    serverUrl,
    serverOrigin,
    serverName: cleanOptionalText(databaseObj?.name, 160) ?? new URL(serverOrigin).host,
    grampsVersion: cleanOptionalText(grampsObj?.version, 64),
    webApiVersion: cleanOptionalText(webApiObj?.version, 64),
    databaseType: cleanOptionalText(databaseObj?.type, 64),
    locale: cleanOptionalText(localeObj?.language, 32),
    requiresAuth: Boolean(accessToken),
    metadataStatus: metadataRes.status,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

async function safeReadJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function extractErrorMessage(payload: unknown): string {
  const rec = asRecord(payload);
  if (!rec) return '';
  if (typeof rec.msg === 'string' && rec.msg.trim()) return rec.msg.trim();
  if (typeof rec.message === 'string' && rec.message.trim()) return rec.message.trim();
  if (typeof rec.error === 'string' && rec.error.trim()) return rec.error.trim();
  const nested = asRecord(rec.error);
  if (nested && typeof nested.message === 'string' && nested.message.trim()) {
    return nested.message.trim();
  }
  return '';
}

function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  if (BLOCKED_METADATA_HOSTS.has(normalized)) {
    return true;
  }
  if (normalized.endsWith('.invalid')) {
    return true;
  }
  if (normalized.startsWith('169.254.')) {
    return true;
  }
  if (
    normalized.startsWith('[fe80:')
    || normalized.startsWith('fe80:')
    || normalized.startsWith('[::ffff:a9fe:')
  ) {
    return true;
  }
  return false;
}

function isMediaContentType(contentType: null | string): boolean {
  if (!contentType) {
    return false;
  }
  const lower = contentType.trim().toLowerCase();
  return lower.startsWith('audio/') || lower.startsWith('image/') || lower.startsWith('video/');
}
