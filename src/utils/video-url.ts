import * as playerPatterns from 'react-player/lib/patterns.js';

import { VideoType } from '@/application/types';
import type { DesktopVideoUrlType } from '@/application/types';
import { processUrl } from '@/utils/url';

// Document readers also run in Node (including Playwright BDD generation).
// Load only the provider predicates. Node exposes this CJS module through
// default, while the web bundler and Jest expose its named exports.
const videoMatchers = Object.values(playerPatterns.canPlay ?? playerPatterns.default.canPlay);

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

  // Exclude audio-only file URLs (ReactPlayer.canPlay returns true for audio files)
  if (AUDIO_ONLY_EXTENSIONS.test(processedUrl)) return false;

  return videoMatchers.some((matches) => matches(processedUrl));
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
      isVideo:
        isDirectVideo(url.href) ||
        isValidVideoUrl(`${url.origin}${url.pathname}`) ||
        (/^(?:www\.|m\.|player\.)?(youtube\.com|youtu\.be|vimeo\.com|facebook\.com|twitch\.tv|dailymotion\.com|dai\.ly|wistia\.com|streamable\.com|vidyard\.com)$/.test(
          url.hostname
        ) &&
          isValidVideoUrl(url.href)),
    };
  } catch {
    return;
  }
}
