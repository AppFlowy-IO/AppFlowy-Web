// eslint-disable-next-line import/no-unresolved
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { toast } from 'sonner';
import * as Y from 'yjs';

import en from '@/@types/translations/en.json';
import { ERROR_CODE } from '@/application/constants';
import { databaseDoc, serverError, VIEW_ID, viewIn } from '@/application/database-yjs/__tests__/database-documents';
import {
  changeRule,
  dropRule,
  FakeRule,
  fakeRules,
  FakeSettings,
  storedRule,
} from '@/application/database-yjs/conditional-color/__tests__/fake-settings';
import { ShownRule } from '@/application/database-yjs/conditional-color/settings-store';
import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { CalculationType, FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import { SelectOptionColor } from '@/application/database-yjs/fields';
import { rememberRollupTarget } from '@/application/database-yjs/rollup/filter';
import { ColorSettingsControl, getColorSettings } from '@/application/services/js-services/http/conditional-color-api';
import { YDatabase, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { useRelationData } from '@/components/database/components/property/relation/useRelationData';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { SERVER_INFO_LOADING, updateServerInfo } from '@/utils/server-info';

import { ColorRulesPanel } from '../ColorRulesPanel';
import { ColorRulesSettings, ColorRulesSheetHost } from '../ColorRulesSettings';
import { RuleColorIcon } from '../RuleColorPalette';

jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));
jest.mock('@/application/services/js-services/http/conditional-color-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/conditional-color-api'),
  getColorSettings: jest.fn(),
}));

jest.mock('@/components/database/components/property/relation/useRelationData', () => ({
  useRelationData: jest.fn(() => ({ loading: false })),
}));
jest.mock('@/components/database/components/template/TemplateRelationFilter', () => ({
  // The rows of the real list are no buttons either.
  TemplateRelationFilter: ({ onAddRelationRowId }: { onAddRelationRowId: (rowId: string) => void }) => (
    <div data-testid='related-row' onClick={() => onAddRelationRowId('row-b')} />
  ),
}));
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => ({
  useMentionableUsersWithAutoFetch: () => ({
    loading: false,
    users: [{ person_id: 'ana', uid: '42', name: 'Ana', email: '', role: 0, avatar_url: null, invited: false }],
  }),
}));

const mockAsk = jest.mocked(getColorSettings);

const options = [
  { id: 'low', name: 'Low', color: 'Green' },
  { id: 'high', name: 'High', color: 'LightPink' },
];

const fields = {
  title: { id: 'title', name: 'Task', ty: FieldType.RichText, is_primary: true, type_option: {} },
  due: { id: 'due', name: 'Due date', ty: FieldType.DateTime, type_option: {} },
  stay: { id: 'stay', name: 'Stay', ty: FieldType.DateTime, type_option: {} },
  period: { id: 'period', name: 'Period', ty: FieldType.DateTime, type_option: {} },
  hours: { id: 'hours', name: 'Hours', ty: FieldType.Number, type_option: {} },
  priority: {
    id: 'priority',
    name: 'Priority',
    ty: FieldType.SingleSelect,
    type_option: {
      [FieldType.SingleSelect]: { content: JSON.stringify({ options, disable_color: false }) },
    },
  },
  done: { id: 'done', name: 'Done', ty: FieldType.Checkbox, type_option: {} },
  owner: { id: 'owner', name: 'Owner', ty: FieldType.Person, type_option: {} },
  author: { id: 'author', name: 'Author', ty: FieldType.CreatedBy, type_option: {} },
  project: {
    id: 'project',
    name: 'Project',
    ty: FieldType.Relation,
    type_option: { [FieldType.Relation]: { database_id: 'projects' } },
  },
  stage: {
    id: 'stage',
    name: 'Stage',
    ty: FieldType.Rollup,
    type_option: { [FieldType.Rollup]: { relation_field_id: 'project', target_field_id: 'priority', show_as: 1 } },
  },
  finished: {
    id: 'finished',
    name: 'Finished',
    ty: FieldType.Rollup,
    type_option: {
      [FieldType.Rollup]: {
        relation_field_id: 'project',
        target_field_id: 'done',
        calculation_type: CalculationType.PercentChecked,
      },
    },
  },
  rates: {
    id: 'rates',
    name: 'Open rates',
    ty: FieldType.Rollup,
    type_option: {
      [FieldType.Rollup]: {
        relation_field_id: 'project',
        target_field_id: 'rate',
        show_as: RollupDisplayMode.OriginalList,
        // It showed "Percent not empty" before.
        calculation_type: CalculationType.PercentNotEmpty,
      },
    },
  },
  files: { id: 'files', name: 'Files', ty: FieldType.Media, type_option: {} },
};

const i18n = createInstance();

beforeAll(async () => {
  await i18n.use(initReactI18next).init({ lng: 'en', resources: { en: { translation: en } } });
});

describe('the color rules in the settings of a view', () => {
  let doc: YDoc;
  let context: Partial<DatabaseContextState>;
  let server: FakeSettings;

  const setUp = (rules: Record<string, Partial<FakeRule> & { field: string }>) => {
    doc = databaseDoc({ view: fakeRules(rules), fields });
    const orders = new Y.Array<{ id: string }>();

    (viewIn(doc) as unknown as Y.Map<unknown>).set('field_orders', orders);
    orders.push(Object.keys(fields).map((id) => ({ id })));
  };

  const withContext = (children: JSX.Element) => (
    <I18nextProvider i18n={i18n}>
      <DatabaseContext.Provider
        value={{
          databaseDoc: doc,
          databasePageId: VIEW_ID,
          activeViewId: VIEW_ID,
          readOnly: false,
          rowMap: {},
          workspaceId: 'workspace',
          ...context,
        }}
      >
        {children}
      </DatabaseContext.Provider>
    </I18nextProvider>
  );

  const panel = () => screen.getByTestId('color-rules-panel');
  const rows = () => screen.queryAllByTestId('color-rule-row');
  const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
  const choose = (name: string) =>
    fireEvent.click(screen.getAllByTestId('color-rule-choice').find((row) => row.textContent === name)!);
  const part = (name: string) => screen.getByTestId(`color-rule-part-${name}`).textContent;
  const stored = (id: string) => storedRule(viewIn(doc), id);
  /** Waits for all answers. */
  const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
  /** Holds the next answer back until the returned function is called. */
  const holdAnswer = () => {
    let release: () => void = () => undefined;
    const isReleased = new Promise<void>((resolve) => (release = resolve));

    mockAsk.mockImplementationOnce(async (request) => {
      await isReleased;
      return server.answer(request);
    });

    return () => {
      release();
      return settled();
    };
  };

  const showPanel = async () => {
    const shown = render(withContext(<ColorRulesPanel />));

    await settled();
    return shown;
  };

  const open = async (rules: Parameters<typeof setUp>[0], place = 0) => {
    setUp(rules);
    await showPanel();
    fireEvent.click(rows()[place]);
  };

  beforeEach(() => {
    context = {};
    server = new FakeSettings({
      title: 'text',
      hours: 'number',
      due: 'day',
      stay: 'days',
      period: 'period',
      priority: 'options',
      stage: 'options',
      finished: 'number',
      rates: 'number',
      owner: 'people',
      author: 'authors',
      project: 'rows',
    });
    mockAsk.mockReset();
    mockAsk.mockImplementation(server.answer);
    jest.mocked(toast.error).mockReset();
    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });

  afterEach(() => {
    // Forgets the last answer too.
    updateServerInfo(getCloudBaseURL(), { status: 'unsupported' });
    updateServerInfo(getCloudBaseURL(), SERVER_INFO_LOADING);
  });

  describe('the list', () => {
    it('explains itself as long as there are no rules', async () => {
      setUp({});
      await showPanel();
      expect(panel()).toHaveAccessibleName('Conditional color');
      expect(screen.getByTestId('color-rules-empty')).toHaveTextContent(
        'Color the rows that meet a condition, such as overdue tasks.'
      );
      expect(screen.queryByText('If a row meets several rules, the top one decides.')).toBeNull();
    });

    it('waits for the server before it says that there are none', async () => {
      setUp({});
      render(withContext(<ColorRulesPanel />));
      expect(screen.queryByTestId('color-rules-empty')).toBeNull();
      expect(screen.getByTestId('color-rule-add')).toBeDisabled();
      await settled();
      expect(screen.getByTestId('color-rules-empty')).toBeInTheDocument();
      expect(screen.getByTestId('color-rule-add')).toBeEnabled();
    });

    it('shows the name, the summary and the color of every rule', async () => {
      setUp({
        a: { field: 'due', content: { relative_date: 'Today' }, color: 'LightPink' },
        b: { field: 'priority', content: ['high', 'low'], follows: true },
        c: { field: 'hours', content: '', color: 'Lime' },
        d: { field: 'done', partA: 'two' },
      });
      await showPanel();
      expect(rows().map((row) => row.textContent)).toEqual([
        'Due dateA is one with Today',
        'PriorityA is one with Low, High',
        'HoursNothing yet',
        'DoneA is two',
      ]);
      expect(screen.getAllByTestId('color-rule-color-icon').map((icon) => icon.getAttribute('aria-label'))).toEqual([
        'Camellia',
        'Match option',
        'Olive',
        'Default',
      ]);
      expect(screen.getByText('If a row meets several rules, the top one decides.')).toBeInTheDocument();
    });

    it('shows the hue of a color, whichever of its shades it is', () => {
      const hues = ['Mauve', 'Lilac', 'Camellia', 'Papaya', 'Mango', 'Olive', 'Grass', 'Jade', 'Azure', 'Iron'];
      const icons = [...Object.values(SelectOptionColor), 'Newer'].map((color) =>
        // Unlike this, the test browser leaves out colors that are variables.
        renderToStaticMarkup(
          <I18nextProvider i18n={i18n}>
            <RuleColorIcon rule={{ color } as ShownRule} />
          </I18nextProvider>
        )
      );
      const looks = icons.map((icon) => /background:([^"]*)/.exec(icon)?.[1]);

      expect(icons.map((icon) => /aria-label="([^"]*)/.exec(icon)?.[1])).toEqual([...hues, ...hues, 'Default']);
      expect(looks.slice(10, 20)).toEqual(looks.slice(0, 10));
      expect(new Set(looks).size).toBe(11);
    });

    it('says what is wrong with a rule, and names one without a property', async () => {
      setUp({
        a: { field: 'gone', hint: 'The property was {button.remove}d' },
        b: { field: 'due', hint: 'Another reason' },
        c: { field: 'due', hint: 'Newer', isClosed: true },
      });
      await showPanel();
      expect(rows().map((row) => row.textContent)).toEqual([
        'GoneThe property was Removed',
        'Due dateAnother reason',
        'Something newerNewer',
      ]);
    });

    it('names the options of a rollup as soon as they are known', async () => {
      setUp({ a: { field: 'stage', content: ['low', 'high'] } });
      await showPanel();
      expect(rows()[0]).toHaveTextContent('A is one with 2');
      const field = (id: string) =>
        (doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase)
          .get(YjsDatabaseKey.fields)
          .get(id);

      act(() => rememberRollupTarget(field('stage'), field('priority')));
      expect(rows()[0]).toHaveTextContent('A is one with Low, High');
    });

    it('adds a rule for a property and opens it', async () => {
      setUp({ a: { field: 'title' } });
      await showPanel();
      click('color-rule-add');
      expect(panel()).toHaveAccessibleName('Select property');
      // The server does not offer this one.
      expect(screen.queryByTestId('color-rule-property-files')).toBeNull();
      click('color-rule-property-due');
      await settled();
      expect(panel()).toHaveAccessibleName('Color rule 2');
      expect(part('property')).toBe('PropertyDue date');
      expect(part('partA')).toBe('Part AOne');
      expect(part('value')).toBe('ValueNothing yet');
      expect(server.edits).toEqual([{ type: 'add', field_id: 'due' }]);
    });

    it('adds one rule for two quick clicks', async () => {
      setUp({});
      await showPanel();
      click('color-rule-add');
      const row = screen.getByTestId('color-rule-property-due');

      act(() => {
        row.click();
        row.click();
      });
      await settled();
      expect(panel()).toHaveAccessibleName('Color rule');
      expect(server.edits).toHaveLength(1);
    });

    it('finds a property by its name', async () => {
      setUp({});
      await showPanel();
      click('color-rule-add');
      const search = screen.getByRole('textbox', { name: 'Search for a property…' });

      expect(search).toHaveFocus();
      fireEvent.change(search, { target: { value: ' PRIÓ' } });
      expect(screen.getAllByTestId(/^color-rule-property-(?!search)/)).toHaveLength(1);
      expect(screen.getByTestId('color-rule-property-priority')).toBeInTheDocument();
      fireEvent.change(search, { target: { value: 'nothing' } });
      expect(screen.getByText('No results')).toBeInTheDocument();
    });

    it('takes no more rules than the server says', async () => {
      server.limit = 2;
      setUp({ a: { field: 'title' }, b: { field: 'title' } });
      await showPanel();
      expect(screen.getByTestId('color-rule-add')).toBeDisabled();
    });

    it('moves a rule with the keyboard, keeps the focus on it and says where it went', async () => {
      setUp({ a: { field: 'title' }, b: { field: 'due' }, c: { field: 'hours' } });
      await showPanel();
      act(() => rows()[0].focus());
      fireEvent.keyDown(rows()[0], { key: 'ArrowDown', altKey: true });
      expect(rows().map((row) => row.dataset.ruleId)).toEqual(['b', 'a', 'c']);
      expect(rows()[1]).toHaveFocus();
      expect(screen.getByRole('status')).toHaveTextContent('Moved to 2 of 3');
      fireEvent.keyDown(rows()[1], { key: 'ArrowDown', altKey: true });
      fireEvent.keyDown(rows()[2], { key: 'ArrowDown', altKey: true });
      expect(rows().map((row) => row.dataset.ruleId)).toEqual(['b', 'c', 'a']);
      await settled();
      expect(server.edits).toEqual([
        { type: 'move', id: 'a', before: 'c' },
        { type: 'move', id: 'a', before: null },
      ]);
      expect(rows().map((row) => row.dataset.ruleId)).toEqual(['b', 'c', 'a']);
      expect(rows()[2]).toHaveFocus();
    });
  });

  describe('a rule', () => {
    const about = (field: string) => ({ field, partA: 'one' });

    it('changes a part on a page of its own, and goes back', async () => {
      await open({ a: { field: 'title' } });
      click('color-rule-part-partA');
      expect(panel()).toHaveAccessibleName('Part A');
      expect(
        screen.getAllByTestId('color-rule-choice').map((row) => [row.textContent, row.getAttribute('aria-pressed')])
      ).toEqual([
        ['One', 'true'],
        ['Two', 'false'],
        ['Three', 'false'],
      ]);
      choose('Two');
      expect(panel()).toHaveAccessibleName('Color rule');
      await settled();
      expect(part('partA')).toBe('Part ATwo');
      expect(server.edits).toEqual([{ type: 'choose', id: 'a', about: about('title'), part: 'partA', choice: 'two' }]);
      expect(stored('a')).toMatchObject({ partA: 'two' });
    });

    it('sends nothing if the choice is the one it has', async () => {
      await open({ a: { field: 'title' } });
      click('color-rule-part-partA');
      choose('One');
      expect(panel()).toHaveAccessibleName('Color rule');
      await settled();
      expect(server.edits).toEqual([]);
    });

    it.each([
      ['a choice', 'partA', () => choose('Two')],
      ['another property', 'property', () => click('color-rule-property-hours')],
    ])('waits for the answer to %s before anybody edits what depends on it', async (_, name, select) => {
      await open({ a: { field: 'title', content: 'x' }, b: { field: 'due' } });
      const answer = holdAnswer();
      const states = () =>
        ['property', 'partA'].map((id) => screen.getByTestId(`color-rule-part-${id}`).getAttribute('aria-disabled'));

      click(`color-rule-part-${name}`);
      select();
      expect(states()).toEqual(['true', 'true']);
      expect(screen.getByRole('textbox', { name: 'Value' })).toBeDisabled();
      click('color-rule-part-property');
      click('color-rule-part-partA');
      expect(panel()).toHaveAccessibleName('Color rule 1');
      // Everything else goes on.
      fireEvent.click(screen.getByRole('button', { name: 'Jade' }));
      click('color-rule-target-two');
      expect(screen.getByTestId('color-rule-target-two')).toHaveAttribute('aria-pressed', 'true');
      click('color-rule-move-down');
      expect(panel()).toHaveAccessibleName('Color rule 2');
      await answer();
      expect(states()).toEqual([null, null]);
      fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), { target: { value: '5' } });
      click('color-rules-back');
      await settled();
      expect(stored('a')).toMatchObject({ color: 'Aqua', content: '5' });
      expect(rows().map((row) => row.dataset.ruleId)).toEqual(['b', 'a']);
    });

    it('waits with a value that is chosen on a page, too', async () => {
      await open({ a: { field: 'priority', content: [] } });
      const answer = holdAnswer();

      click('color-rule-part-partA');
      choose('Two');
      click('color-rule-part-value');
      expect(panel()).toHaveAccessibleName('Color rule');
      await answer();
      click('color-rule-part-value');
      fireEvent.click(screen.getAllByTestId('color-rule-option')[0]);
      await settled();
      expect(stored('a')).toMatchObject({ partA: 'two', content: ['low'] });
    });

    it('takes a choice back that was just made', async () => {
      await open({ a: { field: 'title' } });
      const answer = holdAnswer();
      const takeBack = () => {
        click('color-rule-part-partA');
        if (panel().getAttribute('aria-label') === 'Part A') choose('One');
      };

      click('color-rule-part-partA');
      choose('Two');
      expect(part('partA')).toBe('Part ATwo');
      takeBack();
      await answer();
      expect(part('partA')).toBe('Part ATwo');
      takeBack();
      await settled();
      expect(part('partA')).toBe('Part AOne');
      expect(stored('a')).toMatchObject({ partA: 'one' });
    });

    it.each([[{ low: 1 }], [[1, 2]], [5], [undefined], ['low']])(
      'can have a control that only a newer version knows, with %j',
      async (content) => {
        server = new FakeSettings({ hours: 'slider' as ColorSettingsControl });
        mockAsk.mockImplementation(server.answer);
        setUp({ a: { field: 'hours', content } });
        await showPanel();
        expect(rows()[0]).toHaveTextContent(content === 'low' ? 'A is one with low' : 'Nothing yet');
        fireEvent.click(rows()[0]);
        expect(part('value')).toBe(content === 'low' ? 'Valuelow' : 'ValueNothing yet');
        click('color-rule-part-value');
        expect(panel()).toHaveAccessibleName('Value');
      }
    );

    it('can have a choice that is not offered', async () => {
      await open({ a: { field: 'title', partA: 'older' } });
      expect(part('partA')).toBe('Part AAnother one');
      click('color-rule-part-partA');
      expect(screen.getAllByTestId('color-rule-choice').map((row) => row.getAttribute('aria-pressed'))).not.toContain(
        'true'
      );
    });

    it('stores a number that is finished', async () => {
      await open({ a: { field: 'hours', content: '8' } });
      const input = screen.getByRole('textbox', { name: 'Value' });

      expect(input).toHaveValue('8');
      fireEvent.change(input, { target: { value: 'a lot' } });
      expect(input).toHaveValue('8');
      jest.useFakeTimers();
      fireEvent.change(input, { target: { value: '-' } });
      act(() => void jest.advanceTimersByTime(600));
      expect(input).toHaveValue('-');
      expect(server.edits).toEqual([]);
      fireEvent.change(input, { target: { value: '-1.5' } });
      act(() => void jest.advanceTimersByTime(600));
      jest.useRealTimers();
      await settled();
      expect(server.edits).toEqual([
        { type: 'set_value', id: 'a', about: about('hours'), control: 'number', content: '-1.5' },
      ]);
    });

    it.each(['.5', '-.5', '5.', ''])('stores "%s" as a number too', async (typed) => {
      await open({ a: { field: 'hours', content: '8' } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), { target: { value: typed } });
      click('color-rules-back');
      await settled();
      expect(server.edits).toMatchObject([{ content: typed }]);
      expect(rows()[0]).toHaveTextContent(typed ? `with ${typed}` : 'Nothing yet');
    });

    it('reads 50% as 0.5, but not for a rollup that counts to 100', async () => {
      await open({ a: { field: 'hours', content: '8' }, b: { field: 'finished', content: '8' } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), { target: { value: '50%' } });
      click('color-rules-back');
      await settled();
      fireEvent.click(rows()[1]);
      const input = screen.getByRole('textbox', { name: 'Value' });

      fireEvent.change(input, { target: { value: '50%' } });
      expect(input).toHaveValue('8');
      fireEvent.change(input, { target: { value: '50' } });
      click('color-rules-back');
      await settled();
      expect(server.edits).toMatchObject([
        { id: 'a', content: '0.5' },
        { id: 'b', content: '50' },
      ]);
    });

    it('reads 50% as 0.5 for a rollup that lists values, whatever it calculated before', async () => {
      await open({ a: { field: 'rates', content: '8' } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), { target: { value: '50%' } });
      click('color-rules-back');
      await settled();
      expect(server.edits).toMatchObject([{ id: 'a', content: '0.5' }]);
    });

    it('stores what was typed when the page is left before the pause', async () => {
      await open({ a: { field: 'title', content: '' } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), { target: { value: 'urgent' } });
      click('color-rules-back');
      // The list does not wait for the answer.
      expect(rows()[0]).toHaveTextContent('A is one with urgent');
      await settled();
      expect(server.edits).toMatchObject([{ type: 'set_value', control: 'text', content: 'urgent' }]);
      expect(stored('a')).toMatchObject({ content: 'urgent' });
    });

    it('stores what was typed when the settings are closed', async () => {
      setUp({ a: { field: 'title', content: '' } });
      const { unmount } = await showPanel();

      fireEvent.click(rows()[0]);
      fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), { target: { value: 'urgent' } });
      unmount();
      await settled();
      expect(stored('a')).toMatchObject({ content: 'urgent' });
    });

    it('sends nothing if the text is the one it had', async () => {
      await open({ a: { field: 'title', content: 'x' } });
      const input = screen.getByRole('textbox', { name: 'Value' });

      fireEvent.change(input, { target: { value: 'xy' } });
      fireEvent.change(input, { target: { value: 'x' } });
      click('color-rules-back');
      await settled();
      expect(server.edits).toEqual([]);
    });

    it('chooses several options without leaving the page', async () => {
      await open({ a: { field: 'priority', content: [] } });
      expect(part('value')).toBe('ValueNothing yet');
      click('color-rule-part-value');
      expect(panel()).toHaveAccessibleName('Value');
      const [low, high] = screen.getAllByTestId('color-rule-option');

      fireEvent.click(high);
      fireEvent.click(low);
      fireEvent.click(high);
      expect(panel()).toHaveAccessibleName('Value');
      click('color-rules-back');
      expect(part('value')).toBe('ValueLow');
      await settled();
      const toggle = { type: 'toggle', id: 'a', about: about('priority'), control: 'options' };

      expect(server.edits).toEqual([
        { ...toggle, item: 'high', on: true },
        { ...toggle, item: 'low', on: true },
        { ...toggle, item: 'high', on: false },
      ]);
      expect(stored('a')).toMatchObject({ content: ['low'] });
    });

    it.each([
      ['people', 'owner', 'ana'],
      ['authors', 'author', '42'],
    ])('chooses %s', async (control, field, item) => {
      await open({ a: { field, content: [] } });
      click('color-rule-part-value');
      fireEvent.click(
        screen.getAllByTestId('color-rule-person').find((row) => row.getAttribute('data-person-id') === item)!
      );
      await settled();
      expect(server.edits).toMatchObject([{ type: 'toggle', control, item, on: true }]);
      click('color-rules-back');
      expect(part('value')).toBe('Value1 person');
    });

    it('chooses another day', async () => {
      await open({ a: { field: 'due', content: { relative_date: 'Today' } } });
      click('color-rule-part-value');
      expect(screen.getByTestId('color-rule-date-today')).toHaveAttribute('aria-pressed', 'true');
      click('color-rule-date-tomorrow');
      await settled();
      fireEvent.click(within(screen.getByTestId('color-rule-calendar')).getAllByText('15')[0]);
      await settled();
      expect(server.edits).toMatchObject([
        { type: 'set_value', control: 'day', content: { relative_date: 'Tomorrow' } },
        { type: 'set_value', control: 'day', content: { timestamp: expect.any(Number) } },
      ]);
      expect(Object.keys((server.edits[1] as { content: object }).content)).toEqual(['timestamp']);
    });

    it('chooses the two ends of a range, in any order', async () => {
      await open({ a: { field: 'stay', content: {} } });
      click('color-rule-part-value');
      expect(screen.queryByTestId('color-rule-date-today')).toBeNull();
      const day = (name: string) => within(screen.getByTestId('color-rule-calendar')).getAllByText(name)[0];

      fireEvent.click(day('20'));
      fireEvent.click(day('12'));
      await settled();
      const [first, both] = server.edits.map((edit) => (edit as { content: { start: number; end?: number } }).content);

      expect(Object.keys(first)).toEqual(['start']);
      expect(both.end).toBe(first.start);
      expect(both.start).toBeLessThan(first.start);
    });

    it('gets another property', async () => {
      await open({ a: { field: 'priority', content: [] } });
      click('color-rule-part-property');
      expect(screen.getByTestId('color-rule-property-priority')).toHaveAttribute('aria-pressed', 'true');
      click('color-rule-property-hours');
      expect(panel()).toHaveAccessibleName('Color rule');
      await settled();
      expect(part('property')).toBe('PropertyHours');
      expect(server.edits).toEqual([{ type: 'set_field', id: 'a', field_id: 'hours' }]);
    });

    it('takes a color, and the colors of the options', async () => {
      await open({ a: { field: 'priority', content: [], follows: true } });
      const toggle = screen.getByRole('switch', { name: 'Follow the option' });
      const pressed = () =>
        screen
          .getAllByTestId('color-rule-color')
          .filter((tile) => tile.getAttribute('aria-pressed') === 'true')
          .map((tile) => tile.getAttribute('aria-label'));

      expect(toggle).toBeChecked();
      expect(pressed()).toEqual([]);
      fireEvent.click(screen.getByRole('button', { name: 'Jade' }));
      expect(toggle).not.toBeChecked();
      expect(pressed()).toEqual(['Jade']);
      fireEvent.click(toggle);
      expect(pressed()).toEqual([]);
      fireEvent.click(toggle);
      // The server chooses one.
      expect(pressed()).toEqual([]);
      await settled();
      expect(pressed()).toEqual(['Azure']);
      fireEvent.click(screen.getByRole('button', { name: 'Default' }));
      expect(pressed()).toEqual(['Default']);
      await settled();
      expect(server.edits).toEqual([
        { type: 'set_color', id: 'a', color: 'Aqua' },
        { type: 'match_option', id: 'a', on: true },
        { type: 'match_option', id: 'a', on: false },
        { type: 'set_color', id: 'a', color: null },
      ]);
    });

    it('has no switch without a label for it', async () => {
      await open({ a: { field: 'title' } });
      expect(screen.queryByRole('switch')).toBeNull();
    });

    it('has a part whose choices are shown at once', async () => {
      await open({ a: { field: 'title' } });
      expect(screen.getByRole('group', { name: 'Part B' })).toHaveTextContent('Part BOneTwo');
      expect(screen.getByTestId('color-rule-target-one')).toHaveAttribute('aria-pressed', 'true');
      click('color-rule-target-two');
      await settled();
      expect(screen.getByTestId('color-rule-target-two')).toHaveAttribute('aria-pressed', 'true');
      expect(server.edits).toEqual([{ type: 'choose', id: 'a', about: about('title'), part: 'partB', choice: 'two' }]);
    });

    it('moves up and down, as far as there are rules', async () => {
      await open({ a: { field: 'title' }, b: { field: 'due' } }, 1);
      expect(panel()).toHaveAccessibleName('Color rule 2');
      expect(screen.getByTestId('color-rule-move-down')).toBeDisabled();
      click('color-rule-move-up');
      expect(panel()).toHaveAccessibleName('Color rule 1');
      expect(screen.getByTestId('color-rule-move-up')).toBeDisabled();
      await settled();
      expect(server.edits).toEqual([{ type: 'move', id: 'b', before: 'a' }]);
    });

    it('is deleted, which leads to the list', async () => {
      await open({ a: { field: 'title' }, b: { field: 'due' } });
      click('color-rule-delete');
      expect(panel()).toHaveAccessibleName('Conditional color');
      expect(rows()).toHaveLength(1);
      await settled();
      expect(rows()).toHaveLength(1);
      expect(stored('a')).toBeUndefined();
    });

    it('says what is wrong, and is set right with one click', async () => {
      await open({ a: { field: 'title', hint: 'Something is wrong' } });
      expect(screen.getByTestId('color-rule-problem')).toHaveTextContent('Something is wrong');
      expect(part('partA')).toBe('Part ASet it right');
      expect(screen.queryByTestId('color-rule-value-input')).toBeNull();
      click('color-rule-part-partA');
      expect(panel()).toHaveAccessibleName('Color rule');
      await settled();
      expect(server.edits).toEqual([{ type: 'choose', id: 'a', about: about('title'), part: 'partA' }]);
      expect(screen.queryByTestId('color-rule-problem')).toBeNull();
      expect(part('partA')).toBe('Part AOne');
    });

    it('offers another property if its own was deleted', async () => {
      await open({ a: { field: 'gone' } });
      expect(part('property')).toBe('PropertyGone');
      expect(screen.getByRole('button', { name: 'Camellia' })).toBeEnabled();
    });

    it('can only be moved and deleted if the server says nothing about it', async () => {
      await open({ a: { field: 'title', isClosed: true, hint: 'Newer' }, b: { field: 'due' } });
      expect(screen.getByTestId('color-rule-problem')).toHaveTextContent('Newer');
      expect(
        within(panel())
          .getAllByRole('button')
          .map((button) => button.textContent)
      ).toEqual(['', 'Move up', 'Move down', 'Delete rule']);
    });

    it('is left when somebody else deletes it', async () => {
      await open({ a: { field: 'title' }, b: { field: 'due' } });
      click('color-rule-part-partA');
      act(() => dropRule(viewIn(doc), 'a'));
      await waitFor(() => expect(panel()).toHaveAccessibleName('Conditional color'));
      expect(rows()).toHaveLength(1);
    });

    it('says that there are no rows if the related database cannot be found', async () => {
      await open({ a: { field: 'project', content: [] } });
      click('color-rule-part-value');
      expect(panel()).toHaveTextContent('No records found');
    });

    it('shows a long property name in full to who chooses one', async () => {
      jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(400);
      jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
      await open({ a: { field: 'title' } });
      click('color-rule-part-property');
      const row = screen.getByTestId('color-rule-property-hours');

      jest.useFakeTimers();
      jest.spyOn(row, 'matches').mockReturnValue(true);
      act(() => row.focus());
      act(() => void jest.advanceTimersByTime(500));
      jest.useRealTimers();
      expect(screen.getByRole('tooltip')).toHaveTextContent('Hours');
      jest.restoreAllMocks();
    });
  });

  describe('keys', () => {
    it('go back with Escape to the row that led to the page', async () => {
      setUp({ a: { field: 'title' }, b: { field: 'due' } });
      await showPanel();
      act(() => rows()[1].focus());
      fireEvent.keyDown(rows()[1], { key: 'Enter' });
      expect(panel()).toHaveAccessibleName('Color rule 2');
      const partA = screen.getByTestId('color-rule-part-partA');

      act(() => partA.focus());
      fireEvent.keyDown(partA, { key: 'Enter' });
      fireEvent.click(partA);
      expect(panel()).toHaveAccessibleName('Part A');
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(screen.getByTestId('color-rule-part-partA')).toHaveFocus();
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(panel()).toHaveAccessibleName('Conditional color');
      expect(rows()[1]).toHaveFocus();
    });

    it('go back with Escape, too, if the menu was there before the settings in it', async () => {
      const menu = (settings?: JSX.Element) =>
        withContext(
          <DropdownMenu defaultOpen>
            <DropdownMenuTrigger>Settings</DropdownMenuTrigger>
            <DropdownMenuContent>{settings}</DropdownMenuContent>
          </DropdownMenu>
        );

      setUp({ a: { field: 'title' } });
      const { rerender } = render(menu());

      rerender(menu(<ColorRulesPanel />));
      await settled();
      fireEvent.click(rows()[0]);
      expect(panel()).toHaveAccessibleName('Color rule');
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(panel()).toHaveAccessibleName('Conditional color');
      // In the list, the key is for the menu.
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(screen.queryByTestId('color-rules-panel')).toBeNull();
    });

    it('do not mark a row for people who use the pointer', async () => {
      setUp({ a: { field: 'title' } });
      await showPanel();
      fireEvent.pointerDown(rows()[0]);
      fireEvent.click(rows()[0]);
      fireEvent.pointerDown(screen.getByTestId('color-rules-back'));
      click('color-rules-back');
      expect(rows()[0]).not.toHaveFocus();
      expect(panel()).toHaveFocus();
    });

    it('stay in the settings after one of them changed what has the focus', async () => {
      await open({ a: { field: 'title', hint: 'Something is wrong' }, b: { field: 'due' } });
      const problem = screen.getByTestId('color-rule-part-partA');

      act(() => problem.focus());
      fireEvent.keyDown(problem, { key: 'Enter' });
      fireEvent.click(problem);
      await settled();
      expect(part('partA')).toBe('Part AOne');
      expect(screen.getByTestId('color-rule-part-partA')).toHaveFocus();
      const moveDown = screen.getByTestId('color-rule-move-down');

      act(() => moveDown.focus());
      fireEvent.keyDown(moveDown, { key: 'Enter' });
      fireEvent.click(moveDown);
      expect(moveDown).toBeDisabled();
      expect(panel()).toHaveFocus();
      fireEvent.keyDown(panel(), { key: 'ArrowDown' });
      expect(screen.getByTestId('color-rules-back')).toHaveFocus();
    });

    it('stay on a row that does nothing until an answer is there', async () => {
      await open({ a: { field: 'title' } });
      const answer = holdAnswer();
      const press = (row: HTMLElement) => {
        act(() => row.focus());
        fireEvent.keyDown(row, { key: 'Enter' });
        fireEvent.click(row);
      };

      const partA = () => screen.getByTestId('color-rule-part-partA');

      press(partA());
      press(screen.getAllByTestId('color-rule-choice')[1]);
      expect(partA()).toHaveFocus();
      expect(partA()).toHaveAttribute('aria-disabled', 'true');
      // Browsers take the focus away from a button that is disabled.
      expect(partA()).toBeEnabled();
      press(partA());
      await answer();
      expect(panel()).toHaveAccessibleName('Color rule');
      expect(partA()).toHaveFocus();
      expect(partA()).not.toHaveAttribute('aria-disabled');
    });

    it('belong to an input method while somebody types with one', async () => {
      await open({ a: { field: 'title', content: '' } });
      const input = screen.getByRole('textbox', { name: 'Value' });
      const onMenuKey = jest.fn();

      act(() => input.focus());
      document.addEventListener('keydown', onMenuKey, true);

      // Safari says it only with the number.
      for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
        // False would mean that the default was prevented.
        expect(fireEvent.keyDown(input, { key: 'ArrowDown', ...init })).toBe(true);
        expect(input).toHaveFocus();
        onMenuKey.mockClear();
        expect(fireEvent.keyDown(input, { key: 'Escape', ...init })).toBe(true);
        expect(onMenuKey).not.toHaveBeenCalled();
        expect(panel()).toHaveAccessibleName('Color rule');
      }

      document.removeEventListener('keydown', onMenuKey, true);
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(panel()).toHaveAccessibleName('Conditional color');
    });

    it('change the number of a period', async () => {
      const content = { relative_direction: 'past', relative_amount: 7, relative_unit: 'day' };

      await open({ a: { field: 'period', content } });
      expect(part('value')).toBe('ValuePast 7 days');
      click('color-rule-part-value');
      const amount = screen.getByRole('spinbutton');

      act(() => amount.focus());
      expect(fireEvent.keyDown(amount, { key: 'ArrowUp' })).toBe(true);
      expect(amount).toHaveFocus();
    });

    it('walk through the rows', async () => {
      setUp({ a: { field: 'title' }, b: { field: 'due' } });
      await showPanel();
      act(() => rows()[0].focus());
      fireEvent.keyDown(rows()[0], { key: 'ArrowDown' });
      expect(rows()[1]).toHaveFocus();
      fireEvent.keyDown(rows()[1], { key: 'ArrowDown' });
      expect(screen.getByTestId('color-rule-add')).toHaveFocus();
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
      expect(rows()[1]).toHaveFocus();
    });
  });

  describe('when nothing can be stored', () => {
    const goOffline = () => {
      jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      act(() => void window.dispatchEvent(new Event('offline')));
    };

    it('shows the rules without a way to change them while offline', async () => {
      setUp({ a: { field: 'priority', content: [] }, b: { field: 'due' } });
      await showPanel();
      goOffline();
      expect(screen.getByTestId('color-rules-offline')).toHaveTextContent("Available when you're back online");
      expect(screen.getByTestId('color-rule-add')).toBeDisabled();
      expect(screen.queryByTestId('color-rule-drag-handle')).toBeNull();
      fireEvent.keyDown(rows()[0], { key: 'ArrowDown', altKey: true });
      expect(rows()[0].dataset.ruleId).toBe('a');
      fireEvent.click(rows()[0]);
      const [back, ...others] = within(panel()).getAllByRole('button');

      expect(back).toBeEnabled();
      others.forEach((button) => expect(button).toBeDisabled());
      expect(screen.getByRole('switch')).toBeDisabled();
    });

    it('says so if the server cannot describe them, and shows the rules that it knows', async () => {
      setUp({ a: { field: 'title' } });
      mockAsk.mockRejectedValue(serverError(ERROR_CODE.INVALID_REQUEST));
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      await showPanel();
      expect(screen.getByTestId('color-rules-failed')).toHaveTextContent('Something went wrong. Please try again later');
      expect(screen.queryByTestId('color-rules-empty')).toBeNull();
      expect(screen.getByTestId('color-rule-add')).toBeDisabled();
      mockAsk.mockImplementation(server.answer);
      act(() => void window.dispatchEvent(new Event('online')));
      await settled();
      expect(screen.queryByTestId('color-rules-failed')).toBeNull();
      expect(rows()).toHaveLength(1);
    });

    it('takes no related row either once the connection is lost', async () => {
      jest.mocked(useRelationData).mockReturnValue({
        loading: false,
        selectedView: {},
        relatedDatabaseId: 'projects',
      } as ReturnType<typeof useRelationData>);
      await open({ a: { field: 'project', content: [] } });
      click('color-rule-part-value');
      goOffline();
      click('related-row');
      await settled();
      expect(server.edits).toEqual([]);
      jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      act(() => void window.dispatchEvent(new Event('online')));
      click('related-row');
      await settled();
      expect(server.edits).toMatchObject([{ type: 'toggle', control: 'rows', item: 'row-b', on: true }]);
      click('color-rules-back');
      expect(part('value')).toBe('Value1 linked row');
      jest
        .mocked(useRelationData)
        .mockReset()
        .mockReturnValue({ loading: false } as ReturnType<typeof useRelationData>);
    });

    describe('for a period', () => {
      const pastDays = (amount: number) => ({
        relative_direction: 'past',
        relative_amount: amount,
        relative_unit: 'day',
      });

      beforeEach(async () => {
        await open({ a: { field: 'period', content: pastDays(7) } });
        click('color-rule-part-value');
      });

      it('sends a number that was typed before the connection was lost', async () => {
        jest.useFakeTimers();
        fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '14' } });
        goOffline();
        act(() => void jest.advanceTimersByTime(500));
        jest.useRealTimers();
        await settled();
        expect(server.edits).toMatchObject([{ type: 'set_value', control: 'period', content: pastDays(14) }]);
      });

      it('takes no other unit after the connection was lost', async () => {
        fireEvent.keyDown(screen.getByTestId('color-rule-date-relative-unit'), { key: 'Enter' });
        goOffline();
        fireEvent.click(screen.getAllByTestId('color-rule-date-relative-unit-option')[1]);
        await settled();
        expect(server.edits).toEqual([]);
      });
    });

    it('is read-only while the page is locked', async () => {
      setUp({ a: { field: 'hours', content: '8' }, b: { field: 'due' } });
      const { rerender } = await showPanel();
      const lock = (readOnly: boolean) => {
        context = { readOnly };
        rerender(withContext(<ColorRulesPanel />));
      };

      fireEvent.click(rows()[0]);
      lock(true);
      const [back, ...others] = within(panel()).getAllByRole('button');

      expect(back).toBeEnabled();
      others.forEach((button) => expect(button).toBeDisabled());
      click('color-rules-back');
      expect(screen.getByTestId('color-rule-add')).toBeDisabled();
      fireEvent.keyDown(rows()[0], { key: 'ArrowDown', altKey: true });
      expect(rows()[0].dataset.ruleId).toBe('a');
      lock(false);
      expect(screen.getByTestId('color-rule-add')).toBeEnabled();
    });

    it('takes an edit back that could not be saved, says so, and stays editable', async () => {
      await open({ a: { field: 'title', color: 'Pink' } });
      mockAsk.mockRejectedValueOnce(serverError(ERROR_CODE.INVALID_REQUEST));
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      fireEvent.click(screen.getByRole('button', { name: 'Jade' }));
      expect(screen.getByRole('button', { name: 'Jade' })).toHaveAttribute('aria-pressed', 'true');
      await settled();
      expect(screen.getByRole('button', { name: 'Jade' })).toHaveAttribute('aria-pressed', 'false');
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith("Your changes couldn't be saved. Please try again.");
      expect(screen.getByRole('button', { name: 'Jade' })).toBeEnabled();
    });

    it('says why an edit did nothing if the server wants that', async () => {
      setUp({});
      await showPanel();
      server.message = '{error.weAreSorry}';
      click('color-rule-add');
      click('color-rule-property-due');
      await settled();
      expect(toast.error).toHaveBeenCalledWith("We're sorry");
      expect(panel()).toHaveAccessibleName('Conditional color');
      expect(rows()).toHaveLength(0);
    });
  });

  describe('the row in the menu', () => {
    const showMenu = () =>
      render(
        withContext(
          <ColorRulesSheetHost>
            <DropdownMenu defaultOpen>
              <DropdownMenuTrigger>Settings</DropdownMenuTrigger>
              <DropdownMenuContent>
                <ColorRulesSettings />
              </DropdownMenuContent>
            </DropdownMenu>
          </ColorRulesSheetHost>
        )
      );
    const offer = (enable_conditional_colors?: boolean) =>
      act(() =>
        updateServerInfo(getCloudBaseURL(), { status: 'available', info: { enable_conditional_colors } } as Parameters<
          typeof updateServerInfo
        >[1])
      );

    it('is there if the server has these settings', () => {
      setUp({ a: { field: 'title' } });
      showMenu();
      expect(screen.queryByTestId('color-rules-trigger')).toBeNull();
      offer(undefined);
      expect(screen.queryByTestId('color-rules-trigger')).toBeNull();
      offer(true);
      expect(screen.getByTestId('color-rules-trigger')).toHaveTextContent('Conditional color');
    });

    it('stays while the server cannot be reached, with the settings that are open', async () => {
      setUp({ a: { field: 'title' } });
      const { unmount } = showMenu();

      offer(true);
      fireEvent.click(screen.getByTestId('color-rules-trigger'));
      expect(await screen.findByTestId('color-rules-panel')).toBeInTheDocument();
      act(() => updateServerInfo(getCloudBaseURL(), { status: 'unavailable' }));
      expect(panel()).toBeInTheDocument();
      // Also for a menu that opens after that.
      unmount();
      showMenu();
      expect(screen.getByTestId('color-rules-trigger')).toBeInTheDocument();
      // An older server took its place.
      act(() => updateServerInfo(getCloudBaseURL(), { status: 'unsupported' }));
      expect(screen.queryByTestId('color-rules-trigger')).toBeNull();
      act(() => updateServerInfo(getCloudBaseURL(), { status: 'unavailable' }));
      expect(screen.queryByTestId('color-rules-trigger')).toBeNull();
    });

    it.each<[string, Partial<DatabaseContextState>]>([
      ['a view that cannot be edited', { readOnly: true }],
      ['an old version', { dataSource: { type: 'history', id: 'version' } as DatabaseContextState['dataSource'] }],
      ['a row template', { templateEditingRowId: 'template' }],
    ])('is not there for %s', (_, state) => {
      setUp({ a: { field: 'title' } });
      context = state;
      showMenu();
      offer(true);
      expect(screen.queryByTestId('color-rules-trigger')).toBeNull();
    });

    it('opens the rules beside the menu, and gives the keyboard their first row', async () => {
      setUp({ a: { field: 'title' } });
      showMenu();
      offer(true);
      const trigger = screen.getByTestId('color-rules-trigger');

      act(() => trigger.focus());
      fireEvent.keyDown(trigger, { key: 'Enter' });
      await settled();
      await waitFor(() => expect(rows()[0]).toHaveFocus());
      // Letters stay in the settings, and so does Escape on a page.
      fireEvent.keyDown(rows()[0], { key: 'Enter' });
      expect(panel()).toHaveAccessibleName('Color rule');
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(panel()).toHaveAccessibleName('Conditional color');
    });

    it('opens a sheet in a narrow window', async () => {
      const { innerWidth } = window;

      window.innerWidth = 400;
      act(() => void window.dispatchEvent(new Event('resize')));
      setUp({ a: { field: 'title' } });
      showMenu();
      offer(true);
      fireEvent.click(screen.getByTestId('color-rules-trigger'));
      const sheet = await screen.findByTestId('mobile-sheet');

      expect(within(sheet).getByTestId('mobile-sheet-title')).toHaveTextContent('Conditional color');
      fireEvent.click(await within(sheet).findByTestId('color-rule-row'));
      expect(within(sheet).getByTestId('mobile-sheet-title')).toHaveTextContent('Color rule');
      fireEvent.click(within(sheet).getByTestId('mobile-sheet-back'));
      expect(within(sheet).getByTestId('mobile-sheet-title')).toHaveTextContent('Conditional color');

      // Nothing is asked once it is closed, whatever changes.
      fireEvent.click(within(sheet).getByTestId('mobile-sheet-close'));
      await waitFor(() => expect(screen.queryByTestId('mobile-sheet')).toBeNull());
      const { length } = server.requests;

      act(() => changeRule(viewIn(doc), 'a', 'partA', 'two'));
      act(() => void window.dispatchEvent(new Event('online')));
      await settled();
      expect(server.requests).toHaveLength(length);
      window.innerWidth = innerWidth;
      act(() => void window.dispatchEvent(new Event('resize')));
    });
  });
});
