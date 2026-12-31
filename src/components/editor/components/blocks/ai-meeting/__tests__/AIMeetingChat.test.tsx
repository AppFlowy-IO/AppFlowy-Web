import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import translations from '@/@types/translations/en.json';
import type { MeetingChatAnswer, MeetingChatClient } from '@/application/services/js-services/http/meeting-chat-api';

import { AIMeetingChat } from '../AIMeetingChat';

const mockT = (key: string) => key.split('.').reduce<unknown>(
  (current, part) => (current as Record<string, unknown>)?.[part], translations
);

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));

let mockCurrentSession = true;

jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ userId: 'one', generation: 1 }),
  isTokenSessionCurrent: () => mockCurrentSession,
}));

const resize = Object.getOwnPropertyDescriptor(window, 'ResizeObserver');
const client: jest.Mocked<MeetingChatClient> = { ask: jest.fn(), checkSource: jest.fn() };
const showTab = jest.fn();
const reply: MeetingChatAnswer = {
  answer: 'Annie will fix the shortcut.',
  sources: [{
    block_id: 'passage', meeting_section: 'transcript', revision: 'v1',
    speaker: { block_id: 'speaker', name: 'Annie', start_seconds: 403 },
  }],
  complete: true,
};
const firstQuestion = {
  source_id: 'row',
  meeting_block_id: 'meeting',
  question: 'Who owns it?',
  previous_questions: [],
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

function setup() {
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
        client={client}
      />
      <div data-block-id='passage'>Other meeting</div>
      <div className='ai-meeting-content' ref={contentRef}>
        <div data-block-type='ai_meeting_notes'><div data-block-id='passage'>Other section</div></div>
        <div data-block-type='ai_meeting_transcription'><div data-block-id='passage'>Original passage</div></div>
      </div>
    </>
  );

  return { ...view, input: open() };
}

function send(input: HTMLElement, question = firstQuestion.question) {
  fireEvent.change(input, { target: { value: question } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

describe('Private meeting questions', () => {
  it('limits follow-ups to three previous user questions and renders literal plain text', async () => {
    const { input, container } = setup();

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
      await screen.findByText(question);
    }

    expect(client.ask).toHaveBeenNthCalledWith(1, 'workspace', firstQuestion, expect.any(AbortSignal));
    expect(client.ask).toHaveBeenLastCalledWith('workspace', {
      ...firstQuestion, question: 'Five', previous_questions: ['Two', 'Three', 'Four'],
    }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByText(reply.answer)).toBeNull();
  });

  it('uses the localized insufficient evidence message for an answer with no sources', async () => {
    const { input } = setup();

    client.ask.mockResolvedValueOnce({ ...reply, sources: [] });
    send(input);
    expect(await screen.findByText(translations.document.aiMeeting.chat.insufficient)).toBeTruthy();
    expect(screen.queryByText(reply.answer)).toBeNull();
    expect(screen.queryByRole('button', { name: /Transcript/ })).toBeNull();
  });

  it('never opens another login’s private turns or sends them in a new question', async () => {
    const { input } = setup();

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

  it('shows the Send shortcut on sustained keyboard focus and closes it on blur', async () => {
    const { input } = setup();

    fireEvent.change(input, { target: { value: 'Who?' } });
    const button = screen.getByRole('button', { name: 'Send question' });

    expect(button.getAttribute('aria-keyshortcuts')).toBe('Enter');
    act(() => button.focus());
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect((await screen.findByRole('tooltip')).textContent).toBe('Send question (Enter)');
    act(() => input.focus());
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('repositions the trigger only when a resize pushes it outside the viewport', () => {
    setup();
    const trigger = screen.getByRole('button', { name: 'Ask AI' });

    trigger.scrollIntoView = jest.fn();
    fireEvent(window, new Event('resize'));
    expect(trigger.scrollIntoView).not.toHaveBeenCalled();
    jest.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({ top: 1100, bottom: 1140 } as DOMRect);
    fireEvent(window, new Event('resize'));
    expect(trigger.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('handles IME composition, newlines and UTF-8 byte boundaries', async () => {
    const { input } = setup();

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
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(client.ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    await screen.findByText(reply.answer);
    expect(client.ask).toHaveBeenCalledTimes(1);
  });

  it('checks the original turn and revision then highlights only the matching meeting passage', async () => {
    const { input } = setup();
    const passage = screen.getByText('Original passage');
    const focus = jest.spyOn(screen.getByRole('button', { name: 'Ask AI' }), 'focus');

    passage.scrollIntoView = jest.fn();
    send(input);
    await screen.findByText(reply.answer);
    send(input, 'Why?');
    await screen.findByText('Why?');
    fireEvent.click(screen.getAllByRole('button', { name: /Transcript · Annie · 06:43/ })[0]);
    await waitFor(() => expect(passage.classList.contains('highlight-block')).toBe(true));
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(passage.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(client.checkSource).toHaveBeenCalledWith('workspace', firstQuestion, reply.sources[0], expect.any(AbortSignal));
    expect(showTab).toHaveBeenCalledWith('transcript');
    expect(screen.queryByRole('dialog')).toBeNull();
    open();
    expect(screen.getAllByText(reply.answer)).toHaveLength(2);
  });

  it.each(['deleted', 'changed', 'revoked'])('discards answers when the passage was %s', async (reason) => {
    const { input } = setup();

    if (reason === 'deleted') screen.getByText('Original passage').remove();
    if (reason === 'changed') client.checkSource.mockResolvedValue(false);
    if (reason === 'revoked') client.checkSource.mockRejectedValue({ code: -2 });
    send(input);
    fireEvent.click(await screen.findByRole('button', { name: /Transcript · Annie/ }));
    expect((await screen.findByRole('alert')).textContent).toBe(translations.document.aiMeeting.chat.unavailable);
    expect(showTab).not.toHaveBeenCalled();
    expect(screen.queryByText(reply.answer)).toBeNull();
  });

  it('allows retry after transport failure but removes previous answers when access is lost', async () => {
    const { input } = setup();

    send(input);
    await screen.findByText(reply.answer);
    client.ask.mockRejectedValueOnce(new Error('private diagnostics')).mockRejectedValueOnce({ code: -2 });
    send(input, 'Why?');
    expect((await screen.findByRole('alert')).textContent).toBe(translations.document.aiMeeting.chat.failed);
    expect(screen.getByDisplayValue('Why?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    await screen.findByText(translations.document.aiMeeting.chat.unavailable);
    expect(screen.queryByText(reply.answer)).toBeNull();
    expect(screen.queryByDisplayValue('Why?')).toBeNull();
  });

  it.each(['Cancel', 'Close', 'unmount'])('aborts on %s and ignores a late result even when the client ignores abort', async (action) => {
    let finish!: (value: MeetingChatAnswer) => void;

    client.ask.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { input, unmount } = setup();

    send(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(client.ask).toHaveBeenCalledTimes(1);
    if (action === 'unmount') unmount();
    else fireEvent.click(screen.getByRole('button', { name: action }));
    expect(client.ask.mock.calls[0][2].aborted).toBe(true);
    if (action === 'Close') open();
    await act(async () => finish(reply));
    expect(screen.queryByText(reply.answer)).toBeNull();
  });
});
