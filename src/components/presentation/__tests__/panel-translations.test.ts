import en from '@/@types/translations/en.json';
import ja from '@/@types/translations/ja-JP.json';
import ko from '@/@types/translations/ko-KR.json';
import zhCN from '@/@types/translations/zh-CN.json';
import zhTW from '@/@types/translations/zh-TW.json';

import { PRESENTATION_MESSAGES } from '../presentation-errors';

/** Every text of the panel by its key. */
function texts(section: object, prefix = ''): Record<string, string> {
  return Object.fromEntries(
    Object.entries(section).flatMap(([key, value]) =>
      typeof value === 'string' ? [[prefix + key, value]] : Object.entries(texts(value, prefix + key + '.'))
    )
  );
}

const panel = ({ presentation, presentationErrors }: { presentation: object; presentationErrors: object }) =>
  texts({ presentation, presentationErrors });
const values = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
const english = panel(en);

test('the English sentences for failures are those that the code falls back to', () => {
  expect(en.presentationErrors).toEqual(PRESENTATION_MESSAGES);
});

test.each(Object.entries({ 'ja-JP': ja, 'ko-KR': ko, 'zh-CN': zhCN, 'zh-TW': zhTW }))(
  'the panel has every text in %s, with the same values',
  (_language, catalog) => {
    const translated = panel(catalog);

    expect(Object.keys(translated).sort()).toEqual(Object.keys(english).sort());
    expect(Object.keys(english).filter((key) => values(translated[key]).join() !== values(english[key]).join())).toEqual([]);
  }
);
