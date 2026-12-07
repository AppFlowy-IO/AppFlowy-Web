import { AlignType, VideoBlockData, VideoType } from '@/application/types';
import { processUrl } from '@/utils/url';
import { isValidVideoUrl, resolveVideoType } from '@/utils/video-url';

// Flutter's file picker accepts these containers. Actual decoding depends on
// the browser's codec support, so a failed preview must retain the source.
export { VIDEO_EXTENSIONS } from '@/utils/video-file';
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

export function videoName(data: VideoBlockData) {
  return data.name?.trim() || parseVideoLink(data.url || '')?.name || 'Video';
}

export function videoTime(seconds: number) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const minutes = Math.floor(value / 60);

  return `${minutes.toString().padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`;
}

export function isExternalVideo(data: VideoBlockData) {
  return resolveVideoType(data) === VideoType.External;
}

export function isSupportedVideo(data: VideoBlockData) {
  return (
    (data.url_type === undefined || ['local', 'cloud', 'network'].includes(data.url_type)) &&
    (data.video_type === undefined ||
      [VideoType.Local, VideoType.Internal, VideoType.External].includes(data.video_type))
  );
}

// Flutter's OptionAlignType.fromString defaults absent/unknown values to center.
export function videoAlignment(data: VideoBlockData) {
  return data.align === AlignType.Left || data.align === AlignType.Right ? data.align : AlignType.Center;
}

export function videoRatio(width?: number, height?: number) {
  return width && height && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? width / height
    : 16 / 9;
}

/** Flutter stores intrinsic dimensions and a fraction of the document width.
 * Legacy Web blocks only stored a pixel width, which remains their display size. */
export function videoWidth(data: VideoBlockData, available: number) {
  const factor = data.size_factor;
  const intrinsicWidth = data.width && Number.isFinite(data.width) && data.width > 0 ? data.width : available;
  let naturalWidth = Math.min(available, intrinsicWidth);

  // Flutter limits an unresized portrait video so its height fits the document
  // width. Explicit size_factor values and legacy width-only blocks keep their meaning.
  if (data.width && data.height && data.height > data.width)
    naturalWidth = Math.min(naturalWidth, available * videoRatio(data.width, data.height));
  const width = factor !== undefined && Number.isFinite(factor) && factor > 0 ? available * factor : naturalWidth;

  return Math.min(available, Math.max(Math.min(120, available), width));
}
