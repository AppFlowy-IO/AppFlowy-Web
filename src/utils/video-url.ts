import * as playerPatterns from 'react-player/lib/patterns.js';

import { VideoType } from '@/application/types';
import type { DesktopVideoUrlType } from '@/application/types';
import { processUrl } from '@/utils/url';

// Document readers also run in Node (including Playwright BDD generation).
// Load only the provider predicates. Node exposes this CJS module through
// default, while the web bundler and Jest expose its named exports.
const canPlay = playerPatterns.canPlay ?? playerPatterns.default.canPlay;

// ReactPlayer's patterns can match a provider name inside an unrelated URL's
// path or query. Only run the matcher belonging to the actual host.
const providerHosts: [RegExp, string][] = [
  [/(^|\.)(youtube(?:-nocookie|education)?\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)vimeo\.com$/, 'vimeo'],
  [/(^|\.)(soundcloud\.com|snd\.sc)$/, 'soundcloud'],
  [/^stream\.mux\.com$/, 'mux'],
  [/(^|\.)(facebook\.com|fb\.watch)$/, 'facebook'],
  [/(^|\.)streamable\.com$/, 'streamable'],
  [/(^|\.)(wistia\.(com|net)|wi\.st)$/, 'wistia'],
  [/(^|\.)twitch\.tv$/, 'twitch'],
  [/(^|\.)(dailymotion\.com|dai\.ly)$/, 'dailymotion'],
  [/(^|\.)mixcloud\.com$/, 'mixcloud'],
  [/(^|\.)vidyard\.com$/, 'vidyard'],
  [/(^|\.)kaltura\.(com|org)$/, 'kaltura'],
];

/**
 * Validates if a URL is a supported video source
 * Uses react-player's built-in validation which supports:
 * - YouTube, Vimeo, Dailymotion, Facebook, Twitch, SoundCloud, etc.
 * - Direct video files (.mp4, .webm, .mov, .ogv, etc.)
 * - HLS (.m3u8) and DASH (.mpd) streaming
 */
const AUDIO_ONLY_EXTENSIONS = /\.(m4a|m4b|mp4a|mpga|mp2|mp2a|mp3|m2a|m3a|wav|weba|aac|oga|spx)($|\?)/i;

export function isValidVideoUrl(url: string): boolean {
  const processedUrl = processUrl(url);

  if (!processedUrl) return false;

  // Only allow http/https protocols for security
  if (!processedUrl.match(/^https?:\/\//i)) return false;

  try {
    return matchesVideoSource(new URL(processedUrl));
  } catch {
    return false;
  }
}

function matchesVideoSource(url: URL) {
  if (url.username || url.password || AUDIO_ONLY_EXTENSIONS.test(url.pathname)) return false;
  if (canPlay.file(url.pathname)) return true;
  const provider = providerHosts.find(([host]) => host.test(url.hostname))?.[1];

  if (!provider) return false;
  if (provider === 'vimeo' && !/\/\d+(?:\/[a-z0-9]+)?\/?$/i.test(url.pathname)) return false;
  const path = url.origin + url.pathname;

  // Encode nested URLs in search and redirect parameters before matching.
  // Playback and persistence still use the original query string.
  return canPlay[provider](path) || (!!url.search && canPlay[provider](`${path}?${url.searchParams.toString()}`));
}

/**
 * Returns a translation key for video loading error messages
 * Uses normalized URL (via processUrl) to ensure consistency with validation logic
 * Returns translation keys that should be translated via i18n in the UI layer
 */
export function getVideoErrorMessage(url: string): string {
  // Normalize URL the same way as validation to avoid inconsistencies
  const processedUrl = processUrl(url);

  if (!processedUrl) {
    return 'document.plugins.video.errorInvalidUrl';
  }

  // Check for platform-specific errors using normalized URL
  if (processedUrl.includes('facebook.com')) {
    return 'document.plugins.video.errorFacebookPrivacy';
  }

  if (processedUrl.match(/\.(mp4|webm|mov|ogv)($|\?|#)/i)) {
    return 'document.plugins.video.errorFileCors';
  }

  return 'document.plugins.video.errorGeneric';
}

/**
 * Cross-platform compatibility: Desktop stores url_type as string, web stores video_type as number.
 * Mapping: desktop "local" ↔ web Local(0), "network" ↔ External(2), "cloud" ↔ Internal(1)
 */
const DESKTOP_TO_WEB_TYPE: Record<DesktopVideoUrlType, VideoType> = {
  local: VideoType.Local,
  network: VideoType.External,
  cloud: VideoType.Internal,
};

const WEB_TO_DESKTOP_TYPE: Record<VideoType, DesktopVideoUrlType> = {
  [VideoType.Local]: 'local',
  [VideoType.Internal]: 'cloud',
  [VideoType.External]: 'network',
};

/**
 * Resolve video type from block data, reading both web and desktop keys.
 * Desktop writes `url_type` (string), web writes `video_type` (number).
 */
export function resolveVideoType(data: { video_type?: VideoType; url_type?: DesktopVideoUrlType }): VideoType | undefined {
  // Flutter updates url_type without knowing about Web's legacy video_type.
  // All current Web writers update both, so the shared key is authoritative.
  if (data.url_type !== undefined) return DESKTOP_TO_WEB_TYPE[data.url_type];
  if (data.video_type !== undefined) return data.video_type;
  return undefined;
}

/**
 * Build cross-platform video block data with both web and desktop type keys.
 */
export function videoTypeData(webType: VideoType): { video_type: VideoType; url_type: DesktopVideoUrlType } {
  return {
    video_type: webType,
    url_type: WEB_TO_DESKTOP_TYPE[webType],
  };
}

const directFile = /\.(mp4|mov|avi|webm|flv|m4v|mpeg|mpg|h264|ogv)(?:$|[?#])/i;

export function isDirectVideo(url: string) {
  if (/^(blob:|data:video\/)/i.test(url)) return true;
  try {
    return directFile.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export function parseVideoLink(value: string) {
  try {
    const input = value.trim();
    const url = new URL(processUrl(input) || input);

    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    let name = url.pathname.split('/').filter(Boolean).pop() || url.hostname;

    try {
      name = decodeURIComponent(name);
    } catch {
      /* Preserve a malformed encoded filename as text. */
    }

    return {
      url: url.href,
      name,
      isVideo: isDirectVideo(url.href) || matchesVideoSource(url),
    };
  } catch {
    return;
  }
}
