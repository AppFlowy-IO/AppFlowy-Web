import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReactNode } from 'react';
import { createEditor, Editor, Transforms } from 'slate';
import { Editable, Slate, withReact } from 'slate-react';

import { MentionSearchRequest, MentionTargetKind, MentionType, View, ViewLayout } from '@/application/types';
import { AppOutlineReaderContext } from '@/components/app/contexts/AppOutlineContext';
import { PanelType } from '@/components/editor/components/panels/PanelsContext';

import { MentionPanel } from '../MentionPanel';

const mockClosePanel = jest.fn();
const mockRemoveContent = jest.fn();
const mockAddMark = jest.fn();
const mockTranslate = (key: string) => key;
const mockLoadViews = jest.fn();
const mockNotifyPerson = jest.fn();
const mockPanelContext = {
  activePanel: PanelType.PageReference,
  isPanelOpen: (panel: PanelType) => panel === PanelType.PageReference,
  panelPosition: { top: 0, left: 0 },
  searchText: 'Target',
  closePanel: mockClosePanel,
  removeContent: mockRemoveContent,
};
const mockEditorContext: Record<string, unknown> = { workspaceId: 'workspace', loadViews: mockLoadViews };

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('@/application/services/domains', () => ({ WorkspaceService: {} }));
jest.mock('../useNotifyPersonMention', () => ({ useNotifyPersonMention: () => mockNotifyPerson }));
jest.mock('@/application/slate-yjs/command', () => ({
  CustomEditor: { addMark: (...args: unknown[]) => mockAddMark(...args) },
}));
jest.mock('@/components/editor/components/panels/Panels.hooks', () => ({
  usePanelContext: () => mockPanelContext,
}));
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => mockEditorContext }));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: () => undefined }));
jest.mock('@/components/_shared/popover', () => ({
  Popover: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div data-testid='mention-panel'>{children}</div> : null,
  calculateOptimalOrigins: () => ({ transformOrigin: { vertical: 'top', horizontal: 'left' } }),
}));

describe('MentionPanel composition', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockPanelContext.activePanel = PanelType.PageReference;
    mockPanelContext.isPanelOpen = (panel: PanelType) => panel === PanelType.PageReference;
    mockPanelContext.searchText = 'Target';
    mockEditorContext.searchMentions = undefined;
    mockEditorContext.enableReminderMentions = undefined;
    mockEditorContext.addPage = undefined;
    mockEditorContext.viewId = undefined;
    mockLoadViews.mockResolvedValue([{ view_id: 'target-page', name: 'Target', layout: ViewLayout.Document } as View]);
  });

  afterEach(cleanup);

  it('excludes reminders from cell searches and ignores unsupported results', async () => {
    mockPanelContext.activePanel = PanelType.Mention;
    mockPanelContext.isPanelOpen = (panel: PanelType) => panel === PanelType.Mention;
    mockPanelContext.searchText = 'tomorrow';
    mockEditorContext.enableReminderMentions = false;
    const search = jest.fn(async (request: MentionSearchRequest) => ({ sections: request.include?.includes(MentionTargetKind.Date) ? [{
      kind: 'dates', title: 'Dates', items: [
        { kind: 'date', object_id: 'date', title: 'Tomorrow', mention: { type: 'date', date: '2026-10-05' } },
        { kind: 'reminder', object_id: 'reminder', title: 'Reminder tomorrow', mention: { type: 'date', date: '2026-10-05', reminder_id: 'r1' } },
      ],
    }] : [] }));

    mockEditorContext.searchMentions = search;
    const editor = withReact(createEditor());

    render(<Slate editor={editor} initialValue={[{ type: 'paragraph', children: [{ text: '@tomorrow' }] }]}>
      <Editable /><MentionPanel notifyOnInsert={false} />
    </Slate>);
    expect(await screen.findByRole('button', { name: /Tomorrow/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Reminder tomorrow/ })).toBeNull();
    for (const [request] of search.mock.calls) {
      expect(request.include).not.toContain(MentionTargetKind.Reminder);
    }
  });

  it.each([
    [true, false],
    [false, false],
    [true, true],
  ])('routes the notification choice: immediate=%s deferred=%s', async (notifyOnInsert, deferred) => {
    const onPersonPicked = jest.fn();

    mockPanelContext.activePanel = PanelType.Mention;
    mockPanelContext.isPanelOpen = (panel: PanelType) => panel === PanelType.Mention;
    mockPanelContext.searchText = 'Ada';
    mockEditorContext.searchMentions = jest.fn(async (request: MentionSearchRequest) => ({
      sections: request.include?.includes(MentionTargetKind.Person)
        ? [
            {
              kind: 'people',
              title: 'People',
              items: [
                {
                  kind: 'person',
                  object_id: 'ada',
                  title: 'Ada',
                  mention: { type: 'person', person_id: 'ada', person_name: 'Ada' },
                },
              ],
            },
          ]
        : [{ kind: 'database_rows', items: [], status: 'ready' }],
    }));
    const editor = Object.assign(withReact(createEditor()), { flushLocalChanges: jest.fn() });

    render(
      <Slate editor={editor} initialValue={[{ type: 'paragraph', children: [{ text: '@Ada' }] }]}>
        <Editable />
        <MentionPanel notifyOnInsert={notifyOnInsert} onPersonPicked={deferred ? onPersonPicked : undefined} />
      </Slate>
    );
    await act(async () => {
      Transforms.select(editor, Editor.end(editor, []));
    });
    const person = await screen.findByRole('button', { name: /Ada/ });

    const toggle = screen.getByRole('switch');

    expect(toggle.getAttribute('aria-checked')).toBe('false');
    if (deferred) fireEvent.click(toggle);

    await act(async () => {
      fireEvent.mouseDown(person);
      fireEvent.click(person);
    });
    expect(mockAddMark).toHaveBeenCalledTimes(1);
    expect(mockNotifyPerson).toHaveBeenCalledTimes(notifyOnInsert && !deferred ? 1 : 0);
    if (deferred) expect(onPersonPicked).toHaveBeenCalledWith('ada', true);
    else if (notifyOnInsert)
      expect(mockNotifyPerson).toHaveBeenCalledWith(expect.objectContaining({ person_id: 'ada' }), false);
  });

  it('writes a tab of the database when the search answers with the hidden view of a dashboard widget', async () => {
    const child = (viewId: string, extra = {}) =>
      ({ view_id: viewId, layout: ViewLayout.Grid, extra: { database_id: 'db', ...extra }, children: [] });
    const database = {
      ...child('tasks', { is_database_container: true }),
      children: [child('hidden', { dashboard_owner: 'dashboard' }), child('board')],
    };
    const pages = [database] as unknown as View[];

    mockPanelContext.activePanel = PanelType.Mention;
    mockPanelContext.isPanelOpen = (panel: PanelType) => panel === PanelType.Mention;
    mockPanelContext.searchText = 'tasks';
    mockEditorContext.searchMentions = jest.fn(async (request: MentionSearchRequest) => ({
      sections: request.include?.includes(MentionTargetKind.Database)
        ? [
            {
              kind: 'databases',
              title: 'Databases',
              items: ['hidden', 'board'].map((viewId) => ({
                kind: 'database',
                object_id: 'db',
                title: 'Tasks',
                database_id: 'db',
                database_view_id: viewId,
                mention: { type: 'database', database_id: 'db', database_view_id: viewId },
              })),
            },
          ]
        : [],
    }));
    const editor = Object.assign(withReact(createEditor()), { flushLocalChanges: jest.fn() });

    render(
      <AppOutlineReaderContext.Provider value={() => pages}>
        <Slate editor={editor} initialValue={[{ type: 'paragraph', children: [{ text: '@tasks' }] }]}>
          <Editable />
          <MentionPanel notifyOnInsert={false} />
        </Slate>
      </AppOutlineReaderContext.Provider>
    );
    await act(async () => {
      Transforms.select(editor, Editor.end(editor, []));
    });
    // Both answers stand for the same database, so it is listed once.
    const option = await screen.findByRole('button', { name: 'Tasks' });

    await act(async () => {
      fireEvent.mouseDown(option);
      fireEvent.click(option);
    });
    expect(mockAddMark).toHaveBeenCalledWith(
      editor,
      expect.objectContaining({
        value: expect.objectContaining({ type: MentionType.PageRef, page_id: 'board', database_view_id: 'board' }),
      })
    );
  });

  describe('in a host that lists the kinds it takes', () => {
    const person = { kind: 'person', object_id: 'ada', title: 'Ada', mention: { type: 'person', person_id: 'ada', person_name: 'Ada' } };
    const page = { kind: 'page', object_id: 'plan', title: 'Ada plan', mention: { type: 'page', page_id: 'plan' } };
    const database = {
      kind: 'database', object_id: 'db', title: 'Ada tasks', database_id: 'db', database_view_id: 'grid',
      mention: { type: 'database', database_id: 'db', database_view_id: 'grid' },
    };
    // What a server that reads no `include` answers with, besides the kinds that were asked for.
    const unasked = [
      { kind: 'pages', title: 'Pages', items: [
        { kind: 'database_row', object_id: 'row', title: 'Ada row', database_id: 'db', mention: { type: 'databaseRow', database_id: 'db', row_id: 'row' } },
      ] },
      { kind: 'dates', title: 'Dates', items: [{ kind: 'date', object_id: 'today', title: 'Ada day', mention: { type: 'date', date: '2026-10-05' } }] },
      { kind: 'links', title: 'Links', items: [{ kind: 'external_link', object_id: 'link', title: 'Ada link', mention: { type: 'externalLink', url: 'https://ada.example' } }] },
    ];

    function openMentionPanel(query: string) {
      mockPanelContext.activePanel = PanelType.Mention;
      mockPanelContext.isPanelOpen = (panel: PanelType) => panel === PanelType.Mention;
      mockPanelContext.searchText = query;
    }

    function renderPanel(include: MentionTargetKind[], hideNotificationToggle = true) {
      const editor = Object.assign(withReact(createEditor()), { flushLocalChanges: jest.fn() });

      render(
        <Slate editor={editor} initialValue={[{ type: 'paragraph', children: [{ text: '@Ada' }] }]}>
          <Editable />
          <MentionPanel notifyOnInsert={false} include={include} hideNotificationToggle={hideNotificationToggle} />
        </Slate>
      );
    }

    it('asks for those kinds only, shows no other and has no notification switch', async () => {
      const search = jest.fn(async (_request: MentionSearchRequest) => ({
        sections: [
          { kind: 'people', title: 'People', items: [person] },
          { kind: 'pages', title: 'Pages', items: [page] },
          { kind: 'databases', title: 'Databases', items: [database] },
          ...unasked,
        ],
      }));

      openMentionPanel('Ada');
      mockEditorContext.searchMentions = search;
      renderPanel([MentionTargetKind.Database, MentionTargetKind.Page, MentionTargetKind.Person]);

      // A person's button is named by the avatar's initials and the name.
      expect(await screen.findByRole('button', { name: /Ada$/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Ada plan' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Ada tasks' })).toBeTruthy();
      for (const name of ['Ada row', 'Ada day', 'Ada link']) expect(screen.queryByRole('button', { name })).toBeNull();
      expect(screen.queryByRole('switch')).toBeNull();
      // One request: a typed query asks for rows separately only where rows are offered.
      expect(search.mock.calls.map(([request]) => request.include)).toEqual([
        [MentionTargetKind.Person, MentionTargetKind.Page, MentionTargetKind.Database],
      ]);
    });

    it('offers one kind alone', async () => {
      const search = jest.fn(async (_request: MentionSearchRequest) => ({
        sections: [{ kind: 'people', title: 'People', items: [person] }, { kind: 'pages', title: 'Pages', items: [page] }],
      }));

      openMentionPanel('Ada');
      mockEditorContext.searchMentions = search;
      renderPanel([MentionTargetKind.Person], false);

      expect(await screen.findByRole('button', { name: /Ada$/ })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Ada plan' })).toBeNull();
      // The switch is a choice of its own.
      expect(screen.getByRole('switch')).toBeTruthy();
      expect(search.mock.calls.map(([request]) => request.include)).toEqual([[MentionTargetKind.Person]]);
    });

    it('sends nothing for a list without kinds, which a server would read as every kind', async () => {
      const search = jest.fn(async (_request: MentionSearchRequest) => ({ sections: [] }));

      openMentionPanel('Ada');
      mockEditorContext.searchMentions = search;
      renderPanel([]);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
      });

      expect(search).not.toHaveBeenCalled();
      expect(screen.queryAllByRole('button')).toEqual([]);
    });

    it('lists no dates from the pages this tab holds', async () => {
      openMentionPanel('To');
      mockLoadViews.mockResolvedValue([{ view_id: 'today-page', name: 'Today', layout: ViewLayout.Document } as View]);
      renderPanel([MentionTargetKind.Page]);

      expect(await screen.findByRole('button', { name: 'Today' })).toBeTruthy();
      // `relativeDates.today` and `relativeDates.tomorrow` both hold the query.
      expect(screen.getAllByRole('button')).toHaveLength(1);
    });
  });

  it.each([false, true])('leaves composing Enter to the IME (highlighted result: %s)', async (highlighted) => {
    const editor = Object.assign(withReact(createEditor()), { flushLocalChanges: jest.fn() });

    render(
      <Slate editor={editor} initialValue={[{ type: 'paragraph', children: [{ text: '@Target' }] }]}>
        {/* The native panel listener runs before the host's composition guard. */}
        <Editable data-testid='editor' onKeyDown={(event) => event.nativeEvent.isComposing} />
        <MentionPanel />
      </Slate>
    );
    const editable = screen.getByTestId('editor');
    const option = await screen.findByRole('button', { name: 'Target' });

    Object.defineProperty(option, 'scrollIntoView', { value: jest.fn() });
    await act(async () => {
      Transforms.select(editor, Editor.end(editor, []));
    });
    if (highlighted) {
      await act(async () => {
        fireEvent.keyDown(editable, { key: 'ArrowDown' });
      });
      expect(option.getAttribute('data-selected')).toBe('true');
    }

    const confirmation = new KeyboardEvent('keydown', {
      key: 'Enter',
      keyCode: 13,
      which: 13,
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });

    await act(async () => {
      fireEvent(editable, confirmation);
    });
    expect(confirmation.defaultPrevented).toBe(false);
    expect(mockClosePanel).not.toHaveBeenCalled();
    expect(mockRemoveContent).not.toHaveBeenCalled();
    expect(mockAddMark).not.toHaveBeenCalled();
    expect(Editor.string(editor, [])).toBe('@Target');

    if (highlighted) {
      await act(async () => {
        fireEvent.keyDown(editable, { key: 'Enter', keyCode: 13, which: 13 });
      });
      expect(mockClosePanel).toHaveBeenCalledTimes(1);
      expect(mockRemoveContent).toHaveBeenCalledTimes(1);
      expect(mockAddMark).toHaveBeenCalledTimes(1);
    }
  });

  it('offers Retry instead of "No result" when the local pages cannot load, and loads them again', async () => {
    const loadError = new Error('views unavailable');
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    mockLoadViews.mockRejectedValueOnce(loadError);
    const editor = withReact(createEditor());

    render(
      <Slate editor={editor} initialValue={[{ type: 'paragraph', children: [{ text: '@Target' }] }]}>
        <Editable />
        <MentionPanel notifyOnInsert={false} />
      </Slate>
    );
    const retry = await screen.findByTestId('mention-panel-retry');

    expect(retry.getAttribute('data-status')).toBe('unavailable');
    expect(screen.queryByText('findAndReplace.noResult')).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(loadError);

    await act(async () => {
      fireEvent.click(retry);
    });
    expect(await screen.findByRole('button', { name: 'Target' })).toBeTruthy();
    expect(screen.queryByTestId('mention-panel-retry')).toBeNull();
    expect(mockLoadViews).toHaveBeenCalledTimes(2);
    errorSpy.mockRestore();
  });

  it('highlights the create-page options by key and runs the highlighted one on Enter', async () => {
    const addPage = jest.fn(async () => ({ view_id: 'new-page' }));

    mockEditorContext.addPage = addPage;
    mockEditorContext.viewId = 'current-page';
    const editor = Object.assign(withReact(createEditor()), { flushLocalChanges: jest.fn() });

    render(
      <Slate editor={editor} initialValue={[{ type: 'paragraph', children: [{ text: '@Target' }] }]}>
        <Editable data-testid='editor' />
        <MentionPanel notifyOnInsert={false} />
      </Slate>
    );
    const editable = screen.getByTestId('editor');

    await screen.findByRole('button', { name: 'Target' });
    const createButtons = Array.from(document.querySelectorAll<HTMLElement>('[data-option-key^="createPage:"]'));
    const scrollIntoView = jest.fn();

    expect(createButtons.map((button) => button.getAttribute('data-option-key'))).toEqual([
      'createPage:childPage',
      'createPage:pageReference',
    ]);
    document.querySelectorAll('[data-option-index]').forEach((button) => {
      Object.defineProperty(button, 'scrollIntoView', { value: scrollIntoView });
    });
    await act(async () => {
      Transforms.select(editor, Editor.end(editor, []));
    });

    // From no highlight, ArrowUp wraps to the last option, then moves up one.
    await act(async () => {
      fireEvent.keyDown(editable, { key: 'ArrowUp' });
    });
    expect(createButtons[1].getAttribute('data-selected')).toBe('true');
    await act(async () => {
      fireEvent.keyDown(editable, { key: 'ArrowUp' });
    });
    expect(createButtons[0].getAttribute('data-selected')).toBe('true');
    expect(createButtons[1].getAttribute('data-selected')).toBeNull();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);

    await act(async () => {
      fireEvent.keyDown(editable, { key: 'Enter', keyCode: 13, which: 13 });
    });
    expect(addPage).toHaveBeenCalledWith('current-page', { name: 'Target', layout: ViewLayout.Document });
    expect(mockAddMark).toHaveBeenCalledWith(
      editor,
      expect.objectContaining({ value: { page_id: 'new-page', type: MentionType.childPage } })
    );
  });
});
