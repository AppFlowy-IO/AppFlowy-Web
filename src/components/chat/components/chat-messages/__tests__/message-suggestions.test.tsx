import { fireEvent, render, screen, within } from '@testing-library/react';

import { MessageSuggestions } from '../message-suggestions';

const mockSubmitQuestion = jest.fn().mockResolvedValue(true);
let mockQuestionSending = false;
let mockSelectionMode = false;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/chat/chat/context', () => ({
  useChatContext: () => ({ selectionMode: mockSelectionMode }),
}));
jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  useMessagesHandlerContext: () => ({ questionSending: mockQuestionSending, submitQuestion: mockSubmitQuestion }),
}));

function suggestions(...questions: string[]) {
  return { message_id: '11', items: questions.map((content) => ({ content })) };
}

describe('assistant follow-up actions', () => {
  beforeEach(() => {
    mockSubmitQuestion.mockClear();
    mockQuestionSending = false;
    mockSelectionMode = false;
  });

  it('shows unique nonblank model questions as plain text', () => {
    const question = 'Who owns <strong>North Pier</strong>?';
    const { rerender } = render(<MessageSuggestions suggestions={suggestions(question, '\n ', question)} />);
    const group = screen.getByRole('group', { name: 'chat.suggestion.title' });

    expect(within(group).getAllByRole('button')).toHaveLength(1);
    const button = within(group).getByRole('button', { name: question });

    expect(button.querySelector('strong')).toBeNull();
    rerender(<MessageSuggestions suggestions={suggestions(' ', '')} />);
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('submits the chosen follow-up verbatim once through the normal question handler', () => {
    const second = 'Who is next on the rota?';

    render(<MessageSuggestions suggestions={suggestions('When does the radio shift end?', second)} />);
    fireEvent.click(screen.getByRole('button', { name: second }));

    expect(mockSubmitQuestion).toHaveBeenCalledTimes(1);
    expect(mockSubmitQuestion).toHaveBeenCalledWith(second);
  });

  it('renders an unsupported server message as literal text without action controls', () => {
    const text = '<button>Show more</button> {"interaction":{"version":1,"kind":"quick_replies"}}';

    render(<MessageSuggestions suggestions={{ message_id: '11', items: [], fallbackText: text }} />);

    expect(screen.getByText(text).textContent).toBe(text);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(mockSubmitQuestion).not.toHaveBeenCalled();
  });

  it('blocks follow-up sends while a question is pending and hides actions in message selection mode', () => {
    const options = suggestions('Which task is open?');

    mockQuestionSending = true;
    const { rerender } = render(<MessageSuggestions suggestions={options} />);
    const button = screen.getByRole('button', { name: options.items[0].content });

    expect(button.hasAttribute('disabled')).toBe(true);
    fireEvent.click(button);
    expect(mockSubmitQuestion).not.toHaveBeenCalled();

    mockQuestionSending = false;
    mockSelectionMode = true;
    rerender(<MessageSuggestions suggestions={options} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
