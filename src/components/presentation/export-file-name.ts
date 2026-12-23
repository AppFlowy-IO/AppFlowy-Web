/** File systems allow 255 bytes, and a browser adds a number or its own ending while it saves. */
const MAX_BYTES = 200;
/** Windows keeps these names for devices, whatever follows the first dot. */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** The deck title as a file name, or the name from the server if the title cannot be one. */
export function exportFileName(title: string, issued: string) {
  const readable = title
    // Direction marks can make the end of a name look like another file type.
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\\/|]+/g, '-')
    .replace(/[:*?"<>\p{Cc}\s]+/gu, ' ')
    .replace(/^[ .]+/, '');
  const bytes = new TextEncoder().encode(readable).subarray(0, MAX_BYTES);
  // A stream may continue, so the decoder leaves out a character that was cut in the middle.
  const name = new TextDecoder().decode(bytes, { stream: true }).replace(/[ .]+$/, '');

  return name && !DEVICE.test(name) ? name + '.pptx' : issued;
}
