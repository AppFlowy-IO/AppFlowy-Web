import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { captureTokenSession, saveGoTrueAuth } from '@/application/session/token';
import { ChatContext } from '@/components/chat/chat/context';
import { EmptyMessages } from '@/components/chat/components/chat-messages/empty-messages';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import type { ChatSourceMode } from '@/components/chat/types/request';

const mockSubmitQuestion = jest.fn().mockResolvedValue(undefined);
const mockSubmitInitialPrompt = jest.fn().mockResolvedValue(undefined);
let mockFailedInitialPrompt: string | null;
let mockRagIds: string[];
let mockSourceMode: ChatSourceMode | undefined;
let mockOutputContent: number;
const getStarterQuestions = jest.fn<Promise<string[]>, [string, AbortSignal]>();
const onOpenView = jest.fn();
let mockScopeStatus: 'loading' | 'ready' | 'error';
let mockParent: string | null;
let mockMetadata: Record<string, unknown>;
let mockLanguage: string;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: mockLanguage } }),
}));
jest.mock('@/application/sync-outbox', () => ({ purgeAllOutbox: jest.fn() }));
jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  useMessagesHandlerContext: () => ({
    chatSettings: { metadata: mockMetadata, rag_ids: mockRagIds, source_mode: mockSourceMode },
    submitQuestion: mockSubmitQuestion,
    submitInitialPrompt: mockSubmitInitialPrompt,
    failedInitialPrompt: mockFailedInitialPrompt,
    ragScopeState: { status: mockScopeStatus, parentView: mockParent && { view_id: mockParent } },
  }),
}));

jest.mock('@/components/chat/provider/response-format-provider', () => ({
  useResponseFormatContext: () => ({
    responseMode: jest.requireActual('@/components/chat/types/request').ChatInputMode.FormatResponse, responseFormat: { output_content: mockOutputContent },
  }),
}));

const request = { getStarterQuestions } as unknown as ChatRequest;

function signIn(uuid: string) {
  act(() => {
    saveGoTrueAuth(JSON.stringify({
      access_token: `token-${uuid}`, refresh_token: `refresh-${uuid}`, expires_at: 2000000000, user: { id: uuid },
    }));
  });
}

function chat(chatId = 'new-chat', uuid = 'ada') {
  const currentUser = { uuid, name: uuid, email: '', avatar: '' };

  return (
    <ChatContext.Provider value={{ workspaceId: 'workspace', chatId, currentUser, requestInstance: request, onOpenView }}>
      <EmptyMessages currentUser={currentUser} />
    </ChatContext.Provider>
  );
}

describe('EmptyMessages', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getStarterQuestions.mockReset().mockResolvedValue([]);
    mockSubmitQuestion.mockReset().mockResolvedValue(undefined);
    mockScopeStatus = 'ready';
    mockParent = 'meeting-page';
    mockMetadata = {};
    mockLanguage = 'en';
    mockRagIds = [];
    mockSourceMode = undefined;
    mockOutputContent = 0;
    mockFailedInitialPrompt = null;
    signIn('ada');
  });

  it('waits for the authoritative RAG scope before submitting an initial prompt and skips starters', async () => {
    mockMetadata = { initial_prompt: 'Ask after validation' };
    mockScopeStatus = 'loading';
    const { rerender } = render(chat());

    expect(mockSubmitInitialPrompt).not.toHaveBeenCalled();
    mockScopeStatus = 'ready';
    rerender(chat());

    await waitFor(() => expect(mockSubmitInitialPrompt).toHaveBeenCalledWith('Ask after validation'));
    mockFailedInitialPrompt = 'Ask after validation';
    rerender(chat());
    fireEvent.click(screen.getByRole('button', { name: 'chat.button.tryAgain' }));
    expect(mockSubmitInitialPrompt).toHaveBeenCalledWith('Ask after validation', true);
    expect(getStarterQuestions).not.toHaveBeenCalled();
  });

  it('submits the displayed choice as a user message with its resolved parent page', async () => {
    mockScopeStatus = 'loading';
    mockParent = null;
    const selected = 'What did the review decide?';

    getStarterQuestions.mockResolvedValue(['Which launch tasks are overdue?', selected]);
    const { rerender } = render(chat());

    expect(getStarterQuestions).not.toHaveBeenCalled();
    mockScopeStatus = 'ready';
    mockParent = 'meeting-page';
    rerender(chat());

    const choice = await screen.findByRole('button', { name: selected });

    expect(getStarterQuestions).toHaveBeenCalledWith('meeting-page', expect.any(AbortSignal));
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(mockSubmitQuestion).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(choice); });

    expect(mockSubmitQuestion).toHaveBeenCalledTimes(1);
    expect(mockSubmitQuestion).toHaveBeenCalledWith(selected, {
      pageContextId: 'meeting-page', session: captureTokenSession(),
    });
    expect(screen.queryByText(selected, { selector: 'p' })).toBeNull();
  });

  it('can send the initial typed prompt from an automatic chat before its starter parent loads', async () => {
    mockSourceMode = 'inherited_parent';
    mockScopeStatus = 'loading';
    mockMetadata = { initial_prompt: 'How many employees do we have?' };
    render(chat());

    await waitFor(() => expect(mockSubmitInitialPrompt).toHaveBeenCalledWith('How many employees do we have?'));
    expect(getStarterQuestions).not.toHaveBeenCalled();
  });

  it('mounts the starter list when questions arrive and keeps it mounted on ordinary rerenders', async () => {
    let finish!: (questions: string[]) => void;

    getStarterQuestions.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const { rerender } = render(chat());

    expect(screen.queryByTestId('chat-starter-questions')).toBeNull();
    await act(async () => finish(['When does the barge leave?']));
    const list = screen.getByTestId('chat-starter-questions');
    const question = screen.getByRole('button', { name: 'When does the barge leave?' });

    rerender(chat());
    expect(screen.getByTestId('chat-starter-questions')).toBe(list);
    expect(screen.getByRole('button', { name: 'When does the barge leave?' })).toBe(question);
    expect(getStarterQuestions).toHaveBeenCalledTimes(1);
  });

  it('keeps the starters on screen while opening the source picker reads the scope again', async () => {
    getStarterQuestions.mockResolvedValue(['When does the barge leave?']);
    const { rerender } = render(chat());
    const question = await screen.findByRole('button', { name: 'When does the barge leave?' });

    for (const status of ['loading', 'ready'] as const) {
      mockScopeStatus = status;
      await act(async () => rerender(chat()));
      expect(screen.getByRole('button', { name: 'When does the barge leave?' })).toBe(question);
    }

    expect(getStarterQuestions).toHaveBeenCalledTimes(1);
  });

  it('submits only the first click while the selected question is being sent', async () => {
    let finish!: () => void;

    mockSubmitQuestion.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    getStarterQuestions.mockResolvedValue(['When will the ferry launch?', 'Which pier?']);
    render(chat());
    const first = await screen.findByRole('button', { name: 'When will the ferry launch?' });
    const second = screen.getByRole('button', { name: 'Which pier?' });

    fireEvent.click(first);
    fireEvent.click(second);
    expect(mockSubmitQuestion).toHaveBeenCalledTimes(1);
    expect(mockSubmitQuestion.mock.calls[0][0]).toBe('When will the ferry launch?');
    await act(async () => finish());
  });

  it('allows the selected question to be sent again after a rejected submission', async () => {
    const selected = 'What did the review decide?';

    getStarterQuestions.mockResolvedValue([selected]);
    mockSubmitQuestion.mockRejectedValueOnce(new Error('Parent unavailable'));
    render(chat());
    const question = await screen.findByRole('button', { name: selected });

    await act(async () => { fireEvent.click(question); });
    await act(async () => { fireEvent.click(question); });
    expect(mockSubmitQuestion).toHaveBeenCalledTimes(2);
    expect(mockSubmitQuestion.mock.calls[0]).toEqual(mockSubmitQuestion.mock.calls[1]);
  });

  it('reloads displayed starters when the saved sources change under the same parent', async () => {
    getStarterQuestions.mockResolvedValueOnce(['About the old selection?']).mockResolvedValueOnce([]);
    mockRagIds = ['old-page'];
    const { rerender } = render(chat());

    await screen.findByText('About the old selection?');
    mockRagIds = [];
    await act(async () => rerender(chat()));
    expect(getStarterQuestions).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('About the old selection?')).toBeNull();
  });

  it.each([1, 2])('prevents posting a starter with image output %i', async (output) => {
    getStarterQuestions.mockResolvedValueOnce(['When is the review?']);
    mockOutputContent = output;
    render(chat());
    const button = await screen.findByRole('button', { name: 'When is the review?' });

    expect(button.hasAttribute('disabled')).toBe(true);
    fireEvent.click(button);
    expect(mockSubmitQuestion).not.toHaveBeenCalled();
  });

  it('clears the page starters on browser history navigation and refreshes them on restore', async () => {
    getStarterQuestions.mockResolvedValueOnce(['First?']).mockResolvedValueOnce(['Next?']);
    render(chat());
    await screen.findByRole('button', { name: 'First?' });
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(screen.queryByText('First?')).toBeNull();
    act(() => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });
    await screen.findByRole('button', { name: 'Next?' });
    expect(mockSubmitQuestion).not.toHaveBeenCalled();
  });

  it('immediately removes old questions on navigation and ignores late results for a previous parent', async () => {
    let resolveOld!: (questions: string[]) => void;

    getStarterQuestions.mockResolvedValueOnce(['Question for chat A?'])
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce(['Question about the restored page?']);
    const { rerender } = render(chat('a'));

    await screen.findByRole('button', { name: 'Question for chat A?' });
    mockParent = 'parent-b';
    rerender(chat('b'));
    expect(screen.queryByRole('button')).toBeNull();
    mockParent = 'restored-page';
    rerender(chat('b'));
    await screen.findByRole('button', { name: 'Question about the restored page?' });
    await act(async () => resolveOld(['Question for parent B?']));

    expect(getStarterQuestions.mock.calls[1][1].aborted).toBe(true);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByText('Question for parent B?')).toBeNull();
  });

  it('refreshes on locale changes and clears visible suggestions during a reader change', async () => {
    getStarterQuestions.mockResolvedValueOnce(['English question?']).mockResolvedValueOnce(['Question en français ?'])
      .mockResolvedValueOnce(['Question for Ben?']);
    const { rerender } = render(chat());

    await screen.findByText('English question?');
    mockLanguage = 'fr';
    rerender(chat());
    expect(screen.queryByText('English question?')).toBeNull();
    await screen.findByText('Question en français ?');
    signIn('ben');
    expect(screen.queryByRole('button')).toBeNull();
    rerender(chat('new-chat', 'ben'));
    await screen.findByRole('button', { name: 'Question for Ben?' });
  });

  it('does not display generic questions for missing context, empty results or a failed lookup', async () => {
    mockParent = null;
    const { rerender } = render(chat());

    expect(getStarterQuestions).not.toHaveBeenCalled();
    mockParent = 'empty-page';
    await act(async () => rerender(chat()));
    expect(getStarterQuestions).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button')).toBeNull();
    getStarterQuestions.mockRejectedValueOnce(new Error('Parent unavailable'));
    mockParent = 'removed-page';
    await act(async () => rerender(chat()));
    expect(getStarterQuestions).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('chat.placeholder')).toBeNull();
  });
});
