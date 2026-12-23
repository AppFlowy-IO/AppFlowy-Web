import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Editor, Transforms } from 'slate';

import { MentionType, ViewComponentProps, ViewLayout, ViewMetaProps } from '@/application/types';

import { TitleAutoFocusContext } from '../TitleAutoFocusContext';
import ViewMetaPreview from '../ViewMetaPreview';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/_shared/cutsom-icon', () => ({ CustomIconPopover: () => null }));
jest.mock('@/components/_shared/view-icon/PageIcon', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/view-meta/AddIconCover', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/view-meta/ViewCover', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/editor/EditorContext', () => ({ EditorContextProvider: ({ children }: any) => children }));
jest.mock('@/components/editor/components/leaf/mention/MentionLeaf', () => ({
  MentionLeaf: ({ mention, children }: any) => (
    <span data-testid={mention ? 'mention' : undefined} data-date={mention?.date}>
      {children}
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
function heading(options: Partial<ViewMetaProps> = {}, canWrite = true) {
  const context = { workspaceId: 'workspace', canWrite } as ViewComponentProps;

  return (
    <TitleAutoFocusContext.Provider value={false}>
      <ViewMetaPreview {...props} {...options} databaseTitleContext={context} />
    </TitleAutoFocusContext.Provider>
  );
}

beforeEach(() => {
  updatePage.mockClear();
  mockEditor = undefined;
});

it('renders a stored date even when the viewer cannot edit', async () => {
  render(heading({}, false));
  expect((await screen.findByTestId('mention', {}, { timeout: 6000 })).getAttribute('data-date')).toBe(date);
  expect(document.querySelector('[contenteditable=true]')).toBeNull();
  expect(mockEditor).toBeUndefined();
  expect(updatePage).not.toHaveBeenCalled();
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
  fireEvent.keyDown(title, { key: 'Escape' });
  expect(screen.queryByTestId('mention-choices')).toBeNull();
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
