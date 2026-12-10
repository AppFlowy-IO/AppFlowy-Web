import { expect, describe, it, beforeEach, afterEach } from '@jest/globals';
import axios, { AxiosInstance, type InternalAxiosRequestConfig } from 'axios';

// Mock axios
jest.mock('axios');

// Mock the request utilities
jest.mock('@/components/chat/lib/requets', () => ({
  createInitialInstance: jest.fn(() => ({
    defaults: { baseURL: 'https://test.appflowy.cloud' },
    interceptors: {
      request: { use: jest.fn() },
    },
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
  })),
  getAccessToken: jest.fn(() => 'mock-token'),
  requestInterceptor: jest.fn(),
  readableStreamToAsyncIterator: jest.fn(),
}));

jest.mock('@/components/chat/lib/utils', () => ({
  convertToPageData: jest.fn((data) => data),
}));

jest.mock('@/components/chat/lib/views', () => ({
  ...jest.requireActual('@/components/chat/lib/views'),
  findView: jest.fn(),
}));

// Import after mocks
import { ChatRequest } from '../request/chat-request';

describe('ChatRequest', () => {
  let chatRequest: ChatRequest;
  let mockAxiosInstance: jest.Mocked<AxiosInstance>;

  const workspaceId = 'workspace-123';
  const chatId = 'chat-456';

  beforeEach(() => {
    jest.clearAllMocks();

    // Create mock axios instance
    mockAxiosInstance = {
      defaults: { baseURL: 'https://test.appflowy.cloud' },
      interceptors: {
        request: { use: jest.fn() },
        response: { use: jest.fn() },
      },
      get: jest.fn(),
      post: jest.fn(),
      patch: jest.fn(),
      put: jest.fn(),
      delete: jest.fn(),
    } as unknown as jest.Mocked<AxiosInstance>;

    chatRequest = new ChatRequest(workspaceId, chatId, mockAxiosInstance);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('Constructor', () => {
    it('should create instance with workspaceId and chatId', () => {
      const request = new ChatRequest('ws-1', 'chat-1', mockAxiosInstance);
      expect(request).toBeDefined();
    });

    it('should create instance without parameters', () => {
      const request = new ChatRequest(undefined, undefined, mockAxiosInstance);
      expect(request).toBeDefined();
    });

    it('should use provided axios instance', () => {
      const customAxios = {
        ...mockAxiosInstance,
        defaults: { baseURL: 'https://custom.url' },
      } as unknown as jest.Mocked<AxiosInstance>;

      const request = new ChatRequest('ws', 'chat', customAxios);
      expect(request).toBeDefined();
    });
  });

  describe('resolveSourceReferences', () => {
    const id = '22222222-2222-4222-8222-222222222222';
    const refs = [{ view_id: id, title: 'Dispatch schedule' }];
    const path = '/api/chat/workspace-123/chat-456/source-references';
    const signal = new AbortController().signal;
    const payload = { view_ids: [id], confirm: false };

    it.each([false, true])('keeps legacy references and negotiates only previews (confirm=%s)', async (confirm) => {
      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0, data: { references: refs } } });
      await expect(chatRequest.resolveSourceReferences({ ...payload, confirm }, signal)).resolves.toEqual({ references: refs });
      expect(mockAxiosInstance.post).toHaveBeenCalledWith(path, { ...payload, confirm },
        expect.objectContaining(confirm ? { signal } : { signal, params: { interaction_version: 1 } }));
      if (confirm) expect(mockAxiosInstance.post.mock.calls[0][2]?.params).toBeUndefined();
    });

    it('stops waiting for a check, but lets the chosen sources finish saving', async () => {
      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0, data: { references: refs } } });
      await chatRequest.resolveSourceReferences(payload);
      await chatRequest.resolveSourceReferences({ ...payload, confirm: true });
      const [check, save] = mockAxiosInstance.post.mock.calls.map(([, , config]) => config);

      // Cloud answers within 10 seconds, so this is later than that.
      expect(check?.timeout).toBeGreaterThan(10_000);
      expect(check?.timeout).toBeLessThanOrEqual(15_000);
      expect(save?.timeout).toBeUndefined();
    });

    it('decodes V1 source selection using the authorized references from the preview', async () => {
      const message = { interaction: { version: 1, kind: 'select_sources' }, content: 'Use an additional page?' };

      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0, data: { message, references: refs } } });
      await expect(chatRequest.resolveSourceReferences(payload)).resolves.toEqual({ references: refs });
    });

    it.each([
      { version: 2, kind: 'select_sources' },
      { version: 1, kind: 'quick_replies' },
      { version: '1', kind: 'select_sources' },
      null,
    ])('keeps readable text and disables unrecognized source controls %j', async (interaction) => {
      const fallback = 'Read Dispatch schedule for details.';
      const message = { interaction, content: fallback };

      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0, data: { references: refs, message } } });
      await expect(chatRequest.resolveSourceReferences(payload)).resolves.toEqual({ references: [], fallbackText: fallback });
    });

    it.each([
      { view_id: 'not-a-page-id', title: 'Broken source' },
      { view_id: id, title: null },
    ])('disables a V1 source selection that mixes a valid and malformed option', async (badOption) => {
      const fallbackText = 'The source list could not be displayed.';
      const message = { interaction: { version: 1, kind: 'select_sources' }, content: fallbackText };

      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0, data: { message, references: [...refs, badOption] } } });
      await expect(chatRequest.resolveSourceReferences(payload)).resolves.toEqual({ references: [], fallbackText });
    });

    it('uses readable original titles as text when a newer instruction lacks fallback content', async () => {
      const message = { interaction: { version: 3, kind: 'select_sources' } };

      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0, data: { references: refs, message } } });
      const result = await chatRequest.resolveSourceReferences(payload);

      expect(result.references).toEqual([]);
      expect(result.fallbackText).toContain('Dispatch schedule');
      expect(result.fallbackText).not.toContain(id);
    });

    it('previews a natural-language question without posting a turn', async () => {
      const draft = { view_ids: [], question: 'When is dispatch scheduled?', confirm: false };

      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0, data: { references: [] } } });
      await expect(chatRequest.resolveSourceReferences(draft)).resolves.toEqual({ references: [] });
      expect(mockAxiosInstance.post).toHaveBeenCalledWith(path, draft, expect.objectContaining({ params: { interaction_version: 1 } }));
    });

    it('propagates a rejected source addition', async () => {
      const failure = { code: 403, message: 'Unable to add the referenced source' };
      mockAxiosInstance.post.mockResolvedValue({ data: failure });
      await expect(chatRequest.resolveSourceReferences({ view_ids: ['view-abc'], confirm: true })).rejects.toEqual(failure);
    });
  });

  describe('getCurrentUser', () => {
    it('should return user data on success', async () => {
      const mockUserData = {
        uuid: 'user-uuid',
        email: 'test@example.com',
        name: 'Test User',
        metadata: { icon_url: 'https://avatar.url' },
      };

      mockAxiosInstance.get.mockResolvedValue({
        data: { code: 0, data: mockUserData },
      });

      const user = await chatRequest.getCurrentUser();

      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/api/user/profile');
      expect(user).toEqual({
        uuid: 'user-uuid',
        email: 'test@example.com',
        name: 'Test User',
        avatar: 'https://avatar.url',
      });
    });

    it('should reject when API returns error code', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: { code: 1, message: 'Unauthorized' },
      });

      await expect(chatRequest.getCurrentUser()).rejects.toEqual({
        code: 1,
        message: 'Unauthorized',
      });
    });

    it('should reject when data is missing', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: { code: 0, data: undefined },
      });

      await expect(chatRequest.getCurrentUser()).rejects.toBeDefined();
    });
  });

  describe('getChatMessages', () => {
    it('should fetch messages successfully', async () => {
      const mockMessages = {
        messages: [
          { message_id: 1, content: 'Hello', author: { author_type: 1 } },
          { message_id: 2, content: 'Hi there', author: { author_type: 3 } },
        ],
        has_more: false,
        total: 2,
      };

      mockAxiosInstance.get.mockResolvedValue({
        data: { code: 0, data: mockMessages },
      });

      const result = await chatRequest.getChatMessages();

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(`/api/chat/${workspaceId}/${chatId}/message`, {
        params: undefined,
      });
      expect(result).toEqual(mockMessages);
    });

    it('should pass pagination parameters', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: { code: 0, data: { messages: [], has_more: false, total: 0 } },
      });

      await chatRequest.getChatMessages({ limit: 10, offset: 20 });

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(expect.any(String), { params: { limit: 10, offset: 20 } });
    });

    it('should reject when workspaceId is not defined', async () => {
      const requestWithoutWorkspace = new ChatRequest(undefined, chatId, mockAxiosInstance);

      await expect(requestWithoutWorkspace.getChatMessages()).rejects.toBe('workspaceId or chatId is not defined');
    });

    it('should reject when chatId is not defined', async () => {
      const requestWithoutChat = new ChatRequest(workspaceId, undefined, mockAxiosInstance);

      await expect(requestWithoutChat.getChatMessages()).rejects.toBe('workspaceId or chatId is not defined');
    });

    it('should reject when API returns error', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: { code: 500, message: 'Internal server error' },
      });

      await expect(chatRequest.getChatMessages()).rejects.toEqual({
        code: 500,
        message: 'Internal server error',
      });
    });
  });

  describe('submitQuestion', () => {
    it('should submit question successfully', async () => {
      const mockResponse = {
        message_id: 123,
        content: 'Test question',
        author: { author_type: 1, author_uuid: 'user-uuid' },
        created_at: '2024-01-01T00:00:00Z',
      };

      mockAxiosInstance.post.mockResolvedValue({
        data: { code: 0, data: mockResponse },
      });

      const result = await chatRequest.submitQuestion({
        content: 'Test question',
        message_type: 1,
      });

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(`/api/chat/${workspaceId}/${chatId}/message/question`, {
        content: 'Test question',
        message_type: 1,
      }, { authSessionWitness: expect.objectContaining({ generation: expect.any(Number) }) });
      expect(result).toEqual(mockResponse);
    });

    it('posts a selected starter to the chat question endpoint with its parent page context', async () => {
      const question = {
        content: 'When is the launch?', message_type: 1, starter_page_context_id: 'parent-page',
      };
      const stored = { message_id: 123, content: question.content };

      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0, data: stored } });

      await expect(chatRequest.submitQuestion(question)).resolves.toEqual(stored);
      expect(mockAxiosInstance.post).toHaveBeenCalledTimes(1);
      expect(mockAxiosInstance.post.mock.calls[0].slice(0, 2)).toEqual([
        `/api/chat/${workspaceId}/${chatId}/message/question`, question,
      ]);
    });

    it('refuses a send from a previous login in the standalone chat request interceptor', () => {
      const { captureTokenSession } = jest.requireActual<typeof import('@/application/session/token')>('@/application/session/token');
      const { requestInterceptor } = jest.requireActual<typeof import('@/components/chat/lib/requets')>('@/components/chat/lib/requets');
      const session = captureTokenSession();
      const config = {
        headers: {}, authSessionWitness: { ...session, generation: session.generation - 1 },
      } as InternalAxiosRequestConfig;

      expect(() => requestInterceptor(config)).toThrow('Request session changed');
    });

    it('should reject when API returns error', async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: { code: 400, message: 'Bad request' },
      });

      await expect(chatRequest.submitQuestion({ content: '', message_type: 1 })).rejects.toEqual({
        code: 400,
        message: 'Bad request',
      });
    });

    it('should handle network errors', async () => {
      mockAxiosInstance.post.mockRejectedValue(new Error('Network error'));

      await expect(chatRequest.submitQuestion({ content: 'test', message_type: 1 })).rejects.toThrow('Network error');
    });
  });

  describe('saveAnswer', () => {
    it('should save answer successfully', async () => {
      const mockSavedAnswer = {
        message_id: 124,
        content: 'AI response',
        author: { author_type: 3 },
      };

      mockAxiosInstance.post.mockResolvedValue({
        data: { code: 0, data: mockSavedAnswer },
      });

      const result = await chatRequest.saveAnswer({
        question_message_id: 123,
        content: 'AI response',
        metadata: [],
      });

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(`/api/chat/${workspaceId}/${chatId}/message/answer`, {
        question_message_id: 123,
        content: 'AI response',
        metadata: [],
      });
      expect(result).toEqual(mockSavedAnswer);
    });

    it('sends citations under the canonical answer request field', async () => {
      const metadata = [{ id: '1', source: 'doc1', name: 'Document 1' }];

      mockAxiosInstance.post.mockResolvedValue({
        data: { code: 0, data: { message_id: 1 } },
      });

      await chatRequest.saveAnswer({
        question_message_id: 123,
        content: 'Response with sources',
        metadata,
      });

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        expect.any(String),
        { question_message_id: 123, content: 'Response with sources', metadata }
      );
    });
  });

  describe('getMember', () => {
    it('should fetch member successfully', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: {
          code: 0,
          data: {
            name: 'Member Name',
            email: 'member@example.com',
            avatar_url: 'https://avatar.url',
          },
        },
      });

      const result = await chatRequest.getMember('member-uuid');

      expect(result).toEqual({
        uuid: 'member-uuid',
        name: 'Member Name',
        email: 'member@example.com',
        avatar: 'https://avatar.url',
      });
    });

    it('should reject when member not found', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: { code: 0, data: null },
      });

      await expect(chatRequest.getMember('unknown-uuid')).rejects.toBe('Member not found');
    });
  });

  describe('getStarterQuestions', () => {
    it('requests questions for the chat parent without a message ID', async () => {
      const { signal } = new AbortController();

      mockAxiosInstance.get.mockResolvedValue({ data: { code: 0, data: { questions: ['Which issues are open?'], shared: true } } });
      await expect(chatRequest.getStarterQuestions('parent', signal)).resolves.toEqual(['Which issues are open?']);
      expect(mockAxiosInstance.get).toHaveBeenCalledWith(`/api/chat/${workspaceId}/${chatId}/suggested-questions`, {
        params: { page_context_id: 'parent', shared: true }, signal,
      });
    });

    it.each([undefined, false])('ignores starters without explicit shared-audience support (%s)', async (shared) => {
      const { signal } = new AbortController();

      mockAxiosInstance.get.mockResolvedValue({ data: { code: 0, data: { questions: ['Private fact?'], shared } } });
      await expect(chatRequest.getStarterQuestions('parent', signal)).resolves.toEqual([]);
    });

    it('recovers when the Folder projection is temporarily unavailable', async () => {
      const transient = { code: 1054 };

      mockAxiosInstance.get.mockResolvedValueOnce({ data: transient })
        .mockRejectedValueOnce({ response: { data: transient, status: 503 } })
        .mockResolvedValueOnce({ data: { code: 0, data: { questions: ['Which tasks are open?'], shared: true } } });

      await expect(chatRequest.getStarterQuestions('parent', new AbortController().signal))
        .resolves.toEqual(['Which tasks are open?']);
      expect(mockAxiosInstance.get).toHaveBeenCalledTimes(3);
    });

    it('cancels a pending retry when leaving the chat', async () => {
      const controller = new AbortController();

      mockAxiosInstance.get.mockResolvedValue({ data: { code: 1054 } });
      const lookup = chatRequest.getStarterQuestions('parent', controller.signal);

      await Promise.resolve();
      controller.abort();
      await expect(lookup).rejects.toMatchObject({ name: 'AbortError' });
      expect(mockAxiosInstance.get).toHaveBeenCalledTimes(1);
    });

    it('stops retrying after the bounded projection wait', async () => {
      jest.useFakeTimers();
      try {
        const transient = { code: 1054 };

        mockAxiosInstance.get.mockResolvedValue({ data: transient });
        const done = expect(chatRequest.getStarterQuestions('parent', new AbortController().signal)).rejects.toEqual(transient);

        await jest.runAllTimersAsync();
        await done;
        expect(mockAxiosInstance.get).toHaveBeenCalledTimes(7);
      } finally {
        jest.useRealTimers();
      }
    });

    it('rejects an unsuccessful application response', async () => {
      const response = { code: 1012, message: 'Unavailable' };

      mockAxiosInstance.get.mockResolvedValue({ data: response });
      await expect(chatRequest.getStarterQuestions('parent', new AbortController().signal)).rejects.toEqual(response);
    });
  });

  describe('getSuggestions', () => {
    const path = `/api/chat/${workspaceId}/${chatId}/123/related_question`;
    const choices = [{ content: 'Who opens the pier?' }, { content: 'When is the next sailing?' }];

    it.each([
      { message_id: 123, items: choices, message: { interaction: { version: 1, kind: 'quick_replies' }, content: 'Next questions' } },
      { message_id: '123', items: choices },
      { message_id: '123', items: choices.map(({ content }) => content) },
    ])('reads V1 and legacy related questions as plain user sends', async (data) => {
      mockAxiosInstance.get.mockResolvedValue({ data: { code: 0, data } });

      await expect(chatRequest.getSuggestions(123)).resolves.toEqual({ message_id: '123', items: choices });
      expect(mockAxiosInstance.get).toHaveBeenCalledWith(path, { params: { interaction_version: 1 } });
    });

    it.each([{ version: 2, kind: 'quick_replies' }, { version: 1, kind: 'select_sources' }, {}])(
      'falls back to noninteractive content when the related controls are unknown %j', async (interaction) => {
        const fallbackText = 'More information about the next sailing is available.';

        mockAxiosInstance.get.mockResolvedValue({ data: { code: 0, data: {
          message_id: 123, items: choices, message: { interaction, content: fallbackText },
        } } });
        await expect(chatRequest.getSuggestions(123)).resolves.toEqual({ message_id: '123', items: [], fallbackText });
      }
    );

    it('keeps V1 related questions as text if any offered action lacks a valid label', async () => {
      const fallbackText = 'See the tide report for more information.';

      mockAxiosInstance.get.mockResolvedValue({ data: { code: 0, data: {
        message_id: 123, items: [...choices, { content: null }],
        message: { interaction: { version: 1, kind: 'quick_replies' }, content: fallbackText },
      } } });
      await expect(chatRequest.getSuggestions(123)).resolves.toEqual({ message_id: '123', items: [], fallbackText });
    });

    it('keeps legible related-question labels as text when a future response lacks readable content', async () => {
      mockAxiosInstance.get.mockResolvedValue({ data: { code: 0, data: {
        message_id: 123, items: choices, message: { interaction: { version: 9, kind: 'actions' } },
      } } });

      const result = await chatRequest.getSuggestions(123);

      expect(result.items).toEqual([]);
      for (const { content } of choices) expect(result.fallbackText).toContain(content);
    });

    it('should return empty suggestions', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: { code: 0, data: { message_id: '123', items: [] } },
      });

      const result = await chatRequest.getSuggestions(123);
      expect(result.items).toEqual([]);
    });
  });

  describe('getChatSettings', () => {
    it('should fetch chat settings successfully', async () => {
      const mockSettings = {
        name: 'My Chat',
        rag_ids: ['doc-1', 'doc-2'],
        metadata: { ai_model: 'gpt-4' },
      };

      mockAxiosInstance.get.mockResolvedValue({
        data: { code: 0, data: mockSettings },
      });

      const result = await chatRequest.getChatSettings();

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(`/api/chat/${workspaceId}/${chatId}/settings`);
      expect(result).toEqual(mockSettings);
    });

    it('decodes the chat ID sentinel as an empty RAG scope', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: {
          code: 0,
          data: {
            name: 'Empty scope',
            rag_ids: [chatId],
            metadata: {},
            full_workspace: false,
            web_search_enabled: false,
          },
        },
      });

      await expect(chatRequest.getChatSettings()).resolves.toMatchObject({ rag_ids: [] });
    });

    it.each([['doc-id'], [chatId, 'doc-id']])('does not decode real RAG IDs: %p', async (...ragIds: string[]) => {
      const settings = {
        name: 'Selected sources',
        rag_ids: ragIds,
        metadata: {},
        full_workspace: false,
        web_search_enabled: false,
      };

      mockAxiosInstance.get.mockResolvedValue({ data: { code: 0, data: settings } });

      await expect(chatRequest.getChatSettings()).resolves.toEqual(settings);
    });

    it('should reject when workspaceId missing', async () => {
      const request = new ChatRequest(undefined, chatId, mockAxiosInstance);
      await expect(request.getChatSettings()).rejects.toBe('workspaceId or chatId is not defined');
    });
  });

  describe('updateChatSettings', () => {
    it('should update chat settings successfully', async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: { code: 0 },
      });

      await chatRequest.updateChatSettings({
        name: 'New Name',
        metadata: { ai_model: 'claude-3' },
      });

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(`/api/chat/${workspaceId}/${chatId}/settings`, {
        name: 'New Name',
        metadata: { ai_model: 'claude-3' },
      });
    });

    it('should update rag_ids', async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: { code: 0 },
      });

      await chatRequest.updateChatSettings({
        rag_ids: ['new-doc-1', 'new-doc-2'],
      });

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(expect.any(String), { rag_ids: ['new-doc-1', 'new-doc-2'] });
    });

    it('encodes an empty scoped RAG list with the chat ID sentinel', async () => {
      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0 } });

      await chatRequest.updateChatSettings({ full_workspace: false, rag_ids: [] });

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(expect.any(String), {
        full_workspace: false,
        rag_ids: [chatId],
      });
    });

    it('encodes an empty RAG list when full_workspace is omitted', async () => {
      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0 } });

      await chatRequest.updateChatSettings({ rag_ids: [] });

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(expect.any(String), { rag_ids: [chatId] });
    });

    it('keeps an empty RAG list for explicit full-workspace context', async () => {
      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0 } });

      await chatRequest.updateChatSettings({ full_workspace: true, rag_ids: [] });

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(expect.any(String), {
        full_workspace: true,
        rag_ids: [],
      });
    });
  });

  describe('initial source selection', () => {
    it('keeps a concurrent reader selection when initializing a new folder chat', async () => {
      mockAxiosInstance.get.mockResolvedValue({ data: { code: 0, data: { source_mode: 'none', rag_ids: [chatId] } } });
      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0 } });
      const params = { source_mode: 'inherited_parent' as const, rag_ids: ['doc'] };

      await chatRequest.initializeChatSettings(params);
      expect(mockAxiosInstance.post).not.toHaveBeenCalled();
      await chatRequest.initializeChatSettings({ ...params, metadata: { initial_prompt: 'Compare deadlines' } });
      expect(mockAxiosInstance.post).toHaveBeenCalledWith(expect.any(String), { metadata: { initial_prompt: 'Compare deadlines' } });
    });

    it('still sends the legacy RAG snapshot to a server without source modes', async () => {
      mockAxiosInstance.get.mockResolvedValue({ data: { code: 0, data: { rag_ids: [] } } });
      mockAxiosInstance.post.mockResolvedValue({ data: { code: 0 } });
      await chatRequest.initializeChatSettings({ source_mode: 'inherited_parent', full_workspace: false, rag_ids: [] });
      expect(mockAxiosInstance.post).toHaveBeenCalledWith(expect.any(String), {
        source_mode: 'inherited_parent', full_workspace: false, rag_ids: [chatId],
      });
    });
  });

  describe('getModelList', () => {
    it('should fetch model list successfully', async () => {
      const mockModels = {
        models: [
          { name: 'Auto', metadata: { is_default: true } },
          { name: 'GPT-4', provider: 'OpenAI' },
        ],
      };

      mockAxiosInstance.get.mockResolvedValue({
        data: { code: 0, data: mockModels },
      });

      const result = await chatRequest.getModelList();

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(`/api/ai/${workspaceId}/model/list`);
      expect(result).toEqual(mockModels);
    });

    it('should reject when workspaceId missing', async () => {
      const request = new ChatRequest(undefined, chatId, mockAxiosInstance);
      await expect(request.getModelList()).rejects.toBe('workspaceId is not defined');
    });
  });

  describe('View Operations', () => {
    describe('fetchViews', () => {
      it('should fetch folder structure', async () => {
        const mockFolder = {
          view_id: 'root',
          name: 'Workspace',
          children: [{ view_id: 'child-1', name: 'Doc 1' }],
        };

        mockAxiosInstance.get.mockResolvedValue({
          data: { code: 0, data: mockFolder },
        });

        const result = await chatRequest.fetchViews();

        expect(mockAxiosInstance.get).toHaveBeenCalledWith(`/api/workspace/${workspaceId}/view/${workspaceId}?depth=10`);
        expect(result).toEqual(mockFolder);
      });

      it('should use cached folder when not forcing refresh', async () => {
        const mockFolder = { view_id: 'root', name: 'Workspace' };

        mockAxiosInstance.get.mockResolvedValue({
          data: { code: 0, data: mockFolder },
        });

        // First call - should fetch
        await chatRequest.fetchViews();
        expect(mockAxiosInstance.get).toHaveBeenCalledTimes(1);

        // Second call without force - should use cache
        await chatRequest.fetchViews(false);
        expect(mockAxiosInstance.get).toHaveBeenCalledTimes(1);

        // Third call with force - should fetch again
        await chatRequest.fetchViews(true);
        expect(mockAxiosInstance.get).toHaveBeenCalledTimes(2);
      });
    });

    describe('getView', () => {
      it('should fetch specific view', async () => {
        const mockView = { view_id: 'view-1', name: 'My Document' };

        mockAxiosInstance.get.mockResolvedValue({
          data: { code: 0, data: mockView },
        });

        const result = await chatRequest.getView('view-1');

        expect(mockAxiosInstance.get).toHaveBeenCalledWith(`/api/workspace/${workspaceId}/view/view-1?depth=1`);
        expect(result).toEqual(mockView);
      });

      it('shares one request between answers that name the same page', async () => {
        mockAxiosInstance.get.mockImplementation(async (url) => ({ data: { code: 0, data: { name: url } } }));
        const read = () => Promise.all(
          ['view-1', 'view-2', 'view-1', 'view-1'].map((id) => chatRequest.getView(id, false))
        );

        const names = (await read()).map(({ name }) => name);

        expect(new Set(names).size).toBe(2);
        expect(names[2]).toBe(names[0]);
        expect(mockAxiosInstance.get).toHaveBeenCalledTimes(2);

        // A later answer reads the pages again, since a page can be renamed meanwhile.
        await read();
        expect(mockAxiosInstance.get).toHaveBeenCalledTimes(4);
      });

      it('reads a page again after a failed or a forced read', async () => {
        const page = (name: string) => ({ data: { code: 0, data: { name } } });

        mockAxiosInstance.get.mockRejectedValueOnce(new Error('Network Error'));
        const failed = [chatRequest.getView('view-1', false), chatRequest.getView('view-1', false)];

        for (const read of await Promise.allSettled(failed)) expect(read.status).toBe('rejected');
        expect(mockAxiosInstance.get).toHaveBeenCalledTimes(1);

        mockAxiosInstance.get.mockResolvedValueOnce(page('Before')).mockResolvedValueOnce(page('After'));
        const shared = chatRequest.getView('view-1', false);
        const forced = chatRequest.getView('view-1');

        expect((await shared).name).toBe('Before');
        expect((await forced).name).toBe('After');
        expect(mockAxiosInstance.get).toHaveBeenCalledTimes(3);
      });
    });

    describe('fetchCompleteView', () => {
      it('continues a subtree past the server depth boundary', async () => {
        const root = {
          view_id: 'parent-id',
          name: 'Parent',
          children: [
            {
              view_id: 'boundary-id',
              name: 'Boundary',
              has_children: true,
              children: [],
            },
          ],
        };
        const continuation = {
          view_id: 'boundary-id',
          name: 'Boundary',
          has_children: true,
          children: [{ view_id: 'deep-id', name: 'Deep', has_children: false, children: [] }],
        };

        mockAxiosInstance.get
          .mockResolvedValueOnce({ data: { code: 0, data: root } })
          .mockResolvedValueOnce({ data: { code: 0, data: { views: [continuation] } } });

        await expect(chatRequest.fetchCompleteView('parent-id')).resolves.toEqual({
          ...root,
          children: [continuation],
        });
        expect(mockAxiosInstance.get).toHaveBeenNthCalledWith(
          1,
          `/api/workspace/${workspaceId}/view/parent-id?depth=50`
        );
        expect(mockAxiosInstance.get).toHaveBeenNthCalledWith(
          2,
          `/api/workspace/${workspaceId}/views?depth=50&view_ids=boundary-id`
        );
      });

      it('accepts a permission-filtered continuation as a visible terminal node', async () => {
        const root = {
          view_id: 'parent-id',
          name: 'Parent',
          children: [
            {
              view_id: 'private-boundary-id',
              name: 'Shared boundary',
              has_children: true,
              children: [],
            },
          ],
        };
        const filteredContinuation = {
          view_id: 'private-boundary-id',
          name: 'Shared boundary',
          has_children: true,
          children: [],
        };

        mockAxiosInstance.get
          .mockResolvedValueOnce({ data: { code: 0, data: root } })
          .mockResolvedValueOnce({ data: { code: 0, data: { views: [filteredContinuation] } } });

        await expect(chatRequest.fetchCompleteView('parent-id')).resolves.toEqual({
          ...root,
          children: [{ ...filteredContinuation, has_children: false }],
        });
        expect(mockAxiosInstance.get).toHaveBeenCalledTimes(2);
      });

      it('continues an old-server depth boundary when has_children is omitted', async () => {
        const boundary = { view_id: 'legacy-boundary-id', name: 'Legacy boundary', children: [] };
        let root = boundary;

        for (let depth = 49; depth >= 0; depth -= 1) {
          root = { view_id: `legacy-${depth}`, name: `Legacy ${depth}`, children: [root] };
        }

        mockAxiosInstance.get
          .mockResolvedValueOnce({ data: { code: 0, data: root } })
          .mockRejectedValueOnce({ response: { status: 404 } })
          .mockResolvedValueOnce({ data: { code: 0, data: boundary } });

        const result = await chatRequest.fetchCompleteView('legacy-0');
        let terminal = result;

        for (let depth = 0; depth < 50; depth += 1) {
          terminal = terminal.children[0];
        }

        expect(terminal).toEqual({ ...boundary, has_children: false });
        expect(mockAxiosInstance.get).toHaveBeenNthCalledWith(
          2,
          `/api/workspace/${workspaceId}/views?depth=50&view_ids=legacy-boundary-id`
        );
        expect(mockAxiosInstance.get).toHaveBeenNthCalledWith(
          3,
          `/api/workspace/${workspaceId}/view/legacy-boundary-id?depth=50`
        );
      });

      it('fails closed when the server omits a requested continuation', async () => {
        const root = {
          view_id: 'parent-id',
          name: 'Parent',
          children: [{ view_id: 'boundary-id', name: 'Boundary', has_children: true, children: [] }],
        };

        mockAxiosInstance.get
          .mockResolvedValueOnce({ data: { code: 0, data: root } })
          .mockResolvedValueOnce({ data: { code: 0, data: { views: [] } } });

        await expect(chatRequest.fetchCompleteView('parent-id')).rejects.toThrow(
          'Unable to load the complete view subtree'
        );
      });

      it('deduplicates only in-flight requests and refetches completed scopes', async () => {
        const root = {
          view_id: 'parent-id',
          name: 'Parent',
          has_children: false,
          children: [],
        };

        mockAxiosInstance.get.mockResolvedValue({ data: { code: 0, data: root } });

        await chatRequest.fetchCompleteView('parent-id');
        await chatRequest.fetchCompleteView('parent-id');

        expect(mockAxiosInstance.get).toHaveBeenCalledTimes(2);
      });

      it('loads the current chat parent from its navigation path', async () => {
        const navigation = {
          view_id: workspaceId,
          name: 'Workspace',
          children: [
            {
              view_id: 'parent-id',
              name: 'Parent',
              children: [{ view_id: chatId, name: 'Chat', children: [] }],
            },
          ],
        };
        const parent = {
          view_id: 'parent-id',
          name: 'Parent',
          has_children: false,
          children: [],
        };

        mockAxiosInstance.get
          .mockResolvedValueOnce({ data: { code: 0, data: navigation } })
          .mockResolvedValueOnce({ data: { code: 0, data: parent } });

        await expect(chatRequest.fetchCurrentChatParentScope()).resolves.toEqual(parent);
        expect(mockAxiosInstance.get).toHaveBeenNthCalledWith(
          1,
          `/api/workspace/${workspaceId}/view/${chatId}/navigation?depth=0`
        );
        expect(mockAxiosInstance.get).toHaveBeenNthCalledWith(
          2,
          `/api/workspace/${workspaceId}/view/parent-id?depth=50`
        );
      });
    });

    describe('updateViewName', () => {
      it('should update view name', async () => {
        mockAxiosInstance.patch.mockResolvedValue({
          data: { code: 0 },
        });

        const view = {
          view_id: 'view-1',
          name: 'Old Name',
          icon: '📄',
          extra: {},
        };

        await chatRequest.updateViewName(view as any, 'New Name');

        expect(mockAxiosInstance.patch).toHaveBeenCalledWith(`/api/workspace/${workspaceId}/page-view/view-1`, {
          name: 'New Name',
          icon: '📄',
          extra: {},
        });
      });
    });

    describe('insertContentToView', () => {
      it('should insert content into view', async () => {
        mockAxiosInstance.post.mockResolvedValue({
          data: { code: 0 },
        });

        const editorData = [{ type: 'paragraph', data: {}, children: [] }];

        await chatRequest.insertContentToView('view-1', editorData);

        expect(mockAxiosInstance.post).toHaveBeenCalledWith(
          `/api/workspace/${workspaceId}/page-view/view-1/append-block`,
          { blocks: editorData }
        );
      });
    });

    describe('createViewWithContent', () => {
      it('should create new view with content', async () => {
        mockAxiosInstance.post.mockResolvedValue({
          data: { code: 0, data: { view_id: 'new-view-id' } },
        });

        const editorData = [{ type: 'paragraph', data: {}, children: [] }];

        const result = await chatRequest.createViewWithContent('parent-view', 'New Document', editorData);

        expect(mockAxiosInstance.post).toHaveBeenCalledWith(
          `/api/workspace/${workspaceId}/page-view`,
          expect.objectContaining({
            parent_view_id: 'parent-view',
            name: 'New Document',
            layout: expect.any(Number),
          })
        );
        expect(result).toEqual({ view_id: 'new-view-id' });
      });
    });
  });

  describe('Edge Cases', () => {
    it('should handle empty response data', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: null,
      });

      await expect(chatRequest.getCurrentUser()).rejects.toBeDefined();
    });

    it('should handle malformed response', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: { unexpected: 'format' },
      });

      await expect(chatRequest.getChatMessages()).rejects.toBeDefined();
    });

    it('should handle timeout errors', async () => {
      const timeoutError = new Error('timeout of 30000ms exceeded');
      (timeoutError as any).code = 'ECONNABORTED';

      mockAxiosInstance.get.mockRejectedValue(timeoutError);

      await expect(chatRequest.getChatMessages()).rejects.toThrow('timeout');
    });
  });
});
