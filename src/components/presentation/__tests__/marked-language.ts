import './init-presentation-i18n';
import i18next from 'i18next';

import en from '@/@types/translations/en.json';

/** English in which every text of the locale files is marked, so that a text written in the code stands out. */
export const MARKED_LANGUAGE = 'en-XA';

const mark = (texts: object): object =>
  Object.fromEntries(Object.entries(texts).map(([key, value]) => [key, typeof value === 'string' ? `«${value}»` : mark(value)]));

i18next.addResourceBundle(MARKED_LANGUAGE, 'translation', mark(en));

/** Shown texts and names that no translator can reach. Content of the test itself needs letters other than Latin ones. */
export function untranslated(root: Element = document.body): string[] {
  const names = [...root.querySelectorAll('*')].flatMap((element) =>
    ['aria-label', 'title', 'placeholder', 'alt'].map((name) => element.getAttribute(name) ?? '')
  );
  const texts = [...root.querySelectorAll('*')].flatMap((element) =>
    [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.nodeValue ?? '')
  );

  return [...new Set([...names, ...texts])].filter((text) => /[a-z]/i.test(text.replace(/«[^»]*»/g, '')));
}
