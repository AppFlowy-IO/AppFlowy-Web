import english from '@/@types/translations/en.json';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '/': '&#x2F;',
};

interface Values {
  interpolation?: { escapeValue?: boolean };
  [name: string]: unknown;
}

/**
 * The English text of a translation key, with its `{{values}}` filled in, for tests that read
 * what a reader would read. A key that has no text is returned as it is.
 *
 * A value is escaped for HTML unless the call says otherwise, as the app's i18next does. A name
 * that React writes into the page must not be escaped a second time.
 */
export function inEnglish(key: string, values: Values = {}): string {
  const text = key
    .split('.')
    .reduce<unknown>(
      (found, part) => (typeof found === 'object' && found !== null ? (found as Record<string, unknown>)[part] : undefined),
      english
    );

  if (typeof text !== 'string') return key;
  const escaped = values.interpolation?.escapeValue !== false;

  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = String(values[name] ?? '');

    return escaped ? value.replace(/[&<>"'/]/g, (character) => ESCAPES[character]) : value;
  });
}
