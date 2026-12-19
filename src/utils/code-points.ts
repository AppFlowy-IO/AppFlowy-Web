const SURROGATE = /[\ud800-\udfff]/;

/** Return the first `max` Unicode code points without splitting surrogate pairs. */
export function truncateCodePoints(text: string, max: number): string {
  // A string never holds more code points than UTF-16 units.
  if (text.length <= max) return text;

  let count = 0;

  for (let index = 0; index < text.length; index += 1) {
    if (count === max) return text.slice(0, index);

    if (isLeadSurrogatePair(text, index)) index += 1;
    count += 1;
  }

  return text;
}

/**
 * The code points of `text`, counted as `Array.from(text).length` without the array. Every unit
 * before the first surrogate is a code point of its own, and the engine finds that surrogate far
 * faster than a loop (at once in a string with no character above U+00FF), so a long title
 * without one costs next to nothing.
 */
export function countCodePoints(text: string): number {
  const first = text.search(SURROGATE);

  if (first === -1) return text.length;

  let count = first;

  for (let index = first; index < text.length; index += 1) {
    if (isLeadSurrogatePair(text, index)) index += 1;
    count += 1;
  }

  return count;
}

function isLeadSurrogatePair(text: string, index: number): boolean {
  const unit = text.charCodeAt(index);

  if (unit < 0xd800 || unit > 0xdbff || index + 1 >= text.length) return false;

  const next = text.charCodeAt(index + 1);

  return next >= 0xdc00 && next <= 0xdfff;
}
