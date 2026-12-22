type GenericFamily = 'serif' | 'sans-serif' | 'monospace';

// The first match decides: "DejaVu Sans Mono" is monospace and "Alegreya Sans" is not a serif.
// Most names state their class. The rest are common fonts that do not.
const CLASSES: ReadonlyArray<readonly [GenericFamily, RegExp]> = [
  ['monospace', /mono\b|\bcode\b|courier|consolas|menlo|monaco|inconsolata|lucida console/i],
  ['sans-serif', /sans|gothic/i],
  ['serif', /serif|slab|\b(times|georgia|cambria|constantia|century|palatino|antiqua|bookman|charter|rockwell)\b/i],
  ['serif', /garamond|baskerville|bodoni|didot|caslon|goudy|cochin|hoefler|iowan|perpetua|playfair|merriweather/i],
  ['serif', /\b(lora|crimson|cormorant|fraunces|newsreader|spectral|literata|alegreya|bitter|tinos|gelasio)\b/i],
  ['serif', /mincho|myeongjo|batang|songti|stsong|simsun|fangsong|mingliu|宋|明朝|明體|바탕|명조/i],
];

/**
 * CSS value for a slide font. The model or an imported template picks one family, which the
 * reader's computer may not have. The generic family then keeps the text in the same class of font.
 */
export function slideFontFamily(name: string) {
  const generic = CLASSES.find(([, names]) => names.test(name))?.[0] ?? 'sans-serif';

  return `"${name.replace(/["\\]/g, '\\$&')}", ${generic}`;
}
