import { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { TextDecoder, TextEncoder } from 'node:util';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';

import { saveGoTrueAuth } from '@/application/session/token';
import { ChatContext } from '@/components/chat/chat/context';
import { ChatRequest } from '@/components/chat/request/chat-request';

import { PrivateQuestion } from '../private-question';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key.split('.').pop() }),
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

function chat(user: string, chatId = 'shared-chat') {
  return (
    <ChatContext.Provider
      value={{
        workspaceId: 'workspace',
        chatId,
        requestInstance: request,
        currentUser: { name: user, email: '', uuid: user, avatar: '' },
        onOpenView: navigate,
      }}
    >
      <PrivateQuestion
        chatSettings={{
          name: 'Chat',
          full_workspace: false,
          rag_ids: ['selected-page'],
          metadata: {},
          web_search_enabled: false,
        }}
      />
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
  const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;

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
