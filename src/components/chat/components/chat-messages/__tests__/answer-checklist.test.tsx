import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { AnswerMd } from '@/components/chat/components/chat-messages/answer-md';
import type { ResolvedMessageSource } from '@/components/chat/components/chat-messages/message-sources';

// These tests draw answers with the real editor, whose own checkboxes ignore clicks.
const mockSubmitQuestion = jest.fn<Promise<boolean>, [string]>();
let mockSending = { questionSending: false, answerApplying: false };
let mockSelectionMode = false;

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/components/chat/chat/context', () => ({
  useChatContext: () => ({ selectionMode: mockSelectionMode }),
}));
jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  useMessagesHandlerContext: () => ({ ...mockSending, submitQuestion: mockSubmitQuestion }),
}));

const nextSteps = [
  'Next steps — pick one:',
  '- [ ] I can search the workspace for **Department**.',
  '- [x] I have counted the rows.',
  '- [ ] I can break the rows down by `Project Name`.  ',
  '',
  'Which would you like me to do?',
].join('\n');
const search = 'I can search the workspace for Department.';
const breakdown = 'I can break the rows down by Project Name.';

/** Lets the editor finish the update that it starts on its own. */
async function draw(content: JSX.Element) {
  const view = render(content);

  await act(async () => undefined);
  return {
    ...view,
    rerender: async (next: JSX.Element) => {
      view.rerender(next);
      await act(async () => undefined);
    },
  };
}

const option = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });
const sendButton = () => screen.queryByRole<HTMLButtonElement>('button', { name: 'chat.sendSelected' });
const ticks = () => screen.getAllByRole<HTMLInputElement>('checkbox').map(({ checked }) => checked);

describe('checkboxes in an answer', () => {
  beforeEach(() => {
    mockSubmitQuestion.mockReset().mockResolvedValue(true);
    mockSending = { questionSending: false, answerApplying: false };
    mockSelectionMode = false;
  });

  it('can be ticked and unticked without sending anything', async () => {
    await draw(<AnswerMd mdContent={nextSteps} finished />);
    expect(ticks()).toEqual([false, false]);
    expect(sendButton()).toBeNull();

    fireEvent.click(option(breakdown));
    expect(ticks()).toEqual([false, true]);
    expect(sendButton()).not.toBeNull();

    fireEvent.click(option(breakdown));
    expect(ticks()).toEqual([false, false]);
    expect(sendButton()).toBeNull();
    expect(mockSubmitQuestion).not.toHaveBeenCalled();
  });

  it('send the ticked step as the next question', async () => {
    await draw(<AnswerMd mdContent={nextSteps} finished />);
    fireEvent.click(option(breakdown));
    fireEvent.click(sendButton()!);

    expect(mockSubmitQuestion.mock.calls).toEqual([[breakdown]]);
    await waitFor(() => expect(ticks()).toEqual([false, false]));
    expect(sendButton()).toBeNull();
  });

  it('send several steps as a list in the order of the answer', async () => {
    await draw(<AnswerMd mdContent={nextSteps} finished />);
    fireEvent.click(option(breakdown));
    fireEvent.click(option(search));
    fireEvent.click(sendButton()!);

    expect(mockSubmitQuestion.mock.calls).toEqual([[`- ${search}\n- ${breakdown}`]]);
    await waitFor(() => expect(sendButton()).toBeNull());
  });

  it('send a step without the names of the sources it cites', async () => {
    const source = { metadata: { citation_id: 'R1', id: 'row', name: 'row', source: 'appflowy' }, label: 'Drone (A)' };
    const sources: ResolvedMessageSource[] = [source];
    const plan = '- [ ] Replace 【both】 batteries [R1].';
    const { container, rerender } = await draw(<AnswerMd mdContent={plan} sources={sources} finished />);

    expect(container.textContent).toContain('Replace 【both】 batteries 【Drone （A）】.');
    fireEvent.click(option('Replace 【both】 batteries.'));
    // A name that loads late keeps the tick.
    await rerender(<AnswerMd mdContent={plan} sources={[{ ...source, label: 'Drone B' }]} finished />);
    expect(container.textContent).toContain('Replace 【both】 batteries 【Drone B】.');
    fireEvent.click(sendButton()!);

    expect(mockSubmitQuestion.mock.calls).toEqual([['Replace 【both】 batteries.']]);
    await waitFor(() => expect(sendButton()).toBeNull());
  });

  it.each([
    ['is not sent', () => Promise.resolve(false)],
    ['cannot be sent', () => Promise.reject(new Error('offline'))],
  ])('stay ticked when the question %s', async (_, submit) => {
    mockSubmitQuestion.mockImplementation(submit);
    await draw(<AnswerMd mdContent={nextSteps} finished />);
    fireEvent.click(option(search));
    fireEvent.click(sendButton()!);
    await act(async () => undefined);

    expect(ticks()).toEqual([true, false]);
    expect(sendButton()).not.toBeNull();
  });

  it.each([
    ['another question is being sent', { questionSending: true, answerApplying: false }],
    ['another answer is being written', { questionSending: false, answerApplying: true }],
  ])('wait while %s', async (_, sending) => {
    const { rerender } = await draw(<AnswerMd mdContent={nextSteps} finished />);

    fireEvent.click(option(search));
    mockSending = sending;
    await rerender(<AnswerMd mdContent={nextSteps} finished />);

    expect(option(breakdown).disabled).toBe(true);
    expect(sendButton()!.disabled).toBe(true);
    fireEvent.click(sendButton()!);
    expect(mockSubmitQuestion).not.toHaveBeenCalled();
  });

  it('cannot be ticked while the answer is being written', async () => {
    const { container, rerender } = await draw(<AnswerMd mdContent='- [ ] Search' />);
    const editor = container.querySelector('[data-slate-editor]');

    expect(screen.queryByRole('checkbox')).toBeNull();
    await rerender(<AnswerMd mdContent='- [ ] Search the workspace' finished />);

    expect(option('Search the workspace').checked).toBe(false);
    expect(container.querySelector('[data-slate-editor]')).toBe(editor);
  });

  it('cannot be ticked while messages are being selected', async () => {
    const { rerender } = await draw(<AnswerMd mdContent={nextSteps} finished />);

    fireEvent.click(option(search));
    mockSelectionMode = true;
    await rerender(<AnswerMd mdContent={nextSteps} finished />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(sendButton()).toBeNull();

    mockSelectionMode = false;
    await rerender(<AnswerMd mdContent={nextSteps} finished />);
    expect(ticks()).toEqual([true, false]);
  });

  it('start unticked when the answer is replaced', async () => {
    const { rerender } = await draw(<AnswerMd mdContent={nextSteps} finished />);

    fireEvent.click(option(search));
    await rerender(<AnswerMd mdContent={'- [ ] Delete every row\n- [ ] Keep every row'} finished />);

    expect(option('Delete every row').checked).toBe(false);
    expect(ticks()).toEqual([false, false]);
    expect(sendButton()).toBeNull();
  });
});
