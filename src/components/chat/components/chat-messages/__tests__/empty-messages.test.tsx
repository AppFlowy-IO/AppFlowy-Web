import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { captureTokenSession, saveGoTrueAuth } from '@/application/session/token';
import { ChatContext } from '@/components/chat/chat/context';
import { EmptyMessages } from '@/components/chat/components/chat-messages/empty-messages';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import type { PrivateEvidenceAnswer } from '@/components/chat/request/private-evidence';

const mockSubmitQuestion = jest.fn().mockResolvedValue(undefined);
const mockUpdateChatSettings = jest.fn().mockResolvedValue(undefined);
const getStarterQuestions = jest.fn<Promise<string[]>, [string, AbortSignal]>();
const fetchPrivateEvidence = jest.fn<ReturnType<ChatRequest['fetchPrivateEvidence']>, Parameters<ChatRequest['fetchPrivateEvidence']>>();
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
    chatSettings: { metadata: mockMetadata },
    submitQuestion: mockSubmitQuestion,
    updateChatSettings: mockUpdateChatSettings,
    ragScopeState: { status: mockScopeStatus, parentView: mockParent && { view_id: mockParent } },
  }),
}));

const request = { getStarterQuestions, fetchPrivateEvidence } as unknown as ChatRequest;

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
    fetchPrivateEvidence.mockReset();
    mockScopeStatus = 'ready';
    mockParent = 'meeting-page';
    mockMetadata = {};
    mockLanguage = 'en';
    signIn('ada');
  });

  it('waits for the authoritative RAG scope before submitting an initial prompt and skips starters', async () => {
    mockMetadata = { initial_prompt: 'Ask after validation' };
    mockScopeStatus = 'loading';
    const { rerender } = render(chat());

    expect(mockSubmitQuestion).not.toHaveBeenCalled();
    mockScopeStatus = 'ready';
    rerender(chat());

    await waitFor(() => expect(mockSubmitQuestion).toHaveBeenCalledWith('Ask after validation'));
    expect(mockUpdateChatSettings).toHaveBeenCalledWith({
      metadata: { initial_prompt: 'Ask after validation', initial_prompt_consumed: true },
    });
    expect(getStarterQuestions).not.toHaveBeenCalled();
  });

  it('asks the chosen starter privately in the resolved parent and opens its cited row', async () => {
    mockScopeStatus = 'loading';
    getStarterQuestions.mockResolvedValue(['Which launch tasks are overdue?', 'What did the review decide?']);
    const { rerender } = render(chat());

    expect(getStarterQuestions).not.toHaveBeenCalled();
    mockScopeStatus = 'ready';
    rerender(chat());

    const choice = await screen.findByRole('button', { name: 'What did the review decide?' });

    expect(getStarterQuestions).toHaveBeenCalledWith('meeting-page', expect.any(AbortSignal));
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByText('chat.placeholder')).toBeNull();
    expect(screen.queryByText('chat.privateQuestion.title')).toBeNull();
    expect(screen.queryByText('chat.privateQuestion.description')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fetchPrivateEvidence.mockResolvedValue({
      text: 'Launch once Harbor passes review [R1].',
      sources: [{ citation_id: 'R1', source_kind: 'database_row', view_id: 'issue-tab', database_row_id: 'issue-row' }],
    });
    fireEvent.click(choice);
    expect(fetchPrivateEvidence.mock.calls[0].slice(0, 4)).toEqual([
      'What did the review decide?', { page_context_id: 'meeting-page', context_chat_id: 'new-chat' },
      captureTokenSession(), expect.any(AbortSignal),
    ]);
    expect(fetchPrivateEvidence.mock.calls[0][4]).toBeUndefined();
    await screen.findByText('Launch once Harbor passes review [R1].');
    fireEvent.click(screen.getByRole('button', { name: '[R1] database row' }));
    expect(onOpenView).toHaveBeenCalledWith('issue-tab', 'issue-row');
    expect(mockSubmitQuestion).not.toHaveBeenCalled();
  });

  it('aborts a pending answer on parent or reader changes and ignores repeated clicks', async () => {
    let finish!: (value: PrivateEvidenceAnswer) => void;

    getStarterQuestions.mockResolvedValue(['When will the ferry launch?']);
    fetchPrivateEvidence.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const { rerender } = render(chat());
    const question = await screen.findByRole('button', { name: 'When will the ferry launch?' });

    fireEvent.click(question);
    fireEvent.click(question);
    expect(fetchPrivateEvidence).toHaveBeenCalledTimes(1);
    mockParent = 'new-parent';
    rerender(chat());
    const next = await screen.findByRole('button', { name: 'When will the ferry launch?' });

    expect(fetchPrivateEvidence.mock.calls[0][3].aborted).toBe(true);
    await act(async () => finish({ text: 'Old answer', sources: [] }));
    expect(screen.queryByText('Old answer')).toBeNull();
    fireEvent.click(next);
    signIn('ben');
    expect(fetchPrivateEvidence.mock.calls[1][3].aborted).toBe(true);
    await act(async () => finish({ text: 'Other reader answer', sources: [] }));
    expect(screen.queryByText('Other reader answer')).toBeNull();
    expect(mockSubmitQuestion).not.toHaveBeenCalled();
  });

  it('allows retrying a failed starter without saving either attempt', async () => {
    getStarterQuestions.mockResolvedValue(['What did the review decide?']);
    fetchPrivateEvidence.mockRejectedValueOnce(new Error('Parent unavailable'))
      .mockResolvedValueOnce({ text: 'Repaired', sources: [] });
    render(chat());
    const question = await screen.findByRole('button', { name: 'What did the review decide?' });

    fireEvent.click(question);
    await screen.findByRole('alert');
    fireEvent.click(question);
    await screen.findByText('Repaired');
    expect(fetchPrivateEvidence.mock.calls.map((call) => call[4])).toEqual([undefined, undefined]);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mockSubmitQuestion).not.toHaveBeenCalled();
  });

  it('clears a private answer on browser history navigation and reloads current choices on restore', async () => {
    getStarterQuestions.mockResolvedValueOnce(['First?']).mockResolvedValueOnce(['Next?']);
    fetchPrivateEvidence.mockResolvedValueOnce({ text: 'Private answer', sources: [] });
    render(chat());
    fireEvent.click(await screen.findByRole('button', { name: 'First?' }));
    await screen.findByText('Private answer');
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(screen.queryByText('Private answer')).toBeNull();
    expect(screen.queryByText('First?')).toBeNull();
    act(() => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });
    await screen.findByRole('button', { name: 'Next?' });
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
