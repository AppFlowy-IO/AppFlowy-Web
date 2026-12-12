import { createInstance } from 'i18next';

import en from '../en.json';
import ja from '../ja-JP.json';

const japanese = createInstance();

beforeAll(async () => {
  await japanese.init({
    lng: 'ja-JP',
    fallbackLng: false,
    resources: { 'ja-JP': { translation: ja } },
  });
});

it('substitutes names and dates in Japanese instead of displaying format tokens', () => {
  expect(japanese.t('tooltip.referencePage', { name: 'ページ' })).toContain('このページ');
  expect(japanese.t('views.deleteContentTitle', { pageType: 'ボード' })).toContain('ボードを削除');
  expect(japanese.t('views.deleteContentCaption', { pageType: 'ボード' })).toContain('このボード');
  expect(japanese.t('web.fileBlock.uploadedAt', { time: '昨日' })).toContain('昨日にアップロード');
  expect(japanese.t('web.fileBlock.linkedAt', { time: '昨日' })).toContain('昨日にリンク');
  expect(japanese.t('template.requiredField', { field: '名前' })).toBe('名前は必須です');
  expect(japanese.t('template.addCategory', { category: '旅行' })).toBe('「旅行」を追加');
  expect(japanese.t('template.searchInCategory', { category: '旅行' })).toBe('旅行内を検索');
  expect(japanese.t('error.widgetCopyFailed', { name: '売上' })).toContain('「売上」');
});

it.each([0, 1, 3])('uses Japanese count forms for %i items', (count) => {
  expect(japanese.t('grid.row.deleteRowPrompt', { count })).toContain(`${count}行を削除`);
  expect(japanese.t('importPanel.successCount', { count })).toContain(`${count}件`);
  expect(japanese.t('settings.mcp.pendingRequestsBadge', { count })).toContain(`${count}件`);
  expect(japanese.t('shareAction.groupMembersCount', { count })).toContain(`${count}人`);
});

it('uses Japanese for sign-in, chat, meeting actions and client error fallbacks', () => {
  expect(japanese.t('web.signInAgreement')).toContain(`「${japanese.t('web.continue')}」`);
  expect(japanese.t('chat.inputMessageHint')).toContain('AppFlowy AI');
  expect(japanese.t('document.aiMeeting.import.upload')).toBe('音声ファイルを文字起こし');
  expect(japanese.t('document.aiMeeting.tab.transcript')).toBe('文字起こし');
  expect(japanese.t('userError.SIGN_UP_RESTRICTED')).toContain('登録できません');
  expect(japanese.t('userErrorDetail.withCode', { code: 123, message: '例' })).toBe('エラー123：例');
});

it('quotes the same Japanese confirmation phrase in the prompt and validation error', () => {
  const phrase = japanese.t('newSettings.myAccount.deleteAccount.confirmHint3');

  expect(phrase).toBe('自分のアカウントを削除');
  expect(japanese.t('newSettings.myAccount.deleteAccount.confirmHint1')).toContain(phrase);
  expect(japanese.t('newSettings.myAccount.deleteAccount.confirmTextValidationFailed')).toContain(phrase);
});

it('preserves interpolation parameters and embedded components in Japanese messages', () => {
  const tokens = (text: string) => (text.match(/\{\{?[^{}]*\}\}?|<\/?\w+\s*\/?>/g) ?? []).sort();
  const mismatches: string[] = [];

  function compare(source: object, prefix = '') {
    for (const [key, value] of Object.entries(source)) {
      const path = prefix + key;

      if (typeof value === 'string') {
        const translation = japanese.getResource('ja-JP', 'translation', path);

        if (typeof translation !== 'string') continue;

        if (translation.includes('@:') || tokens(value).join() !== tokens(translation).join()) {
          mismatches.push(path);
        }
      } else {
        compare(value, path + '.');
      }
    }
  }

  compare(en);
  expect(mismatches).toEqual([]);
});
