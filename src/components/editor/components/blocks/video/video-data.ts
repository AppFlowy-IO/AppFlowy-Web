import { AlignType, VideoBlockData, VideoType } from '@/application/types';
import { parseVideoLink, resolveVideoType } from '@/utils/video-url';

// Flutter's file picker accepts these containers. Actual decoding depends on
// the browser's codec support, so a failed preview must retain the source.
export { VIDEO_EXTENSIONS } from '@/utils/video-file';
export { isDirectVideo, parseVideoLink } from '@/utils/video-url';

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
