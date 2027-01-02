import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';

import { Log } from '@/utils/log';

import { getAxios, initAPIService } from '../core';
import { coordinateMeeting, getMeetingStreamingToken, deleteMeetingTranscript, getMeetingParagraphs, getMeetingTranscript, getMeetingUsage, submitMeetingTranscript, uploadMeetingAudio } from '../meeting-api';
import { getMeetingChatSkills, getMeetingChatSuggestions, meetingChatClient } from '../meeting-chat-api';

jest.mock('@/application/session/token', () => ({
  captureTokenSession: jest.fn(() => ({ generation: 1, userId: 'test-user' })),
  getTokenParsed: () => ({
    access_token: 'test-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'test-user' },
  }),
  invalidToken: jest.fn(),
  invalidTokenForSession: jest.fn(),
  isTokenSessionCurrent: jest.fn(() => true),
}));
jest.mock('../gotrue', () => ({ initGrantService: jest.fn(), refreshToken: jest.fn() }));
jest.mock('@/utils/log', () => ({ Log: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

// Match the endpoint independently of optional query parameters.
function matchCloudPath(path: string): RegExp {
  const url = new URL(path, 'https://api.example.test').href;

  return new RegExp(`^${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\?.*)?$`);
}

describe('Flutter meeting HTTP contract', () => {
  let http: MockAdapter;
  let storage: MockAdapter;
  const signedUrl = 'https://storage.example.test/audio?signature=test';
  const downloadUrl = 'https://storage.example.test/audio/download';
  const signingPath = '/api/file_storage/workspace/create_presigned_url';

  beforeAll(() => {
    initAPIService({ baseURL: 'https://api.example.test', gotrueURL: 'https://auth.example.test', wsURL: 'wss://api.example.test/ws' });
    http = new MockAdapter(getAxios()!);
    storage = new MockAdapter(axios);
  });
  afterEach(() => { http.reset(); storage.reset(); });
  afterAll(() => { http.restore(); storage.restore(); });

  it('requests the localized skills once with workspace authentication and no meeting content', async () => {
    const signal = new AbortController().signal;
    const skills = ['recap', 'newDraft', 'tasks', 'detail'].map((id) => ({
      id, name: id, prompt: `Private prompt for ${id}`, ...(id === 'tasks' && { page_prompt: 'Include unchecked items' }),
    }));

    http.onGet(matchCloudPath('/api/ai/workspace/meeting-chat/skills')).reply(200, { code: 0, data: { skills } });
    await expect(getMeetingChatSkills('workspace', 'zh-TW', signal)).resolves.toEqual(skills);
    expect(http.history.get).toHaveLength(1);
    const [request] = http.history.get;

    expect(request.params).toEqual({ locale: 'zh-TW' });
    expect(request.headers?.Authorization).toBe('Bearer test-token');
    expect(request.signal).toBe(signal);
    expect(request.data).toBeUndefined();
    expect(JSON.stringify(jest.mocked(Log.debug).mock.calls)).not.toContain('Private prompt');
  });

  it('rejects a partial or malformed skills catalog as a unit', async () => {
    const base = ['recap', 'detail', 'tasks'].map((id) => ({ id, name: id, prompt: 'Draft' }));
    const [recap, detail, tasks] = base;
    const invalid = [
      null, {}, [], [recap, detail, { ...tasks, id: 'another' }], [...base, recap], [...base, null],
      [...base, { id: 'bad', name: ' ', prompt: 'Draft' }], [recap, detail, { ...tasks, page_prompt: 1 }],
      [recap, detail, { ...tasks, prompt: '字'.repeat(667) }],
      [...base, ...Array.from({ length: 10 }, (_, i) => ({ ...recap, id: `extra${i}` }))],
    ];

    for (const skills of invalid) {
      http.onGet(matchCloudPath('/api/ai/workspace/meeting-chat/skills')).replyOnce(200, { code: 0, data: { skills } });
      await expect(getMeetingChatSkills('workspace', 'en', new AbortController().signal)).resolves.toEqual([]);
    }
  });

  it.each(['page', 'database'] as const)('requests private localized %s suggestions without sending content', async (context) => {
    const signal = new AbortController().signal;
    const source = { workspaceId: 'workspace', sourceId: 'tab', context };
    const question = '最近更新了哪些任务？';

    http.onGet(matchCloudPath('/api/ai/workspace/meeting-chat/suggestions')).reply(200, {
      code: 0, data: { suggestions: [question] },
    });
    await expect(getMeetingChatSuggestions(source, 'zh-CN', signal)).resolves.toEqual([question]);
    expect(http.history.get[0].params).toEqual({
      context, source_id: 'tab', locale: 'zh-CN',
      ...(context === 'database' && { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    });
    expect(http.history.get[0].signal).toBe(signal);
    expect(http.history.post).toHaveLength(0);
    expect(JSON.stringify(jest.mocked(Log.debug).mock.calls)).not.toContain(question);
  });

  it('discards malformed, multi-line and oversized suggestions', async () => {
    const source = { workspaceId: 'workspace', sourceId: 'doc', context: 'page' as const };
    const signal = new AbortController().signal;

    for (const suggestions of [undefined, 'Question', [false, '  '], ['line\nbreak', '字'.repeat(700)], ['one', 'two', 'three']]) {
      http.onGet(matchCloudPath('/api/ai/workspace/meeting-chat/suggestions')).replyOnce(200, { code: 0, data: { suggestions } });
      await expect(getMeetingChatSuggestions(source, 'en', signal)).resolves.toEqual([]);
    }
  });

  it('posts only identifiers and user questions, never logging the answer or copying it to the source check', async () => {
    const signal = new AbortController().signal;
    const question = {
      source_id: 'row', meeting_block_id: 'meeting', question: 'Who owns it?', request_id: 'id', history_version: 'v1',
    };
    const source = { block_id: 'passage', meeting_section: 'notes', revision: 'rev' } as const;
    const reply = { answer: 'Private response', history_version: 'v2', sources: [source], complete: true };
    const endpoint = '/api/ai/workspace/meeting-chat';

    http.onPost(matchCloudPath(endpoint)).reply(200, { code: 0, data: reply });
    http.onPost(matchCloudPath(endpoint + '/source')).reply(200, { code: 0, data: { block_id: 'passage' } });
    await expect(meetingChatClient.ask('workspace', question, signal)).resolves.toEqual(reply);
    await expect(meetingChatClient.checkSource('workspace', question, source, signal)).resolves.toBe(true);
    expect(http.history.post[0].params).toEqual({ agent: 1 });
    expect(http.history.post[1].params).toBeUndefined();
    expect(http.history.post.map((request) => JSON.parse(request.data))).toEqual([
      question, { ...question, block_id: 'passage', revision: 'rev' },
    ]);
    expect(http.history.post.every((request) => request.signal === signal)).toBe(true);
    expect(JSON.stringify(jest.mocked(Log.debug).mock.calls)).not.toContain(reply.answer);
  });

  it('scopes private Meetings history to the workspace and rechecks the exact cited row', async () => {
    const signal = new AbortController().signal;
    const endpoint = '/api/ai/workspace/meeting-chat';
    const scope = { context: 'meetings', source_id: 'workspace' } as const;
    const question = { ...scope, question: 'What changed?', request_id: 'id', history_version: 'v1' };
    const source = {
      source_id: '68e65113-10f6-4d89-a773-7b608e43e5b9', view_id: '2d609eb9-e087-4cbc-a239-196c0e03d9fc',
      title: 'Kickoff', block_id: 'passage', revision: 'r1', meeting_block_id: 'meeting', meeting_section: 'notes',
    } as const;
    const metadata = {
      ...source, source_id: '96b1dec1-4432-4073-a9fa-a3563eeeede7', title: 'Review',
      meeting_block_id: undefined, meeting_section: 'database', block_id: '96b1dec1-4432-4073-a9fa-a3563eeeede7',
    } as const;
    const reply = { answer: 'Private answer', sources: [source, metadata], complete: true, history_version: 'v2' };
    const history = { version: 'v2', turns: [{ question: question.question, request_id: 'id', reply }] };

    http.onGet(matchCloudPath(endpoint + '/history')).reply(200, { code: 0, data: history });
    http.onPost(matchCloudPath(endpoint)).reply(200, { code: 0, data: reply });
    http.onPost(matchCloudPath(endpoint + '/source')).replyOnce(200, { code: 0, data: { block_id: source.block_id } });
    http.onPost(matchCloudPath(endpoint + '/source')).reply(200, { code: 0, data: { block_id: metadata.block_id } });
    http.onDelete(matchCloudPath(endpoint + '/history')).reply(200, { code: 0, data: { version: 'v3', turns: [] } });
    await expect(meetingChatClient.ask('workspace', question, signal)).resolves.toEqual(reply);
    await expect(meetingChatClient.history('workspace', scope, signal)).resolves.toEqual(history);
    const current = { ...question, history_version: history.version };

    await expect(meetingChatClient.checkSource('workspace', current, source, signal)).resolves.toBe(true);
    await expect(meetingChatClient.checkSource('workspace', current, metadata, signal)).resolves.toBe(true);
    await meetingChatClient.clear('workspace', scope, 'v2', signal);
    expect(http.history.get[0].params).toEqual(scope);
    expect(http.history.delete[0].params).toEqual({ ...scope, history_version: 'v2' });
    expect(http.history.post[0].params).toEqual({ agent: 1 });
    expect(http.history.post.map((req) => JSON.parse(req.data))).toEqual([
      question,
      { ...current, citation_source_id: source.source_id, block_id: source.block_id, revision: 'r1' },
      { ...current, citation_source_id: metadata.source_id, block_id: metadata.source_id, revision: 'r1' },
    ]);
    await expect(meetingChatClient.ask('workspace', { ...question, context: 'page' }, signal)).rejects.toThrow();
    await expect(meetingChatClient.history('workspace', { ...scope, context: 'page' }, signal)).rejects.toThrow();
  });

  it.each([
    { view_id: undefined }, { view_id: '../other' }, { source_id: '00000000-0000-0000-0000-000000000000' },
    { source_id: undefined }, { title: {} }, { title: '' }, { meeting_block_id: undefined },
    { meeting_section: 'database', meeting_block_id: undefined, block_id: '96b1dec1-4432-4073-a9fa-a3563eeeede7' },
  ])('rejects unsafe or incomplete cross-meeting citations (%j)', async (overrides) => {
    const source = {
      source_id: '68e65113-10f6-4d89-a773-7b608e43e5b9', view_id: '2d609eb9-e087-4cbc-a239-196c0e03d9fc',
      title: 'Kickoff', block_id: 'passage', revision: 'r1', meeting_block_id: 'meeting', meeting_section: 'notes', ...overrides,
    };
    const data = { answer: 'Private answer', sources: [source], complete: true, history_version: 'v2' };

    http.onPost(matchCloudPath('/api/ai/workspace/meeting-chat')).reply(200, { code: 0, data });
    await expect(meetingChatClient.ask('workspace', {
      context: 'meetings', source_id: 'workspace', question: 'What changed?', request_id: 'id', history_version: 'v1',
    }, new AbortController().signal)).rejects.toThrow('Invalid meeting chat response');
  });

  it.each(['meetings', 'page'] as const)('matches the %s history limit and evidence recheck budget', async (context) => {
    const endpoint = '/api/ai/workspace/meeting-chat';
    const scope = { context, source_id: context === 'meetings' ? 'workspace' : 'page' };
    const signal = new AbortController().signal;
    const reply = { answer: 'No matches', sources: [], complete: true };
    const turn = { question: 'What changed?', request_id: 'id', reply };
    const count = context === 'meetings' ? 6 : 30;
    const data = { version: 'v2', turns: Array(count).fill(turn) };

    http.onGet(matchCloudPath(endpoint + '/history')).replyOnce(200, { code: 0, data });
    await expect(meetingChatClient.history('workspace', scope, signal)).resolves.toEqual(data);
    expect(http.history.get[0].timeout).toBe(context === 'meetings' ? 90_000 : 15_000);
    data.turns.push(turn);
    http.onGet(matchCloudPath(endpoint + '/history')).replyOnce(200, { code: 0, data });
    await expect(meetingChatClient.history('workspace', scope, signal)).rejects.toThrow('Invalid meeting history');
  });

  it('keeps page history and proof separate from a meeting and transmits only selected block IDs', async () => {
    const signal = new AbortController().signal;
    const endpoint = '/api/ai/workspace/meeting-chat';
    const scope = { context: 'page', source_id: 'row' } as const;
    const question = { ...scope, question: 'What remains?', request_id: 'id', history_version: 'v1' };
    const source = { block_id: 'todo', revision: 'rev', meeting_section: 'page', checked: false } as const;
    const reply = { answer: 'Prepare a user statement', sources: [source], complete: true, history_version: 'v2' };

    http.onGet(matchCloudPath(endpoint + '/history')).reply(200, { code: 0, data: { version: 'v1', turns: [] } });
    http.onPost(matchCloudPath(endpoint)).reply(200, { code: 0, data: reply });
    http.onPost(matchCloudPath(endpoint + '/source')).reply(200, { code: 0, data: { block_id: source.block_id } });
    http.onDelete(matchCloudPath(endpoint + '/history')).reply(200, { code: 0, data: { version: 'v3', turns: [] } });
    await meetingChatClient.history('workspace', scope, signal);
    await meetingChatClient.ask('workspace', { ...question, selected_block_ids: ['todo'] }, signal);
    await meetingChatClient.checkSource('workspace', question, source, signal);
    await meetingChatClient.clear('workspace', scope, 'v2', signal);
    expect(http.history.get[0].params).toEqual(scope);
    expect(http.history.delete[0].params).toEqual({ ...scope, history_version: 'v2' });
    expect(http.history.post[0].params).toEqual({ agent: 1 });
    expect(http.history.post[1].params).toBeUndefined();
    expect(http.history.post.map((req) => JSON.parse(req.data))).toEqual([
      { ...question, selected_block_ids: ['todo'] }, { ...question, block_id: 'todo', revision: 'rev' },
    ]);
    await expect(meetingChatClient.ask('workspace', {
      ...question, context: undefined, meeting_block_id: 'meeting',
    }, signal)).rejects.toThrow('Invalid meeting chat response');
  });

  it.each([
    { timeZone: 'Asia/Shanghai', params: { timezone: 'Asia/Shanghai' } },
    { timeZone: 'UTC', params: { timezone: 'UTC' } },
    { timeZone: undefined, params: undefined },
    { timeZone: '', params: undefined },
    { timeZone: 'Etc/Unknown', params: undefined },
    { timeZone: '+08:00', params: undefined },
    { timeZone: new Error('Intl unavailable'), params: undefined },
  ])('sends only a resolved timezone as a database query parameter ($timeZone)', async ({ timeZone, params }) => {
    const signal = new AbortController().signal;
    const endpoint = '/api/ai/workspace/meeting-chat';
    const scope = { context: 'database', source_id: 'tab' } as const;
    const source = { block_id: 'adcc9dd5-2e1d-4288-bc7f-2ca00f02633e', revision: 'rev', meeting_section: 'database' };
    const reply = { answer: 'Open', sources: [source], complete: true };

    http.onPost(matchCloudPath(endpoint)).reply(200, { code: 0, data: reply });
    const options = jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(() => {
      if (timeZone instanceof Error) throw timeZone;
      return { timeZone } as Intl.ResolvedDateTimeFormatOptions;
    });

    try {
      await meetingChatClient.ask('workspace', {
        ...scope, question: 'Status?', previous_questions: ['Which row?'], request_id: 'id', history_version: 'local',
      }, signal);
    } finally {
      options.mockRestore();
    }

    expect(http.history.post[0].params).toEqual(params);
    expect(JSON.parse(http.history.post[0].data)).toEqual({
      ...scope, question: 'Status?', previous_questions: ['Which row?'],
    });
  });

  it('preserves task drafts in live and saved replies and rejects a task without a matching citation', async () => {
    const signal = new AbortController().signal;
    const endpoint = '/api/ai/workspace/meeting-chat';
    const scope = { source_id: 'row', meeting_block_id: 'meeting' };
    const question = { ...scope, request_id: 'id', question: 'Next steps?', history_version: 'v1', skill: 'tasks' as const };
    const task = { title: 'Share plans', source_block_id: 'passage', speaker: 'Taylor', due_date: '2027-01-10' };
    const source = { block_id: 'passage', meeting_section: 'transcript', revision: 'rev' };
    const reply = { answer: task.title, sources: [source], complete: true, tasks: [task], history_version: 'v2' };
    const history = { version: 'v2', turns: [{ ...question, reply }] };

    http.onPost(matchCloudPath(endpoint)).replyOnce(200, { code: 0, data: reply });
    http.onGet(matchCloudPath(endpoint + '/history')).reply(200, { code: 0, data: history });
    await expect(meetingChatClient.ask('workspace', question, signal)).resolves.toEqual(reply);
    expect(http.history.post[0].params).toBeUndefined();
    await expect(meetingChatClient.history('workspace', scope, signal)).resolves.toEqual(history);
    http.onPost(matchCloudPath(endpoint)).reply(200, { code: 0, data: { ...reply, sources: [] } });
    await expect(meetingChatClient.ask('workspace', question, signal)).rejects.toThrow('Invalid meeting chat response');
  });

  it('reads and clears only the saved meeting scope without logging questions or answers', async () => {
    const endpoint = '/api/ai/workspace/meeting-chat/history';
    const signal = new AbortController().signal;
    const scope = { source_id: 'row', meeting_block_id: 'meeting' };
    const turn = {
      request_id: 'id', question: 'Private question', skill: 'recap',
      reply: { answer: 'Private history answer', sources: [], complete: true },
    };
    const history = { version: 'v1', turns: [turn] };
    const cleared = { version: 'v2', turns: [] };

    http.onGet(matchCloudPath(endpoint)).reply(200, { code: 0, data: history });
    http.onDelete(matchCloudPath(endpoint)).reply(200, { code: 0, data: cleared });
    await expect(meetingChatClient.history('workspace', scope, signal)).resolves.toEqual(history);
    await expect(meetingChatClient.clear('workspace', scope, 'v1', signal)).resolves.toEqual(cleared);
    expect(http.history.get[0].params).toEqual(scope);
    expect(http.history.delete[0].params).toEqual({ ...scope, history_version: 'v1' });
    expect(JSON.stringify(jest.mocked(Log.debug).mock.calls)).not.toMatch(/Private question|Private history answer/);
  });

  it('rejects an incomplete saved exchange and a clear that returns private messages', async () => {
    const endpoint = '/api/ai/workspace/meeting-chat/history';
    const signal = new AbortController().signal;
    const scope = { source_id: 'doc', meeting_block_id: 'meeting' };
    const turn = { request_id: 'id', question: 'Q?', reply: { answer: 'A', sources: [], complete: true } };

    http.onGet(matchCloudPath(endpoint)).reply(200, { code: 0, data: { version: 'v1', turns: [{ ...turn, request_id: null }] } });
    http.onDelete(matchCloudPath(endpoint)).reply(200, { code: 0, data: { version: 'v1', turns: [turn] } });
    await expect(meetingChatClient.history('workspace', scope, signal)).rejects.toThrow();
    await expect(meetingChatClient.clear('workspace', scope, 'v1', signal)).rejects.toThrow();
  });

  it('rejects a malformed answer and refuses to navigate to a substituted passage', async () => {
    const signal = new AbortController().signal;
    const question = { source_id: 'doc', meeting_block_id: 'meeting', question: 'What changed?', request_id: 'id', history_version: 'v1' };
    const source = { block_id: 'original', meeting_section: 'summary', revision: 'rev' } as const;
    const endpoint = '/api/ai/workspace/meeting-chat';

    http.onPost(matchCloudPath(endpoint)).reply(200, { code: 0, data: { answer: 'Missing sources' } });
    http.onPost(matchCloudPath(endpoint + '/source')).reply(200, { code: 0, data: { block_id: 'other' } });
    await expect(meetingChatClient.ask('workspace', question, signal)).rejects.toThrow();
    await expect(meetingChatClient.checkSource('workspace', question, source, signal)).resolves.toBe(false);
  });

  it('sends a web recording session to the workspace coordinator and token issuer only when present', async () => {
    const session = '55cf2d31-900a-4fb7-b155-82f77e2671e0';
    const signal = new AbortController().signal;

    http
      .onPost(matchCloudPath('/api/meeting/workspace/v2/coordinate'))
      .reply(200, { code: 0, data: { status: 'granted', ttl_seconds: 90 } });
    http
      .onPost(matchCloudPath('/api/meeting/workspace/v2/streaming-token'))
      .reply(200, { code: 0, data: { token: 'test' } });
    await expect(coordinateMeeting('workspace', session, { action: 'acquire' }, signal)).resolves.toEqual({
      status: 'granted',
      ttl_seconds: 90,
    });
    await getMeetingStreamingToken('workspace', signal, session);
    await getMeetingStreamingToken('workspace', signal);
    expect(http.history.post[0].signal).toBe(signal);
    expect(JSON.parse(http.history.post[0].data)).toEqual({ action: 'acquire', client: 'web', session_id: session });
    expect(JSON.parse(http.history.post[1].data)).toHaveProperty('recording_session_id', session);
    expect(JSON.parse(http.history.post[2].data)).not.toHaveProperty('recording_session_id');
  });

  it('uploads large audio via Flutter’s signed storage flow and returns the download URL without exposing AppFlowy auth to storage', async () => {
    // Matches the size that received HTTP 413 on the old direct-upload route.
    const file = new File([new Uint8Array(14_503_600)], 'youtube.m4a', { type: 'audio/mp4' });
    const onProgress = jest.fn();
    const controller = new AbortController();

    http.onPost(matchCloudPath(signingPath)).reply((request) => {
      expect(JSON.parse(request.data)).toEqual({
        content_length: file.size,
        file_key_prefix: 'audio_file_transcription',
        content_type: 'audio/mp4',
      });
      expect(request.headers?.Authorization).toBe('Bearer test-token');
      expect(request.headers?.['x-transcription-duration']).toBeUndefined();
      expect(request.signal).toBe(controller.signal);
      return [200, { code: 0, data: { upload_url: signedUrl, download_url: downloadUrl } }];
    });
    storage.onPut(signedUrl).reply((request) => {
      expect(request.data).toBe(file);
      expect(request.headers?.['Content-Type']).toBe('audio/mp4');
      expect(request.headers?.Authorization).toBeUndefined();
      expect(request.headers?.['x-transcription-duration']).toBeUndefined();
      expect(request.signal).toBe(controller.signal);
      request.onUploadProgress?.({ loaded: file.size / 2, total: file.size, bytes: file.size / 2, lengthComputable: true });
      request.onUploadProgress?.({ loaded: file.size, total: file.size, bytes: file.size / 2, lengthComputable: true });
      return [200, ''];
    });
    await expect(uploadMeetingAudio('workspace', file, controller.signal, onProgress)).resolves.toBe(downloadUrl);
    expect(onProgress.mock.calls).toEqual([[0.5], [1]]);
    expect(http.history.post).toHaveLength(1);
    const requestUrl = new URL(http.history.post[0].url!, http.history.post[0].baseURL);

    expect(requestUrl.pathname).toBe(signingPath);
    expect(requestUrl.searchParams.has('server_restore_id')).toBe(false);
    expect(storage.history.put).toHaveLength(1);
  });

  it('signs and uploads a file with an unknown MIME type consistently and supports empty 204 storage responses', async () => {
    const file = new File(['recording'], 'meeting.wav');

    http.onPost(matchCloudPath(signingPath)).reply((request) => {
      expect(JSON.parse(request.data).content_type).toBe('application/octet-stream');
      return [200, { code: 0, data: { upload_url: signedUrl, download_url: downloadUrl } }];
    });
    storage.onPut(signedUrl).reply((request) => {
      expect(request.headers?.['Content-Type']).toBe('application/octet-stream');
      return [204];
    });
    await expect(uploadMeetingAudio('workspace', file)).resolves.toBe(downloadUrl);
  });

  it('preserves a signed URL request failure without sending bytes to storage or the direct-upload route', async () => {
    http.onPost(matchCloudPath(signingPath)).reply(200, { code: 1129, message: 'Allowance resets tomorrow' });
    await expect(uploadMeetingAudio('workspace', new File(['audio'], 'meeting.m4a')))
      .rejects.toMatchObject({
        code: 1129,
        message: 'This workspace has reached its transcription limit.',
        diagnosticMessage: 'Allowance resets tomorrow',
      });
    expect(storage.history.put).toHaveLength(0);
    expect(http.history.post).toHaveLength(1);
  });

  it.each([
    {},
    { upload_url: signedUrl },
    { download_url: downloadUrl },
  ])('does not upload when either signed URL is missing (%j)', async (data) => {
    http.onPost(matchCloudPath(signingPath)).reply(200, { code: 0, data });
    await expect(uploadMeetingAudio('workspace', new File(['audio'], 'meeting.m4a'))).rejects.toThrow('Unable to obtain audio upload URL');
    expect(storage.history.put).toHaveLength(0);
  });

  it('obtains a fresh signed URL when retrying a failed storage upload', async () => {
    const refreshedUrl = `${signedUrl}-refreshed`;
    const file = new File(['audio'], 'meeting.m4a', { type: 'audio/mp4' });

    http.onPost(matchCloudPath(signingPath)).replyOnce(200, { code: 0, data: { upload_url: signedUrl, download_url: downloadUrl } });
    storage.onPut(signedUrl).replyOnce(403, 'RequestExpired');
    await expect(uploadMeetingAudio('workspace', file)).rejects.toMatchObject({ response: { status: 403 } });
    http.onPost(matchCloudPath(signingPath)).replyOnce(200, { code: 0, data: { upload_url: refreshedUrl, download_url: downloadUrl } });
    storage.onPut(refreshedUrl).replyOnce(200, '');
    await expect(uploadMeetingAudio('workspace', file)).resolves.toBe(downloadUrl);
    expect(http.history.post).toHaveLength(2);
    expect(storage.history.put.map((request) => request.url)).toEqual([signedUrl, refreshedUrl]);
  });

  it('does not start storage upload after cancellation while requesting the signed URL', async () => {
    const controller = new AbortController();

    http.onPost(matchCloudPath(signingPath)).reply(() => {
      controller.abort();
      return [200, { code: 0, data: { upload_url: signedUrl, download_url: downloadUrl } }];
    });
    await expect(uploadMeetingAudio('workspace', new File(['audio'], 'meeting.m4a'), controller.signal)).rejects.toBeTruthy();
    expect(storage.history.put).toHaveLength(0);
  });

  it('submits Flutter’s JSON model request and exact duration without a second billing call', async () => {
    const body = { audio_url: 'https://cdn.example.com/file', speaker_labels: true, speech_models: ['assemblyai-stt-3-7', 'universal-2'], language_detection: true };

    http.onPost(matchCloudPath('/api/meeting/workspace/v2/transcribe-audio')).reply((request) => {
      expect(JSON.parse(request.data)).toEqual(body);
      expect(request.headers?.['x-transcription-duration']).toBe('90');
      return [200, { code: 0, data: { id: 'job', status: 'queued' } }];
    });
    await expect(submitMeetingTranscript('workspace', body, 90)).resolves.toMatchObject({ id: 'job' });
    expect(http.history.post).toHaveLength(1);
  });

  it('uses Cloud’s workspace usage endpoint with auth, including without hosted billing', async () => {
    http.onGet(matchCloudPath('/api/workspace/workspace/usage-and-limit')).reply(200, { code: 0, data: { ai_transcription_seconds: 120, ai_transcription_seconds_limit: 1800 } });
    await expect(getMeetingUsage('workspace')).resolves.toMatchObject({ ai_transcription_seconds: 120 });
    expect(http.history.get[0].headers?.Authorization).toBe('Bearer test-token');
  });

  it('encodes workspace and transcript IDs on fetch and cancellation endpoints', async () => {
    http.onGet(matchCloudPath('/api/meeting/work%2Fspace/v2/get-transcript/job%2Fid')).reply(200, { code: 0, data: { id: 'job/id', status: 'completed', text: 'Private transcript' } });
    http.onGet(matchCloudPath('/api/meeting/work%2Fspace/v2/get-paragraphs/job%2Fid')).reply(200, { code: 0, data: { paragraphs: [] } });
    http.onDelete(matchCloudPath('/api/meeting/work%2Fspace/v2/delete-transcript/job%2Fid')).reply(200, { code: 0 });
    expect((await getMeetingTranscript('work/space', 'job/id')).text).toBe('Private transcript');
    expect(await getMeetingParagraphs('work/space', 'job/id')).toEqual({ paragraphs: [] });
    await expect(deleteMeetingTranscript('work/space', 'job/id')).resolves.toBeUndefined();
  });

  it('preserves quota codes and server-declared public reset guidance', async () => {
    http.onPost(matchCloudPath('/api/meeting/workspace/v2/transcribe-audio')).reply(200, {
      code: 1129,
      message: 'Internal quota diagnostic',
      user_error: {
        schema_version: 1,
        reason: 'TRANSCRIPTION_LIMIT_REACHED',
        locale: 'en',
        message: 'Allowance resets tomorrow',
      },
    });
    await expect(submitMeetingTranscript('workspace', { audio_url: 'https://example.com/a.mp3', speaker_labels: true, speech_models: ['assemblyai-stt-3-7'] }, 0))
      .rejects.toMatchObject({ code: 1129, message: 'Allowance resets tomorrow', diagnosticMessage: 'Internal quota diagnostic' });
  });

  it('forwards abort signals to the HTTP client', async () => {
    const controller = new AbortController();

    controller.abort();
    await expect(getMeetingTranscript('workspace', 'job', controller.signal)).rejects.toBeTruthy();
    expect(http.history.get).toHaveLength(0);
  });
});
