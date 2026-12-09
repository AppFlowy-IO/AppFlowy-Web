import { render, screen, waitFor } from '@testing-library/react';

import { AnswerMd } from '@/components/chat/components/chat-messages/answer-md';
import type { ResolvedMessageSource } from '@/components/chat/components/chat-messages/message-sources';

const mockApplyMarkdown = jest.fn();

jest.mock('@appflowyinc/editor', () => ({
  EditorProvider: ({ children }: { children: React.ReactNode }) => children,
  Editor: () => <div data-testid='answer-editor' />,
  useEditor: () => ({ applyMarkdown: mockApplyMarkdown }),
}));

describe('AnswerMd', () => {
  beforeEach(() => {
    mockApplyMarkdown.mockClear();
  });

  it('applies citation-resolved markdown to the editor', async () => {
    const sources: ResolvedMessageSource[] = [
      {
        metadata: {
          citation_id: 'W2',
          id: 'https://example.com/kanban',
          name: 'https://example.com/kanban',
          source: 'web',
          title: 'Kanban Guide',
        },
        label: 'Kanban Guide',
      },
    ];

    render(<AnswerMd mdContent='Use a pull system [W2].' sources={sources} />);

    await waitFor(() => expect(mockApplyMarkdown).toHaveBeenCalledWith('Use a pull system 【Kanban Guide】.'));
  });

  it('refreshes a resolved citation title while keeping the editor mounted for streaming text', () => {
    const metadata = { citation_id: 'Q1', id: 'view', name: 'database_view_count', source: 'appflowy' };
    const { rerender } = render(<AnswerMd mdContent='3 [Q1]' sources={[{ metadata, label: 'Database' }]} />);
    const initialEditor = screen.getByTestId('answer-editor');

    rerender(<AnswerMd mdContent='3 employees [Q1]' sources={[{ metadata, label: 'Database' }]} />);
    expect(screen.getByTestId('answer-editor')).toBe(initialEditor);
    rerender(<AnswerMd mdContent='3 employees [Q1]' sources={[{ metadata, label: 'Employees' }]} />);
    expect(screen.getByTestId('answer-editor')).not.toBe(initialEditor);
    expect(mockApplyMarkdown).toHaveBeenLastCalledWith('3 employees 【Employees】');
  });
});
