// REST upserts use the first 16 bytes of a hash as the row ID. The version
// and variant bits belong to that identity, just like every other bit.
const ROW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRowId(id: string): boolean {
  return id.length === 36 && ROW_ID.test(id);
}

export function rowIdBytes(id: string): Uint8Array | undefined {
  if (!isRowId(id)) return undefined;
  const hex = id.replace(/-/g, '');
  const bytes = new Uint8Array(16);

  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }

  return bytes;
}

const byteHex = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export function rowIdFromBytes(bytes?: Uint8Array | null): string | null {
  if (bytes?.length !== 16) return null;
  let id = '';

  for (let i = 0; i < bytes.length; i++) {
    if (i === 4 || i === 6 || i === 8 || i === 10) id += '-';
    id += byteHex[bytes[i]];
  }

  return id;
}
