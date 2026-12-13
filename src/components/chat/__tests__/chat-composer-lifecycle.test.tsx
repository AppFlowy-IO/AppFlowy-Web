import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

import { captureTokenSession, saveGoTrueAuth } from '@/application/session/token';
import Main from '@/components/chat/chat/main';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import { TooltipProvider } from '@/components/ui/tooltip';

const mockSubmit = jest.fn();
const mockUpdateSettings = jest.fn<Promise<void>, [{ web_search_enabled: boolean }]>();
let mockWebSearch = false;
let mockScope: { status: string; settings: Record<string, unknown> } = { status: 'ready', settings: {} };
const mockTranslate = (key: string) => key;
const request = {} as ChatRequest;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('@/application/sync-outbox', () => ({ purgeAllOutbox: jest.fn() }));
jest.mock('@/components/chat/types', () => jest.requireActual('@/components/chat/types/request'));
jest.mock('@/components/chat/components/chat-messages', () => ({
  ChatMessages: ({ onEditQuestion }: { onEditQuestion: (question: string) => void }) => (
    <button onClick={() => onEditQuestion('Which task is overdue?')}>Edit suggested question</button>
  ),
}));
jest.mock('@/components/chat/components/chat-input/model-selector', () => ({ ModelSelector: () => null }));
jest.mock('@/components/chat/components/chat-input/prompt-modal', () => ({ PromptModal: () => null }));
jest.mock('@/components/chat/components/chat-input/related-views', () => ({ RelatedViews: () => null }));
jest.mock('@/components/chat/components/ui/format-group', () => ({ FormatGroup: () => null }));
jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  MessagesHandlerProvider: ({ children }: { children: ReactNode }) => children,
  useMessagesHandlerContext: () => ({
    submitQuestion: mockSubmit,
    chatSettings: { web_search_enabled: mockWebSearch, ...mockScope.settings },
    updateChatSettings: mockUpdateSettings,
    ragScopeState: { status: mockScope.status },
    carriedPages: [],
    stopCarryingPage: jest.fn(),
  }),
}));

function auth(userId: string, accessToken: string) {
  return JSON.stringify({
    access_token: accessToken, refresh_token: 'refresh', expires_at: 2000000000, user: { id: userId },
  });
}

function renderComposer() {
  render(<TooltipProvider><Main workspaceId='workspace' chatId='chat' requestInstance={request} /></TooltipProvider>);
  return screen.getByRole<HTMLTextAreaElement>('textbox');
}

beforeEach(() => {
  mockSubmit.mockReset();
  mockUpdateSettings.mockReset();
  mockWebSearch = false;
  mockScope = { status: 'ready', settings: {} };
  saveGoTrueAuth(auth('ada', 'first-token'));
});

/** Sends what is in the box. The returned steps decide what becomes of that question. */
function send() {
  let showInChat!: () => void;
  let resolve!: (saved: boolean) => void;
  let reject!: (error: Error) => void;

  mockSubmit.mockImplementationOnce((_question: string, _starter: undefined, onShown: () => void) => {
    showInChat = onShown;
    return new Promise<boolean>((accept, refuse) => {
      resolve = accept;
      reject = refuse;
    });
  });
  fireEvent.click(screen.getByTestId('chat-input-send'));
  return {
    show: () => act(() => showInChat()),
    finish: (saved: boolean) => act(async () => resolve(saved)),
    fail: () => act(async () => reject(new Error('network unavailable'))),
  };
}

function type(composer: HTMLTextAreaElement, text: string) {
  fireEvent.change(composer, { target: { value: composer.value + text } });
}

it('moves a question to the chat, so what is typed next starts a new one', async () => {
  const composer = renderComposer();

  type(composer, 'When does it open?');
  const question = send();

  expect(composer.value).toBe('When does it open?');
  question.show();
  expect(composer.value).toBe('');
  type(composer, 'And when does it close?');
  await question.finish(true);
  expect(composer.value).toBe('And when does it close?');
});

it('keeps what was typed after a question while its sources were being checked', async () => {
  const composer = renderComposer();

  type(composer, 'When does it open?');
  const question = send();

  type(composer, 'And when does it close?');
  question.show();
  expect(composer.value).toBe('And when does it close?');
  await question.finish(true);
  expect(composer.value).toBe('And when does it close?');
});

describe('a question that is not sent', () => {
  let errorLog: jest.SpyInstance;

  beforeEach(() => { errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => errorLog.mockRestore());

  it('stays in the box when the chat never showed it', async () => {
    const composer = renderComposer();

    type(composer, 'When does it open?');
    await send().fail();
    expect(composer.value).toBe('When does it open?');
  });

  it('stays in the box once when the reader edited it before it was refused', async () => {
    const composer = renderComposer();

    type(composer, 'When does it open?');
    const question = send();

    fireEvent.change(composer, { target: { value: 'When does the harbor open?' } });
    await question.fail();
    expect(composer.value).toBe('When does the harbor open?');
  });

  it.each([
    ['the server refuses it', (question: ReturnType<typeof send>) => question.fail()],
    ['another tab changes the sign-in', (question: ReturnType<typeof send>) => question.finish(false)],
  ])('returns to the box, above anything typed since, when %s', async (_reason, end) => {
    const composer = renderComposer();

    type(composer, 'When does it open?');
    const first = send();

    first.show();
    await end(first);
    expect(composer.value).toBe('When does it open?');

    const second = send();

    second.show();
    type(composer, 'And when does it close?');
    await end(second);
    expect(composer.value).toBe('When does it open?\nAnd when does it close?');
  });
});

it('sends on Enter, but not on the Enter that accepts text from an input method', () => {
  const composer = renderComposer();

  mockSubmit.mockReturnValue(new Promise(() => undefined));
  type(composer, '港口几点开门');
  fireEvent.keyDown(composer, { key: 'Enter', isComposing: true });
  // Safari ends the composition before this key arrives.
  fireEvent.keyDown(composer, { key: 'Enter', keyCode: 229 });
  fireEvent.keyDown(composer, { key: 'Enter', shiftKey: true });
  expect(mockSubmit).not.toHaveBeenCalled();
  fireEvent.keyDown(composer, { key: 'Enter' });
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(mockSubmit.mock.calls[0][0]).toBe('港口几点开门');
});

it('keeps the mounted composer on remote token rotation and clears it on an account change', () => {
  const composer = renderComposer();

  fireEvent.change(composer, { target: { value: 'unsent question' } });
  const oldSession = captureTokenSession();

  act(() => {
    window.localStorage.setItem('token', auth('ada', 'rotated-token'));
    window.dispatchEvent(new StorageEvent('storage', { key: 'token' }));
  });

  expect(captureTokenSession().generation).toBeGreaterThan(oldSession.generation);
  expect(screen.getByRole('textbox')).toBe(composer);
  expect(composer.value).toBe('unsent question');
  act(() => { saveGoTrueAuth(auth('bob', 'other-token')); });
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('');
});

it('returns a suggested question to the composer for editing and preserves a newer draft', () => {
  const composer = renderComposer();
  const edit = screen.getByRole('button', { name: 'Edit suggested question' });

  fireEvent.click(edit);
  expect(composer.value).toBe('Which task is overdue?');
  expect(document.activeElement).toBe(composer);

  fireEvent.change(composer, { target: { value: 'My newer draft' } });
  fireEvent.click(edit);
  expect(composer.value).toBe('My newer draft');
  expect(mockSubmit).not.toHaveBeenCalled();
});

it('shows that a web search change is saving and sends it once', async () => {
  let saved!: () => void;

  mockUpdateSettings.mockImplementation(() => new Promise<void>((resolve) => { saved = resolve; }));
  renderComposer();
  const toggle = screen.getByTestId<HTMLButtonElement>('chat-input-web-search-toggle');

  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-busy')).toBe('true');
  expect(toggle.disabled).toBe(true);
  fireEvent.click(toggle);
  expect(mockUpdateSettings.mock.calls).toEqual([[{ web_search_enabled: true }]]);

  mockWebSearch = true;
  await act(async () => saved());
  expect(toggle.hasAttribute('aria-busy')).toBe(false);
  expect(toggle.disabled).toBe(false);
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(toggle);
  expect(mockUpdateSettings).toHaveBeenLastCalledWith({ web_search_enabled: false });
});

// The parent's page tree is only needed to send a question that is limited to chosen pages.
it.each([
  ['loading', { source_mode: 'workspace', full_workspace: true }, true],
  ['error', { source_mode: 'inherited_parent', full_workspace: false }, true],
  // A server without source modes sends full_workspace alone.
  ['loading', { full_workspace: true }, true],
  ['error', { full_workspace: true }, true],
  ['error', { full_workspace: false }, false],
  ['error', { source_mode: 'selected', full_workspace: true }, false],
  ['error', { source_mode: 'none', full_workspace: false }, false],
])('with the page tree %s, a chat saved as %j can send: %s', (status, settings, canSend) => {
  mockScope = { status, settings };
  const composer = renderComposer();

  type(composer, 'what is llm');
  expect(screen.getByTestId<HTMLButtonElement>('chat-input-send').disabled).toBe(!canSend);
});
