import { BlockType, LinkPreviewType, VideoBlockData, VideoType, YBlock, YjsEditorKey } from '@/application/types';
import { VIDEO_EXTENSIONS } from '@/utils/video-file';
import { parseVideoLink, resolveVideoType } from '@/utils/video-url';

const nativeFiles = VIDEO_EXTENSIONS.split(',');

// Flutter's network video reader accepts direct files and youtube_explode_dart
// video IDs. Other players need a link_preview so older clients can open them.
function nativeVideo(url: URL) {
  if (nativeFiles.some((ext) => url.pathname.toLowerCase().endsWith(ext))) return true;
  if (url.hostname === 'youtu.be') return /^\/[a-zA-Z0-9_-]{11}\/?$/.test(url.pathname);
  if (!/(^|\.)youtube\.com$/.test(url.hostname)) return false;
  if (url.pathname === '/watch') return /^[a-zA-Z0-9_-]{11}$/.test(url.searchParams.get('v') || '');
  if (url.pathname.startsWith('/shorts/') && (url.search || url.hash)) return false;
  return /^\/(embed|shorts)\/[a-zA-Z0-9_-]{11}$/.test(url.pathname);
}

export function sharedVideoBlock(data: VideoBlockData) {
  if (data?.url && resolveVideoType(data) === VideoType.External) {
    const link = parseVideoLink(data.url);

    if (link?.isVideo && !nativeVideo(new URL(link.url))) {
      // Inverse of webBlock: Flutter's link preview reads its label from link_name.
      const { name, ...rest } = data;

      return {
        type: BlockType.LinkPreview,
        data: { ...rest, preview_type: LinkPreviewType.Embed, ...(name && { link_name: name }) },
      };
    }
  }

  return { type: BlockType.VideoBlock, data };
}

export function writeVideoBlock(block: YBlock, data: VideoBlockData) {
  const shared = sharedVideoBlock(data);

  if (block.get(YjsEditorKey.block_type) !== shared.type) block.set(YjsEditorKey.block_type, shared.type);
  block.set(YjsEditorKey.block_data, serializeBlockData(BlockType.VideoBlock, shared.data));
}

/** Flutter's video widget reads these attributes as double, including whole
 * numbers. JSON.stringify drops the decimal and Dart then decodes an int.
 * Preserve decimal literals at the shared-document boundary, without changing
 * filenames, nested data, integer metadata or other block types. */
export function serializeBlockData(type: BlockType, data: unknown): string {
  if (type !== BlockType.VideoBlock || !data || typeof data !== 'object' || Array.isArray(data))
    return JSON.stringify(data);

  const properties = Object.entries(data).flatMap(([key, value]) => {
    const json = JSON.stringify(value);

    if (json === undefined) return [];
    const isDouble = ['width', 'height', 'size_factor'].includes(key);
    const serialized =
      isDouble && typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && !/[eE]/.test(json)
        ? `${json}.0`
        : json;

    return [`${JSON.stringify(key)}:${serialized}`];
  });

  return `{${properties.join(',')}}`;
}

/** Page conversion and first-body creation send block data inside a JSON request,
 * before a Y.Doc exists. Preserve the same numeric representation there too.
 * Return undefined when no video block needs the specialized serialization. */
export function serializeVideoDocumentRequest(request: unknown): string | undefined {
  let hasVideo = false;
  // Normalize undefined, dates and toJSON using the usual request semantics first.
  const normalized: unknown = JSON.parse(JSON.stringify(request));
  const serialize = (value: unknown): string => {
    if (!value || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(serialize).join(',')}]`;
    const record = value as Record<string, unknown>;
    const isVideo = record.type === BlockType.VideoBlock || record.ty === BlockType.VideoBlock;

    if (isVideo && record.data && typeof record.data === 'object') {
      const shared = sharedVideoBlock(record.data);

      if (record.ty === BlockType.VideoBlock) record.ty = shared.type;
      if (record.type === BlockType.VideoBlock) record.type = shared.type;
      record.data = shared.data;
    }

    return `{${Object.entries(record)
      .map(([key, child]) => {
        const videoData = isVideo && key === 'data';

        if (videoData) hasVideo = true;
        return `${JSON.stringify(key)}:${
          videoData ? serializeBlockData(BlockType.VideoBlock, child) : serialize(child)
        }`;
      })
      .join(',')}}`;
  };

  const result = serialize(normalized);

  return hasVideo ? result : undefined;
}
