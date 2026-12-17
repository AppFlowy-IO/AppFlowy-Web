import { BlockType } from '@/application/types';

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
