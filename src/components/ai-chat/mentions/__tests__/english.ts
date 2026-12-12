import english from '@/@types/translations/en.json';

/**
 * The English text of a translation key, with its `{{values}}` filled in, for tests that read
 * what a reader would read. A key that has no text is returned as it is.
 */
export function inEnglish(key: string, values: Record<string, unknown> = {}): string {
  const text = key
    .split('.')
    .reduce<unknown>(
      (found, part) => (typeof found === 'object' && found !== null ? (found as Record<string, unknown>)[part] : undefined),
      english
    );

  if (typeof text !== 'string') return key;
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name] ?? ''));
}
