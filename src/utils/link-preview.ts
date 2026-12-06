import axios from 'axios';

import { appflowyLinkPreviewProvider } from '@/utils/link-preview-remote';
import { processUrl } from '@/utils/url';

const LINK_PREVIEW_CACHE_TTL = 10 * 60 * 1000;
const LINK_PREVIEW_CACHE_MAX_ENTRIES = 200;
const DEFAULT_CUSTOM_PROVIDER_PRIORITY = 50;
const FALLBACK_PROVIDER_PRIORITY = 1000;

export interface LinkPreviewImageData {
  url: string;
}

export interface LinkPreviewData {
  image?: LinkPreviewImageData;
  logo?: LinkPreviewImageData;
  // Favicon variant for dark themes (e.g. GitHub's light octocat), used when the
  // default favicon is a near-black monochrome icon that vanishes on dark UI.
  logoDark?: LinkPreviewImageData;
  title: string;
  description: string;
  siteName?: string;
}

export interface LinkPreviewProviderContext {
  fallbackData: LinkPreviewData;
  normalizedUrl: string;
  parsedUrl?: URL;
  signal?: AbortSignal;
}

export interface LinkPreviewProvider {
  id: string;
  priority?: number;
  canHandle: (context: LinkPreviewProviderContext) => boolean;
  fetch: (context: LinkPreviewProviderContext) => Promise<LinkPreviewData | undefined>;
}

interface LinkPreviewCacheEntry {
  data: LinkPreviewData;
  expiresAt: number;
}

const customLinkPreviewProviders: LinkPreviewProvider[] = [];
const linkPreviewDataCache = new Map<string, LinkPreviewCacheEntry>();
const inFlightLinkPreviewRequests = new Map<string, Promise<LinkPreviewData>>();
let providerRegistryVersion = 0;

const fallbackProvider: LinkPreviewProvider = {
  id: 'url-fallback',
  priority: FALLBACK_PROVIDER_PRIORITY,
  canHandle: () => true,
  async fetch(context) {
    return context.fallbackData;
  },
};

const defaultLinkPreviewProviders: LinkPreviewProvider[] = [appflowyLinkPreviewProvider, fallbackProvider];

export function registerLinkPreviewProvider(provider: LinkPreviewProvider): () => void {
  const existingIndex = customLinkPreviewProviders.findIndex((item) => item.id === provider.id);

  if (existingIndex >= 0) {
    customLinkPreviewProviders.splice(existingIndex, 1, provider);
  } else {
    customLinkPreviewProviders.unshift(provider);
  }

  invalidateLinkPreviewCache();

  return () => {
    const currentIndex = customLinkPreviewProviders.findIndex((item) => item.id === provider.id);

    if (currentIndex >= 0 && customLinkPreviewProviders[currentIndex] === provider) {
      customLinkPreviewProviders.splice(currentIndex, 1);
      invalidateLinkPreviewCache();
    }
  };
}

export function getLinkPreviewProviders(): LinkPreviewProvider[] {
  return [
    ...customLinkPreviewProviders.map((provider, index) => ({
      provider,
      priority: provider.priority ?? DEFAULT_CUSTOM_PROVIDER_PRIORITY,
      index,
    })),
    ...defaultLinkPreviewProviders.map((provider, index) => ({
      provider,
      priority: provider.priority ?? FALLBACK_PROVIDER_PRIORITY,
      index: customLinkPreviewProviders.length + index,
    })),
  ]
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .map(({ provider }) => provider);
}

export function clearLinkPreviewDataCache() {
  linkPreviewDataCache.clear();
  inFlightLinkPreviewRequests.clear();
}

function invalidateLinkPreviewCache() {
  providerRegistryVersion += 1;
  clearLinkPreviewDataCache();
}

export function buildFallbackLinkPreviewData(url: string): LinkPreviewData {
  const normalizedUrl = processUrl(url) || url;

  try {
    const parsed = new URL(normalizedUrl);
    const host = parsed.hostname.replace(/^www\./, '');
    const path = parsed.pathname
      .split('/')
      .filter(Boolean)
      .map(safeDecodeURIComponent)
      .join('/');

    return {
      title: path ? `${host}/${path}` : host || normalizedUrl,
      description: '',
    };
  } catch {
    return {
      title: url,
      description: '',
    };
  }
}

export async function fetchLinkPreviewData(url: string, signal?: AbortSignal, refresh = false): Promise<LinkPreviewData> {
  const normalizedUrl = processUrl(url) || url;
  const cacheKey = getLinkPreviewCacheKey(normalizedUrl);
  const cachedData = getCachedLinkPreviewData(cacheKey);

  if (cachedData && !refresh) return cachedData;

  let request = refresh ? undefined : inFlightLinkPreviewRequests.get(cacheKey);

  if (!request) {
    const registryVersion = providerRegistryVersion;

    request = fetchLinkPreviewDataWithDeadline(normalizedUrl)
      .then((data) => {
        // A temporary provider failure must not replace a previously useful card.
        const fallback = buildFallbackLinkPreviewData(normalizedUrl);
        const result =
          cachedData && data.title === fallback.title && !data.description && !data.image && !data.logo
            ? cachedData
            : data;

        if (registryVersion === providerRegistryVersion && inFlightLinkPreviewRequests.get(cacheKey) === request) {
          setCachedLinkPreviewData(cacheKey, result);
        }

        return result;
      })
      .finally(() => {
        if (inFlightLinkPreviewRequests.get(cacheKey) === request) inFlightLinkPreviewRequests.delete(cacheKey);
      });
    inFlightLinkPreviewRequests.set(cacheKey, request);
  }

  return signal ? raceWithAbortSignal(request, signal) : request;
}

async function fetchLinkPreviewDataWithDeadline(url: string): Promise<LinkPreviewData> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      fetchLinkPreviewDataFromProviders(url, controller.signal),
      new Promise<LinkPreviewData>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(buildFallbackLinkPreviewData(url));
        }, 10_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLinkPreviewDataFromProviders(normalizedUrl: string, signal?: AbortSignal): Promise<LinkPreviewData> {
  const context: LinkPreviewProviderContext = {
    normalizedUrl,
    signal,
    fallbackData: buildFallbackLinkPreviewData(normalizedUrl),
    parsedUrl: parseUrl(normalizedUrl),
  };

  for (const providers of getProviderGroups(context)) {
    const data = await fetchFirstSuccessfulProviderData(providers, context);

    if (data) return data;
  }

  return context.fallbackData;
}

function getProviderGroups(context: LinkPreviewProviderContext): LinkPreviewProvider[][] {
  const groups: LinkPreviewProvider[][] = [];
  let currentPriority: number | undefined;

  for (const provider of getLinkPreviewProviders()) {
    if (!provider.canHandle(context)) continue;

    const priority = provider.priority ?? FALLBACK_PROVIDER_PRIORITY;

    if (currentPriority !== priority) {
      groups.push([]);
      currentPriority = priority;
    }

    groups[groups.length - 1].push(provider);
  }

  return groups;
}

function getLinkPreviewCacheKey(normalizedUrl: string): string {
  return `${providerRegistryVersion}:${normalizedUrl}`;
}

function getCachedLinkPreviewData(cacheKey: string): LinkPreviewData | undefined {
  const entry = linkPreviewDataCache.get(cacheKey);

  if (!entry) return undefined;

  if (entry.expiresAt <= Date.now()) {
    linkPreviewDataCache.delete(cacheKey);
    return undefined;
  }

  linkPreviewDataCache.delete(cacheKey);
  linkPreviewDataCache.set(cacheKey, entry);
  return entry.data;
}

function setCachedLinkPreviewData(cacheKey: string, data: LinkPreviewData) {
  if (linkPreviewDataCache.has(cacheKey)) {
    linkPreviewDataCache.delete(cacheKey);
  }

  linkPreviewDataCache.set(cacheKey, {
    data,
    expiresAt: Date.now() + LINK_PREVIEW_CACHE_TTL,
  });

  while (linkPreviewDataCache.size > LINK_PREVIEW_CACHE_MAX_ENTRIES) {
    const oldestKey = linkPreviewDataCache.keys().next().value;

    if (!oldestKey) break;

    linkPreviewDataCache.delete(oldestKey);
  }
}

function fetchFirstSuccessfulProviderData(
  providers: LinkPreviewProvider[],
  context: LinkPreviewProviderContext
): Promise<LinkPreviewData | undefined> {
  if (providers.length === 0) return Promise.resolve(undefined);

  return new Promise((resolve, reject) => {
    let settled = false;
    const results: Array<
      | {
          data?: LinkPreviewData;
          status: 'fulfilled';
        }
      | {
          error: unknown;
          status: 'rejected';
        }
      | undefined
    > = [];

    const resolveIfReady = () => {
      if (settled) return;

      for (let index = 0; index < providers.length; index += 1) {
        const result = results[index];

        if (!result) return;

        if (result.status === 'fulfilled' && result.data) {
          settled = true;
          resolve(result.data);
          return;
        }
      }

      const abortError = results.find((result) => result?.status === 'rejected' && isAbortError(result.error, context.signal));

      settled = true;
      if (abortError?.status === 'rejected') {
        reject(abortError.error);
      } else {
        resolve(undefined);
      }
    };

    providers.forEach((provider, index) => {
      void provider
        .fetch(context)
        .then((data) => {
          if (settled) return;

          results[index] = {
            data,
            status: 'fulfilled',
          };
          resolveIfReady();
        })
        .catch((error) => {
          if (settled) return;

          results[index] = {
            error,
            status: 'rejected',
          };
          resolveIfReady();
        });
    });
  });
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseUrl(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

function raceWithAbortSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(createAbortError());

  return new Promise((resolve, reject) => {
    const handleAbort = () => {
      reject(createAbortError());
    };

    const cleanup = () => {
      signal.removeEventListener('abort', handleAbort);
    };

    signal.addEventListener('abort', handleAbort, { once: true });
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error) => {
        cleanup();
        reject(error);
      }
    );
  });
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Aborted', 'AbortError');
  }

  const error = new Error('Aborted');

  error.name = 'AbortError';
  return error;
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted || axios.isCancel(error)) return true;
  if (error instanceof DOMException && error.name === 'AbortError') return true;

  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ERR_CANCELED'
  );
}
