import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Editor, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';

import { MentionType, TimeFormat, ViewComponentProps, ViewLayout, ViewMetaProps } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { AFConfigContext } from '@/components/main/app.hooks';

import { TitleAutoFocusContext } from '../TitleAutoFocusContext';
import ViewMetaPreview from '../ViewMetaPreview';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/_shared/cutsom-icon', () => ({ CustomIconPopover: () => null }));
jest.mock('@/components/_shared/view-icon/PageIcon', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/view-meta/AddIconCover', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/view-meta/ViewCover', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/editor/EditorContext', () => ({ EditorContextProvider: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/editor/components/leaf/mention/MentionLeaf', () => ({
  MentionLeaf: ({ mention, children }: { mention?: { date?: string }; children: React.ReactNode }) => (
    <span data-testid={mention ? 'mention' : undefined} data-date={mention?.date}>
      {children}
      {mention &&
        mockPickerOpen &&
        jest.requireActual('react-dom').createPortal(<button>Next month</button>, document.body)}
    </span>
  ),
}));
jest.mock('@/components/editor/components/panels/mention-panel/MentionPanel', () => ({
  MentionPanel: ({ include }: { include: string[] }) => {
    mockEditor = jest.requireActual('slate-react').useSlateStatic();
    const { activePanel } = jest.requireActual('@/components/editor/components/panels/Panels.hooks').usePanelContext();

    return activePanel === 'mention' ? <div data-testid='mention-choices'>{include.join(',')}</div> : null;
  },
}));

let mockEditor: Editor | undefined;
let mockPickerOpen = false;
const date = '2026-06-20T12:00:00.000Z';
const name = 'Launch review @June 20';
const stored = JSON.stringify({
  v: 1,
  text: name,
  delta: [{ insert: 'Launch review ' }, { insert: '@', attributes: { mention: { type: 'date', date } } }],
});
const updatePage = jest.fn().mockResolvedValue(undefined);
const props = {
  viewId: 'database',
  name,
  layout: ViewLayout.Grid,
  workspaceId: 'workspace',
  readOnly: false,
  extra: { database_id: 'records', title_rich_text: stored },
  updatePage,
};

function heading(options: Partial<ViewMetaProps> = {}, canWrite = true, autoFocus = false) {
  const context = { workspaceId: 'workspace', canWrite } as ViewComponentProps;

  return (
    <TitleAutoFocusContext.Provider value={autoFocus}>
      <ViewMetaPreview {...props} {...options} databaseTitleContext={context} />
    </TitleAutoFocusContext.Provider>
  );
}

beforeEach(() => {
  updatePage.mockClear();
  mockEditor = undefined;
  mockPickerOpen = false;
});

it('focuses the database title when opening a page with no active editor', async () => {
  render(heading({}, true, true));
  const title = await screen.findByTestId('page-title-input', {}, { timeout: 6000 });

  await waitFor(() => expect(document.activeElement).toBe(title));
});

it('releases Slate focus when a cell editor takes focus from the database title', async () => {
  render(
    <>
      {heading()}
      <textarea aria-label='Cell value' />
    </>
  );
  const title = await screen.findByTestId('page-title-input', {}, { timeout: 6000 });
  const cell = screen.getByRole('textbox', { name: 'Cell value' });

  // jsdom does not expose isContentEditable, which Slate checks on focus and blur.
  Object.defineProperty(title, 'isContentEditable', { value: true });
  act(() => title.focus());
  expect(ReactEditor.isFocused(mockEditor!)).toBe(true);

  act(() => cell.focus());
  expect(ReactEditor.isFocused(mockEditor!)).toBe(false);
  expect(document.activeElement).toBe(cell);
});

it('takes focus from the database dialog when the title finishes loading', async () => {
  const { rerender } = render(<div role='dialog' tabIndex={-1} />);

  screen.getByRole('dialog').focus();
  rerender(
    <div role='dialog' tabIndex={-1}>
      {heading({}, true, true)}
    </div>
  );

  const title = await screen.findByTestId('page-title-input');

  expect(document.activeElement).toBe(title);
});

it.each(['input', 'button'])('leaves focus on the %s selected before the title loads', async (tag) => {
  const target = document.createElement(tag);

  document.body.append(target);
  try {
    target.focus();
    render(heading({}, true, true));
    await screen.findByTestId('page-title-input', {}, { timeout: 6000 });
    expect(document.activeElement).toBe(target);
  } finally {
    target.remove();
  }
});

it('renders a stored date even when the viewer cannot edit', async () => {
  render(heading({}, false));
  expect((await screen.findByTestId('mention', {}, { timeout: 6000 })).getAttribute('data-date')).toBe(date);
  expect(document.querySelector('[contenteditable=true]')).toBeNull();
  expect(mockEditor).toBeUndefined();
  expect(updatePage).not.toHaveBeenCalled();
});

it.each([
  { include_time: undefined, format: TimeFormat.TwelveHour },
  { include_time: true, format: TimeFormat.TwelveHour },
  { include_time: true, format: TimeFormat.TwentyFourHour },
])('explains a date after 500 ms with its time only when set: %j', async ({ include_time, format }) => {
  // Local time, so the expected text does not depend on the machine's zone.
  const value = new Date(2026, 5, 20, 16, 5);
  const title_rich_text = JSON.stringify({
    v: 1,
    text: name,
    delta: [
      { insert: 'Launch review ' },
      { insert: '@', attributes: { mention: { type: 'date', date: value.toISOString(), include_time } } },
    ],
  });
  const user = { metadata: { [MetadataKey.TimeFormat]: format } };

  render(
    <AFConfigContext.Provider value={{ currentUser: user } as unknown as React.ContextType<typeof AFConfigContext>}>
      {heading({ extra: { database_id: 'records', title_rich_text } })}
    </AFConfigContext.Provider>
  );
  const mention = await screen.findByTestId('mention', {}, { timeout: 6000 });

  act(() => Transforms.select(mockEditor!, Editor.start(mockEditor!, [])));
  const caret = mockEditor!.selection;
  const heading_html = screen.getByTestId('page-title-input').textContent;

  expect(document.querySelector('[title]')).toBeNull();
  jest.useFakeTimers();
  try {
    fireEvent.pointerMove(mention);
    act(() => void jest.advanceTimersByTime(499));
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => void jest.advanceTimersByTime(1));
    const day = value.toLocaleDateString(undefined, { dateStyle: 'full' });
    const time = format === TimeFormat.TwelveHour ? '4:05 PM' : '16:05';

    expect(screen.getByRole('tooltip').textContent).toBe(include_time ? `${day} ${time}` : day);
  } finally {
    jest.useRealTimers();
  }

  expect(mockEditor!.selection).toEqual(caret);
  expect(screen.getByTestId('page-title-input').textContent).toBe(heading_html);
  expect(updatePage).not.toHaveBeenCalled();
});

it('explains the date only over the date itself, not while its picker is in use', async () => {
  mockPickerOpen = true;
  render(heading());
  const mention = await screen.findByTestId('mention', {}, { timeout: 6000 });
  const picker = screen.getByRole('button', { name: 'Next month' });

  jest.useFakeTimers();
  try {
    fireEvent.pointerMove(picker);
    act(() => void jest.advanceTimersByTime(500));
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => picker.focus());
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.pointerMove(mention);
    act(() => void jest.advanceTimersByTime(500));
    expect(screen.getByRole('tooltip')).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});

it('discards the previous formatting after a plain rename or a switch to another view', async () => {
  const { rerender } = render(heading());

  await screen.findByTestId('mention', {}, { timeout: 6000 });
  rerender(heading({ name: 'New plain title' }));
  await screen.findByText('New plain title');
  expect(screen.queryByTestId('mention')).toBeNull();
  rerender(heading({ viewId: 'second', name: 'Another page', extra: null }));
  await screen.findByText('Another page');
  expect(updatePage).not.toHaveBeenCalled();
});

it('keeps the readable name and the reminder identity in one update to the container', async () => {
  render(heading({ name: 'Launch ', extra: { database_id: 'records' } as ViewMetaProps['extra'] }));
  const title = await screen.findByTestId('page-title-input');

  title.focus();
  expect(mockEditor).toBeDefined();
  await act(async () => {
    const editor = mockEditor!;

    Transforms.select(editor, Editor.end(editor, []));
    Transforms.insertNodes(editor, {
      text: '@',
      mention: { type: MentionType.Date, date, include_time: true, reminder_id: 'reminder', reminder_option: 'atTime' },
    });
  });
  fireEvent.blur(title);
  await waitFor(() => expect(updatePage).toHaveBeenCalledTimes(1));
  const [id, payload] = updatePage.mock.calls[0];

  expect(id).toBe('database');
  expect(payload.name).toMatch(/^Launch @.+/);
  expect(payload.extra.database_id).toBe('records');
  expect(JSON.parse(payload.extra.title_rich_text)).toMatchObject({
    text: payload.name,
    delta: [{ insert: 'Launch ' }, { attributes: { mention: { date, reminder_id: 'reminder' } } }],
  });
});

it('opens the four heading targets on @ and cancels with Escape', async () => {
  render(heading({ name: 'Launch ', extra: null }));
  const title = await screen.findByTestId('page-title-input');

  await act(async () => {
    Transforms.select(mockEditor!, Editor.end(mockEditor!, []));
    mockEditor!.insertText('@');
  });
  expect((await screen.findByTestId('mention-choices')).textContent).toBe('date,reminder,person,page');
  await act(async () => { mockEditor!.insertText('draft'); });
  await act(async () => { fireEvent.keyDown(title, { key: 'Escape' }); });
  expect(screen.queryByTestId('mention-choices')).toBeNull();
  expect(Editor.string(mockEditor!, [])).toBe('Launch ');
  fireEvent.blur(title);
  expect(updatePage).not.toHaveBeenCalled();
});

it('keeps a literal @ followed by a space, including on Escape', async () => {
  const updatePageName = jest.fn().mockResolvedValue(undefined);

  render(heading({ name: 'Standup ', extra: null, updatePageName }));
  const title = await screen.findByTestId('page-title-input');

  await act(async () => {
    Transforms.select(mockEditor!, Editor.end(mockEditor!, []));
    mockEditor!.insertText('@');
  });
  await screen.findByTestId('mention-choices');
  await act(async () => { mockEditor!.insertText(' 9am daily'); });
  expect(screen.queryByTestId('mention-choices')).toBeNull();
  await act(async () => { fireEvent.keyDown(title, { key: 'Escape' }); });
  fireEvent.blur(title);
  await waitFor(() => expect(updatePageName).toHaveBeenCalledWith('database', 'Standup @ 9am daily'));
});

it('preserves a suffix when cancelling a mention in the middle of a heading', async () => {
  render(heading({ name: 'Status today', extra: null }));
  const title = await screen.findByTestId('page-title-input');

  await act(async () => {
    Transforms.select(mockEditor!, { path: [0, 0], offset: 7 });
    mockEditor!.insertText('@');
  });
  await screen.findByTestId('mention-choices');
  await act(async () => { mockEditor!.insertText('draft'); });
  await act(async () => { fireEvent.keyDown(title, { key: 'Escape' }); });
  expect(Editor.string(mockEditor!, [])).toBe('Status today');
});

it('does not remove existing heading text when the caret moves past the query', async () => {
  render(heading({ name: 'Status today', extra: null }));
  const title = await screen.findByTestId('page-title-input');

  await act(async () => {
    Transforms.select(mockEditor!, { path: [0, 0], offset: 7 });
    mockEditor!.insertText('@');
  });
  await screen.findByTestId('mention-choices');
  await act(async () => { Transforms.select(mockEditor!, Editor.end(mockEditor!, [])); });
  await act(async () => { fireEvent.keyDown(title, { key: 'Escape' }); });
  expect(Editor.string(mockEditor!, [])).toBe('Status @today');
});

it('drops a pending draft on permission loss without sending a rename', async () => {
  const { rerender } = render(heading({ name: 'Launch', extra: null }));

  await screen.findByTestId('page-title-input');
  await act(async () => {
    Transforms.select(mockEditor!, Editor.end(mockEditor!, []));
    mockEditor!.insertText(' project');
  });
  rerender(heading({ name: 'Launch', extra: null }, false));
  await screen.findByText('Launch');
  expect(document.querySelector('[contenteditable=true]')).toBeNull();
  expect(updatePage).not.toHaveBeenCalled();
});

it('keeps an unfinished search private across debounce, blur and unmount', async () => {
  const updatePageName = jest.fn().mockResolvedValue(undefined);
  const { unmount } = render(heading({ name: 'Launch ', extra: null, updatePageName }));
  const title = await screen.findByTestId('page-title-input');

  await act(async () => {
    Transforms.select(mockEditor!, Editor.end(mockEditor!, []));
    mockEditor!.insertText('@');
  });
  await screen.findByTestId('mention-choices');
  await act(async () => { mockEditor!.insertText('TestQuery'); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 750)); });
  expect(screen.queryByTestId('mention-choices')).toBeTruthy();
  fireEvent.blur(title);
  unmount();
  expect(updatePageName).not.toHaveBeenCalled();
  expect(updatePage).not.toHaveBeenCalled();
});

it('opens the mention picker after an amount in a plain heading', async () => {
  render(heading({ name: 'Budget $500 ', extra: null }));
  await screen.findByTestId('page-title-input');
  await act(async () => {
    Transforms.select(mockEditor!, Editor.end(mockEditor!, []));
    mockEditor!.insertText('@');
  });
  expect(await screen.findByTestId('mention-choices')).toBeTruthy();
});

it('submits a queued rename once after an earlier request fails during navigation', async () => {
  let rejectFirst!: (error: Error) => void;
  const updatePageName = jest.fn().mockReturnValueOnce(new Promise((_, reject) => { rejectFirst = reject; }));
  const { unmount } = render(heading({ name: 'Launch', extra: null, updatePageName }));
  const title = await screen.findByTestId('page-title-input');

  await act(async () => {
    Transforms.select(mockEditor!, Editor.end(mockEditor!, []));
    mockEditor!.insertText(' notes');
  });
  fireEvent.blur(title);
  await waitFor(() => expect(updatePageName).toHaveBeenCalledTimes(1));
  await act(async () => { mockEditor!.insertText(' v2'); });
  unmount();
  await act(async () => { rejectFirst(new Error('offline')); });
  expect(updatePageName.mock.calls).toEqual([['database', 'Launch notes'], ['database', 'Launch notes v2']]);
});

it('copies permission-safe page and person labels after reopening a heading', async () => {
  const text = 'Launch @Person @Page';
  const delta = [
    { insert: 'Launch ' },
    { insert: '@', attributes: { mention: { type: 'person', person_id: 'hidden-person-id' } } },
    { insert: ' ' },
    { insert: '@', attributes: { mention: { type: 'page', page_id: 'hidden-page-id' } } },
  ];

  render(heading({ name: text, extra: { ...props.extra, title_rich_text: JSON.stringify({ v: 1, text, delta }) } }));
  await screen.findByTestId('page-title-input');
  await act(async () => { Transforms.select(mockEditor!, Editor.range(mockEditor!, [])); });
  const setData = jest.fn();

  mockEditor!.setFragmentData({ setData } as unknown as DataTransfer);
  expect(setData).toHaveBeenLastCalledWith('text/plain', 'Launch @grid.field.personFieldName @editor.page');
});
