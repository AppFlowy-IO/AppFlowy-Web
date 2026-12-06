import axios, { AxiosError, AxiosInstance, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import dayjs from 'dayjs';
import i18next from 'i18next';

import { errorCodeNumber, ErrorSource, readErrorIdentity, TransportFailure } from '@/application/errors/error-message';
import { AFCloudConfig } from '@/application/services/services.type';
import { captureTokenSession, getTokenParsed, invalidTokenForSession, isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';
import { getErrorMessage } from '@/utils/errors';
import { Log } from '@/utils/log';

import { isAuthRefreshFailure } from './auth-refresh-error';
import { applyErrorCapability } from './error-capability';
import { initGrantService, refreshToken } from './gotrue';
import { resolveLocalApiBaseURL } from './local-dev-origins';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Captured command ownership, checked again by its adapter immediately before sending. */
    atomicCreationOwner?: { assertCurrent(): void };
    authSessionWitness?: TokenSessionWitness;
    /** A safe read gets at most one retry after authentication recovery. */
    authRefreshAttempted?: boolean;
    /** Best-effort telemetry must not refresh credentials or invalidate its caller's login. */
    skipAuthRefresh?: boolean;
    /** A new login's verification uses its own credential, independently of the current account. */
    skipSessionAuth?: boolean;
    skipResponseCache?: boolean;
    /** Streaming reads can incur work even when their response is interrupted. Never replay them. */
    skipTransportRetry?: boolean;
  }
}

let axiosInstance: AxiosInstance | null = null;

// References to the ETag/response stores created inside initAPIService, so the
// session layer can clear them on logout/session invalidation.
let activeEtagStore: Map<string, string> | null = null;
let activeResponseStore: Map<string, unknown> | null = null;

function requestUrlForLog(url: string | undefined): string | undefined {
  return url?.replace(/\/api\/user\/verify\/[^/?#]+/g, '/api/user/verify/[redacted]').replace(/\/public-form\/[^/?#]+/g, '/public-form/[redacted]');
}

/**
 * Clear the ETag/304 response caches. Must be called when the session becomes
 * invalid (logout, token expiry): the cache key is the request URL without any
 * user identity, so stale entries could otherwise be replayed to a different
 * user logging in later in the same tab.
 */
export function clearHttpResponseCaches() {
  activeEtagStore?.clear();
  activeResponseStore?.clear();
}

export function getAxiosInstance() {
  return axiosInstance;
}

type EtagCacheConfig = Pick<InternalAxiosRequestConfig, 'data' | 'headers' | 'method' | 'params' | 'url' | 'skipResponseCache'>;

function stableSerialize(value: unknown): string {
  if (value === undefined || value === null) return '';

  const parsed = typeof value === 'string' ? tryParseJson(value) : value;

  try {
    return JSON.stringify(sortJsonKeys(parsed));
  } catch {
    return String(value);
  }
}

function tryParseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonKeys);
  }

  if (!value || typeof value !== 'object') {
    return value;
  }

  return Object.keys(value)
    .sort()
    .reduce<Record<string, unknown>>((sorted, key) => {
      sorted[key] = sortJsonKeys((value as Record<string, unknown>)[key]);
      return sorted;
    }, {});
}

function getEtagCacheKey(config: EtagCacheConfig): string | undefined {
  if (config.skipResponseCache) return undefined;
  const method = config.method?.toLowerCase() ?? 'get';
  const url = config.url;

  if (!url) return undefined;

  if (method === 'get') {
    const params = stableSerialize(config.params);
    const key = params ? `GET ${url}?${params}` : `GET ${url}`;
    // Server info has different bodies for web and native clients. Connections
    // reads the native provider list without replacing the web capability cache.
    const platform =
      typeof config.headers?.get === 'function' ? config.headers.get('x-platform') : config.headers?.['x-platform'];

    return platform ? `${key} [x-platform=${JSON.stringify(platform)}]` : key;
  }

  return undefined;
}

function setIfNoneMatchHeader(config: InternalAxiosRequestConfig, etag: string) {
  if (typeof config.headers?.set === 'function') {
    config.headers.set('If-None-Match', etag);
  } else {
    Object.assign(config.headers, { 'If-None-Match': etag });
  }
}

/**
 * Standard API response format from AppFlowy server
 */
export interface APIResponse<T = unknown> {
  code: number;
  data?: T;
  message: string;
  retry_after_secs?: number;
  user_error?: unknown;
  request_id?: string;
}

/**
 * Standardized error object with code and message
 */
export interface APIError {
  code: number;
  message: string;
  /** Untouched diagnostics for recovery and explicit support copying only. */
  diagnosticMessage?: string;
  sourceDomain?: ErrorSource;
  errorCode?: string;
  transportFailure?: TransportFailure;
  user_error?: unknown;
  requestId?: string;
  /** HTTP response status when the error came from the transport layer. */
  httpStatus?: number;
  /** Server-suggested retry delay parsed from the HTTP Retry-After header (seconds). */
  retryAfterSecs?: number;
}

export interface ExecuteAPIRequestOptions {
  /** Omit response bodies and full Axios responses when they may contain credentials or secrets. */
  suppressResponseDataLogging?: boolean;
}

/**
 * Parse the `Retry-After` header (integer seconds) from an HTTP response.
 * Returns undefined when the header is absent or not a valid integer.
 */
export function parseRetryAfterSecs(headers: Record<string, unknown> | undefined): number | undefined {
  if (!headers) return undefined;
  const raw = headers['retry-after'];

  if (typeof raw === 'string') {
    const parsed = parseInt(raw.trim(), 10);

    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }

  return undefined;
}

/**
 * Safely handles axios errors and returns a consistent error format.
 * This ensures all API errors have a code property, even for network errors.
 * For 429/503 responses, extracts the Retry-After header into retryAfterSecs.
 */
export function handleAPIError(error: unknown): APIError {
  if (axios.isAxiosError(error)) {
    // Network error (no response from server)
    if (!error.response) {
      return presentAPIError({
        code: -1,
        message: error.message || 'Network error',
        sourceDomain: 'transport',
        transportFailure: error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' ? 'timeout' :
          error.code === 'ERR_CANCELED' ? 'cancelled' : 'network',
      });
    }

    // Server responded with error status
    return handleAPIResponseError(error.response);
  }

  // Normalized APIError (plain { code, message } from executeAPIRequest/executeAPIVoidRequest)
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'number'
  ) {
    const apiError = error as APIError;
    // Error.message (and potentially retained diagnostics) is non-enumerable.
    // Read the original instance before spreading its remaining API metadata.
    const identity = readErrorIdentity(apiError);

    return presentAPIError({
      ...apiError,
      code: apiError.code,
      message: apiError.message,
      diagnosticMessage: identity.diagnosticMessage,
      sourceDomain: identity.sourceDomain,
    });
  }

  const identity = readErrorIdentity(error);

  return presentAPIError({
    ...identity,
    code: identity.code ?? -1,
    message: identity.diagnosticMessage || 'Unknown error occurred',
  });
}

function presentAPIError(error: APIError): APIError {
  const preserved = { ...error, diagnosticMessage: error.diagnosticMessage ?? error.message };

  return { ...preserved, message: getErrorMessage(preserved) };
}

/** Normalize an error response after its transport-specific body has been decoded. */
export function handleAPIResponseError(response: Pick<AxiosResponse, 'data' | 'status' | 'headers'>): APIError {
  const body = response.data && typeof response.data === 'object' ? response.data : {};
  const code = errorCodeNumber(body.code);
  const hasCloudCode = code !== undefined && code !== 0;

  return presentAPIError({
    code: hasCloudCode ? code : response.status,
    sourceDomain: hasCloudCode ? 'appflowy.server' : 'http',
    message: typeof body.message === 'string' && body.message.trim() ? body.message : 'Request failed',
    httpStatus: response.status,
    user_error: body.user_error,
    requestId: response.headers?.['x-request-id'] ?? body.request_id,
    retryAfterSecs: parseRetryAfterSecs(response.headers) ?? body.retry_after_secs,
  });
}

/**
 * Safely executes an axios request and handles errors consistently
 * Returns the response data if successful, or rejects with a standardized error
 */
export async function executeAPIRequest<TResponseData = unknown>(
  request: () => Promise<AxiosResponse<APIResponse<TResponseData>> | undefined> | undefined,
  options: ExecuteAPIRequestOptions = {}
): Promise<TResponseData> {
  try {
    if (!axiosInstance) {
      return Promise.reject(presentAPIError({
        code: -1,
        message: 'API service not initialized',
        sourceDomain: 'client',
      }));
    }

    const response = await request();

    if (!response) {
      return Promise.reject(presentAPIError({
        code: -1,
        message: 'No response received from server',
        sourceDomain: 'client',
      }));
    }

    // Get the actual URL that was requested
    const requestUrl = requestUrlForLog(
      response.request?.responseURL ||
        (response.config?.baseURL && response.config?.url
          ? `${response.config.baseURL}${response.config.url}`
          : response.config?.url) ||
        'unknown'
    );

    const method = response.config?.method?.toUpperCase() || 'UNKNOWN';

    Log.debug('[executeAPIRequest]', {
      method,
      url: requestUrl,
      ...(options.suppressResponseDataLogging ? {} : { response_data: response.data?.data, response_message: response.data?.message }),
      response_code: response.data?.code,
    });

    if (!response.data) {
      console.error(
        '[executeAPIRequest] No response data received',
        options.suppressResponseDataLogging
          ? {
              method,
              url: requestUrl,
              status: response.status,
              statusText: response.statusText,
            }
          : response
      );
      return Promise.reject(presentAPIError({
        code: -1,
        message: 'No response data received',
        sourceDomain: 'client',
      }));
    }

    if (response.data.code === 0) {
      // Type assertion needed because TypeScript can't infer that data exists when code === 0
      return response.data.data as TResponseData;
    }

    // Server returned an error response
    return Promise.reject(handleAPIResponseError(response));
  } catch (error) {
    return Promise.reject(handleAPIError(error));
  }
}

/**
 * Safely executes an axios request that returns void (no data)
 * Used for API calls that only need to check success/failure
 */
export async function executeAPIVoidRequest(
  request: () => Promise<AxiosResponse<APIResponse> | undefined> | undefined
): Promise<void> {
  try {
    if (!axiosInstance) {
      return Promise.reject(presentAPIError({
        code: -1,
        message: 'API service not initialized',
        sourceDomain: 'client',
      }));
    }

    const response = await request();

    if (!response) {
      return Promise.reject(presentAPIError({
        code: -1,
        message: 'No response received from server',
        sourceDomain: 'client',
      }));
    }

    // Many "void" endpoints return 204 or a 2xx with an empty body. Treat any 2xx as success
    // unless the standard APIResponse envelope is present and indicates an error.
    if (response.status >= 200 && response.status < 300) {
      const responseData: unknown = response.data;

      if (
        responseData &&
        typeof responseData === 'object' &&
        'code' in responseData
      ) {
        const data = responseData as APIResponse;

        if (data.code === 0) return;

        return Promise.reject(handleAPIResponseError(response));
      }

      return;
    }

    return Promise.reject(handleAPIResponseError(response));
  } catch (error) {
    return Promise.reject(handleAPIError(error));
  }
}

/**
 * Retry wrapper for non-GET API calls that are safe to retry
 * (e.g. idempotent POSTs used as reads, or upsert-style writes).
 * Uses fixed backoff delays: 1s, 4s, 8s.
 * Retries on network errors, 5xx server errors, and 429 (rate-limited).
 * When the server provides a Retry-After header, that value (plus jitter)
 * is used instead of the hardcoded delay — matching the Rust client-api pattern.
 *
 * Pass an AbortSignal to cancel pending retries (e.g. on component unmount).
 */
const RETRY_DELAYS = [1000, 4000, 8000];

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts?: { delays?: number[]; signal?: AbortSignal }
): Promise<T> {
  const delays = opts?.delays ?? RETRY_DELAYS;
  const signal = opts?.signal;

  let lastError: unknown;

  for (let attempt = 0; attempt <= delays.length; attempt++) {
    if (signal?.aborted) break;

    try {
      return await fn();
    } catch (error: unknown) {
      lastError = error;

      if (attempt >= delays.length) break;

      // Normalize to APIError for consistent retryable detection.
      // handleAPIError handles AxiosError (string codes like "ERR_NETWORK"),
      // raw Error, and unknown shapes — always returns { code, message }.
      const normalized = handleAPIError(error);
      // AppFlowy application error codes (for example 1012 for permission
      // denied) share this numeric field with HTTP statuses. Only the actual
      // HTTP 5xx range is retryable; treating every value above 500 as a
      // transport failure makes permanent denials wait through all backoffs.
      const httpStatus =
        normalized.httpStatus ?? (normalized.sourceDomain === 'http' ? normalized.code : undefined);
      const isRetryable =
        (normalized.sourceDomain === 'transport' && normalized.transportFailure !== 'cancelled') ||
        httpStatus === 429 ||
        (httpStatus !== undefined && httpStatus >= 500 && httpStatus <= 599);

      if (!isRetryable) break;

      // Prefer server-provided Retry-After (converted to ms) with full jitter,
      // otherwise fall back to the hardcoded delay table with jitter.
      let delay: number;

      if (normalized.retryAfterSecs !== undefined && normalized.retryAfterSecs > 0) {
        const baseMs = normalized.retryAfterSecs * 1000;

        // Full jitter: base + random(0, base) — spreads retries across a 2x window
        delay = baseMs + Math.round(Math.random() * baseMs);
      } else {
        // Add random jitter (100%-200% of base delay) to avoid thundering herd
        delay = Math.round(delays[attempt] * (1.0 + Math.random()));
      }

      Log.debug(
        `[withRetry] Attempt ${attempt + 1}/${delays.length} failed (code=${normalized.code}, retryAfter=${
          normalized.retryAfterSecs ?? 'none'
        }), retrying in ${delay}ms`
      );

      // Wait for backoff, but abort early if signal fires
      await new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve();
          return;
        }

        const timer = setTimeout(resolve, delay);

        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
      });
    }
  }

  if (signal?.aborted) {
    return Promise.reject(new DOMException('The operation was aborted', 'AbortError'));
  }

  return Promise.reject(lastError);
}

export function initAPIService(config: AFCloudConfig) {
  if (axiosInstance) {
    return;
  }

  // Local development only: `pnpm dev` against a localhost cloud sends API
  // requests to the dev server, whose proxies reach the local gateway or cloud
  // and the billing service without CORS. Production keeps the configured URL.
  const baseURL = resolveLocalApiBaseURL(config.baseURL);
  const configuredBaseURL = config.baseURL;

  if (baseURL !== config.baseURL) {
    console.info(`[local-dev] API requests go through ${baseURL} (configured base: ${config.baseURL})`);
  }

  axiosInstance = axios.create({
    baseURL,
    headers: {
      'Content-Type': 'application/json',
    },
  });

  initGrantService(config.gotrueURL);
  const apiClient = axiosInstance;

  axiosInstance.interceptors.request.use(
    async (config) => {
      if (config.skipSessionAuth) return config;
      config.atomicCreationOwner?.assertCurrent();
      if (config.authSessionWitness && !isTokenSessionCurrent(config.authSessionWitness)) {
        throw new Error('Request session changed');
      }

      // Ordinary requests can join the same refresh as an atomic command. Every
      // waiter must retain its original login lifetime before that shared await.
      const session = captureTokenSession();

      config.authSessionWitness = session;
      const token = getTokenParsed();

      if (!token) {
        if (config.atomicCreationOwner) throw new Error('Atomic creation requires a current signed-in session');
        Log.debug('[initAPIService][request] no token found, sending request without auth header', {
          url: requestUrlForLog(config.url),
        });
        return config;
      }

      const isExpired = dayjs().isAfter(dayjs.unix(token.expires_at));

      let access_token = token.access_token;
      const refresh_token = token.refresh_token;

      if (isExpired) {
        if (config.skipAuthRefresh) throw new Error('Request requires a current access token');
        try {
          const newToken = await refreshToken(refresh_token);

          access_token = newToken?.access_token || '';
        } catch (e) {
          console.warn('[initAPIService][request] refresh token failed', {
            url: requestUrlForLog(config.url),
            message: (e as Error)?.message,
          });
          if (isAuthRefreshFailure(e)) invalidTokenForSession(session);
          throw e;
        }
      }

      config.atomicCreationOwner?.assertCurrent();
      if (!isTokenSessionCurrent(session)) throw new Error('Request session changed');

      if (access_token) {
        Object.assign(config.headers, {
          Authorization: `Bearer ${access_token}`,
        });
      }

      return config;
    },
    (error) => {
      return Promise.reject(error);
    }
  );

  const handleUnauthorized = async (error: unknown) => {
    if (!axios.isAxiosError(error)) return Promise.reject(error);
    const axiosError = error;
    const request = axiosError.config;
    const session = request?.authSessionWitness;

    // Fetch streams rejected before authentication recovery still own a response body.
    // Close that denied response before rotating credentials or replaying the safe read.
    if (axiosError.response?.status === 401 && request?.responseType === 'stream') {
      const body: unknown = axiosError.response.data;

      if (body && typeof body === 'object' && 'cancel' in body && typeof body.cancel === 'function') {
        void Promise.resolve(body.cancel()).catch(() => undefined);
      }
    }

    // An anonymous public request has no login to invalidate. In particular,
    // emitting SESSION_INVALID here restarts catalog consumers and can turn
    // one mistaken public-page request into an endless stream of 401s.
    if (axiosError.response?.status !== 401 || !request || !session ||
      !isTokenSessionCurrent(session) || request.skipAuthRefresh || request.authRefreshAttempted || request.signal?.aborted) {
      return Promise.reject(error);
    }

    const token = getTokenParsed();

    if (!token) return Promise.reject(error);

    request.authRefreshAttempted = true;
    try {
      // An older response may arrive after another caller already rotated the
      // token. Reuse that token instead of consuming its refresh token again.
      if (request.headers.Authorization === `Bearer ${token.access_token}`) {
        await refreshToken(token.refresh_token);
      }
    } catch (refreshError) {
      if (isAuthRefreshFailure(refreshError)) invalidTokenForSession(session);
      // Preserve a temporary GoTrue failure's identity: returning the obsolete
      // Cloud 401 can make callers incorrectly treat an outage as revocation.
      return Promise.reject(refreshError);
    }

    if (isTokenSessionCurrent(session) && !request.atomicCreationOwner &&
      ['get', 'head', 'options'].includes(request.method?.toLowerCase() ?? '')) {
      return apiClient.request(request);
    }

    return Promise.reject(error);
  };

  axiosInstance.interceptors.response.use((response) => response, handleUnauthorized);

  // ---------------------------------------------------------------------------
  // ETag / 304 Not Modified caching
  //
  // Stores ETags from server responses keyed by request identity. On subsequent
  // cacheable requests, sends If-None-Match so the server can return 304 (empty body)
  // when the data hasn't changed. The browser's HTTP cache handles body storage — on
  // 304, axios receives the cached body transparently.
  //
  // For programmatic requests (axios.get), the browser doesn't always use its HTTP
  // cache, so we also keep a lightweight JS response cache as fallback. Query params
  // are part of the key so GET endpoints with different targets cannot collide.
  //
  // The cache key does NOT include the user identity, so these stores must be
  // cleared when the session ends (see clearHttpResponseCaches) — otherwise a
  // later login as a different user in the same tab could be served the
  // previous user's cached bodies via 304 replay.
  // ---------------------------------------------------------------------------
  const etagStore = new Map<string, string>();
  const responseStore = new Map<string, unknown>();

  activeEtagStore = etagStore;
  activeResponseStore = responseStore;

  // Request: attach stored ETag as If-None-Match
  axiosInstance.interceptors.request.use((config) => {
    applyErrorCapability(config, configuredBaseURL, baseURL);
    const locale = i18next.language || i18next.resolvedLanguage;

    if (locale) config.headers.set('Accept-Language', locale.replace(/_/g, '-'));
    const cacheKey = getEtagCacheKey(config);

    if (cacheKey) {
      const etag = etagStore.get(cacheKey);

      if (etag) setIfNoneMatchHeader(config, etag);
    }

    return config;
  });

  // Response: store ETag + handle 304
  axiosInstance.interceptors.response.use(
    (response) => {
      const etag = response.headers?.['etag'];
      const cacheKey = getEtagCacheKey(response.config);

      if (etag && cacheKey) {
        etagStore.set(cacheKey, etag);
        responseStore.set(cacheKey, response.data);
      }

      return response;
    },
    (error) => {
      if (axios.isAxiosError(error) && error.response?.status === 304) {
        const cacheKey = error.config ? getEtagCacheKey(error.config) : undefined;
        const cached = cacheKey ? responseStore.get(cacheKey) : undefined;

        if (cached) {
          // Return the cached response as if it were a 200
          return {
            ...error.response,
            status: 200,
            data: cached,
          };
        }
      }

      return Promise.reject(error);
    }
  );

  // Retry interceptor: automatic retry with exponential backoff for transient failures.
  // Only retries GET requests (idempotent) on network errors or 5xx server errors.
  const RETRY_COUNT = 3;
  const RETRY_BASE_DELAY = 1000; // 1s, 2s, 4s

  type RetryableAxiosConfig = NonNullable<AxiosError['config']> & {
    __afRetryCount?: number;
  };

  axiosInstance.interceptors.response.use(undefined, async (error: unknown) => {
    if (!axios.isAxiosError(error)) return Promise.reject(error);
    const config = error.config as RetryableAxiosConfig | undefined;

    if (!config) return Promise.reject(error);
    if (config.skipTransportRetry) return Promise.reject(error);
    // Creation activation must surface its first failed current-state read.
    if (config.atomicCreationOwner) return Promise.reject(error);

    // Only retry idempotent GET requests
    if (config.method?.toLowerCase() !== 'get') return Promise.reject(error);

    // Keep retry count on config so it survives axios cloning between retries.
    const retryCount = config.__afRetryCount ?? 0;

    if (retryCount >= RETRY_COUNT) return Promise.reject(error);

    // Respect explicit request cancellation (AbortController / axios cancel token).
    const maybeCanceledError: unknown = error;
    const isCanceled = axios.isCancel(maybeCanceledError) || error.code === 'ERR_CANCELED';

    if (isCanceled) return Promise.reject(error);

    // Retry on network errors (no response), 5xx server errors, or 429 (rate-limited)
    const status = error.response?.status;
    const isRetryable = !error.response || (status !== undefined && (status >= 500 || status === 429));

    if (!isRetryable) return Promise.reject(error);

    const nextRetry = retryCount + 1;

    config.__afRetryCount = nextRetry;

    // Prefer server-provided Retry-After header (with full jitter), else exponential backoff
    const retryAfter = parseRetryAfterSecs(error.response?.headers);
    let delay: number;

    if (retryAfter !== undefined && retryAfter > 0) {
      const baseMs = retryAfter * 1000;

      delay = baseMs + Math.round(Math.random() * baseMs);
    } else {
      delay = RETRY_BASE_DELAY * Math.pow(2, retryCount);
    }

    const waitForBackoff = (ms: number, signal?: AbortSignal) =>
      new Promise<'elapsed' | 'aborted'>((resolve) => {
        if (!signal) {
          setTimeout(() => resolve('elapsed'), ms);
          return;
        }

        if (signal.aborted) {
          resolve('aborted');
          return;
        }

        const onAbort = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          resolve('aborted');
        };

        const timer = setTimeout(() => {
          signal.removeEventListener('abort', onAbort);
          resolve('elapsed');
        }, ms);

        signal.addEventListener('abort', onAbort, { once: true });
      });

    Log.debug(`[HTTP Retry] Attempt ${nextRetry}/${RETRY_COUNT} for ${requestUrlForLog(config.url)} in ${delay}ms`);
    const backoffResult = await waitForBackoff(delay, config.signal as AbortSignal | undefined);

    if (backoffResult === 'aborted' || config.signal?.aborted) return Promise.reject(error);

    return axiosInstance!(config);
  });
}

/**
 * Get the current axios instance. For use in domain API files.
 * @internal
 */
export function getAxios() {
  return axiosInstance;
}
