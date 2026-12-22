import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const GRAMPS_PROXY_PREFIX = '/_gramps_proxy';
export const INTERNAL_GRAMPS_COMPANION_ORIGIN = 'https://gramps-web.invalid';
export const GRAMPS_CONNECTION_ID_HEADER = 'x-gramps-connection-id';
export const RENDERER_REFRESH_TOKEN_SENTINEL = 'nimi-main-process-refresh';
export const RENDERER_ID_TOKEN_SENTINEL = 'nimi-main-process-id-token';

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

const fileWriteQueues = new Map<string, Promise<void>>();
let atomicWriteNonceCounter = 0;

function canonicalFileQueueKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

class AsyncFifoMutex {
  private tail: Promise<void> = Promise.resolve();

  run<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.tail.then(operation, operation);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}

function serializeFileOperation<T>(filePath: string, operation: () => Promise<T>): Promise<T> {
  const key = canonicalFileQueueKey(filePath);
  const previous = fileWriteQueues.get(key) ?? Promise.resolve();
  const run = previous.then(operation, operation);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  fileWriteQueues.set(key, tail);
  tail.finally(() => {
    if (fileWriteQueues.get(key) === tail) {
      fileWriteQueues.delete(key);
    }
  });
  return run;
}

async function serializedReadFile(filePath: string): Promise<string> {
  return serializeFileOperation(filePath, () => readFile(filePath, 'utf8'));
}

async function atomicWriteFile0600(filePath: string, content: string): Promise<void> {
  return serializeFileOperation(filePath, async () => {
    const dir = path.dirname(filePath);
    await mkdir(dir, { mode: 0o700, recursive: true });
    atomicWriteNonceCounter = (atomicWriteNonceCounter + 1) % 1_000_000_000;
    const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${atomicWriteNonceCounter}-${randomUUID()}`;
    try {
      await writeFile(tempPath, content, { encoding: 'utf8', mode: 0o600 });
      await rename(tempPath, filePath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  });
}

async function serializedRemoveFile(filePath: string): Promise<void> {
  return serializeFileOperation(filePath, async () => {
    await rm(filePath, { force: true });
  });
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
const MUTATING_METHODS = new Set(['DELETE', 'PATCH', 'POST', 'PUT']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 3;

export const CREDENTIAL_REQUEST_HEADERS = [
  'authorization',
  'cookie',
  'proxy-authorization',
  'x-api-key',
  'x-auth-token',
  'x-gramps-token',
] as const;

export const CREDENTIAL_QUERY_KEYS = new Set([
  'access_token',
  'api_key',
  'apikey',
  'auth',
  'authorization',
  'id_token',
  'jwt',
  'key',
  'password',
  'pw',
  'refresh_token',
  'secret',
  'session',
  'session_token',
  'token',
  'x-api-key',
  'x_api_key',
]);

const NON_CREDENTIAL_FORWARDED_HEADERS = [
  'accept',
  'accept-language',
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

const SAFE_RENDERER_JWT_CLAIM_KEYS = [
  'sub',
  'tree',
  'permissions',
  'exp',
  'iat',
  'nbf',
  'fresh',
  'oidc_provider',
  'role',
] as const;

export type GrampsReconnectReason =
  | 'legacy-plaintext-purged'
  | 'encryption-unavailable'
  | 'session-only-reconnect';

export interface GrampsReconnectHint {
  readonly serverUrl: string;
  readonly serverName: string;
  readonly reason: GrampsReconnectReason;
}

export interface GrampsSecretCipher {
  readonly isAvailable: () => boolean;
  readonly encrypt: (plaintext: string) => string;
  readonly decrypt: (ciphertext: string) => string;
}

export interface GrampsConnectionProfile {
  readonly connectionId: string;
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
  readonly idToken: string | null;
  readonly connectedAt: string;
  readonly sessionOnly: boolean;
}

export interface PublicGrampsConnectionProfile {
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

export interface GrampsOriginAllowlistLike {
  isAllowed(origin: string): boolean;
}

export interface GrampsProxyHandlerOptions {
  readonly allowlist: GrampsOriginAllowlistLike;
  readonly fetchImpl?: typeof fetch;
  readonly getActiveConnectionId?: () => string | null;
  readonly getActiveServerBasePath?: (origin: string) => string | null;
  readonly getActiveServerOrigin?: () => string | null;
  readonly getActiveServerUrl?: () => string | null | undefined;
  readonly getAuthHeadersForOrigin?: (
    origin: string,
    connectionId?: string | null,
  ) => Record<string, string> | null;
  readonly getIdTokenForOrigin?: (
    origin: string,
    connectionId?: string | null,
  ) => string | null;
  readonly getRefreshAuthHeadersForOrigin?: (
    origin: string,
    connectionId?: string | null,
  ) => Record<string, string> | null;
  readonly onTokenResponse?: (
    targetOrigin: string,
    connectionId: string | null,
    tokens: {
      readonly accessToken?: string | null;
      readonly refreshToken?: string | null;
      readonly idToken?: string | null;
    },
  ) => void | boolean | Promise<void | boolean>;
  readonly redactTokenResponses?: boolean;
  readonly rendererOrigin: string;
  readonly requireConnectionId?: boolean;
  readonly requireConnectionIdForMutations?: boolean;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface ParsedGrampsProxyTarget {
  readonly targetOrigin: string;
  readonly targetUrl: URL;
  readonly canonicalPathSegments: readonly string[];
  readonly canonicalPathname: string;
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

export function parseCanonicalPathSegments(rawPathname: string): readonly string[] {
  if (typeof rawPathname !== 'string' || hasControlChars(rawPathname)) {
    throw new GrampsProxyValidationError('Proxy target path contains control characters.', 400);
  }
  if (rawPathname.includes('\\')) {
    throw new GrampsProxyValidationError('Proxy target path contains forbidden characters.', 400);
  }

  const trimmedStart = rawPathname.startsWith('/') ? rawPathname.slice(1) : rawPathname;
  if (trimmedStart === '') {
    return [];
  }

  const rawSegments = trimmedStart.split('/');
  const canonical: string[] = [];

  for (let i = 0; i < rawSegments.length; i += 1) {
    const rawSegment = rawSegments[i] ?? '';
    if (rawSegment === '') {
      if (i === rawSegments.length - 1) {
        continue;
      }
      throw new GrampsProxyValidationError('Proxy target path contains empty segments.', 400);
    }

    if (/%2f|%5c/iu.test(rawSegment)) {
      throw new GrampsProxyValidationError(
        'Proxy target path segment contains encoded path separators.',
        400,
      );
    }

    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSegment);
    } catch {
      throw new GrampsProxyValidationError(
        'Proxy target path segment has invalid percent-encoding.',
        400,
      );
    }

    if (decoded.includes('\0') || hasControlChars(decoded)) {
      throw new GrampsProxyValidationError(
        'Proxy target path segment contains control characters.',
        400,
      );
    }

    if (decoded.includes('/') || decoded.includes('\\')) {
      throw new GrampsProxyValidationError(
        'Proxy target path segment contains forbidden path separators.',
        400,
      );
    }

    if (decoded === '.' || decoded === '..') {
      throw new GrampsProxyValidationError(
        'Proxy target path must not contain dot traversal segments.',
        400,
      );
    }

    canonical.push(decoded);
  }

  return canonical;
}

function buildCanonicalPathname(
  segments: readonly string[],
  preserveTrailingSlash = false,
): string {
  if (segments.length === 0) {
    return '/';
  }
  const encoded = `/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;
  return preserveTrailingSlash ? `${encoded}/` : encoded;
}

function isPathnameWithinBase(pathname: string, configuredBasePathname: string): boolean {
  const segments = parseCanonicalPathSegments(pathname);
  const baseSegments = parseCanonicalPathSegments(configuredBasePathname);
  return (
    segments.length >= baseSegments.length
    && baseSegments.every((seg, idx) => segments[idx] === seg)
  );
}

export function stripQueryCredentials(
  url: URL,
  options: { readonly preserveKeys?: ReadonlySet<string> } = {},
): void {
  const keysToDelete: string[] = [];
  for (const key of url.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (CREDENTIAL_QUERY_KEYS.has(lower) && !options.preserveKeys?.has(lower)) {
      keysToDelete.push(key);
    }
  }
  for (const key of keysToDelete) {
    url.searchParams.delete(key);
  }
}

function stripCrossOriginQueryCredentials(sourceUrl: URL, targetUrl: URL): void {
  const sourceCredentialValues = new Set<string>();
  for (const [key, value] of sourceUrl.searchParams.entries()) {
    if (CREDENTIAL_QUERY_KEYS.has(key.toLowerCase()) && value.trim()) {
      sourceCredentialValues.add(value);
    }
  }

  const keysToDelete: string[] = [];
  for (const [key, value] of targetUrl.searchParams.entries()) {
    const lower = key.toLowerCase();
    if (CREDENTIAL_QUERY_KEYS.has(lower) || sourceCredentialValues.has(value)) {
      keysToDelete.push(key);
    }
  }
  for (const key of keysToDelete) {
    targetUrl.searchParams.delete(key);
  }
}

/**
 * Projects ONLY non-secret UI claims (`sub`, `tree`, `permissions`, `exp`, `fresh`,
 * `oidc_provider`, etc.) from a Gramps Web JWT into an unsigned placeholder JWT so
 * upstream `jwtDecode()` renders permissions and tree context without ever exposing
 * real JWT signatures or refresh tokens to the renderer or localStorage.
 */
export function createRendererClaimsProjectionJwt(rawAccessToken: string | null): string | null {
  if (!rawAccessToken) {
    return null;
  }
  const parts = rawAccessToken.split('.');
  const safeClaims: Record<string, unknown> = {
    nimi_managed: true,
  };
  if (parts.length >= 2 && parts[1]) {
    try {
      const decoded = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as unknown;
      if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
        const rec = decoded as Record<string, unknown>;
        for (const key of SAFE_RENDERER_JWT_CLAIM_KEYS) {
          if (rec[key] !== undefined) {
            safeClaims[key] = rec[key];
          }
        }
      }
    } catch {
      // Opaque non-JWT access token; keep non-secret marker claim only.
    }
  }
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(safeClaims)).toString('base64url');
  return `${header}.${body}.nimi-main-process-managed`;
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
  const canonicalSegments = parseCanonicalPathSegments(parsed.pathname);
  const trimmedSegments =
    canonicalSegments.length > 0
    && canonicalSegments[canonicalSegments.length - 1]?.toLowerCase() === 'api'
      ? canonicalSegments.slice(0, -1)
      : canonicalSegments;
  const subpath = trimmedSegments.length > 0 ? buildCanonicalPathname(trimmedSegments, false) : '';
  return `${origin}${subpath}`;
}

export function toPublicGrampsConnectionProfile(
  profile: GrampsConnectionProfile,
): PublicGrampsConnectionProfile {
  return {
    connectionId: profile.connectionId,
    serverUrl: profile.serverUrl,
    serverOrigin: profile.serverOrigin,
    serverName: profile.serverName,
    grampsVersion: profile.grampsVersion,
    webApiVersion: profile.webApiVersion,
    databaseType: profile.databaseType,
    locale: profile.locale,
    requiresAuth: profile.requiresAuth,
    authenticated: Boolean(profile.accessToken),
    hasRefreshSession: Boolean(profile.refreshToken),
    hasIdSession: Boolean(profile.idToken),
    sessionClaimsToken: createRendererClaimsProjectionJwt(profile.accessToken),
    sessionOnly: profile.sessionOnly,
    connectedAt: profile.connectedAt,
  };
}

export class GrampsServerOriginAllowlist {
  private readonly origins = new Set<string>();
  private readonly storageFilePath: null | string;
  private readonly mutex = new AsyncFifoMutex();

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
    return this.mutex.run(async () => {
      const canonical = validateGrampsServerOrigin(rawUrl);
      if (!this.origins.has(canonical)) {
        this.origins.add(canonical);
        await this.persist();
      }
      return canonical;
    });
  }

  async clear(): Promise<void> {
    return this.mutex.run(async () => {
      this.origins.clear();
      await this.persist([]);
    });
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
    return this.mutex.run(async () => {
      if (!this.storageFilePath) {
        return;
      }
      try {
        const raw = await serializedReadFile(this.storageFilePath);
        const parsed = JSON.parse(raw) as { origins?: unknown };
        if (!Array.isArray(parsed?.origins)) {
          this.origins.clear();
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
        this.origins.clear();
      }
    });
  }

  async syncOrigins(
    rawUrls: readonly string[],
    options: { readonly persistEmptyOnDisk?: boolean } = {},
  ): Promise<readonly string[]> {
    return this.mutex.run(async () => {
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
      await this.persist(options.persistEmptyOnDisk ? [] : this.list());
      return this.list();
    });
  }

  private async persist(overrideOrigins?: readonly string[]): Promise<void> {
    if (!this.storageFilePath) {
      return;
    }
    const originsToPersist = overrideOrigins ?? this.list();
    await atomicWriteFile0600(
      this.storageFilePath,
      `${JSON.stringify({ origins: originsToPersist }, null, 2)}\n`,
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
  readonly idToken?: unknown;
  readonly idTokenEncrypted?: unknown;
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
  private reconnectHint: GrampsReconnectHint | null = null;
  private readonly mutex = new AsyncFifoMutex();
  private readonly storageFilePath: string | null;
  private readonly allowlist: GrampsServerOriginAllowlist;
  private readonly cipher?: GrampsSecretCipher;

  constructor(
    storageFilePath: string | null,
    allowlist: GrampsServerOriginAllowlist,
    cipher?: GrampsSecretCipher,
  ) {
    this.storageFilePath = storageFilePath;
    this.allowlist = allowlist;
    this.cipher = cipher;
  }

  get(): GrampsConnectionProfile | null {
    return this.profile;
  }

  getPublicProfile(): PublicGrampsConnectionProfile | null {
    return this.profile ? toPublicGrampsConnectionProfile(this.profile) : null;
  }

  getReconnectHint(): GrampsReconnectHint | null {
    return this.reconnectHint;
  }

  getActiveConnectionId(): string | null {
    return this.profile?.connectionId ?? null;
  }

  getActiveServerOrigin(): string | null {
    return this.profile?.serverOrigin ?? null;
  }

  getBasePathnameForOrigin(origin: string): string | null {
    if (!this.profile) {
      return null;
    }
    try {
      const canonical = validateGrampsServerOrigin(origin);
      if (canonical !== this.profile.serverOrigin) {
        return null;
      }
      return new URL(this.profile.serverUrl).pathname;
    } catch {
      return null;
    }
  }

  getAuthHeadersForOrigin(
    origin: string,
    expectedConnectionId?: string | null,
  ): Record<string, string> | null {
    if (!this.profile?.accessToken) {
      return null;
    }
    if (
      expectedConnectionId !== undefined
      && expectedConnectionId !== null
      && expectedConnectionId !== this.profile.connectionId
    ) {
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

  getRefreshTokenForOrigin(
    origin: string,
    expectedConnectionId?: string | null,
  ): string | null {
    if (!this.profile?.refreshToken) {
      return null;
    }
    if (
      expectedConnectionId !== undefined
      && expectedConnectionId !== null
      && expectedConnectionId !== this.profile.connectionId
    ) {
      return null;
    }
    try {
      const canonical = validateGrampsServerOrigin(origin);
      return canonical === this.profile.serverOrigin ? this.profile.refreshToken : null;
    } catch {
      return null;
    }
  }

  getRefreshAuthHeadersForOrigin(
    origin: string,
    expectedConnectionId?: string | null,
  ): Record<string, string> | null {
    const refreshToken = this.getRefreshTokenForOrigin(origin, expectedConnectionId);
    if (!refreshToken) {
      return null;
    }
    return {
      authorization: `Bearer ${refreshToken}`,
    };
  }

  getIdTokenForOrigin(
    origin: string,
    expectedConnectionId?: string | null,
  ): string | null {
    if (!this.profile?.idToken) {
      return null;
    }
    if (
      expectedConnectionId !== undefined
      && expectedConnectionId !== null
      && expectedConnectionId !== this.profile.connectionId
    ) {
      return null;
    }
    try {
      const canonical = validateGrampsServerOrigin(origin);
      return canonical === this.profile.serverOrigin ? this.profile.idToken : null;
    } catch {
      return null;
    }
  }

  async load(): Promise<GrampsConnectionProfile | null> {
    return this.mutex.run(async () => {
      if (!this.storageFilePath) {
        await this.allowlist.syncOrigins(this.profile ? [this.profile.serverOrigin] : []);
        return this.profile;
      }

      let raw: string;
      try {
        raw = await serializedReadFile(this.storageFilePath);
      } catch {
        this.profile = null;
        this.reconnectHint = null;
        await this.allowlist.syncOrigins([]);
        return null;
      }

      try {
        const parsed = JSON.parse(raw) as StoredGrampsConnectionPayload;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new GrampsProxyValidationError('Stored Gramps connection payload is invalid.');
        }

        const serverUrl = normalizeGrampsServerUrl(
          typeof parsed.serverUrl === 'string' ? parsed.serverUrl : '',
        );
        const serverOrigin = new URL(serverUrl).origin;
        const serverName = cleanOptionalText(parsed.serverName, 160) ?? new URL(serverOrigin).host;
        const grampsVersion = cleanOptionalText(parsed.grampsVersion, 64);
        const webApiVersion = cleanOptionalText(parsed.webApiVersion, 64);
        const databaseType = cleanOptionalText(parsed.databaseType, 64);
        const locale = cleanOptionalText(parsed.locale, 32);
        const requiresAuth = parsed.requiresAuth === true;
        const connectedAt = cleanOptionalText(parsed.connectedAt, 64) ?? new Date().toISOString();

        const hasLegacyPlaintext =
          'accessToken' in parsed || 'refreshToken' in parsed || 'idToken' in parsed;
        const encryptedAccessRaw =
          typeof parsed.accessTokenEncrypted === 'string' && parsed.accessTokenEncrypted.trim()
            ? parsed.accessTokenEncrypted.trim()
            : null;
        const encryptedRefreshRaw =
          typeof parsed.refreshTokenEncrypted === 'string' && parsed.refreshTokenEncrypted.trim()
            ? parsed.refreshTokenEncrypted.trim()
            : null;
        const encryptedIdRaw =
          typeof parsed.idTokenEncrypted === 'string' && parsed.idTokenEncrypted.trim()
            ? parsed.idTokenEncrypted.trim()
            : null;
        const hasEncryptedSecrets = Boolean(
          encryptedAccessRaw || encryptedRefreshRaw || encryptedIdRaw,
        );

        // Fail closed: NEVER accept plaintext tokens from disk; only decrypt safeStorage ciphertext.
        const accessToken = this.decryptProtectedSecret(encryptedAccessRaw);
        const refreshToken = this.decryptProtectedSecret(encryptedRefreshRaw);
        const idToken = this.decryptProtectedSecret(encryptedIdRaw);

        // Purge any legacy plaintext secret keys from disk immediately while preserving
        // non-sensitive server metadata (and valid encrypted blobs if still present).
        if (hasLegacyPlaintext) {
          await this.writeDiskPayload({
            serverUrl,
            serverName,
            grampsVersion,
            webApiVersion,
            databaseType,
            locale,
            requiresAuth,
            ...(accessToken && encryptedAccessRaw
              ? { accessTokenEncrypted: encryptedAccessRaw }
              : {}),
            ...(refreshToken && encryptedRefreshRaw
              ? { refreshTokenEncrypted: encryptedRefreshRaw }
              : {}),
            ...(idToken && encryptedIdRaw ? { idTokenEncrypted: encryptedIdRaw } : {}),
            connectedAt,
          });
        }

        this.profile = {
          connectionId: randomUUID(),
          serverUrl,
          serverOrigin,
          serverName,
          grampsVersion,
          webApiVersion,
          databaseType,
          locale,
          requiresAuth,
          accessToken,
          refreshToken,
          idToken,
          connectedAt,
          sessionOnly: false,
        };

        if (!accessToken && !refreshToken) {
          if (hasLegacyPlaintext) {
            this.reconnectHint = {
              serverUrl,
              serverName,
              reason: 'legacy-plaintext-purged',
            };
          } else if (hasEncryptedSecrets) {
            this.reconnectHint = {
              serverUrl,
              serverName,
              reason: 'encryption-unavailable',
            };
          } else if (requiresAuth) {
            this.reconnectHint = {
              serverUrl,
              serverName,
              reason: 'session-only-reconnect',
            };
          } else {
            this.reconnectHint = null;
          }
        } else {
          this.reconnectHint = null;
        }

        await this.allowlist.syncOrigins([serverOrigin]);
        return this.profile;
      } catch {
        if (
          raw.includes('accessToken')
          || raw.includes('refreshToken')
          || raw.includes('idToken')
        ) {
          await serializedRemoveFile(this.storageFilePath).catch(() => undefined);
        }
        this.profile = null;
        this.reconnectHint = null;
        await this.allowlist.syncOrigins([]);
        return null;
      }
    });
  }

  async save(
    input: {
      readonly serverUrl: string;
      readonly serverName?: string | null;
      readonly grampsVersion?: string | null;
      readonly webApiVersion?: string | null;
      readonly databaseType?: string | null;
      readonly locale?: string | null;
      readonly requiresAuth?: boolean;
      readonly accessToken?: string | null;
      readonly refreshToken?: string | null;
      readonly idToken?: string | null;
      readonly connectedAt?: string;
    },
    options: { readonly shouldCommit?: () => boolean } = {},
  ): Promise<GrampsConnectionProfile> {
    return this.mutex.run(async () => {
      if (options.shouldCommit && !options.shouldCommit()) {
        throw new GrampsProxyValidationError(
          'Gramps Web server connection changed while saving. Please retry.',
          409,
        );
      }

      const serverUrl = normalizeGrampsServerUrl(input.serverUrl);
      const serverOrigin = new URL(serverUrl).origin;
      const accessToken = validateGrampsToken(input.accessToken);
      const refreshToken = validateGrampsToken(input.refreshToken);
      const idToken = validateGrampsToken(input.idToken);

      const encrypted = this.encryptSecretsForDisk({ accessToken, refreshToken, idToken });
      const next: GrampsConnectionProfile = {
        connectionId: randomUUID(),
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
        idToken,
        connectedAt: cleanOptionalText(input.connectedAt, 64) ?? new Date().toISOString(),
        sessionOnly: encrypted.sessionOnly,
      };

      await this.persistSnapshot(next, encrypted.fields);
      await this.allowlist.syncOrigins([serverOrigin]);
      this.profile = next;
      this.reconnectHint = null;
      return next;
    });
  }

  async updateSessionTokens(
    targetOrigin: string,
    tokens: {
      readonly accessToken?: string | null;
      readonly refreshToken?: string | null;
      readonly idToken?: string | null;
    },
    expectedConnectionId?: string | null,
  ): Promise<boolean> {
    return this.mutex.run(async () => {
      if (!this.profile) {
        return false;
      }
      if (
        expectedConnectionId !== undefined
        && expectedConnectionId !== null
        && expectedConnectionId !== this.profile.connectionId
      ) {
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
      const nextId =
        tokens.idToken !== undefined
          ? validateGrampsToken(tokens.idToken)
          : this.profile.idToken;

      const encrypted = this.encryptSecretsForDisk({
        accessToken: nextAccess,
        refreshToken: nextRefresh,
        idToken: nextId,
      });

      const nextProfile: GrampsConnectionProfile = {
        ...this.profile,
        accessToken: nextAccess,
        refreshToken: nextRefresh,
        idToken: nextId,
        sessionOnly: encrypted.sessionOnly,
      };
      await this.persistSnapshot(nextProfile, encrypted.fields);
      this.profile = nextProfile;
      this.reconnectHint = null;
      return true;
    });
  }

  async clearSessionTokens(expectedConnectionId?: string | null): Promise<boolean> {
    return this.mutex.run(async () => {
      if (!this.profile) {
        return false;
      }
      if (
        expectedConnectionId !== undefined
        && expectedConnectionId !== null
        && expectedConnectionId !== this.profile.connectionId
      ) {
        return false;
      }
      const nextProfile: GrampsConnectionProfile = {
        ...this.profile,
        accessToken: null,
        refreshToken: null,
        idToken: null,
        sessionOnly: false,
      };
      await this.persistSnapshot(nextProfile, {});
      this.profile = nextProfile;
      this.reconnectHint = null;
      return true;
    });
  }

  async clear(): Promise<void> {
    return this.mutex.run(async () => {
      this.profile = null;
      this.reconnectHint = null;
      await this.allowlist.clear();
      if (this.storageFilePath) {
        await serializedRemoveFile(this.storageFilePath);
      }
    });
  }

  private decryptProtectedSecret(encryptedValue: string | null): string | null {
    if (!encryptedValue || !this.cipher?.isAvailable()) {
      return null;
    }
    try {
      return validateGrampsToken(this.cipher.decrypt(encryptedValue));
    } catch {
      return null;
    }
  }

  private encryptSecretsForDisk(secrets: {
    readonly accessToken: string | null;
    readonly refreshToken: string | null;
    readonly idToken: string | null;
  }): {
    readonly sessionOnly: boolean;
    readonly fields: Record<string, string>;
  } {
    const hasAnySecret = Boolean(secrets.accessToken || secrets.refreshToken || secrets.idToken);
    if (!hasAnySecret) {
      return { sessionOnly: false, fields: {} };
    }
    if (!this.cipher?.isAvailable()) {
      // Fail closed to session-only memory: NEVER write plaintext secrets to disk.
      return { sessionOnly: true, fields: {} };
    }
    try {
      const fields: Record<string, string> = {};
      if (secrets.accessToken) {
        const encryptedAccess = this.cipher.encrypt(secrets.accessToken);
        if (typeof encryptedAccess !== 'string' || !encryptedAccess.trim()) {
          return { sessionOnly: true, fields: {} };
        }
        fields.accessTokenEncrypted = encryptedAccess.trim();
      }
      if (secrets.refreshToken) {
        const encryptedRefresh = this.cipher.encrypt(secrets.refreshToken);
        if (typeof encryptedRefresh !== 'string' || !encryptedRefresh.trim()) {
          return { sessionOnly: true, fields: {} };
        }
        fields.refreshTokenEncrypted = encryptedRefresh.trim();
      }
      if (secrets.idToken) {
        const encryptedId = this.cipher.encrypt(secrets.idToken);
        if (typeof encryptedId !== 'string' || !encryptedId.trim()) {
          return { sessionOnly: true, fields: {} };
        }
        fields.idTokenEncrypted = encryptedId.trim();
      }
      return { sessionOnly: false, fields };
    } catch {
      return { sessionOnly: true, fields: {} };
    }
  }

  private async writeDiskPayload(payload: Record<string, unknown>): Promise<void> {
    if (!this.storageFilePath) {
      return;
    }
    await atomicWriteFile0600(this.storageFilePath, `${JSON.stringify(payload, null, 2)}\n`);
  }

  private async persistSnapshot(
    snapshot: GrampsConnectionProfile,
    encryptedFields: Record<string, string>,
  ): Promise<void> {
    if (!this.storageFilePath) {
      return;
    }
    // NEVER write plaintext accessToken, refreshToken, or idToken to disk.
    await this.writeDiskPayload({
      serverUrl: snapshot.serverUrl,
      serverName: snapshot.serverName,
      grampsVersion: snapshot.grampsVersion,
      webApiVersion: snapshot.webApiVersion,
      databaseType: snapshot.databaseType,
      locale: snapshot.locale,
      requiresAuth: snapshot.requiresAuth,
      ...encryptedFields,
      connectedAt: snapshot.connectedAt,
    });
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
    const rawRestPath = restSegments.length > 0 ? `/${restSegments.join('/')}` : '/';
    const preserveTrailingSlash = rawRestPath.length > 1 && rawRestPath.endsWith('/');
    const canonicalPathSegments = parseCanonicalPathSegments(rawRestPath);
    const canonicalPathname = buildCanonicalPathname(canonicalPathSegments, preserveTrailingSlash);

    const targetUrl = new URL(targetOrigin);
    targetUrl.pathname = canonicalPathname;
    targetUrl.search = requestUrl.search;

    if (targetUrl.origin !== targetOrigin) {
      throw new GrampsProxyValidationError('Resolved target URL escaped target origin.');
    }

    return { targetOrigin, targetUrl, canonicalPathSegments, canonicalPathname };
  }

  // Reject scheme-like first segments that are neither http nor https
  if (['ftp', 'file', 'ws', 'wss', 'data', 'javascript'].includes(firstSegment.toLowerCase())) {
    throw new GrampsProxyValidationError('Proxy scheme segment must be http or https.');
  }

  // Form 2: Configured active-server relative path `/_gramps_proxy/api/...`
  if (!activeServerUrl || !activeServerUrl.trim()) {
    throw new GrampsProxyValidationError('No Gramps Web API server is configured yet.', 503);
  }

  const normalizedBase = normalizeGrampsServerUrl(activeServerUrl);
  const baseParsed = new URL(normalizedBase);
  const targetOrigin = validateGrampsServerOrigin(baseParsed.origin);
  const baseSegments = parseCanonicalPathSegments(baseParsed.pathname);
  const rawRelativePath = remainder ? `/${remainder}` : '/';
  const preserveTrailingSlash = rawRelativePath.length > 1 && rawRelativePath.endsWith('/');
  const relativeSegments = parseCanonicalPathSegments(rawRelativePath);
  const canonicalPathSegments = [...baseSegments, ...relativeSegments];
  const canonicalPathname = buildCanonicalPathname(canonicalPathSegments, preserveTrailingSlash);

  const targetUrl = new URL(targetOrigin);
  targetUrl.pathname = canonicalPathname;
  targetUrl.search = requestUrl.search;

  if (targetUrl.origin !== targetOrigin) {
    throw new GrampsProxyValidationError('Resolved target URL escaped target origin.');
  }

  return { targetOrigin, targetUrl, canonicalPathSegments, canonicalPathname };
}

function isTokenRefreshPathname(pathname: string): boolean {
  return /\/api\/token\/refresh\/?$/iu.test(pathname);
}

function isTokenLoginPathname(pathname: string): boolean {
  return /\/api\/token\/?$/iu.test(pathname);
}

function isTokenIssuingEndpoint(method: string, pathname: string): boolean {
  if (method === 'POST') {
    return (
      /\/api\/token(?:\/refresh|\/create_owner)?\/?$/iu.test(pathname)
      || /\/api\/oidc\/tokens\/?$/iu.test(pathname)
      || /\/api\/users\/-\/password\/change\/?$/iu.test(pathname)
    );
  }
  if (method === 'GET') {
    return /\/api\/oidc\/callback\/?$/iu.test(pathname);
  }
  return false;
}

function isOidcLogoutPathname(pathname: string): boolean {
  return /\/api\/oidc\/logout\/?$/iu.test(pathname);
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

  if (options.getActiveServerOrigin) {
    const activeOriginRaw = options.getActiveServerOrigin();
    let canonicalActiveOrigin: string | null = null;
    if (activeOriginRaw) {
      try {
        canonicalActiveOrigin = validateGrampsServerOrigin(activeOriginRaw);
      } catch {
        canonicalActiveOrigin = null;
      }
    }
    if (!canonicalActiveOrigin || canonicalActiveOrigin !== parsedTarget.targetOrigin) {
      return Response.json(
        { error: 'Target Gramps Web server origin does not match the selected server.' },
        { status: 403 },
      );
    }
  }

  let configuredBasePathname: string | null = null;
  if (options.getActiveServerBasePath) {
    configuredBasePathname = options.getActiveServerBasePath(parsedTarget.targetOrigin);
    if (
      configuredBasePathname === null
      || !isPathnameWithinBase(parsedTarget.canonicalPathname, configuredBasePathname)
    ) {
      return Response.json(
        { error: 'Target Gramps Web request path is outside the selected server base path.' },
        { status: 403 },
      );
    }
  }

  const rawConnectionIdHeader = request.headers.get(GRAMPS_CONNECTION_ID_HEADER);
  const requestedConnectionId =
    rawConnectionIdHeader === null ? null : rawConnectionIdHeader.trim();
  const mustRequireConnectionId = Boolean(
    options.requireConnectionId
    || (options.requireConnectionIdForMutations && MUTATING_METHODS.has(method)),
  );
  let boundConnectionId: string | null = null;
  if (options.getActiveConnectionId) {
    const activeConnectionId = options.getActiveConnectionId();
    if (requestedConnectionId !== null) {
      if (
        !requestedConnectionId
        || !activeConnectionId
        || requestedConnectionId !== activeConnectionId
      ) {
        return Response.json(
          {
            error:
              'Gramps Web server connection changed or was disconnected. Refresh before retrying.',
          },
          { status: 409 },
        );
      }
      boundConnectionId = activeConnectionId;
    } else if (mustRequireConnectionId) {
      return Response.json(
        {
          error:
            'Missing Gramps Web session connection binding header. Refresh before retrying.',
        },
        { status: 409 },
      );
    } else {
      boundConnectionId = activeConnectionId;
    }
  } else if (mustRequireConnectionId && !requestedConnectionId) {
    return Response.json(
      {
        error: 'Missing Gramps Web session connection binding header. Refresh before retrying.',
      },
      { status: 409 },
    );
  } else {
    boundConnectionId = requestedConnectionId;
  }

  // Forward ONLY non-credential headers from the renderer; auth headers are injected
  // exclusively in the Electron main process bound to selected server origin + connectionId.
  const forwardedHeaders = new Headers();
  for (const headerName of NON_CREDENTIAL_FORWARDED_HEADERS) {
    const value = request.headers.get(headerName);
    if (value && !hasControlChars(value)) {
      forwardedHeaders.set(headerName, value);
    }
  }

  // Strip any client-supplied credential query parameters (?jwt=..., ?access_token=..., etc.).
  // For OIDC logout on the active server origin, substitute the real main-process id_token
  // when the renderer passes the non-secret sentinel.
  const preserveOidcIdToken =
    method === 'GET'
    && isOidcLogoutPathname(parsedTarget.canonicalPathname)
    && parsedTarget.targetUrl.searchParams.get('id_token') === RENDERER_ID_TOKEN_SENTINEL;
  stripQueryCredentials(parsedTarget.targetUrl, {
    ...(preserveOidcIdToken ? { preserveKeys: new Set(['id_token']) } : {}),
  });
  if (preserveOidcIdToken) {
    const realIdToken =
      options.getIdTokenForOrigin?.(parsedTarget.targetOrigin, boundConnectionId) ?? null;
    if (realIdToken) {
      parsedTarget.targetUrl.searchParams.set('id_token', realIdToken);
    } else {
      parsedTarget.targetUrl.searchParams.delete('id_token');
    }
  }

  // Inject auth headers exclusively from main-process session state bound to origin + connectionId.
  let activeAuthHeaders: Record<string, string> | null = null;
  if (method === 'POST' && isTokenRefreshPathname(parsedTarget.canonicalPathname)) {
    activeAuthHeaders =
      options.getRefreshAuthHeadersForOrigin?.(parsedTarget.targetOrigin, boundConnectionId)
      ?? null;
  } else if (!(method === 'POST' && isTokenLoginPathname(parsedTarget.canonicalPathname))) {
    activeAuthHeaders =
      options.getAuthHeadersForOrigin?.(parsedTarget.targetOrigin, boundConnectionId) ?? null;
  }

  if (activeAuthHeaders) {
    for (const [key, value] of Object.entries(activeAuthHeaders)) {
      if (value && !hasControlChars(value)) {
        forwardedHeaders.set(key, value);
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
      upstream.body?.cancel().catch(() => undefined);

      // Unconditionally reject 307/308 method-and-body-preserving redirects across all origins.
      if (upstream.status === 307 || upstream.status === 308) {
        return Response.json(
          { error: `Upstream ${upstream.status} redirect is forbidden.` },
          { status: 403 },
        );
      }

      if (!locationHeader || hop === MAX_REDIRECT_HOPS) {
        return Response.json(
          { error: 'Upstream Gramps Web server returned an invalid or excessive redirect.' },
          { status: 502 },
        );
      }

      let nextUrl: URL;
      try {
        nextUrl = new URL(locationHeader, currentUrl);
        validateGrampsServerOrigin(nextUrl.href);
        const preserveSlash = nextUrl.pathname.length > 1 && nextUrl.pathname.endsWith('/');
        const canonicalNextSegments = parseCanonicalPathSegments(nextUrl.pathname);
        nextUrl.pathname = buildCanonicalPathname(canonicalNextSegments, preserveSlash);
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
        stripCrossOriginQueryCredentials(currentUrl, nextUrl);
      } else if (
        configuredBasePathname !== null
        && nextUrl.origin === parsedTarget.targetOrigin
        && !isPathnameWithinBase(nextUrl.pathname, configuredBasePathname)
      ) {
        return Response.json(
          { error: 'Upstream redirect escaped the selected Gramps Web server base path.' },
          { status: 403 },
        );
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

  // Capture real JWT session tokens in the main process strictly for the active origin +
  // connectionId and redact secrets before sending non-secret claims back to the renderer.
  const shouldProcessTokenResponse =
    upstream.status === 200
    && !statusWithoutBody
    && isTokenIssuingEndpoint(currentMethod, currentUrl.pathname)
    && (Boolean(options.onTokenResponse) || options.redactTokenResponses !== false);

  if (shouldProcessTokenResponse) {
    const rawText = await upstream.text();
    try {
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const realAccessToken =
          typeof parsed.access_token === 'string' && parsed.access_token.trim()
            ? parsed.access_token.trim()
            : null;
        const realRefreshToken =
          typeof parsed.refresh_token === 'string' && parsed.refresh_token.trim()
            ? parsed.refresh_token.trim()
            : null;
        const realIdToken =
          typeof parsed.id_token === 'string' && parsed.id_token.trim()
            ? parsed.id_token.trim()
            : null;

        if (realAccessToken || realRefreshToken || realIdToken) {
          if (
            options.getActiveConnectionId
            && boundConnectionId !== null
            && options.getActiveConnectionId() !== boundConnectionId
          ) {
            return Response.json(
              {
                error:
                  'Gramps Web server connection changed or was disconnected. Refresh before retrying.',
              },
              { status: 409 },
            );
          }

          const tokenStored = await options.onTokenResponse?.(
            currentUrl.origin,
            boundConnectionId,
            {
              ...(realAccessToken ? { accessToken: realAccessToken } : {}),
              ...(realRefreshToken ? { refreshToken: realRefreshToken } : {}),
              ...(realIdToken ? { idToken: realIdToken } : {}),
            },
          );
          if (tokenStored === false) {
            return Response.json(
              {
                error:
                  'Gramps Web server connection changed or was disconnected. Refresh before retrying.',
              },
              { status: 409 },
            );
          }

          if (options.redactTokenResponses !== false) {
            const redacted: Record<string, unknown> = { ...parsed };
            if (realAccessToken) {
              redacted.access_token = createRendererClaimsProjectionJwt(realAccessToken);
            }
            if (realRefreshToken) {
              redacted.refresh_token = RENDERER_REFRESH_TOKEN_SENTINEL;
            }
            if (realIdToken) {
              redacted.id_token = RENDERER_ID_TOKEN_SENTINEL;
            }
            responseHeaders.delete('content-length');
            return new Response(JSON.stringify(redacted), {
              headers: responseHeaders,
              status: upstream.status,
            });
          }
        }
      }
    } catch {
      // Non-JSON payload; pass through untouched.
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
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}): Promise<VerifiedGrampsServerConnection> {
  const serverUrl = normalizeGrampsServerUrl(options.serverUrl);
  const serverOrigin = new URL(serverUrl).origin;
  const serverBasePathname = new URL(serverUrl).pathname;
  const accessToken = validateGrampsToken(options.accessToken);

  const allowlist = new GrampsServerOriginAllowlist(null, [serverOrigin]);
  const proxyBase = encodeGrampsProxyBaseUrl(serverUrl, INTERNAL_GRAMPS_COMPANION_ORIGIN);
  const proxyOptions: GrampsProxyHandlerOptions = {
    allowlist,
    fetchImpl: options.fetchImpl,
    getActiveServerBasePath: (origin) => (origin === serverOrigin ? serverBasePathname : null),
    getActiveServerOrigin: () => serverOrigin,
    getAuthHeadersForOrigin: accessToken
      ? (origin) => (origin === serverOrigin ? { authorization: `Bearer ${accessToken}` } : null)
      : undefined,
    rendererOrigin: INTERNAL_GRAMPS_COMPANION_ORIGIN,
    signal: options.signal,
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
