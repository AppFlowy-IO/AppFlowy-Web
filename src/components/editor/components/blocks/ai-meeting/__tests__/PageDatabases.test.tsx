import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ComponentProps, createRef } from 'react';
import * as Y from 'yjs';

import type { DatabaseContextState } from '@/application/database-yjs';
import type { MeetingChatClient } from '@/application/services/js-services/http/meeting-chat-api';
import { DatabaseViewLayout, UIVariant, type YDatabase, type YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { MeetingChatPeekProvider } from '@/components/app/contexts/MeetingChatPeek';

import { DatabaseContent } from '../../database/components/DatabaseContent';
import { AIMeetingChat, type AIMeetingChatHandle } from '../AIMeetingChat';
import { PageDatabaseProvider, resolvePageDatabase, useEmbeddedDatabaseTab } from '../PageDatabases';

jest.mock('@/components/database', () => ({
  Database: (props: { doc: YDoc; workspaceId: string; activeViewId: string; databaseName: string }) => {
    const db = props.doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;

    // DatabaseTabs uses a live folder name for the first tab. The other
    // tab has no folder metadata, so it should use the saved Yjs name.
    useEmbeddedDatabaseTab(props.workspaceId, db.get(YjsDatabaseKey.views), props.activeViewId,
      props.activeViewId === 'selected' ? props.databaseName : undefined);
    return null;
  },
}));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: () => ({ name: 'Viewer' }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ userId: 'viewer' }),
  isTokenSessionCurrent: () => true,
}));

const title = 'Completed Onboarding with Salary Descending';
const question = 'summarize the compelted on boarding with salary descending database';
const tab = { title, viewId: 'selected', workspaceId: 'workspace' };
const project = { ...tab, title: 'Completed Project', viewId: 'projects' };
const projectQuestion = 'In the Completed Project database, what is the budget difference between Email Toolkit and Data Migrator? Include both budgets.';
const employeeQuestion = 'In the Completed Onboarding with Salary Descending database, what is in the Text column for Raelynn Wright and Anna Wilson?';
const answer = {
  history_version: 'ephemeral', answer: 'The first record is Raelynn.', complete: true,
  sources: [{ meeting_section: 'database' as const, block_id: 'row', revision: 'rev' }],
};
const pageAnswer = {
  history_version: 'next', answer: 'Saved page reply', complete: true,
  sources: [{ meeting_section: 'page' as const, block_id: 'block', revision: 'v' }],
};

describe('explicit references to a tab on this page', () => {
  it('tolerates casing, split words and one transposition in a long title only', () => {
    const match = (text: string) => resolvePageDatabase(text, [tab], 'workspace');

    expect(match(question)).toEqual({ tab, question: 'summarize this view' });
    expect(match('Please summarize the "COMPLETED ON BOARDING WITH SALARY DESCENDING" view.'))
      .toEqual({ tab, question: 'Please summarize this view.' });
    expect(match('Summarize completed onboarding')).toBeUndefined();
    expect(match('summarize the compelted onboarding wiht salary descending database')).toBeUndefined();
    expect(match('Add tasks to the ' + title + ' database')).toBeUndefined();
    expect(match('Summarize the ' + title + ' database and create records')).toBeUndefined();
    expect(resolvePageDatabase('Describe the taem table', [{ ...tab, title: 'Team' }], 'workspace')).toBeUndefined();
  });

  it.each([
    ['Which employees are shown in Completed onboarding Rust active developers?', 'Which employees are shown in this view?'],
    ['How many people are in Completed Onboarding Rust active developers?', 'How many people are in this view?'],
    ['Who are the first three in Completed Onboarding Rust active developers?', 'Who are the first three in this view?'],
    ['Summarize the Completed Onboarding Rust active developers database. List the first three.',
      'Summarize this view. List the first three.'],
  ])('resolves a named active view within a read question %s', (text, rewritten) => {
    const other = { ...tab, title: 'Completed Onboarding Rust active developers', viewId: 'second' };

    expect(resolvePageDatabase(text, [tab, other], 'workspace')).toEqual({ tab: other, question: rewritten });
  });

  it('keeps original casing, punctuation, whitespace and explicit operations outside the matched name', () => {
    const before = 'Show ﬂagged employees  with Salary > $90,000 in ';
    const after = '? Sort by salary descending. List the FIRST three.';

    expect(resolvePageDatabase(before + 'the table “' + title + '”' + after, [tab], 'workspace'))
      .toEqual({ tab, question: before + 'this view' + after });
  });

  it('requires a label or quotes for short titles and rejects mixed writes or multiple targets', () => {
    const tasks = { ...tab, title: 'Tasks', viewId: 'tasks' };
    const match = (text: string) => resolvePageDatabase(text, [tasks, tab], 'workspace');

    expect(match('Who has tasks?')).toBeUndefined();
    expect(match('Who has tasks in the Tasks database?')).toEqual({ tab: tasks, question: 'Who has tasks in this view?' });
    expect(match('Show me “Tasks”')).toEqual({ tab: tasks, question: 'Show me this view' });
    expect(match('How many entries in ' + title + ' and the Tasks view?')).toBeUndefined();
    expect(match('Who is in ' + title + '? Assign them tasks.')).toBeUndefined();
    expect(match('How many in ' + title + 's?')).toBeUndefined();
  });

  it.each([
    [projectQuestion, 'In this view, what is the budget difference between Email Toolkit and Data Migrator? Include both budgets.'],
    ['From the “Completed Project” view: Could you please show costs?', 'From this view: Could you please show costs?'],
    ['Within Completed Project — list the owners.', 'Within this view — list the owners.'],
    ['Using the Completed Project table how many entries are there?', 'Using this view how many entries are there?'],
    ['For Completed Project，what is the total?', 'For this view，what is the total?'],
  ])('keeps the read and punctuation after an opening view reference in %s', (text, rewritten) => {
    expect(resolvePageDatabase(text, [tab, project], 'workspace')).toEqual({ tab: project, question: rewritten });
  });

  it.each([
    'In the Completed Project database',
    'In the Completed Project database, please take care of it.',
    'In the Completed Project database, add a new row. What is the total?',
    'In the Completed Project database, show owners and archive their tasks.',
    'In the Completed Project database, who is responsible? Send them the budget.',
    'In a different workspace, using Completed Project, how many rows are there?',
    'In the Completed Project database, how many rows are also in ' + title + '?',
  ])('keeps ambiguous and non-read requests on the page for %s', (text) => {
    expect(resolvePageDatabase(text, [project, tab], 'workspace')).toBeUndefined();
  });

  it('rejects duplicate views even when the request begins with the title', () => {
    expect(resolvePageDatabase(projectQuestion, [project, { ...project, viewId: 'other' }], 'workspace')).toBeUndefined();
  });

  it('rejects duplicate or competing titles and unrelated workspaces', () => {
    expect(resolvePageDatabase(question, [tab], 'another')).toBeUndefined();
    expect(resolvePageDatabase(question, [tab, { ...tab, viewId: 'other' }], 'workspace')).toBeUndefined();
    const rival = { ...tab, title: 'Compelted On Boarding with Salary Descending', viewId: 'other' };

    expect(resolvePageDatabase(question, [tab, rival], 'workspace')).toBeUndefined();
  });
});

type Block = ComponentProps<typeof DatabaseContent>;

function database() {
  const doc = new Y.Doc() as unknown as YDoc;
  const db = new Y.Map();
  const views = new Y.Map<Y.Map<unknown>>();
  const view = new Y.Map<unknown>();

  view.set(YjsDatabaseKey.name, 'Stale tab title');
  view.set(YjsDatabaseKey.layout, DatabaseViewLayout.Grid);
  views.set('selected', view);
  views.set('base', new Y.Map<unknown>([
    [YjsDatabaseKey.name, 'Unrelated tab'],
    [YjsDatabaseKey.layout, DatabaseViewLayout.Grid],
  ]));
  db.set(YjsDatabaseKey.views, views);
  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, db);

  const props: Block = {
    doc, workspaceId: 'workspace', selectedViewId: 'selected', baseViewId: 'base', visibleViewIds: ['base', 'selected'],
    hasDatabase: true, notFound: false, deletionStatus: 'none', access: { settled: true, canRead: true },
    context: { variant: UIVariant.App } as DatabaseContextState, width: 800, paddingStart: 0, paddingEnd: 0,
    loadViewMeta: jest.fn(), onOpenRowPage: jest.fn(), databaseName: title, onChangeView: jest.fn(),
    databaseCanWrite: false, databaseCanShare: false, databaseReadOnly: true,
  };

  return { view, props };
}

async function setup(overrides: Partial<Block> = {}, selection?: string[]) {
  const { props, view } = database();
  const ref = createRef<AIMeetingChatHandle>();
  const client: jest.Mocked<MeetingChatClient> = {
    history: jest.fn().mockResolvedValue({
      version: 'saved', turns: [{ request_id: 'old', question: 'Earlier page question', reply: pageAnswer }],
    }),
    ask: jest.fn().mockResolvedValue(answer), checkSource: jest.fn(), clear: jest.fn(),
  };
  const page = (changes: Partial<Block>) => (
    <MeetingChatPeekProvider>
      <PageDatabaseProvider>
        <DatabaseContent {...props} {...changes} />
        <DatabaseContent {...props} noAccess />
        <AIMeetingChat
          ref={ref} client={client} workspaceId='workspace' sourceId='doc' title='Employees Sort & Filter'
          contentRef={{ current: null }} selectedBlockIds={selection}
        />
      </PageDatabaseProvider>
    </MeetingChatPeekProvider>
  );
  const { rerender } = render(page(overrides));

  act(() => ref.current?.open());
  await screen.findByText(pageAnswer.answer);
  const send = (text = question) => {
    const input = screen.getByRole('textbox');

    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: 'Enter' });
  };

  return { send, update: (changes: Partial<Block>) => rerender(page(changes)), client, view, ref };
}

describe('Eva answers from an embedded view', () => {
  it('uses only the readable selected tab, then restores page history and version for a page ask', async () => {
    const { client, send } = await setup();

    send();
    await screen.findByText(answer.answer);
    expect(client.ask.mock.calls[0][1]).toEqual({
      context: 'database', source_id: 'selected', request_id: expect.any(String), history_version: expect.any(String),
      question: 'summarize this view',
    });
    expect(client.ask.mock.calls[0][1].history_version).not.toBe('saved');
    expect(screen.getByText('document.aiMeeting.chat.temporary')).toBeTruthy();
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(question)).toBeTruthy();
    expect(screen.queryByText(pageAnswer.answer)).toBeNull();
    expect(screen.queryByRole('button', { name: /tab.database/ })).toBeNull();
    client.ask.mockResolvedValueOnce({ ...pageAnswer, answer: 'Page answer' });
    send('Summarize this page');
    await screen.findByText('Page answer');
    expect(screen.getByText(pageAnswer.answer)).toBeTruthy();
    expect(screen.queryByText(answer.answer)).toBeNull();
    expect(client.ask.mock.calls[1][1]).toEqual({
      context: 'page', source_id: 'doc', request_id: expect.any(String), history_version: 'saved', question: 'Summarize this page',
    });
    expect(client.history).toHaveBeenCalledTimes(1);
    expect(client.checkSource).not.toHaveBeenCalled();
  });

  it('routes a second scope-first question in the same open chat without reusing prior evidence', async () => {
    const { client, send } = await setup();

    send();
    await screen.findByText(answer.answer);
    client.ask.mockResolvedValueOnce({ ...answer, answer: 'A second view reply' });
    send(employeeQuestion);
    await screen.findByText('A second view reply');
    const first = client.ask.mock.calls[0][1];
    const second = client.ask.mock.calls[1][1];

    expect(second).toEqual({
      context: 'database', source_id: 'selected', request_id: expect.any(String), history_version: expect.any(String),
      question: 'In this view, what is in the Text column for Raelynn Wright and Anna Wilson?',
    });
    expect(second.request_id).not.toBe(first.request_id);
    expect(second.history_version).not.toBe(first.history_version);
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(employeeQuestion)).toBeTruthy();
    expect(screen.queryByText(answer.answer)).toBeNull();
    expect(client.history).toHaveBeenCalledTimes(1);
  });

  it('keeps a short original title if the replacement would push a valid request over 2,000 bytes', async () => {
    const { client, send } = await setup({ databaseName: 'A' });
    const original = 'Show "A" ' + 'é'.repeat(995) + '?';

    expect(new TextEncoder().encode(original)).toHaveLength(2000);
    send(original);
    await screen.findByText(answer.answer);
    expect(client.ask.mock.calls[0][1]).toMatchObject({ context: 'database', source_id: 'selected', question: original });
  });

  it.each<Partial<Block>>([
    { noAccess: true }, { access: { settled: false } }, { access: { settled: true, canRead: false } },
    { selectedViewId: 'base' }, { visibleViewIds: ['base'] }, { deletionStatus: 'inTrash' },
  ])('never routes to an unavailable or inactive view %j', async (props) => {
    const { client, send } = await setup(props);

    client.ask.mockResolvedValueOnce(pageAnswer);
    send();
    await waitFor(() => expect(client.ask.mock.calls[0][1]).toMatchObject({ context: 'page', source_id: 'doc' }));
  });

  it('preserves a selected page block even when the question names a database', async () => {
    const { client, send } = await setup({}, ['block']);

    client.ask.mockResolvedValueOnce(pageAnswer);
    send();
    await waitFor(() => expect(client.ask.mock.calls[0][1]).toMatchObject({ context: 'page', selected_block_ids: ['block'] }));
  });

  it('preserves an explicit page skill with a read-like prompt', async () => {
    const { client, ref } = await setup();

    client.ask.mockResolvedValueOnce(pageAnswer);
    act(() => ref.current?.runSkill(question, 'custom'));
    await waitFor(() => expect(client.ask).toHaveBeenCalledTimes(1));
    expect(client.ask.mock.calls[0][1]).toMatchObject({ context: 'page', source_id: 'doc', question, skill: 'custom' });
  });

  it.each([
    [YjsDatabaseKey.layout, DatabaseViewLayout.Chart],
    [YjsDatabaseKey.dashboard_owner, 'dashboard'],
    [YjsDatabaseKey.is_inline, true],
  ] as const)('never uses unsupported tabs as row evidence (%s)', async (key, value) => {
    const { client, send, view } = await setup();

    act(() => { view.set(key, value); });
    client.ask.mockResolvedValueOnce(pageAnswer);
    send();
    await waitFor(() => expect(client.ask.mock.calls[0][1]).toMatchObject({ context: 'page', source_id: 'doc' }));
  });

  it('ignores the obsolete collab name and invalidates a visible answer when the folder label changes', async () => {
    const { client, send, update } = await setup();

    send();
    await screen.findByText(answer.answer);
    update({ databaseName: 'Active employees' });
    expect(screen.queryByText(answer.answer)).toBeNull();
    client.ask.mockResolvedValueOnce(pageAnswer);
    send('List the Stale tab title database');
    await waitFor(() => expect(client.ask.mock.calls[1][1]).toMatchObject({ context: 'page', source_id: 'doc' }));
  });

  it('aborts late results on tab switch, even when the tab is selected again', async () => {
    const { client, send, update } = await setup();
    let finish!: (value: typeof answer) => void;

    client.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    send();
    const signal = client.ask.mock.calls[0][2];

    update({ selectedViewId: 'base' });
    expect(signal.aborted).toBe(true);
    update({});
    await act(async () => { finish(answer); });
    expect(screen.queryByText(answer.answer)).toBeNull();
    expect(screen.getByText(pageAnswer.answer)).toBeTruthy();
  });

  it('drops temporary evidence on permission loss and on changes to the selected view', async () => {
    const { send, update, view } = await setup();

    send();
    await screen.findByText(answer.answer);
    update({ noAccess: true });
    expect(screen.queryByText(answer.answer)).toBeNull();
    update({});
    send();
    await screen.findByText(answer.answer);
    act(() => { view.set(YjsDatabaseKey.sorts, new Y.Array()); });
    expect(screen.queryByText(answer.answer)).toBeNull();
    expect(screen.getByText(pageAnswer.answer)).toBeTruthy();
  });
});
