import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef, type ComponentProps } from 'react';
import { createEditor, Editor, Transforms } from 'slate';
import { Editable, ReactEditor, Slate, withReact } from 'slate-react';

import translations from '@/@types/translations/en.json';
import * as chatApi from '@/application/services/js-services/http/meeting-chat-api';
import { type MeetingChatAnswer, type MeetingChatClient, meetingChatClient } from '@/application/services/js-services/http/meeting-chat-api';
import type { YjsEditor } from '@/application/slate-yjs';
import { BlockType, ViewLayout, YjsEditorKey } from '@/application/types';
import Help from '@/components/_shared/help/Help';
import * as ViewIcons from '@/components/_shared/view-icon/ViewIcon';
import { MeetingChatPeekProvider, useMeetingChatWidth } from '@/components/app/contexts/MeetingChatPeek';
import { RowPeekHostContext } from '@/components/database/row-peek/RowPeekGuards';
import { RowPeekSurface } from '@/components/database/row-peek/RowPeekSurface';
import { PortalContainerContext } from '@/components/ui/portal-container';

import { AIMeetingChat, type AIMeetingChatHandle } from '../AIMeetingChat';
import { MeetingSkillActions } from '../MeetingSkillActions';
import { PageEva } from '../PageEva';

const mockT = (key: string, options?: { name?: string; heading?: string }) => {
  const value = key.split('.').reduce<unknown>(
    (current, part) => (current as Record<string, unknown>)?.[part], translations
  );

  if (typeof value !== 'string') return value;
  if (options?.name) return value.replace('{{name}}', options.name);
  return options?.heading ? value.replace('{{heading}}', options.heading) : value;
};

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));

jest.mock('@/components/app/app.hooks', () => ({ useAIEnabled: () => true }));
jest.mock('@/components/main/app.hooks', () => ({ useAuthenticatedUserIdOptional: () => 'owner', useCurrentUserOptional: () => ({ name: 'Nathan' }) }));

const mockApply = jest.fn();

jest.mock('../meeting-skill-drafts', () => ({
  draftLines: (_skill: string, value: string) => [value],
  reviewMeetingEdit: () => mockApply,
}));

let mockCurrentSession = true;

jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ userId: 'one', generation: 1 }),
  isTokenSessionCurrent: () => mockCurrentSession,
}));

const resize = Object.getOwnPropertyDescriptor(window, 'ResizeObserver');
const client: jest.Mocked<MeetingChatClient> = { ask: jest.fn(), checkSource: jest.fn(), history: jest.fn(), clear: jest.fn() };
const showTab = jest.fn();
const reply = {
  answer: 'Annie will fix the shortcut.',
  sources: [{
    block_id: 'passage', meeting_section: 'transcript', revision: 'v1',
    speaker: { block_id: 'speaker', name: 'Annie', start_seconds: 403 },
  }],
  complete: true,
  history_version: 'v2',
} satisfies MeetingChatAnswer & { history_version: string };
const savedTurn = { question: 'A saved question', request_id: 'previous', reply };
const firstQuestion = {
  source_id: 'row',
  meeting_block_id: 'meeting',
  question: 'Who owns it?',
  history_version: 'v1',
  request_id: expect.any(String),
};

beforeAll(() => {
  Object.defineProperty(window, 'ResizeObserver', { configurable: true, value: class {
    observe() { /* Radix measurement in jsdom */ }
    unobserve() { /* Radix measurement in jsdom */ }
    disconnect() { /* Radix measurement in jsdom */ }
  } });
});
beforeEach(() => {
  jest.resetAllMocks();
  mockCurrentSession = true;
  client.history.mockResolvedValue({ version: 'v1', turns: [] });
  client.clear.mockResolvedValue({ version: 'v3', turns: [] });
  client.ask.mockResolvedValue(reply);
  client.checkSource.mockResolvedValue(true);
});
afterEach(cleanup);
afterAll(() => {
  if (resize) Object.defineProperty(window, 'ResizeObserver', resize);
  else Reflect.deleteProperty(window, 'ResizeObserver');
});

function open() {
  fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }));
  return screen.getByRole('textbox', { name: 'Ask about this meeting' });
}

function readyInput(name: string) {
  return waitFor(() => {
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name });

    expect(input.readOnly).toBe(false);
    return input;
  });
}

function mount(props: Partial<ComponentProps<typeof AIMeetingChat>> = {}) {
  const ref = createRef<AIMeetingChatHandle>();
  const contentRef = { current: null as HTMLDivElement | null };
  const view = render(
    <>
      <AIMeetingChat
        workspaceId='workspace'
        sourceId='row'
        meetingBlockId='meeting'
        title='Search review'
        contentRef={contentRef}
        showTab={showTab}
        ref={ref}
        client={client}
        {...props}
      />
      <div data-block-id='passage'>Other meeting</div>
      <div className='ai-meeting-content' ref={contentRef}>
        <div data-block-type='ai_meeting_notes'><div data-block-id='passage'>Other section</div></div>
        <div data-block-type='ai_meeting_transcription'><div data-block-id='passage'>Original passage</div></div>
      </div>
    </>
  );

  return { ...view, ref };
}

async function setup(renderSkillActions?: ComponentProps<typeof AIMeetingChat>['renderSkillActions']) {
  const view = mount({ renderSkillActions });
  const input = open();

  await waitFor(() => expect((input as HTMLTextAreaElement).readOnly).toBe(false));
  return { ...view, input };
}

function send(input: HTMLElement, question = firstQuestion.question) {
  fireEvent.change(input, { target: { value: question } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

const skills = translations.document.aiMeeting.skills;

async function reviewSummary() {
  client.history.mockResolvedValueOnce({ version: 'v2', turns: [{ ...savedTurn, skill: 'detail' }] });
  mockApply.mockReturnValue(true);
  mount({
    renderSkillActions: (skill, answer, requestId, authorize) => (
      <MeetingSkillActions
        editor={{} as YjsEditor}
        meetingBlockId='meeting'
        requestId={requestId}
        skill={skill}
        reply={answer}
        readOnly={false}
        authorize={authorize}
        reveal={showTab}
      />
    ),
  });
  const input = open();

  fireEvent.click(await screen.findByRole('button', { name: skills.reviewSummary }));
  const draft = screen.getByRole('textbox', { name: skills.replace });

  fireEvent.change(draft, { target: { value: 'Edited summary' } });
  return { input, draft };
}

describe('Private meeting questions', () => {
  it.each([false, true])('only restores suspended drafts to their owner (account changed=%s)', async (changed) => {
    const container = document.createElement('div');
    const tree = (suspended: boolean) => (
      <MeetingChatPeekProvider>
        <PortalContainerContext.Provider value={{ container, suspended }}>
          <AIMeetingChat
            workspaceId='workspace' sourceId='row' meetingBlockId='meeting' title='Meeting'
            contentRef={{ current: null }} showTab={showTab} client={client}
            renderSkillActions={(skill, answer, requestId, authorize) => (
              <MeetingSkillActions
                editor={{} as YjsEditor} meetingBlockId='meeting' requestId={requestId} skill={skill}
                reply={answer} readOnly={false} authorize={authorize} reveal={showTab}
              />
            )}
          />
        </PortalContainerContext.Provider>
      </MeetingChatPeekProvider>
    );

    client.history.mockResolvedValueOnce({ version: 'v2', turns: [{ ...savedTurn, skill: 'detail' }] });
    mockApply.mockReturnValue(true);
    const view = render(tree(false));
    const input = open();

    fireEvent.click(await screen.findByRole('button', { name: skills.reviewSummary }));
    fireEvent.change(screen.getByRole('textbox', { name: skills.replace }), { target: { value: 'Edited summary' } });
    fireEvent.change(input, { target: { value: 'New unsent question' } });
    view.rerender(tree(true));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByDisplayValue('Edited summary')).toBeNull();
    expect(screen.queryByDisplayValue('New unsent question')).toBeNull();
    mockCurrentSession = !changed;
    view.rerender(tree(false));
    if (changed) {
      expect(screen.queryByDisplayValue('New unsent question')).toBeNull();
      expect(screen.queryByDisplayValue('Edited summary')).toBeNull();
      expect(screen.queryByText(savedTurn.question)).toBeNull();
      expect(screen.getByRole('alert').textContent).toBe(translations.document.aiMeeting.chat.unavailable);
    } else {
      expect(screen.getByDisplayValue('New unsent question')).toBeTruthy();
      expect(screen.getByDisplayValue('Edited summary')).toBeTruthy();
    }

    expect(client.history).toHaveBeenCalledTimes(1);
    expect(client.ask).not.toHaveBeenCalled();
  });

  it('shows one chat activity below the question while a reply is pending, including across a resize', async () => {
    const labels = translations.document.aiMeeting.chat;
    const before = window.innerWidth;
    let finish!: (value: typeof reply) => void;

    client.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    try {
      window.innerWidth = 1440;
      const { input } = await setup();

      send(input);
      for (const width of [1440, 390]) {
        window.innerWidth = width;
        fireEvent(window, new Event('resize'));
        const log = screen.getByRole('log');
        const activity = screen.getByRole('status');
        const question = within(log).getByText(firstQuestion.question);

        expect(log.getAttribute('aria-live')).toBe('off');
        expect(log.contains(activity)).toBe(true);
        expect(question.compareDocumentPosition(activity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(activity.textContent).toBe(labels.asking);
        expect(activity.querySelector('[style*="dots-loading"]')).toBeTruthy();
        expect(screen.getAllByText(labels.asking)).toHaveLength(1);
        expect(screen.getByRole('button', { name: translations.button.cancel })).toBeTruthy();
      }

      await act(async () => finish(reply));
      expect(screen.queryByRole('status')).toBeNull();
      expect(within(screen.getByRole('log')).getByText(reply.answer)).toBeTruthy();
      expect(screen.getByRole('log').getAttribute('aria-live')).not.toBe('off');
      expect(client.ask).toHaveBeenCalledTimes(1);
    } finally {
      window.innerWidth = before;
      fireEvent(window, new Event('resize'));
    }
  });

  it('uses the shared chat loading dots until private history is available', async () => {
    let loaded!: () => void;

    client.history.mockImplementationOnce(() => new Promise((resolve) => {
      loaded = () => resolve({ version: 'v2', turns: [savedTurn] });
    }));
    mount();
    open();
    const loading = screen.getByRole('status');

    expect(loading.textContent).toBe(translations.document.aiMeeting.chat.loading);
    expect(loading.querySelector('[style*="dots-loading"]')).toBeTruthy();
    await act(async () => loaded());
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText(savedTurn.question)).toBeTruthy();
    expect(client.ask).not.toHaveBeenCalled();
  });

  it('keeps the same summary review when the dock changes to a full-screen dialog and back', async () => {
    const before = window.innerWidth;

    try {
      window.innerWidth = 1440;
      const { draft } = await reviewSummary();

      draft.focus();
      screen.getByRole('log').scrollTop = 180;
      for (const width of [800, 1200]) {
        window.innerWidth = width;
        fireEvent(window, new Event('resize'));
        expect(screen.getByDisplayValue('Edited summary')).toBe(draft);
        expect(document.activeElement).toBe(draft);
        expect(screen.getByRole('log').scrollTop).toBe(180);
      }

      expect(client.history).toHaveBeenCalledTimes(1);
    } finally {
      window.innerWidth = before;
      fireEvent(window, new Event('resize'));
    }
  });

  it.each([
    { sourceDomain: 'appflowy.server', httpStatus: 503, code: 99001 },
    { sourceDomain: 'transport', transportFailure: 'timeout' },
    { sourceDomain: 'transport', transportFailure: 'network' },
  ])('keeps the edited review after a temporary source check failure (%j)', async (failure) => {
    const { draft } = await reviewSummary();
    const confirm = screen.getByRole('button', { name: skills.replace });

    client.checkSource.mockRejectedValueOnce(failure);
    fireEvent.click(confirm);
    expect((await screen.findByRole('alert')).textContent).toBe(translations.document.aiMeeting.chat.checkFailed);
    expect(screen.getByDisplayValue('Edited summary')).toBe(draft);
    expect(mockApply).not.toHaveBeenCalled();

    fireEvent.click(confirm);
    await screen.findByText(skills.updated);
    expect(client.checkSource).toHaveBeenCalledTimes(2);
    expect(mockApply).toHaveBeenCalledTimes(1);
    expect(mockApply).toHaveBeenCalledWith('Edited summary');
  });

  it.each(['stale', 'revoked'])('discards the edited review when its source is %s', async (reason) => {
    await reviewSummary();
    if (reason === 'stale') client.checkSource.mockResolvedValueOnce(false);
    else client.checkSource.mockRejectedValueOnce({ sourceDomain: 'http', httpStatus: 403 });
    fireEvent.click(screen.getByRole('button', { name: skills.replace }));
    expect((await screen.findByRole('alert')).textContent).toBe(translations.document.aiMeeting.chat.unavailable);
    expect(screen.queryByDisplayValue('Edited summary')).toBeNull();
    expect(mockApply).not.toHaveBeenCalled();
  });

  it('preserves a review while asking and checks the new history version before saving', async () => {
    const { input, draft } = await reviewSummary();
    let finish!: () => void;

    client.ask.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ ...reply, history_version: 'v3' });
    }));
    send(input, 'What else?');
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: skills.replace });

    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(client.checkSource).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(screen.getByDisplayValue('Edited summary')).toBe(draft);
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await screen.findByText(skills.updated);
    expect(client.checkSource.mock.calls[0][1]).toMatchObject({ request_id: 'previous', history_version: 'v3' });
    expect(mockApply).toHaveBeenCalledWith('Edited summary');
  });

  it('does not render all saved turns again on each composer keystroke', async () => {
    const renderSkillActions = jest.fn(() => <span>Review</span>);
    const turns = Array.from({ length: 30 }, (_, i) => ({
      ...savedTurn, skill: 'detail' as const, request_id: String(i),
    }));

    client.history.mockResolvedValueOnce({ version: 'v2', turns });
    mount({ renderSkillActions });
    const input = open();

    expect(await screen.findAllByText('Review')).toHaveLength(turns.length);
    renderSkillActions.mockClear();
    fireEvent.change(input, { target: { value: 'A' } });
    expect(renderSkillActions).not.toHaveBeenCalled();
  });

  it.each([
    'Create a task database from this meeting and assign each speaker their action items',
    'Could you please assign the follow-up tasks?',
    'Turn the commitments into to-dos',
    '帮我把待办分配给每位发言人',
    'Add tasks to the database called Roadmap',
    'Add the follow-ups to Roadmap',
    'Save the tasks to Onboarding follow-ups',
    '添加任务到产品待办',
    'Who was assigned these tasks?',
    'How do I create a database for action items?',
    'Do not create tasks',
    'Create a recap of this meeting',
    'Make the summary more detailed',
    'Create a checklist',
  ])('sends "%s" to the agent without inferring a skill in the composer', async (question) => {
    const { input } = await setup();

    send(input, question);
    await screen.findByText(reply.answer);
    expect(client.ask).toHaveBeenCalledWith('workspace', { ...firstQuestion, question }, expect.any(AbortSignal));
    expect(client.ask.mock.calls[0][1]).not.toHaveProperty('skill');
  });

  it('uses a fresh task proposal to review an indirect request without a skill shortcut', async () => {
    const renderSkillActions = jest.fn(() => <span>Review</span>);
    const question = 'Could you park her commitment in Launch?';
    const proposal = {
      ...reply,
      tasks: [{ title: 'Fix the shortcut', source_block_id: 'passage' }],
      outcome: { version: 1, kind: 'proposal', skill: 'tasks', target_name: 'Launch' },
    };

    client.ask.mockResolvedValueOnce(proposal);
    const { input } = await setup(renderSkillActions);

    send(input, question);
    await screen.findByText('Review');
    expect(renderSkillActions).toHaveBeenCalledWith('tasks', expect.objectContaining({ outcome: proposal.outcome }),
      expect.any(String), expect.any(Function), question);
  });

  it.each([
    { version: 2, kind: 'proposal', skill: 'tasks' },
    { version: 1, kind: 'proposal', skill: 'run-command' },
    { version: 1, kind: 'proposal', skill: 'tasks', database_id: 'new' },
    { version: 1, kind: 'proposal', skill: 'tasks', target_name: '  ' },
    { version: 1, kind: 'proposal', skill: 'tasks', target_name: '开'.repeat(86) },
    { version: 1, kind: 'proposal', skill: 'tasks', confirm: true },
    { version: 1, kind: 'answer' },
    null,
  ])('leaves unsupported outcomes readable without actions (%j)', async (outcome) => {
    const renderSkillActions = jest.fn();
    const { input } = await setup(renderSkillActions);

    client.ask.mockResolvedValueOnce({ ...reply, tasks: [{ title: 'Fix', source_block_id: 'passage' }], outcome });
    send(input, 'Create a checklist');
    await screen.findByText(reply.answer);
    expect(renderSkillActions).not.toHaveBeenCalled();
  });

  it('shows a clarification without fabricated citations or skill controls, including on restore', async () => {
    const renderSkillActions = jest.fn();
    const clarify = { ...reply, answer: 'Which backlog?', sources: [], outcome: { version: 1, kind: 'clarify' } };

    client.history.mockResolvedValueOnce({ version: 'saved', turns: [{ ...savedTurn, reply: clarify }] });
    client.ask.mockResolvedValueOnce({ ...clarify, answer: 'Where should these go?' });
    const { input } = await setup(renderSkillActions);

    await screen.findByText(clarify.answer);
    send(input, 'The other one');
    await screen.findByText('Where should these go?');
    expect(renderSkillActions).not.toHaveBeenCalled();
  });

  it('allows review but skips automatic discovery for saved and replayed task proposals', async () => {
    const renderSkillActions = jest.fn(() => <span>Review</span>);
    const tasks = [{ title: 'Fix', source_block_id: 'passage' }];

    client.history.mockResolvedValueOnce({ version: 'saved', turns: [{ ...savedTurn, reply: { ...reply, tasks } }] });
    client.ask.mockResolvedValueOnce({
      ...reply, tasks, outcome: { version: 1, kind: 'proposal', skill: 'tasks', replayed: true },
    });
    const { input } = await setup(renderSkillActions);

    await screen.findByText('Review');
    send(input, 'Retry');
    await waitFor(() => expect(screen.getAllByText('Review')).toHaveLength(2));
    for (const args of renderSkillActions.mock.calls) {
      expect(args).toEqual(['tasks', expect.anything(), expect.any(String), expect.any(Function), undefined]);
    }
  });

  it('can clear hidden history after a meeting edit without exposing any withheld turn', async () => {
    client.history.mockResolvedValueOnce({ version: 'edited', turns: [], has_hidden_turns: true });
    const { input } = await setup();

    expect(screen.queryByText(savedTurn.question)).toBeNull();
    expect(client.ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull());
    expect(client.clear).toHaveBeenCalledWith('workspace', { source_id: 'row', meeting_block_id: 'meeting' }, 'edited', expect.any(AbortSignal));
    send(input);
    await screen.findByText(reply.answer);
    expect(client.ask).toHaveBeenCalledWith('workspace', { ...firstQuestion, history_version: 'v3' }, expect.any(AbortSignal));
  });

  it('sends only the new question and version, renders HTML literally and confirms a private clear', async () => {
    const { input, container } = await setup();

    expect(document.activeElement).toBe(input);
    expect(screen.getByText('Search review')).toBeTruthy();
    client.ask.mockResolvedValueOnce({ ...reply, answer: '<img src=x>', complete: false });
    send(input);
    expect(await screen.findByText('<img src=x>')).toBeTruthy();
    expect(screen.getByText(translations.document.aiMeeting.chat.partial)).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
    expect(container.textContent).not.toContain('<img');
    for (const question of ['Two', 'Three', 'Four', 'Five']) {
      send(input, question);
      await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
      expect(screen.getByText(question)).toBeTruthy();
    }

    expect(client.ask).toHaveBeenNthCalledWith(1, 'workspace', firstQuestion, expect.any(AbortSignal));
    expect(client.ask).toHaveBeenLastCalledWith('workspace', {
      ...firstQuestion, question: 'Five', history_version: 'v2',
    }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    expect(client.clear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryAllByText(reply.answer)).toHaveLength(0));
    expect(client.clear).toHaveBeenCalledWith('workspace', { source_id: 'row', meeting_block_id: 'meeting' }, 'v2', expect.any(AbortSignal));
    send(input, 'A fresh question');
    await screen.findByText(reply.answer);
    expect(client.ask).toHaveBeenLastCalledWith('workspace', {
      ...firstQuestion, question: 'A fresh question', history_version: 'v3',
    }, expect.any(AbortSignal));
  });

  it('rehydrates before asking, drops content on account change and cancels a pending follow-up', async () => {
    client.history.mockResolvedValue({ version: 'saved', turns: [savedTurn] });
    const { input } = await setup();

    expect(screen.getByText(savedTurn.question)).toBeTruthy();
    expect(screen.getByText(reply.answer)).toBeTruthy();
    expect(client.ask).not.toHaveBeenCalled();
    client.ask.mockImplementationOnce(() => new Promise(() => undefined));
    send(input);
    expect(client.ask).toHaveBeenCalledWith('workspace', { ...firstQuestion, history_version: 'saved' }, expect.any(AbortSignal));
    mockCurrentSession = false;
    fireEvent(window, new Event('storage'));
    expect(client.ask.mock.calls[0][2].aborted).toBe(true);
    expect(screen.queryByText(savedTurn.question)).toBeNull();
    expect(screen.queryByText(reply.answer)).toBeNull();
    expect(screen.queryByDisplayValue(firstQuestion.question)).toBeNull();
  });

  it('rechecks the same private thread after another tab clears it without broadcasting its contents', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'BroadcastChannel');
    const channel = { postMessage: jest.fn(), close: jest.fn(), onmessage: (_event: MessageEvent) => undefined };
    const connect = jest.fn(() => channel);

    Object.defineProperty(window, 'BroadcastChannel', { configurable: true, value: connect });
    try {
      client.history.mockResolvedValueOnce({ version: 'saved', turns: [savedTurn] });
      const { input, unmount } = await setup();

      expect(connect).toHaveBeenCalledWith('meeting-chat:one:workspace:row:meeting');
      expect(screen.getByText(savedTurn.question)).toBeTruthy();
      act(() => channel.onmessage(new MessageEvent('message', { data: 'cleared' })));
      expect(screen.queryByText(savedTurn.question)).toBeNull();
      await readyInput(translations.document.aiMeeting.chat.prompt);
      expect(client.history).toHaveBeenCalledTimes(2);
      expect(channel.postMessage).not.toHaveBeenCalled();
      send(input);
      await screen.findByText(reply.answer);
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Clear' }));
      await readyInput(translations.document.aiMeeting.chat.prompt);
      expect(screen.queryByText(reply.answer)).toBeNull();
      expect(channel.postMessage.mock.calls).toEqual([['cleared']]);
      unmount();
      expect(channel.close).toHaveBeenCalledTimes(1);
    } finally {
      if (descriptor) Object.defineProperty(window, 'BroadcastChannel', descriptor);
      else Reflect.deleteProperty(window, 'BroadcastChannel');
    }
  });

  it('refreshes a conflicting version without automatically replaying the question', async () => {
    const { input } = await setup();

    client.history.mockResolvedValueOnce({ version: 'changed', turns: [savedTurn] });
    client.ask.mockRejectedValueOnce({ httpStatus: 409 });
    send(input);
    expect((await screen.findByRole('alert')).textContent).toBe(translations.document.aiMeeting.chat.historyChanged);
    expect(client.ask).toHaveBeenCalledTimes(1);
    expect(screen.getByText(savedTurn.question)).toBeTruthy();
    expect(screen.getByDisplayValue(firstQuestion.question)).toBeTruthy();
    send(input);
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(client.ask.mock.calls[1][1].history_version).toBe('changed');
    expect(client.ask.mock.calls[1][1].request_id).not.toBe(client.ask.mock.calls[0][1].request_id);
  });

  it.each(['failed', 'cancelled'])('reuses the original skill and request ID after a %s shortcut', async (outcome) => {
    const { ref } = mount();
    const question = 'What was discussed in this meeting?';

    if (outcome === 'failed') client.ask.mockRejectedValueOnce(new Error('Connection lost'));
    else client.ask.mockImplementationOnce(() => new Promise(() => undefined));
    act(() => ref.current?.runSkill(question, 'detail'));
    if (outcome === 'cancelled') fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    else await screen.findByRole('alert');
    const original = client.ask.mock.calls[0][1];

    expect(original).toMatchObject({ question, skill: 'detail', history_version: 'v1' });
    fireEvent.keyDown(screen.getByDisplayValue(question), { key: 'Enter' });
    await screen.findByText(reply.answer);
    expect(client.ask.mock.calls[1][1]).toEqual(original);
  });

  it('starts an agent turn with a new request ID when a failed shortcut prompt is edited', async () => {
    const { ref } = mount();

    client.ask.mockRejectedValueOnce(new Error('Connection lost'));
    act(() => ref.current?.runSkill('What was discussed?', 'detail'));
    await screen.findByRole('alert');
    send(screen.getByDisplayValue('What was discussed?'), 'Create tasks from this meeting');
    await screen.findByText(reply.answer);
    expect(client.ask.mock.calls[1][1]).not.toHaveProperty('skill');
    expect(client.ask.mock.calls[1][1].request_id).not.toBe(client.ask.mock.calls[0][1].request_id);
  });

  it('blocks skill requests until history loads and ignores a late restore after close', async () => {
    const { ref } = mount();
    let finish!: (value: {version: string; turns: typeof savedTurn[]}) => void;

    client.history.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    act(() => ref.current?.runSkill('Draft tasks', 'tasks'));
    expect(client.ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(client.history.mock.calls[0][2].aborted).toBe(true);
    await act(async () => finish({ version: 'old', turns: [savedTurn] }));
    client.history.mockRejectedValueOnce(new Error('private error'));
    act(() => ref.current?.runSkill('Draft tasks', 'tasks'));
    expect((await screen.findByRole('alert')).textContent).toBe(translations.document.aiMeeting.chat.historyFailed);
    expect(screen.queryByText(savedTurn.question)).toBeNull();
    expect(client.ask).not.toHaveBeenCalled();
  });

  it('reviews only complete, grounded skills and verifies the saved request before an edit', async () => {
    type Review = NonNullable<ComponentProps<typeof AIMeetingChat>['renderSkillActions']>;
    const renderSkillActions = jest.fn<ReturnType<Review>, Parameters<Review>>(() => <div>Review</div>);
    const { ref } = mount({ renderSkillActions });

    client.history.mockResolvedValueOnce({
      version: 'saved',
      turns: [
        savedTurn,
        { ...savedTurn, skill: 'tasks', request_id: 'partial', reply: { ...reply, complete: false } },
        { ...savedTurn, skill: 'detail', request_id: 'empty', reply: { ...reply, sources: [] } },
      ],
    });
    act(() => ref.current?.runSkill('Draft tasks', 'tasks'));
    expect(await screen.findAllByText('Review')).toHaveLength(1);
    const body = client.ask.mock.calls[0][1];

    expect(body).toEqual({ ...firstQuestion, question: 'Draft tasks', skill: 'tasks', history_version: 'saved' });
    expect(renderSkillActions).toHaveBeenCalledWith('tasks', expect.objectContaining({ answer: reply.answer }), body.request_id, expect.any(Function), 'Draft tasks');
    const [, , , authorize] = renderSkillActions.mock.calls[0];

    await act(async () => { expect(await authorize()).toBe(true); });
    expect(client.checkSource).toHaveBeenCalledWith('workspace', {
      ...firstQuestion, question: 'Draft tasks', request_id: body.request_id, history_version: 'v2',
    }, reply.sources[0], expect.any(AbortSignal));
  });

  it('uses the localized insufficient evidence message for an answer with no sources', async () => {
    const { input } = await setup();

    client.ask.mockResolvedValueOnce({ ...reply, sources: [] });
    send(input);
    expect(await screen.findByText(translations.document.aiMeeting.chat.insufficient)).toBeTruthy();
    expect(screen.queryByText(reply.answer)).toBeNull();
    expect(screen.queryByRole('button', { name: /Transcript/ })).toBeNull();
  });

  it('restores the approved fallback in the language of the question without enabling citation actions', async () => {
    const fallback = { ...reply, sources: [], localized_fallback: true, answer: '本次会议中没有相关信息。' };

    client.history.mockResolvedValueOnce({ version: 'v2', turns: [{ ...savedTurn, reply: fallback }] });
    await setup();
    expect(await screen.findByText(fallback.answer)).toBeTruthy();
    expect(screen.queryByText(translations.document.aiMeeting.chat.insufficient)).toBeNull();
    expect(screen.queryByRole('button', { name: /Copy/ })).toBeNull();
  });

  it('never opens another login’s private turns or sends them in a new question', async () => {
    const { input } = await setup();

    send(input);
    await screen.findByText(reply.answer);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    mockCurrentSession = false;
    const next = open();

    expect(screen.queryByText(reply.answer)).toBeNull();
    send(next, 'What else?');
    expect(client.ask).toHaveBeenCalledTimes(1);
    expect(screen.getByText(translations.document.aiMeeting.chat.unavailable)).toBeTruthy();
  });

  it('shares the chat composer focus ring and keeps the draft when focus moves to Send', async () => {
    const { input } = await setup();
    const button = screen.getByRole('button', { name: 'Send question' });

    fireEvent.change(input, { target: { value: 'Ask about the decision' } });
    act(() => input.focus());
    const frame = input.closest('.border-border');

    expect(frame?.contains(button)).toBe(true);
    expect(frame?.classList.contains('ring-ring')).toBe(true);
    act(() => button.focus());
    expect(frame?.classList.contains('ring-0')).toBe(true);
    expect(screen.getByDisplayValue('Ask about the decision')).toBe(input);
    expect(client.ask).not.toHaveBeenCalled();
  });

  it('shows a delayed tooltip on keyboard focus of Copy and hides it on blur', async () => {
    const { input } = await setup();

    send(input);
    const copy = await screen.findByRole('button', { name: translations.button.copy });

    expect(copy.hasAttribute('title')).toBe(false);
    act(() => copy.focus());
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect((await screen.findByRole('tooltip')).textContent).toBe(translations.button.copy);
    act(() => input.focus());
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('announces the stop control on sustained focus and uses shared loading dots to check sources', async () => {
    const { input } = await setup();
    let finish!: (value: typeof reply) => void;

    client.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    send(input);
    act(() => screen.getByRole('button', { name: translations.button.cancel }).focus());
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect((await screen.findByRole('tooltip')).textContent).toBe(translations.button.cancel);
    await act(async () => finish(reply));
    expect(screen.queryByRole('tooltip')).toBeNull();
    client.checkSource.mockImplementationOnce(() => new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: /Transcript · Annie/ }));
    const status = screen.getByRole('status');

    expect(status.textContent).toBe(translations.document.aiMeeting.chat.checking);
    expect(status.querySelector('[style*="dots-loading"]')).toBeTruthy();
  });

  it('shows the Send shortcut on sustained keyboard focus and closes it on blur', async () => {
    const { input } = await setup();

    fireEvent.change(input, { target: { value: 'Who?' } });
    const button = screen.getByRole('button', { name: 'Send question' });

    expect(button.getAttribute('aria-keyshortcuts')).toBe('Enter');
    act(() => button.focus());
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect((await screen.findByRole('tooltip')).textContent).toBe('Send question (Enter)');
    act(() => input.focus());
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('docks without scrolling the trigger and preserves the draft across narrow layouts', async () => {
    const { input } = await setup();
    const trigger = screen.getByRole('button', { name: 'Ask AI' });
    const before = window.innerWidth;
    const panel = () => screen.getByRole('dialog', { name: 'Ask about this meeting' });

    trigger.scrollIntoView = jest.fn();
    jest.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({ top: 1100, bottom: 1140 } as DOMRect);
    fireEvent.change(input, { target: { value: 'Was Friday confirmed?' } });
    try {
      for (const [width, expected] of [[1440, '440px'], [390, '100%'], [900, '360px']] as const) {
        window.innerWidth = width;
        fireEvent(window, new Event('resize'));
        expect(panel().style.width).toBe(expected);
        expect(screen.getByDisplayValue('Was Friday confirmed?')).toBeTruthy();
      }

      expect(client.history).toHaveBeenCalledTimes(1);
      expect(trigger.scrollIntoView).not.toHaveBeenCalled();
    } finally {
      window.innerWidth = before;
      fireEvent(window, new Event('resize'));
    }
  });

  it('sends only the chosen block on a page with two meetings and an ordinary checklist', async () => {
    const shared = {
      workspaceId: 'workspace', sourceId: 'strategy-page', client, showTab, contentRef: { current: null },
    };
    const meetings = ['design', 'launch'];

    render(
      <MeetingChatPeekProvider>
        {meetings.map((id) => <AIMeetingChat key={id} {...shared} meetingBlockId={id} title={id} />)}
        <label><input type='checkbox' />Send the launch brief</label>
      </MeetingChatPeekProvider>
    );

    for (const [i, block] of meetings.entries()) {
      fireEvent.click(screen.getAllByRole('button', { name: 'Ask AI' })[i]);
      const input = screen.getByRole('textbox');

      await waitFor(() => expect(input.hasAttribute('readonly')).toBe(false));
      expect(screen.queryByText(reply.answer)).toBeNull();
      expect(screen.getByText(translations.document.aiMeeting.chat.scope)).toBeTruthy();
      const scope = { source_id: 'strategy-page', meeting_block_id: block };

      expect(client.history).toHaveBeenNthCalledWith(i + 1, 'workspace', scope, expect.any(AbortSignal));
      send(input, 'Which tasks did we agree to?');
      await screen.findByText(reply.answer);
      expect(client.ask).toHaveBeenNthCalledWith(i + 1, 'workspace', {
        ...scope, question: 'Which tasks did we agree to?', history_version: 'v1', request_id: expect.any(String),
      }, expect.any(AbortSignal));
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    }
  });

  it('reuses one dock across meetings, aborts the previous load and releases space on unmount', async () => {
    function Layout() {
      return <output aria-label='Reserved width'>{useMeetingChatWidth()}</output>;
    }

    const shared = {
      workspaceId: 'workspace', sourceId: 'row', client, showTab, contentRef: { current: null },
    };

    client.history.mockImplementationOnce(() => new Promise(() => undefined));
    const tree = (second: boolean) => (
      <MeetingChatPeekProvider>
        <Layout />
        <AIMeetingChat {...shared} meetingBlockId='one' title='First meeting' />
        {second && <AIMeetingChat {...shared} meetingBlockId='two' title='Second meeting' />}
      </MeetingChatPeekProvider>
    );
    const view = render(tree(true));
    const buttons = screen.getAllByRole('button', { name: 'Ask AI' });

    fireEvent.click(buttons[0]);
    expect(screen.getByText('First meeting')).toBeTruthy();
    expect(Number(screen.getByRole('status', { name: 'Reserved width' }).textContent)).toBeGreaterThan(0);
    fireEvent.click(buttons[1]);
    expect(await screen.findByText('Second meeting')).toBeTruthy();
    expect(client.history.mock.calls[0][2].aborted).toBe(true);
    expect(screen.queryByText('First meeting')).toBeNull();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox')));
    view.rerender(tree(false));
    expect(screen.getByRole('status', { name: 'Reserved width' }).textContent).toBe('0');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the selected source instead of a full-width chat on a narrow screen', async () => {
    const before = window.innerWidth;

    window.innerWidth = 390;
    try {
      const { input } = await setup();
      const passage = screen.getByText('Original passage');

      passage.scrollIntoView = jest.fn();
      send(input);
      fireEvent.click(await screen.findByRole('button', { name: /Transcript · Annie · 06:43/ }));
      await waitFor(() => expect(passage.classList.contains('highlight-block')).toBe(true));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(showTab).toHaveBeenCalledWith('transcript');
    } finally {
      window.innerWidth = before;
    }
  });

  it('handles IME composition, newlines and UTF-8 byte boundaries', async () => {
    const { input } = await setup();

    send(input, '   ');
    send(input, '会'.repeat(667));
    const error = screen.getByRole('alert');

    expect(error.textContent).toContain('2,000');
    expect(input.getAttribute('aria-describedby')).toBe(error.id);
    expect(input.closest('.border-border-error-thick')).toBeTruthy();
    fireEvent.change(input, { target: { value: '会'.repeat(666) + 'ab' } });
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(input.closest('.border-border-error-thick')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(client.ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    await screen.findByText(reply.answer);
    expect(client.ask).toHaveBeenCalledTimes(1);
  });

  it('checks the original turn and revision then highlights only the matching meeting passage', async () => {
    const { input } = await setup();
    const passage = screen.getByText('Original passage');

    passage.scrollIntoView = jest.fn();
    send(input);
    await screen.findByText(reply.answer);
    send(input, 'Why?');
    await waitFor(() => expect(screen.getAllByText(reply.answer)).toHaveLength(2));
    fireEvent.click(screen.getAllByRole('button', { name: /Transcript · Annie · 06:43/ })[0]);
    await waitFor(() => expect(passage.classList.contains('highlight-block')).toBe(true));
    expect(screen.getByRole('dialog').contains(input)).toBe(true);
    expect(passage.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(client.checkSource).toHaveBeenCalledWith('workspace', {
      ...firstQuestion, request_id: client.ask.mock.calls[0][1].request_id, history_version: 'v2',
    }, reply.sources[0], expect.any(AbortSignal));
    expect(showTab).toHaveBeenCalledWith('transcript');
    expect(client.history).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    client.history.mockResolvedValueOnce({
      version: 'v2', turns: client.ask.mock.calls.map(([, { question, request_id }]) => ({ question, request_id, reply })),
    });
    open();
    expect(await screen.findAllByText(reply.answer)).toHaveLength(2);
    expect(client.history).toHaveBeenCalledTimes(2);
  });

  it.each(['deleted', 'changed', 'revoked'])('discards answers when the passage was %s', async (reason) => {
    const { input } = await setup();

    if (reason === 'deleted') screen.getByText('Original passage').remove();
    if (reason === 'changed') client.checkSource.mockResolvedValue(false);
    if (reason === 'revoked') client.checkSource.mockRejectedValue({ code: -2 });
    send(input);
    fireEvent.click(await screen.findByRole('button', { name: /Transcript · Annie/ }));
    expect((await screen.findByRole('alert')).textContent).toBe(translations.document.aiMeeting.chat.unavailable);
    expect(showTab).not.toHaveBeenCalled();
    expect(screen.queryByText(reply.answer)).toBeNull();
  });

  it.each([
    { code: -2 },
    { code: 99001, httpStatus: 403, sourceDomain: 'appflowy.server' },
  ])('allows retry after transport failure but removes answers on access loss (%j)', async (denied) => {
    const { input } = await setup();

    send(input);
    await screen.findByText(reply.answer);
    client.ask.mockRejectedValueOnce(new Error('private diagnostics')).mockRejectedValueOnce(denied);
    send(input, 'Why?');
    expect((await screen.findByRole('alert')).textContent).toBe(translations.document.aiMeeting.chat.failed);
    expect(screen.getByDisplayValue('Why?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    await screen.findByText(translations.document.aiMeeting.chat.unavailable);
    expect(screen.queryByText(reply.answer)).toBeNull();
    expect(screen.queryByDisplayValue('Why?')).toBeNull();
    expect(client.ask.mock.calls[2][1].request_id).toBe(client.ask.mock.calls[1][1].request_id);
  });

  it.each(['Cancel', 'Close', 'unmount'])('aborts on %s and ignores a late result even when the client ignores abort', async (action) => {
    let finish!: (value: typeof reply) => void;

    client.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { input, unmount } = await setup();

    send(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(client.ask).toHaveBeenCalledTimes(1);
    expect(within(screen.getByRole('log')).getByText(firstQuestion.question)).toBeTruthy();
    if (action === 'unmount') unmount();
    else fireEvent.click(screen.getByRole('button', { name: action }));
    expect(client.ask.mock.calls[0][2].aborted).toBe(true);
    if (action === 'Close') open();
    await act(async () => finish(reply));
    expect(screen.queryByText(reply.answer)).toBeNull();
    expect(screen.queryByText(translations.document.aiMeeting.chat.asking)).toBeNull();
    if (action === 'Cancel') expect(screen.getByDisplayValue(firstQuestion.question)).toBeTruthy();
  });
});

describe('Eva page launcher', () => {
  const copy = translations.document.aiMeeting.chat;
  const scope = { workspaceId: 'workspace', sourceId: 'doc', title: 'Employees Sort & Filter', readOnly: false };
  const pageReply = {
    ...reply,
    answer: '为每个方向准备一句面向用户的说明。',
    sources: [{ block_id: 'todo', meeting_section: 'page', revision: 'rev', checked: false }],
  } satisfies MeetingChatAnswer & { history_version: string };
  const launcher = () => screen.getByRole('button', { name: `Eva · ${copy.pageLaunch}` });

  beforeEach(() => {
    jest.spyOn(chatApi, 'getMeetingChatSuggestions').mockResolvedValue([]);
    jest.spyOn(meetingChatClient, 'history').mockImplementation(client.history);
    jest.spyOn(meetingChatClient, 'ask').mockImplementation(client.ask);
    jest.spyOn(meetingChatClient, 'clear').mockImplementation(client.clear);
    client.ask.mockResolvedValue(pageReply);
  });
  afterEach(() => { jest.restoreAllMocks(); });

  it.each(['page', 'meeting'])('uses the sidebar chat icon in the floating %s launcher', (kind) => {
    // Jest maps every SVG to the same stub, so identify the layout requested from ViewIcon.
    const { ViewIcon } = ViewIcons;

    jest.spyOn(ViewIcons, 'ViewIcon').mockImplementation((props) => <ViewIcon {...props} data-layout={props.layout} />);
    const meeting = kind === 'meeting' ? { id: 'meeting', anchor: document.body, run: jest.fn() } : undefined;

    render(<MeetingChatPeekProvider><PageEva {...scope} meeting={meeting} /></MeetingChatPeekProvider>);
    const icon = launcher().querySelector('svg');

    expect(icon?.getAttribute('data-layout')).toBe(String(ViewLayout.AIChat));
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
  });

  it('uses the native sidebar chat glyph for block Ask AI and the private panel header', async () => {
    const { ViewIcon } = ViewIcons;

    jest.spyOn(ViewIcons, 'ViewIcon').mockImplementation((props) => <ViewIcon {...props} data-layout={props.layout} />);
    mount();
    const glyph = `svg[data-layout="${ViewLayout.AIChat}"]`;

    expect(screen.getByRole('button', { name: 'Ask AI' }).querySelector(glyph)).toBeTruthy();
    const input = open();

    await waitFor(() => expect((input as HTMLTextAreaElement).readOnly).toBe(false));
    expect(screen.getByRole('dialog').querySelector(glyph)).toBeTruthy();
  });

  it('keeps Get support out of the open Eva header and restores it on pages without Eva', async () => {
    const support = { name: translations.questionBubble.help };
    const page = (active: boolean) => (
      <MeetingChatPeekProvider>
        <Help />
        {active && <PageEva {...scope} />}
      </MeetingChatPeekProvider>
    );
    const view = render(page(false));

    expect(screen.getByRole('button', support)).toBeTruthy();
    view.rerender(page(true));
    expect(screen.queryByRole('button', support)).toBeNull();
    fireEvent.click(launcher());
    const input = await screen.findByRole('textbox', { name: copy.pagePrompt });

    await waitFor(() => expect((input as HTMLTextAreaElement).readOnly).toBe(false));
    expect(screen.queryByRole('button', support)).toBeNull();
    expect(screen.getByRole('button', { name: translations.button.close })).toBeTruthy();
    expect(client.ask).not.toHaveBeenCalled();
    view.rerender(page(false));
    expect(screen.getByRole('button', support)).toBeTruthy();
  });

  it('keeps support open when leaving the hovered meeting panel without running a skill', async () => {
    const onRun = jest.fn();
    const support = { name: translations.questionBubble.help };

    render(<MeetingChatPeekProvider><Help /><PageEva {...scope} meeting={{ id: 'meeting', anchor: document.body, run: onRun }} /></MeetingChatPeekProvider>);
    const panel = screen.getByRole('group', { name: skills.title });

    fireEvent.pointerEnter(panel);
    const action = screen.getByRole('button', support);

    act(() => action.focus());
    fireEvent.click(action);
    fireEvent.pointerLeave(panel);
    const links = await screen.findByRole('dialog', support);

    expect(within(links).getByRole('link', support).getAttribute('href')).toBe('https://discord.gg/9Q2xaN37tV');
    expect(within(links).getByText(translations.questionBubble.documentation)).toBeTruthy();
    expect(within(links).getByText(translations.questionBubble.feedback)).toBeTruthy();
    fireEvent.keyDown(links, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(action));
    expect(screen.getByText(skills.tasks)).toBeTruthy();
    fireEvent.keyDown(action, { key: 'Escape' });
    expect(screen.queryByText(skills.tasks)).toBeNull();
    expect(client.history).not.toHaveBeenCalled();
    expect(client.ask).not.toHaveBeenCalled();
    expect(onRun).not.toHaveBeenCalled();
  });

  it('opens from the page corner without a meeting and asks against this page', async () => {
    render(<MeetingChatPeekProvider><PageEva {...scope} /></MeetingChatPeekProvider>);
    expect(client.history).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: skills.title })).toBeNull();
    fireEvent.click(launcher());
    expect(client.history).toHaveBeenCalledWith('workspace', { source_id: 'doc', context: 'page' }, expect.any(AbortSignal));
    const input = await screen.findByRole('textbox', { name: copy.pagePrompt });

    await waitFor(() => expect((input as HTMLTextAreaElement).readOnly).toBe(false));
    send(input, 'What is below the meeting?');
    expect(await screen.findByText(pageReply.answer)).toBeTruthy();
    expect(screen.getByText(copy.scope)).toBeTruthy();
    expect(screen.getByText(copy.onlyThisPage).tabIndex).toBe(0);
    expect(client.ask.mock.calls[0][1]).toEqual({
      source_id: 'doc', context: 'page', question: 'What is below the meeting?', request_id: expect.any(String), history_version: 'v1',
    });
  });

  it.each([false, true])('recognizes only explicitly localized uncited answers (database=%s)', async (database) => {
    const answer = '这里没有找到匹配的记录。';

    client.ask.mockResolvedValueOnce({ ...pageReply, sources: [], localized_fallback: true, answer });
    client.ask.mockResolvedValueOnce({ ...pageReply, sources: [], localized_fallback: false });
    render(<MeetingChatPeekProvider><PageEva {...scope} database={database} /></MeetingChatPeekProvider>);
    fireEvent.click(launcher());
    const input = await readyInput(copy.pagePrompt);

    send(input, '最近更新了什么？');
    await screen.findByText(answer);
    send(input, '还有什么？');
    await screen.findByText(copy.pageInsufficient);
    expect(screen.queryByText(pageReply.answer)).toBeNull();
  });

  it('offers an editable speaker question when an empty meeting receives a transcript', async () => {
    const editor = withReact(createEditor()) as YjsEditor;
    const paragraph = (blockId: string, text: string) => ({
      blockId, type: BlockType.Paragraph, children: [{ type: YjsEditorKey.text, children: [{ text }] }],
    });
    const meeting = {
      blockId: 'meeting', type: BlockType.AIMeetingBlock,
      data: { title: 'Launch review', speaker_info_map: { A: { name: 'Reviewer' } } },
      children: [
        { blockId: 'summary', type: BlockType.AIMeetingSummaryBlock, children: [{ text: '' }] },
        { blockId: 'notes', type: BlockType.AIMeetingNotesBlock, children: [paragraph('note', '')] },
        { blockId: 'transcript', type: BlockType.AIMeetingTranscriptionBlock, children: [{ text: '' }] },
      ],
    };

    render(
      <MeetingChatPeekProvider>
        <Slate editor={editor} initialValue={[meeting]}>
          <Editable readOnly />
          <PageEva {...scope} editor={editor} />
        </Slate>
      </MeetingChatPeekProvider>
    );
    fireEvent.click(launcher());
    const input = await readyInput(copy.pagePrompt);

    expect(within(screen.getByRole('log')).queryAllByRole('button')).toHaveLength(0);
    await act(async () => {
      Transforms.insertNodes(editor, {
        blockId: 'speaker', type: BlockType.AIMeetingSpeakerBlock, data: { speaker_id: 'A' },
        children: [paragraph('speech', 'I will check the layout of the demo checklist.')],
      }, { at: [0, 2, 0] });
    });
    const question = copy.namedSpeakerSummary.replace('{{name}}', 'Reviewer');
    const suggestion = await screen.findByRole('button', { name: question });

    expect(chatApi.getMeetingChatSuggestions).not.toHaveBeenCalled();
    expect(within(screen.getByRole('log')).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: copy.summarizePage })).toBeNull();
    expect(screen.queryByRole('button', { name: copy.pageTodos })).toBeNull();
    fireEvent.click(suggestion);
    expect(input.value).toBe(question);
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: 'What will Reviewer check?' } });
    expect(input.value).toBe('What will Reviewer check?');
    expect(client.ask).not.toHaveBeenCalled();
  });

  it('combines a local heading with one distinct page suggestion and keeps both editable', async () => {
    const editor = withReact(createEditor()) as YjsEditor;
    const heading = 'Rollout plan';
    const local = copy.sectionKeyPoints.replace('{{heading}}', heading);
    const remote = 'Which decisions did we make about the demo?';
    const blocks = [
      { blockId: 'section', type: BlockType.HeadingBlock, children: [{ text: heading }] },
      { blockId: 'plan', type: BlockType.Paragraph, children: [{ text: 'Ship the demo next week.' }] },
    ];

    jest.mocked(chatApi.getMeetingChatSuggestions).mockResolvedValue([local, remote]);
    render(
      <MeetingChatPeekProvider>
        <Slate editor={editor} initialValue={blocks}>
          <Editable readOnly />
          <PageEva {...scope} editor={editor} />
        </Slate>
      </MeetingChatPeekProvider>
    );
    expect(chatApi.getMeetingChatSuggestions).not.toHaveBeenCalled();
    fireEvent.click(launcher());
    const input = await readyInput(copy.pagePrompt);
    const button = await screen.findByRole('button', { name: remote });

    expect(within(screen.getByRole('log')).getAllByRole('button').map((item) => item.textContent)).toEqual([local, remote]);
    expect(chatApi.getMeetingChatSuggestions).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: 'workspace', context: 'page', sourceId: 'doc',
    }), 'en', expect.any(AbortSignal));
    fireEvent.click(button);
    expect(input.value).toBe(remote);
    fireEvent.change(input, { target: { value: 'Ask a different question' } });
    expect(chatApi.getMeetingChatSuggestions).toHaveBeenCalledTimes(1);
    expect(client.ask).not.toHaveBeenCalled();
    await act(async () => { Transforms.removeNodes(editor, { at: [1] }); });
    expect(within(screen.getByRole('log')).queryAllByRole('button')).toHaveLength(0);
    expect(input.value).toBe('Ask a different question');
  });

  it('keeps private drafts scoped to the meeting but includes page checkboxes in the follow-up skill', async () => {
    const onRun = jest.fn();

    render(
      <MeetingChatPeekProvider>
        <PageEva {...scope} meeting={{ id: 'meeting', anchor: document.body, run: onRun }} selectedBlockIds={['unrelated']} />
      </MeetingChatPeekProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: skills.recap }));
    expect(onRun).toHaveBeenCalledWith(skills.recapPrompt, 'recap');
    fireEvent.pointerEnter(screen.getByRole('group', { name: skills.title }));
    fireEvent.click(screen.getByRole('button', { name: skills.actionDraft }));
    expect(onRun).toHaveBeenLastCalledWith(skills.actionDraftPrompt, 'custom');
    expect(client.ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: skills.tasks }));
    await screen.findByText(pageReply.answer);
    expect(client.ask.mock.calls[0][1]).toEqual({
      source_id: 'doc', context: 'page', skill: 'tasks', question: skills.pageTasksPrompt,
      request_id: expect.any(String), history_version: 'v1',
    });
    expect(onRun).toHaveBeenCalledTimes(2);
  });

  it('restores focus after Escape without reopening the skills or running a prompt', async () => {
    const onRun = jest.fn();

    render(<MeetingChatPeekProvider><PageEva {...scope} meeting={{ id: 'meeting', anchor: document.body, run: onRun }} /></MeetingChatPeekProvider>);
    fireEvent.click(launcher());
    await readyInput(copy.pagePrompt);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(launcher()));
    expect(screen.queryByText(skills.tasks)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onRun).not.toHaveBeenCalled();
  });

  it('rechecks a page citation and scrolls to the checklist outside the meeting and nested editor', async () => {
    const contentRef = createRef<HTMLDivElement>();
    const ref = createRef<AIMeetingChatHandle>();

    render(
      <>
        <AIMeetingChat {...scope} contentRef={contentRef} client={client} ref={ref} />
        <div data-slate-editor ref={contentRef}>
          <div data-slate-editor><div data-block-id='todo'>Nested copy</div></div>
          <div className='ai-meeting-block'>Meeting</div>
          <div data-block-id='todo'>Original task</div>
        </div>
      </>
    );
    const block = screen.getByText('Original task');

    block.scrollIntoView = jest.fn();
    act(() => ref.current?.open());
    send(await readyInput(copy.pagePrompt));
    fireEvent.click(await screen.findByRole('button', { name: /1 Page/ }));
    await waitFor(() => expect(block.scrollIntoView).toHaveBeenCalledTimes(1));
    expect(client.checkSource).toHaveBeenCalledWith('workspace', expect.objectContaining({
      context: 'page', source_id: 'doc',
    }), pageReply.sources[0], expect.any(AbortSignal));
    expect(screen.getByText('Nested copy').classList.contains('highlight-block')).toBe(false);
  });

  it.each([
    { from: [0, 0, 0], to: [0, 1, 0, 0], end: 10, text: 'Owner: Annieupdate ETA', ids: ['parent', 'child'] },
    { from: [0, 1, 0, 0], to: [1, 0, 0], end: 0, text: 'update ETA', ids: ['child'] },
  ])('sends exactly the blocks containing highlighted text ($text)', async ({ from, to, end, text, ids }) => {
    const editor = withReact(createEditor()) as YjsEditor;
    const line = (value: string) => ({ type: 'text', textId: value, children: [{ text: value }] });

    editor.children = [
      { type: 'bulleted_list', blockId: 'parent', children: [
        line('Owner: Annie'), { type: 'bulleted_list', blockId: 'child', children: [line('update ETA')] },
      ] },
      { type: 'paragraph', blockId: 'sibling', children: [line('Other project')] },
    ] as YjsEditor['children'];
    editor.selection = { anchor: { path: from, offset: 0 }, focus: { path: to, offset: end } };
    expect(Editor.string(editor, editor.selection)).toBe(text);
    jest.spyOn(ReactEditor, 'isFocused').mockReturnValue(true);
    jest.spyOn(ReactEditor, 'toDOMNode').mockReturnValue(document.createElement('div'));
    render(
      <MeetingChatPeekProvider>
        <Slate editor={editor} initialValue={editor.children}>
          <PageEva {...scope} editor={editor} />
        </Slate>
      </MeetingChatPeekProvider>
    );
    fireEvent.pointerDown(launcher());
    fireEvent.click(launcher());
    const input = await screen.findByRole('textbox', { name: copy.selectionPrompt });

    await waitFor(() => expect((input as HTMLTextAreaElement).readOnly).toBe(false));
    expect(chatApi.getMeetingChatSuggestions).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: copy.summarizePage })).toBeTruthy();
    send(input);
    await screen.findByText(pageReply.answer);
    expect(client.ask.mock.calls[0][1].selected_block_ids).toEqual(ids);
  });

  it('keeps selected IDs from pointer down when the editor loses focus and reopens with the current scope', async () => {
    const page = (ids?: string[]) => <MeetingChatPeekProvider><PageEva {...scope} selectedBlockIds={ids} /></MeetingChatPeekProvider>;
    const { rerender } = render(page(['todo', 'todo']));

    fireEvent.pointerDown(launcher());
    rerender(page());
    fireEvent.click(launcher());
    const input = await screen.findByRole('textbox', { name: copy.selectionPrompt });

    await waitFor(() => expect((input as HTMLTextAreaElement).readOnly).toBe(false));
    send(input);
    await screen.findByText(pageReply.answer);
    expect(client.ask.mock.calls[0][1].selected_block_ids).toEqual(['todo']);
    fireEvent.click(screen.getByRole('button', { name: translations.button.close }));
    const shortcut = (await screen.findByRole('button', { name: `Eva · ${copy.pageLaunch}` })).getAttribute('aria-keyshortcuts');

    fireEvent.keyDown(window, { key: 'j', ctrlKey: shortcut === 'Control+J', metaKey: shortcut === 'Meta+J' });
    expect(await screen.findByRole('textbox', { name: copy.pagePrompt })).toBeTruthy();
  });

  it.each(['block', 'page'])('returns Eva to the visible page while a row %s chat waits for access', async (kind) => {
    const container = document.body;
    const tree = (suspended: boolean) => (
      <MeetingChatPeekProvider>
        <PageEva {...scope} />
        <PortalContainerContext.Provider value={{ container, suspended }}>
          {kind === 'page' ? (
            <PageEva {...scope} sourceId='row' meetingContext={{ row_id: 'row' }} />
          ) : (
            <AIMeetingChat
              workspaceId='workspace' sourceId='row' meetingBlockId='meeting' title='Meeting'
              contentRef={{ current: null }} showTab={showTab} client={client}
            />
          )}
        </PortalContainerContext.Provider>
      </MeetingChatPeekProvider>
    );
    const view = render(tree(false));

    fireEvent.click(kind === 'page' ? launcher() : screen.getByRole('button', { name: copy.ask }));
    const input = await screen.findByRole('textbox');

    await waitFor(() => expect((input as HTMLTextAreaElement).readOnly).toBe(false));
    fireEvent.change(input, { target: { value: 'Unsent row draft' } });
    view.rerender(tree(true));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(launcher()).toBeTruthy();
    view.rerender(tree(false));
    expect(screen.queryByRole('button', { name: `Eva · ${copy.pageLaunch}` })).toBeNull();
    expect(screen.getByDisplayValue('Unsent row draft')).toBeTruthy();
    expect(client.history).toHaveBeenCalledTimes(1);
    expect(client.ask).not.toHaveBeenCalled();
  });

  it.each(['closed', 'checking'] as const)('preserves a page draft when a %s row takes the foreground', async (initial) => {
    const tree = (state: 'closed' | 'checking' | 'active') => (
      <MeetingChatPeekProvider>
        <PageEva {...scope} />
        {state !== 'closed' && (
          <PortalContainerContext.Provider value={{ container: document.body, suspended: state === 'checking' }}>
            <PageEva {...scope} sourceId='row' meetingContext={{ row_id: 'row' }} />
          </PortalContainerContext.Provider>
        )}
      </MeetingChatPeekProvider>
    );
    const view = render(tree(initial));

    fireEvent.click(launcher());
    const input = await screen.findByRole('textbox');

    await waitFor(() => expect((input as HTMLTextAreaElement).readOnly).toBe(false));
    fireEvent.change(input, { target: { value: 'Unsent page draft' } });
    view.rerender(tree('active'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(launcher()).toBeTruthy();
    view.rerender(tree('closed'));
    expect(screen.getByDisplayValue('Unsent page draft')).toBeTruthy();
    expect(client.history).toHaveBeenCalledTimes(1);
    expect(client.ask).not.toHaveBeenCalled();
  });

  it('places the row launcher on the dialog layer after the center peek', async () => {
    render(
      <MeetingChatPeekProvider>
        <RowPeekHostContext.Provider value={{ retain: () => jest.fn(), suspended: false }}>
          <RowPeekSurface open mode='center' prepare={async () => true} onClose={jest.fn()} closeImmediately={jest.fn()}>
            <PageEva {...scope} sourceId='row' meetingContext={{ row_id: 'row' }} />
          </RowPeekSurface>
        </RowPeekHostContext.Provider>
      </MeetingChatPeekProvider>
    );
    const button = launcher();
    const dialog = screen.getByRole('dialog');

    expect(button.closest('[data-eva-launcher]')?.classList.contains('z-50')).toBe(true);
    expect(dialog.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    await readyInput(copy.pagePrompt);
    expect(client.history.mock.calls[0][1].source_id).toBe('row');
  });

  it('only opens the front row and releases its history when the row closes', async () => {
    const page = (showRow: boolean) => (
      <MeetingChatPeekProvider>
        <PageEva {...scope} />
        {showRow && <PageEva {...scope} sourceId='row' meetingContext={{ row_id: 'row' }} />}
      </MeetingChatPeekProvider>
    );
    const { rerender } = render(page(true));

    fireEvent.click(launcher());
    await readyInput(copy.pagePrompt);
    expect(client.history.mock.calls[0][1]).toEqual({ source_id: 'row', context: 'page' });
    rerender(page(false));
    fireEvent.click(launcher());
    await readyInput(copy.pagePrompt);
    expect(client.history.mock.calls[1][1]).toEqual({ source_id: 'doc', context: 'page' });
  });

  it.each([
    ['meetings', copy.onlyMeetings, copy.meetingsScopeHint, copy.meetingsPrompt],
    [
      'page',
      'This page and links',
      'Eva can read this page, including meeting notes and transcripts, plus directly linked documents and databases you can access.',
      copy.pagePrompt,
    ],
    ['selection', copy.onlySelection, copy.selectionScopeHint, copy.selectionPrompt],
    [
      'database',
      'This view and links',
      'Eva can read visible rows and fields in this view, plus records and notes linked directly from those rows if you have access.',
      copy.pagePrompt,
    ],
    ['meeting', copy.onlyThisMeeting, copy.meetingScopeHint, copy.prompt],
  ])('explains the %s scope on hover, keyboard focus and touch hold', async (kind, caption, hint, prompt) => {
    if (kind === 'meeting') {
      mount();
      open();
    } else {
      const home = kind === 'meetings';

      render(<MeetingChatPeekProvider>
        <PageEva
          {...scope}
          sourceId={home ? 'workspace' : scope.sourceId}
          openMeetingSource={home ? jest.fn() : undefined}
          selectedBlockIds={kind === 'selection' ? ['todo'] : undefined}
          database={kind === 'database'}
          readOnly
        />
      </MeetingChatPeekProvider>);
      fireEvent.click(home ? screen.getByRole('button', { name: `Eva · ${copy.meetingsLaunch}` }) : launcher());
    }

    const input = await readyInput(prompt);
    const label = screen.getByText(caption);

    expect(label.tabIndex).toBe(0);
    jest.useFakeTimers();
    try {
      fireEvent.pointerMove(label);
      act(() => { jest.advanceTimersByTime(499); });
      expect(screen.queryByRole('tooltip')).toBeNull();
      act(() => { jest.advanceTimersByTime(1); });
      expect(screen.getByRole('tooltip').textContent).toBe(hint);
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(screen.queryByRole('tooltip')).toBeNull();
      expect(input.isConnected).toBe(true);

      act(() => label.focus());
      act(() => { jest.advanceTimersByTime(500); });
      expect(label.getAttribute('aria-describedby')).toBe(screen.getByRole('tooltip').id);
      act(() => input.focus());
      expect(screen.queryByRole('tooltip')).toBeNull();

      fireEvent.touchStart(label);
      act(() => { jest.advanceTimersByTime(500); });
      expect(screen.getByRole('tooltip').textContent).toBe(hint);
      fireEvent.touchEnd(label);
      expect(screen.queryByRole('tooltip')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks from Meetings home only and opens the right row for repeated block IDs', async () => {
    const openMeetingSource = jest.fn().mockResolvedValue(true);
    const source = { ...reply.sources[0], block_id: 'row2', source_id: 'row1', view_id: 'tab', title: 'Kickoff', meeting_block_id: 'meeting' };
    const metadata = {
      block_id: source.block_id, revision: 'v2', source_id: 'row2', view_id: 'tab', title: 'Review', meeting_section: 'database',
    } as const;
    const questions = { context: 'meetings', source_id: 'workspace' };

    jest.spyOn(meetingChatClient, 'checkSource').mockImplementation(client.checkSource);
    client.ask.mockResolvedValue({ ...reply, sources: [source, metadata], complete: false });
    render(<MeetingChatPeekProvider>
      <PageEva {...scope} sourceId='workspace' openMeetingSource={openMeetingSource} readOnly />
    </MeetingChatPeekProvider>);
    const button = screen.getByRole('button', { name: `Eva · ${copy.meetingsLaunch}` });

    expect(client.history).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'j', ctrlKey: true, metaKey: true });
    const input = await screen.findByRole('textbox', { name: copy.meetingsPrompt });

    await waitFor(() => expect((input as HTMLTextAreaElement).readOnly).toBe(false));
    expect(button.isConnected).toBe(false);
    expect(screen.getByText(copy.onlyMeetings)).toBeTruthy();
    expect(screen.queryByText(copy.decisions)).toBeNull();
    expect(screen.queryByText(copy.summarizePage)).toBeNull();
    expect(client.history).toHaveBeenCalledWith('workspace', questions, expect.any(AbortSignal));
    send(input, 'What changed?');
    fireEvent.click(await screen.findByRole('button', { name: /Review · Database/ }));
    await waitFor(() => expect(openMeetingSource).toHaveBeenCalledWith(metadata, expect.any(AbortSignal)));
    expect(client.ask.mock.calls[0][1]).toEqual({
      ...questions, question: 'What changed?', request_id: expect.any(String), history_version: 'v1',
    });
    expect(client.checkSource.mock.calls[0][1]).toEqual({ ...client.ask.mock.calls[0][1], history_version: 'v2' });
    expect(client.checkSource.mock.calls[0][2]).toEqual(metadata);
    expect(screen.getByRole('button', { name: /Kickoff · Transcript · Annie/ })).toBeTruthy();
    expect(screen.getByText(copy.meetingsPartial)).toBeTruthy();
  });

  it('shows the server’s subject prompt and clears only the private Meetings thread', async () => {
    const answer = 'Ask about a named meeting, project or topic in saved meetings.';

    client.ask.mockResolvedValue({ ...reply, answer, sources: [] });
    render(<MeetingChatPeekProvider>
      <PageEva {...scope} sourceId='workspace' openMeetingSource={jest.fn()} readOnly />
    </MeetingChatPeekProvider>);
    fireEvent.click(screen.getByRole('button', { name: `Eva · ${copy.meetingsLaunch}` }));
    const input = await screen.findByRole('textbox', { name: copy.meetingsPrompt });

    await waitFor(() => expect((input as HTMLTextAreaElement).readOnly).toBe(false));
    send(input, 'What did we decide?');
    await screen.findByText(answer);
    expect(client.checkSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText(copy.meetingsClearDescription)).toBeTruthy();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByText(answer)).toBeNull());
    expect(client.clear).toHaveBeenCalledWith(
      'workspace', { source_id: 'workspace', context: 'meetings' }, 'v2', expect.any(AbortSignal)
    );
  });

  it.each([false, true])('drops pruned Meetings citations on a seventh turn (hidden exchanges: %p)', async (hidden) => {
    const visible = Array.from({ length: hidden ? 5 : 6 }, (_, index) => ({
      question: 'Meeting question ' + index, request_id: 'id' + index,
      reply: {
        ...pageReply, answer: 'Result ' + index,
        sources: [{ ...pageReply.sources[0], source_id: 'row' + index, view_id: 'tab', title: 'Review ' + index }],
      },
    }));
    const question = 'What did Orion decide?';
    const openMeetingSource = jest.fn().mockResolvedValue(true);

    jest.spyOn(meetingChatClient, 'checkSource').mockImplementation(client.checkSource);
    client.history.mockResolvedValueOnce({ version: 'v6', turns: visible, has_hidden_turns: hidden });
    client.ask.mockImplementation(async (_, query) => {
      const answer = { ...pageReply, answer: 'Orion result', sources: [], history_version: 'v7' };

      client.history.mockResolvedValueOnce({
        version: 'v7', turns: [...visible.slice(1), { question, request_id: query.request_id, reply: answer }],
        has_hidden_turns: hidden,
      });
      return answer;
    });
    render(<MeetingChatPeekProvider>
      <PageEva {...scope} sourceId='workspace' openMeetingSource={openMeetingSource} readOnly />
    </MeetingChatPeekProvider>);
    fireEvent.click(screen.getByRole('button', { name: `Eva · ${copy.meetingsLaunch}` }));
    await screen.findByText('Result 0');
    send(screen.getByRole('textbox', { name: copy.meetingsPrompt }), question);
    await screen.findByText('Orion result');
    expect(client.history).toHaveBeenCalledTimes(hidden ? 2 : 1);
    expect(screen.queryByText('Result 0')).toBeNull();
    expect(screen.queryByRole('button', { name: /Review 0/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Review 1/ }));
    await waitFor(() => expect(openMeetingSource).toHaveBeenCalled());
    expect(client.checkSource.mock.calls[0][1]).toMatchObject({ history_version: 'v7', request_id: 'id1' });
  });

  it('withholds stale saved meeting citations and stops navigation when authorization changes', async () => {
    const openMeetingSource = jest.fn();
    const source = { ...pageReply.sources[0], source_id: 'row1', view_id: 'tab', title: 'Kickoff' };

    jest.spyOn(meetingChatClient, 'checkSource').mockImplementation(client.checkSource);
    client.checkSource.mockResolvedValue(false);
    client.history.mockResolvedValue({ version: 'v2', turns: [{ ...savedTurn, reply: { ...pageReply, sources: [source] } }] });
    render(<MeetingChatPeekProvider>
      <PageEva {...scope} sourceId='workspace' openMeetingSource={openMeetingSource} readOnly />
    </MeetingChatPeekProvider>);
    fireEvent.click(screen.getByRole('button', { name: `Eva · ${copy.meetingsLaunch}` }));
    fireEvent.click(await screen.findByRole('button', { name: /Kickoff/ }));
    expect((await screen.findByRole('alert')).textContent).toBe(copy.unavailable);
    expect(screen.queryByText(pageReply.answer)).toBeNull();
    expect(openMeetingSource).not.toHaveBeenCalled();
  });

  it('discards stale database suggestions and offers questions from the current view as drafts only', async () => {
    let resolveFirst!: (suggestions: string[]) => void;
    const suggestion = 'What changed in the newest row?';
    const page = (id: string) => <MeetingChatPeekProvider><PageEva {...scope} database sourceId={id} /></MeetingChatPeekProvider>;

    jest.mocked(chatApi.getMeetingChatSuggestions)
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce([suggestion]);
    const { rerender } = render(page('tab-one'));

    fireEvent.click(launcher());
    await readyInput(copy.pagePrompt);
    const [source, locale, signal] = jest.mocked(chatApi.getMeetingChatSuggestions).mock.calls[0];

    expect(source).toMatchObject({ context: 'database', sourceId: 'tab-one', workspaceId: 'workspace' });
    expect(locale).toBe('en');
    rerender(page('tab-two'));
    expect(signal.aborted).toBe(true);
    fireEvent.click(launcher());
    const input = await readyInput(copy.pagePrompt);

    await act(async () => { resolveFirst(['Stale question']); });
    expect(screen.queryByText('Stale question')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: suggestion }));
    expect(input.value).toBe(suggestion);
    expect(chatApi.getMeetingChatSuggestions).toHaveBeenCalledTimes(2);
    expect(client.ask).not.toHaveBeenCalled();
    expect(client.history).not.toHaveBeenCalled();
  });

  it('keeps database questions ephemeral and never restores the previous tab’s answer', async () => {
    jest.mocked(chatApi.getMeetingChatSuggestions).mockRejectedValueOnce(new Error('Suggestions not supported'));
    const page = (id: string) => <MeetingChatPeekProvider><PageEva {...scope} database sourceId={id} /></MeetingChatPeekProvider>;
    const { rerender } = render(page('tab-one'));

    fireEvent.click(launcher());
    const input = await screen.findByRole('textbox', { name: copy.pagePrompt });

    send(input);
    await screen.findByText(pageReply.answer);
    expect(client.ask.mock.calls[0][1]).toMatchObject({ source_id: 'tab-one', context: 'database' });
    expect(screen.getByText(copy.temporary)).toBeTruthy();
    expect(client.history).not.toHaveBeenCalled();
    rerender(page('tab-two'));
    fireEvent.click(launcher());
    expect(screen.queryByText(pageReply.answer)).toBeNull();
    expect(client.history).not.toHaveBeenCalled();
  });
});
