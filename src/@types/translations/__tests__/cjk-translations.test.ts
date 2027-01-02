import { createInstance } from 'i18next';

import en from '../en.json';
import ja from '../ja-JP.json';
import ko from '../ko-KR.json';
import simplified from '../zh-CN.json';
import traditional from '../zh-TW.json';

const catalogs = { 'zh-CN': simplified, 'zh-TW': traditional, 'ja-JP': ja, 'ko-KR': ko };

// Database screens pass English defaults inline, so a missing entry shows English without an error.
const databaseKeys = [
  'button.loading',
  'button.remove',
  'button.undo',
  'board.numberGrouping.invalidNumber',
  ...[
    'source',
    'openOriginal',
    'linkAnother',
    'sharedFields',
    'search',
    'noMatch',
    'linkFailed',
    'permissionCheckFailed',
    'viewInTrash',
    'viewDeleted',
    'noAccess',
  ].map((name) => `document.inlineDatabase.${name}`),
  ...[
    'title',
    'today',
    'previousMonth',
    'nextMonth',
    'allDay',
    'move',
    'events',
    'addEvent',
    'noEvents',
    'unscheduled',
    'loadFailed',
    'saveFailed',
  ].map((name) => `calendar.${name}`),
  'grid.field.dateFieldName',
  'grid.field.timeFieldName',
  'grid.filter.selectProperty',
  'grid.filter.chooseCondition',
  'grid.rollup.filterModeTitle',
  'databaseViewCreation.dashboardOnlineRequired',
  'document.slashMenu.name.dashboard',
  'form.removeCondition',
  ...Object.keys(en.grid.numberFormats).map((name) => `grid.numberFormats.${name}`),
  ...Object.keys(en.grid.formula.help).map((name) => `grid.formula.help.${name}`),
  ...Object.keys(en.grid.formula.dependency).map((name) => `grid.formula.dependency.${name}`),
  ...Object.keys(en.grid.formula.related).map((name) => `grid.formula.related.${name}`),
  ...Object.keys(en.grid.conditionalColor).map((name) => `grid.conditionalColor.${name}`),
];

it('includes the database screens’ copy in the English catalog', async () => {
  const app = createInstance();

  await app.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: en } } });
  for (const key of databaseKeys) {
    expect({ key, value: app.getResource('en', 'translation', key) }).toEqual({
      key,
      value: expect.stringMatching(/\S/),
    });
  }
});

describe.each(Object.entries(catalogs))('%s Web translations', (language, translation) => {
  const app = createInstance();

  beforeAll(async () => {
    await app.init({ lng: language, fallbackLng: false, resources: { [language]: { translation } } });
  });

  it('provides local copy for sign-in, database layouts, settings and document actions', () => {
    const keys = [
      'signIn.signInWithEmail',
      'signIn.signInWithPassword',
      'web.signInAgreement',
      'web.termOfUse',
      'web.privacyPolicy',
      'settings.accountPage.language.title',
      'settings.accountPage.password.title',
      'settings.accountPage.deleteAccount.title',
      'web.startWeekOn',
      'moreAction.duplicateCheckFailed',
      'versionHistory.versionHistory',
      'shareAction.findAndReplace',
      'disclosureAction.lockPage',
      'grid.rowTemplate.noTemplatesYet',
      'grid.rowTemplate.emptyRow',
      'grid.rowTemplate.newTemplate',
      'document.aiMeeting.import.upload',
      'document.mention.deleted',
      'contactsPage.contact',
      'contactsPage.invitedMember',
      'chat.errors.serverPromptsUnsupported',
      'trash.keptRowsInUse',
      'calendar.deleteEventPrompt_one',
      'calendar.deleteEventPrompt_other',
      'document.plugins.simpleTable.moreActions.mergeCells',
      'document.plugins.simpleTable.moreActions.unmergeCells',
      'document.plugins.simpleTable.moreActions.unmergeBeforeDelete',
      'userError.PERMISSION_REQUIRED',
      'error.generalError',
      'commandPalette.navigateHint',
      'search.clear',
      'searchLabel',
      'untitled',
      'settings.billingPage.addons.removeDialog.description',
      'settings.comparePlanDialog.downgradeDialog.description',
      'settings.comparePlanDialog.downgradeDialog.downgradeLabel',
      'rowComment.commentPlaceholder',
      'inlineComment.comments',
      'inlineComment.open',
      'inlineComment.resolved',
      'inlineComment.all',
      'importPanel.title',
      'importPanel.cancelImport',
      'importPanel.importingProgress',
      'userError.IMPORT_PDF_NEEDS_OCR',
      'presentation.create',
      'presentation.template.fontFallback',
      'presentation.template.reviewContent',
      'presentation.template.previewUnavailable',
      'presentation.template.previewBusy',
      'presentation.slides',
      'presentation.characters',
      'presentation.instructionsTooLong',
      'presentation.instructionsHint',
      'presentation.instructionsExample',
      'presentation.templateInstructionsHint',
      'presentation.templateInstructionsExample',
      'presentation.generate',
      'userError.CONTENT_UNAVAILABLE',
      'button.retry',
      'form.builderName',
      'grid.defaultFields.name',
      'grid.defaultFields.type',
      'grid.defaultFields.done',
      ...databaseKeys,
      ...['grid', 'board', 'calendar', 'chart', 'timeline', 'dashboard', 'list', 'gallery', 'feed'].map(
        (layout) => `${layout}.menuName`
      ),
    ];

    for (const key of keys) {
      const value = app.getResource(language, 'translation', key);

      expect({ key, value }).toEqual({ key, value: expect.stringMatching(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/) });
      expect(value).not.toContain('@:');
    }
  });

  it('translates meeting notes, filing settings and side peek controls without falling back to English', () => {
    const check = (key: string, source: string | object) => {
      if (typeof source === 'string') {
        const value = app.getResource(language, 'translation', key);
        const placeholders = (text: string) => (text.match(/{{\w+}}/g) ?? []).sort();

        expect({ key, value }).toEqual({
          key,
          value: expect.stringMatching(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/),
        });
        expect({ key, tokens: placeholders(value) }).toEqual({ key, tokens: placeholders(source) });
      } else {
        for (const [name, child] of Object.entries(source)) {
          check(`${key}.${name}`, child);
        }
      }
    };

    check('meetings', en.meetings);
    check('settings.meetingNotes', en.settings.meetingNotes);
    check('document.aiMeeting', en.document.aiMeeting);
    check('grid.rowPage.previousRow', en.grid.rowPage.previousRow);
    check('grid.rowPage.nextRow', en.grid.rowPage.nextRow);
    check('grid.rowPage.openAsSidePeekPanel', en.grid.rowPage.openAsSidePeekPanel);
    check('grid.row.moveWarning', en.grid.row.moveWarning);

    expect(app.t('settings.meetingNotes.confirm', { name: 'Product' })).toContain('Product');
    expect(app.t('document.aiMeeting.speakerFallback', { id: '42' })).toContain('42');
  });

  it.each([1, 3])('localizes the warnings for %i Board cards or calendar events', (count) => {
    const message = app.t('grid.row.deleteRowPrompt', { count });

    expect(message).toContain(String(count));
    expect(message).toMatch(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/);
    expect(app.t('calendar.deleteEventPrompt', { count })).toMatch(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/);
  });

  it('substitutes Web names and counts without leaking native format tokens', () => {
    const action = app.t('button.remove');
    const removeCondition = app.t('form.removeCondition', { action, number: 2 });

    expect(app.t('grid.relation.linkedRowListLabel', { count: 3 })).toContain('3');
    expect(removeCondition).toContain(action);
    expect(removeCondition).toContain('2');
    expect(app.t('settings.billingPage.addons.removeDialog.description').match(/\{plan\}/g)).toHaveLength(2);
    expect(app.t('presentation.instructionsTooLong', { limit: '1,000' })).toContain('1,000');
    expect(app.t('grid.rowTemplate.templatesFor', { databaseName: 'Atlas' })).toContain('Atlas');
    expect(app.t('views.deleteContentTitle', { pageType: 'Board' })).toContain('Board');
    expect(app.t('views.deleteContentCaption', { pageType: 'Board' })).toContain('Board');
    expect(app.t('chat.inputMessageHint')).toContain('AppFlowy');
    expect(app.t('shareAction.groupMembersCount', { count: 3 })).toContain('3');
    expect(app.t('importPanel.successCount', { count: 3 })).toContain('3');
    const progress = app.t('importPanel.importingProgress', { current: 2, total: 7 });

    expect(progress).toContain('2');
    expect(progress).toContain('7');
  });
});
