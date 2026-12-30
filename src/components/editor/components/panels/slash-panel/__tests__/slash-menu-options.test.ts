import {
  filterSlashMenuOptions,
  groupSlashMenuOptions,
  matchesSlashMenuOption,
  SlashMenuGroupKey,
  SlashMenuOptionBase,
} from '../slash-menu-options';

const option = (overrides: Partial<SlashMenuOptionBase> & Pick<SlashMenuOptionBase, 'key'>): SlashMenuOptionBase => ({
  label: overrides.key,
  keywords: [],
  group: SlashMenuGroupKey.BasicBlocks,
  ...overrides,
});

describe('slash-menu-options', () => {
  describe('matchesSlashMenuOption', () => {
    it('matches label, key, shortcut, keywords, and aliases', () => {
      expect(matchesSlashMenuOption(option({ key: 'heading1', label: 'Heading 1' }), 'heading 1')).toBe(true);
      expect(matchesSlashMenuOption(option({ key: 'numberedList', shortcut: '1.' }), '1.')).toBe(true);
      expect(matchesSlashMenuOption(option({ key: 'divider', keywords: ['horizontal line', 'hr'] }), 'hr')).toBe(true);
      expect(matchesSlashMenuOption(option({ key: 'simpleTable', aliases: ['st'] }), 'st')).toBe(true);
    });

    it('does not match unrelated queries', () => {
      expect(matchesSlashMenuOption(option({ key: 'heading1', label: 'Heading 1' }), 'calendar')).toBe(false);
    });
  });

  describe('filterSlashMenuOptions', () => {
    it('keeps page references and databases available in a row template without offering Subpage', () => {
      const options = ['document', 'linkedDoc', 'grid', 'fullPageDashboard'].map((key) => option({ key }));
      const draft = filterSlashMenuOptions(options, { isTemplateDocument: true });

      expect(draft.map((item) => item.key)).toEqual(['linkedDoc', 'grid']);
      expect(filterSlashMenuOptions(options, { isTemplateDocument: false })).toEqual(options);
    });

    it('keeps subpages outside simple table cells', () => {
      const options = [option({ key: 'document', label: 'Subpage' }), option({ key: 'text' })];

      expect(filterSlashMenuOptions(options, {}).map((item) => item.key)).toEqual(['document', 'text']);
      expect(filterSlashMenuOptions(options, { isInsideSimpleTableCell: true }).map((item) => item.key)).toEqual(['text']);
    });

    const options = [
      option({ key: 'text' }),
      option({ key: 'simpleTable' }),
      option({ key: 'grid' }),
      option({ key: 'linkedGrid' }),
      option({ key: 'list' }),
      option({ key: 'linkedList' }),
      option({ key: 'chart' }),
      option({ key: 'linkedChart' }),
      option({ key: 'outline' }),
      option({ key: 'askAIAnything' }),
      option({ key: 'aiMeetingNote', label: 'AI Meeting Note', keywords: ['meeting', 'minutes', 'record'] }),
      option({ key: 'aiTranscript', label: 'AI transcript', keywords: ['transcription', 'meeting', 'audio', 'video'] }),
      option({ key: 'video' }),
      option({ key: 'pdf' }),
      option({ key: 'dateOrReminder', keywords: ['date', 'reminder'] }),
    ];

    it('hides desktop-excluded commands inside simple table cells', () => {
      const result = filterSlashMenuOptions(options, { isInsideSimpleTableCell: true });

      expect(result.map((item) => item.key)).toEqual(['text', 'video', 'pdf', 'dateOrReminder']);
    });

    it('offers both meeting commands outside tables and meetings', () => {
      expect(filterSlashMenuOptions(options, { searchText: 'meeting' }).map((item) => item.key)).toEqual([
        'aiMeetingNote', 'aiTranscript',
      ]);
      expect(filterSlashMenuOptions(options, { searchText: 'minutes' }).map((item) => item.key)).toEqual(['aiMeetingNote']);
    });

    it('finds AI transcript from its media keywords outside nested blocks', () => {
      ['transcript', 'transcription', 'audio'].forEach((searchText) => {
        expect(filterSlashMenuOptions(options, { searchText }).map((item) => item.key)).toEqual(['aiTranscript']);
      });
    });

    it('hides desktop-excluded commands inside AI meeting blocks', () => {
      const result = filterSlashMenuOptions(options, { isInsideAIMeeting: true });

      expect(result.map((item) => item.key)).toEqual(['text', 'dateOrReminder']);
    });

    it('applies search after context exclusions', () => {
      const result = filterSlashMenuOptions(options, {
        searchText: 'reminder',
        isInsideSimpleTableCell: true,
      });

      expect(result.map((item) => item.key)).toEqual(['dateOrReminder']);
    });

    it('hides dashboard and linked dashboard inside simple table cells and AI meeting blocks', () => {
      const dashboardOptions = [
        option({ key: 'text' }),
        option({ key: 'dashboard', group: SlashMenuGroupKey.Database }),
        option({ key: 'fullPageDashboard', group: SlashMenuGroupKey.Database }),
        option({ key: 'linkedDashboard', group: SlashMenuGroupKey.Database }),
      ];

      expect(filterSlashMenuOptions(dashboardOptions, {}).map((item) => item.key)).toEqual([
        'text',
        'dashboard',
        'fullPageDashboard',
        'linkedDashboard',
      ]);
      expect(
        filterSlashMenuOptions(dashboardOptions, { isInsideSimpleTableCell: true }).map((item) => item.key)
      ).toEqual(['text']);
      expect(filterSlashMenuOptions(dashboardOptions, { isInsideAIMeeting: true }).map((item) => item.key)).toEqual([
        'text',
      ]);
    });
  });

  describe('groupSlashMenuOptions', () => {
    it('keeps desktop-style group ordering and omits empty groups', () => {
      const result = groupSlashMenuOptions([
        option({ key: 'grid', group: SlashMenuGroupKey.Database }),
        option({ key: 'text', group: SlashMenuGroupKey.BasicBlocks }),
        option({ key: 'emoji', group: SlashMenuGroupKey.Inline }),
      ]);

      expect(result.map((group) => group.group)).toEqual([
        SlashMenuGroupKey.BasicBlocks,
        SlashMenuGroupKey.Database,
        SlashMenuGroupKey.Inline,
      ]);
    });
  });
});
