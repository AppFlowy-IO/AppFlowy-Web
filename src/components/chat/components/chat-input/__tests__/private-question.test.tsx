import { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { TextDecoder, TextEncoder } from 'node:util';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';

import { refreshToken } from '@/application/services/js-services/http/gotrue';
import { captureTokenSession, saveGoTrueAuth } from '@/application/session/token';
import { ChatContext } from '@/components/chat/chat/context';
import { ChatRequest } from '@/components/chat/request/chat-request';
import { ChatSettings, ChatSourceMode } from '@/components/chat/types/request';

import { PrivateQuestion } from '../private-question';

jest.mock('@/application/services/js-services/http/gotrue', () => ({ refreshToken: jest.fn() }));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key.split('.').pop() }),
}));
const mockResolveSavedChatSettings = jest.fn<Promise<ChatSettings>, []>();
let mockChatSettings: ChatSettings;

jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  useMessagesHandlerContext: () => ({
    resolveSavedChatSettings: mockResolveSavedChatSettings,
    selectedModelName: 'chosen-model',
  }),
}));
jest.mock('@/application/sync-outbox', () => ({ purgeAllOutbox: jest.fn() }));

const originalFetch = global.fetch;
const originalDecoder = global.TextDecoder;
const fetchMock = jest.fn();
const navigate = jest.fn();
const request = new ChatRequest('workspace', 'shared-chat', axios.create({ baseURL: 'https://cloud.example' }));

function signIn(user: string) {
  act(() => {
    saveGoTrueAuth(
      JSON.stringify({
        access_token: `token-${user}`,
        refresh_token: `refresh-${user}`,
        expires_at: 2000000000,
        user: { id: user },
      })
    );
  });
}

function chat(
  user: string,
  chatId = 'shared-chat',
  options: { openingViewId?: string; sources?: string[]; mode?: ChatSourceMode | null } = {}
) {
  mockChatSettings = {
    name: 'Chat',
    full_workspace: options.mode === 'workspace',
    source_mode: options.mode === null ? undefined : options.mode ?? 'selected',
    rag_ids: options.sources ?? ['selected-page'],
    metadata: {},
    web_search_enabled: false,
  };

  return (
    <ChatContext.Provider
      value={{
        workspaceId: 'workspace',
        chatId,
        requestInstance: request,
        currentUser: { name: user, email: '', uuid: user, avatar: '' },
        onOpenView: navigate,
        openingViewId: options.openingViewId,
      }}
    >
      <PrivateQuestion chatSettings={mockChatSettings} />
    </ChatContext.Provider>
  );
}

function payload(text: string, metadata: object[] = []) {
  const data = new TextEncoder().encode(
    [JSON.stringify({ '1': text }), JSON.stringify({ '0': metadata }), ''].join('\n')
  );

  return {
    ok: true,
    headers: { get: () => 'application/x-ndjson' },
    body: new NodeReadableStream({
      start(controller) {
        controller.enqueue(data);
        controller.close();
      },
    }),
  };
}

function ask(question: string) {
  fireEvent.click(screen.getByRole('button', { name: 'title' }));
  fireEvent.change(screen.getByLabelText('question'), { target: { value: question } });
  fireEvent.click(screen.getByRole('button', { name: 'ask' }));
}

beforeEach(() => {
  mockResolveSavedChatSettings.mockReset().mockImplementation(async () => mockChatSettings);
  fetchMock.mockReset();
  navigate.mockReset();
  global.fetch = fetchMock;
  global.TextDecoder = TextDecoder as typeof global.TextDecoder;
});
afterEach(() => {
  global.fetch = originalFetch;
  global.TextDecoder = originalDecoder;
  jest.restoreAllMocks();
});

it('hides private operations when the server returns legacy settings without a source mode', () => {
  signIn('reader');
  render(chat('reader', 'shared-chat', { mode: null }));
  expect(screen.queryByRole('button', { name: 'title' })).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([false, true])('rechecks the reader after refreshing an expired private token (account switch %s)', async (switched) => {
  const user = 'reader';

  signIn(user);
  const session = captureTokenSession();
  const token = { access_token: 'expired', refresh_token: 'refresh-reader', expires_at: 1, user: { id: user } };

  saveGoTrueAuth(JSON.stringify(token), session);
  jest.mocked(refreshToken).mockImplementationOnce(async () => {
    if (switched) signIn('another-reader');
    const refreshed = { ...token, access_token: 'fresh', expires_at: 2000000000 };

    saveGoTrueAuth(JSON.stringify(refreshed), session);
    return refreshed;
  });
  fetchMock.mockResolvedValue(payload('Fresh reply'));
  const answer = request.fetchPrivateEvidence('Any updates?', [], session, new AbortController().signal);

  if (switched) {
    await expect(answer).rejects.toThrow('session changed');
    expect(fetchMock).not.toHaveBeenCalled();
  } else {
    await expect(answer).resolves.toMatchObject({ text: 'Fresh reply' });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer fresh');
  }
});

it('sends only the chat and page identifiers with a starter question and reads the cited answer', async () => {
  signIn('ada');
  fetchMock.mockResolvedValue(payload('The pilot launches on Friday [M1].', [{
    source: 'appflowy', source_kind: 'document', view_id: 'child-note', block_id: 'milestone', citation_id: 'M1',
  }]));
  const scope = { page_context_id: 'parent-note', context_chat_id: 'shared-chat' };

  const answer = await request.fetchPrivateEvidence('When is the pilot?', { ...scope, verifyStarter: true }, captureTokenSession(), new AbortController().signal);

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, options] = fetchMock.mock.calls[0];

  expect(url).toBe('https://cloud.example/api/chat/workspace/shared-chat/answer/stream');
  expect(options.headers.Authorization).toBe('Bearer token-ada');
  expect(JSON.parse(options.body)).toEqual({
    private_evidence: { query: 'When is the pilot?', ...scope },
    verify_starter_question: true,
  });
  expect(answer.sources[0]).toMatchObject({ citation_id: 'M1', view_id: 'child-note', block_id: 'milestone' });
});

it('posts one private request, renders literal text and opens the exact cited row without writing to the shared chat', async () => {
  signIn('reader-one');
  const sharedActions = [
    jest.spyOn(request, 'submitQuestion'),
    jest.spyOn(request, 'saveAnswer'),
    jest.spyOn(request, 'updateViewName'),
    jest.spyOn(request, 'getSuggestions'),
    jest.spyOn(request, 'updateChatSettings'),
  ];

  fetchMock.mockResolvedValue(
    payload('<b>Still open</b> [R1]', [
      {
        source: 'appflowy',
        source_kind: 'database_row',
        view_id: 'team-tasks',
        database_row_id: 'task-17',
        citation_id: 'R1',
      },
    ])
  );
  const first = render(chat('reader-one'));

  ask('Is my task open?');
  expect(await screen.findByText('<b>Still open</b> [R1]')).toBeTruthy();
  expect(screen.queryByText('Still open')).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];

  expect(url).toBe('https://cloud.example/api/chat/workspace/shared-chat/answer/stream');
  expect(init.headers.Authorization).toBe('Bearer token-reader-one');
  expect(init.headers['ai-model']).toBe('chosen-model');
  expect(JSON.parse(init.body)).toEqual({
    private_evidence: { query: 'Is my task open?', source_ids: ['selected-page'] },
  });
  fireEvent.click(screen.getByRole('button', { name: '[R1] database row' }));
  expect(navigate).toHaveBeenCalledWith('team-tasks', 'task-17');
  expect(screen.queryByText('<b>Still open</b> [R1]')).toBeNull();
  first.unmount();
  signIn('reader-two');
  render(chat('reader-two'));
  fireEvent.click(screen.getByRole('button', { name: 'title' }));
  expect(screen.getByLabelText('question').value).toBe('');
  expect(screen.queryByText('<b>Still open</b> [R1]')).toBeNull();
  expect(sharedActions.every((spy) => spy.mock.calls.length === 0)).toBe(true);
});

it('cancels an in-flight turn on an account switch and ignores its late response on the same chat', async () => {
  let resolve!: (data: ReturnType<typeof payload>) => void;

  fetchMock.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  signIn('reader-one');
  const mounted = render(chat('reader-one'));

  ask('My confidential question');
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;

  expect(screen.getByLabelText('question').hasAttribute('readonly')).toBe(true);

  signIn('reader-two');
  mounted.rerender(chat('reader-two'));
  expect(signal.aborted).toBe(true);
  await act(async () => resolve(payload('Confidential answer')));
  fireEvent.click(screen.getByRole('button', { name: 'title' }));
  expect(screen.getByLabelText('question').value).toBe('');
  expect(screen.queryByText('Confidential answer')).toBeNull();

  fetchMock.mockResolvedValue(payload('Reader two answer'));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'workspace' } });
  fireEvent.change(screen.getByLabelText('question'), { target: { value: 'Different question' } });
  fireEvent.click(screen.getByRole('button', { name: 'ask' }));
  await screen.findByText('Reader two answer');
  expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer token-reader-two');
  expect(JSON.parse(fetchMock.mock.calls[1][1].body).private_evidence.source_ids).toEqual([]);
  mounted.rerender(chat('reader-two', 'other-chat'));
  await waitFor(() => expect(screen.queryByText('Reader two answer')).toBeNull());
});

it('does not display partial content or retry via saved chat when the stream returns an error', async () => {
  signIn('reader-one');
  const partial = new TextEncoder().encode('{"1":"Unverified claim"}\n{"code":101,"message":"Denied"}\n');

  fetchMock.mockResolvedValue({
    ok: true,
    headers: { get: () => 'application/x-ndjson' },
    body: new NodeReadableStream({
      start(controller) {
        controller.enqueue(partial);
        controller.close();
      },
    }),
  });
  render(chat('reader-one'));
  ask('Which rows are still open?');
  await screen.findByRole('alert');
  expect(screen.queryByText('Unverified claim')).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('withholds text when the final block citation metadata is missing', async () => {
  signIn('reader-one');
  fetchMock.mockResolvedValue(payload('Meeting decision [M1]'));
  render(chat('reader-one'));
  ask('What did we agree?');
  await screen.findByRole('alert');
  expect(screen.queryByText('Meeting decision [M1]')).toBeNull();
});

it('resolves the current parent on each inherited private question and never sends its legacy snapshot', async () => {
  signIn('reader');
  const parent = jest.spyOn(request, 'fetchCurrentChatParentId').mockResolvedValueOnce('old-parent')
    .mockResolvedValueOnce('new-parent');

  fetchMock.mockResolvedValueOnce(payload('First answer')).mockResolvedValueOnce(payload('Second answer'));
  render(chat('reader', 'shared-chat', { mode: 'inherited_parent', sources: ['old-child'] }));
  ask('What is due?');
  await screen.findByText('First answer');
  fireEvent.change(screen.getByLabelText('question'), { target: { value: 'What is due now?' } });
  fireEvent.click(screen.getByRole('button', { name: 'ask' }));
  await screen.findByText('Second answer');

  expect(parent).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
    { private_evidence: { query: 'What is due?', page_context_id: 'old-parent', context_chat_id: 'shared-chat' } },
    { private_evidence: { query: 'What is due now?', page_context_id: 'new-parent', context_chat_id: 'shared-chat' } },
  ]);
});

it.each(['selected', 'none'] as const)('waits for a pending edit and uses its acknowledged %s sources', async (mode) => {
  signIn('reader');
  let acknowledge!: (value: ChatSettings) => void;

  mockResolveSavedChatSettings.mockReturnValueOnce(new Promise((resolve) => { acknowledge = resolve; }));
  render(chat('reader', 'shared-chat', { mode: 'workspace' }));
  fetchMock.mockResolvedValue(payload('Current answer'));
  ask('What is permitted?');
  expect(fetchMock).not.toHaveBeenCalled();
  await act(async () => acknowledge({ ...mockChatSettings, source_mode: mode, rag_ids: ['permitted'] }));
  if (mode === 'none') {
    await screen.findByRole('alert');
    expect(fetchMock).not.toHaveBeenCalled();
  } else {
    await screen.findByText('Current answer');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).private_evidence.source_ids).toEqual(['permitted']);
  }
});

it('withholds the private request if the inherited parent cannot be loaded', async () => {
  signIn('reader');
  jest.spyOn(request, 'fetchCurrentChatParentId').mockRejectedValue(new Error('Parent unavailable'));
  render(chat('reader', 'shared-chat', { mode: 'inherited_parent', sources: ['old-child'] }));
  ask('What is due?');
  await screen.findByRole('alert');
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
  { sources: [] },
  { sources: ['shared-chat'] },
  { sources: ['stale-source'], mode: 'none' as const },
  { sources: Array.from({ length: 21 }, (_, i) => `source-${i}`) },
])(
  'keeps an empty or oversized explicit source selection from broadening into a workspace request',
  async (settings) => {
    signIn('reader');
    render(chat('reader', 'shared-chat', settings));
    ask('Which meeting?');
    expect(screen.getByRole('button', { name: 'ask' }).hasAttribute('disabled')).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('sources'), { target: { value: 'workspace' } });
    fetchMock.mockResolvedValue(payload('No current evidence.'));
    fireEvent.click(screen.getByRole('button', { name: 'ask' }));
    await screen.findByText('No current evidence.');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).private_evidence.source_ids).toEqual([]);
  }
);

it('uses the opening page, enforces the UTF-8 question limit and discards the private turn when leaving', async () => {
  signIn('reader');
  render(chat('reader', 'shared-chat', { openingViewId: 'opened-meeting' }));
  ask('港'.repeat(1366));
  expect(screen.getByRole('button', { name: 'ask' }).hasAttribute('disabled')).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('question'), { target: { value: '港'.repeat(1365) } });
  fetchMock.mockResolvedValue(payload('Archived decision.'));
  fireEvent.click(screen.getByRole('button', { name: 'ask' }));
  await screen.findByText('Archived decision.');
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).private_evidence.source_ids).toEqual(['opened-meeting']);
  act(() => {
    window.dispatchEvent(new Event('pagehide'));
  });
  expect(screen.queryByText('Archived decision.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'title' }));
  expect(screen.getByLabelText('question').value).toBe('');
});

it('decodes a split UTF-8 character and accepts only AppFlowy citations with valid locators', async () => {
  signIn('reader');
  const source = {
    source: 'appflowy',
    source_kind: 'meeting_note',
    view_id: 'meeting',
    block_id: 'p7',
    citation_id: 'M1',
  };
  const lines = [
    JSON.stringify({ '1': '港 [M1]' }),
    JSON.stringify({
      '0': [
        source,
        { ...source, source: 'external' },
        { ...source, block_id: 1 },
        { ...source, database_row_id: [] },
        null,
      ],
    }),
  ].join('\n');
  const bytes = new TextEncoder().encode(lines);
  const split = bytes.indexOf(0xe6) + 1;

  fetchMock.mockResolvedValue({
    ok: true,
    headers: { get: () => 'application/x-ndjson' },
    body: new NodeReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, split));
        controller.enqueue(bytes.slice(split));
        controller.close();
      },
    }),
  });
  await expect(
    request.fetchPrivateEvidence('meeting', [], captureTokenSession(), new AbortController().signal)
  ).resolves.toEqual({ text: '港 [M1]', sources: [source] });
});

it('cancels an oversized response before exposing its text', async () => {
  signIn('reader');
  const cancel = jest.fn();
  const body = new NodeReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(256 * 1024 + 1));
    },
    cancel,
  });

  fetchMock.mockResolvedValue({ ok: true, headers: { get: () => 'application/x-ndjson' }, body });
  await expect(
    request.fetchPrivateEvidence('meeting', [], captureTokenSession(), new AbortController().signal)
  ).rejects.toThrow();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(body.locked).toBe(false);
});

it.each([
  { ok: false, headers: { get: () => 'application/x-ndjson' }, body: null },
  { ok: true, headers: { get: () => 'text/html' }, body: {} },
  { ok: true, headers: { get: () => 'application/x-ndjson' }, body: null },
  payload(''),
])('rejects an unusable private response without falling back to saved chat', async (response) => {
  signIn('reader');
  fetchMock.mockResolvedValue(response);
  await expect(
    request.fetchPrivateEvidence('meeting', [], captureTokenSession(), new AbortController().signal)
  ).rejects.toThrow();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('revalidates the account before making the request and again after the response closes', async () => {
  signIn('reader');
  const previous = captureTokenSession();

  signIn('different-reader');
  await expect(request.fetchPrivateEvidence('meeting', [], previous, new AbortController().signal)).rejects.toThrow(
    'session changed'
  );
  expect(fetchMock).not.toHaveBeenCalled();
  const current = captureTokenSession();
  let finish!: () => void;
  const body = new NodeReadableStream({
    start(controller) {
      finish = () => controller.close();
    },
  });

  fetchMock.mockResolvedValue({ ok: true, headers: { get: () => 'application/x-ndjson' }, body });
  const controller = new AbortController();
  const result = request.fetchPrivateEvidence('meeting', [], current, controller.signal);

  await waitFor(() => expect(body.locked).toBe(true));
  controller.abort();
  finish();
  await expect(result).rejects.toThrow('session changed');
  expect(body.locked).toBe(false);
});

it('rejects malformed NDJSON even when the first line contains an answer', async () => {
  signIn('reader');
  const body = new NodeReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"1":"Incomplete answer"}\n{"0":'));
      controller.close();
    },
  });

  fetchMock.mockResolvedValue({ ok: true, headers: { get: () => 'application/x-ndjson' }, body });
  await expect(
    request.fetchPrivateEvidence('meeting', [], captureTokenSession(), new AbortController().signal)
  ).rejects.toThrow();
  expect(body.locked).toBe(false);
});

function privateJson(data: unknown, code = 0) {
  const bytes = new TextEncoder().encode(JSON.stringify({ code, data }));

  return {
    ok: true,
    headers: { get: () => 'application/json' },
    body: new NodeReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
  };
}

it('saves only on opt-in, lists opaque references, and clears a previous answer when an uncited source is revoked', async () => {
  signIn('reader-one');
  render(chat('reader-one'));
  fireEvent.click(screen.getByRole('button', { name: 'title' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'save' }));
  fireEvent.change(screen.getByLabelText('question'), { target: { value: 'my saved question' } });
  fetchMock.mockResolvedValueOnce(payload('my saved answer'));
  fireEvent.click(screen.getByRole('button', { name: 'ask' }));
  await screen.findByText('my saved answer');
  const id = JSON.parse(fetchMock.mock.calls[0][1].body).save_private_turn;

  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  const when = '2026-12-06T02:33:44Z';
  const page = { items: [{ turn_id: id, created_at: when }], next: null };

  fetchMock.mockResolvedValueOnce(privateJson(page));
  fireEvent.click(screen.getByRole('button', { name: 'history' }));
  const reference = await screen.findByRole('button', { name: new Date(when).toLocaleString() });

  expect(fetchMock.mock.calls[1][0]).toBe('https://cloud.example/api/chat/workspace/shared-chat/private-turns');
  expect(screen.queryByText('my saved answer')).toBeNull();
  fetchMock.mockResolvedValueOnce(
    privateJson({ question: 'my saved question', answer: { text: 'verified saved answer', sources: [] } })
  );
  fireEvent.click(reference);
  await screen.findByText('verified saved answer');
  expect(fetchMock.mock.calls[2][0]).toMatch(new RegExp('/private-turns/' + id + '$'));
  expect(fetchMock.mock.calls[2][1].cache).toBe('no-store');
  fetchMock.mockResolvedValueOnce(privateJson(null, -1));
  fireEvent.click(reference);
  await screen.findByRole('alert');
  expect(screen.queryByText('verified saved answer')).toBeNull();
  expect(screen.getByLabelText('question').value).toBe('');
  fetchMock.mockResolvedValueOnce(privateJson(null));
  fireEvent.click(screen.getByRole('button', { name: 'remove' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'remove' })).toBeNull());
  expect(fetchMock.mock.calls[4][1].method).toBe('DELETE');
});

it('never reuses private saved history across accounts and pages by opaque cursor', async () => {
  signIn('reader-one');
  const mounted = render(chat('reader-one'));

  fireEvent.click(screen.getByRole('button', { name: 'title' }));
  const cursor = 'abc';

  fetchMock.mockResolvedValueOnce(
    privateJson({ items: [{ turn_id: cursor, created_at: '2026-11-01Z' }], next: cursor })
  );
  fireEvent.click(screen.getByRole('button', { name: 'history' }));
  await screen.findByRole('button', { name: 'more' });
  fetchMock.mockResolvedValueOnce(privateJson({ items: [{ turn_id: 'def', created_at: '2026-10-01Z' }], next: null }));
  fireEvent.click(screen.getByRole('button', { name: 'more' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'more' })).toBeNull());
  expect(fetchMock.mock.calls[1][0]).toMatch(/\?before=abc$/);
  expect(screen.getAllByRole('button', { name: 'remove' })).toHaveLength(2);
  signIn('reader-two');
  mounted.rerender(chat('reader-two'));
  fireEvent.click(screen.getByRole('button', { name: 'title' }));
  fetchMock.mockResolvedValueOnce(privateJson({ items: [], next: null }));
  fireEvent.click(screen.getByRole('button', { name: 'history' }));
  await screen.findByText('empty');
  expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe('Bearer token-reader-two');
  expect(screen.queryByRole('button', { name: 'remove' })).toBeNull();
});
