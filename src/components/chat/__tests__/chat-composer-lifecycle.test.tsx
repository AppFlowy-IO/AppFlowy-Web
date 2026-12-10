import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

import { captureTokenSession, saveGoTrueAuth } from '@/application/session/token';
import Main from '@/components/chat/chat/main';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import { TooltipProvider } from '@/components/ui/tooltip';

const mockSubmit = jest.fn();
const mockUpdateSettings = jest.fn<Promise<void>, [{ web_search_enabled: boolean }]>();
let mockWebSearch = false;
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
    chatSettings: { web_search_enabled: mockWebSearch },
    updateChatSettings: mockUpdateSettings,
    ragScopeState: { status: 'ready' },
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
  saveGoTrueAuth(auth('ada', 'first-token'));
});

it('retains a rejected draft, preserves text edited while posting, and clears confirmed text', async () => {
  const composer = renderComposer();
  const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);

  try {
    fireEvent.change(composer, { target: { value: 'first question' } });
    mockSubmit.mockRejectedValueOnce(new Error('network unavailable'));
    await act(async () => { fireEvent.click(screen.getByTestId('chat-input-send')); });
    expect(composer.value).toBe('first question');

    let accept!: (ok: boolean) => void;

    mockSubmit.mockImplementationOnce(() => new Promise<boolean>((resolve) => { accept = resolve; }));
    fireEvent.click(screen.getByTestId('chat-input-send'));
    fireEvent.change(composer, { target: { value: 'next question' } });
    await act(async () => { accept(true); });
    expect(composer.value).toBe('next question');

    mockSubmit.mockResolvedValueOnce(true);
    await act(async () => { fireEvent.click(screen.getByTestId('chat-input-send')); });
    expect(composer.value).toBe('');
  } finally {
    errorLog.mockRestore();
  }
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
