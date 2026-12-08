// Keep file classification independent of provider SDKs and the editor UI.
// These are the extensions accepted by Flutter's video picker.
const extensions = ['.mp4', '.mov', '.avi', '.webm', '.flv', '.m4v', '.mpeg', '.h264'];

export const VIDEO_EXTENSIONS = extensions.join(',');

export function isVideoFile(file: Pick<File, 'name' | 'type'>) {
  return (
    file.type.toLowerCase().startsWith('video/') ||
    extensions.some((extension) => file.name.toLowerCase().endsWith(extension))
  );
}
