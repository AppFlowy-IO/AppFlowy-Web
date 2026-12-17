import { render, screen, waitFor } from '@testing-library/react';

import { AnswerMd } from '@/components/chat/components/chat-messages/answer-md';
import type { ResolvedMessageSource } from '@/components/chat/components/chat-messages/message-sources';

const mockApplyMarkdown = jest.fn();
const mockEditor = { applyMarkdown: mockApplyMarkdown };
let mockText = '';

// Like the real editor, this one keeps its instance and shows new Markdown only once it is drawn again.
jest.mock('@appflowyinc/editor', () => ({
  EditorProvider: ({ children }: { children: React.ReactNode }) => children,
  Editor: () => <div data-testid='answer-editor'>{mockText}</div>,
  useEditor: () => mockEditor,
}));

describe('AnswerMd', () => {
  beforeEach(() => {
    mockText = '';
    mockApplyMarkdown.mockReset().mockImplementation((markdown: string) => {
      mockText = markdown;
    });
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

  it('shows streamed text and a newly resolved citation title in the editor already on screen', () => {
    const metadata = { citation_id: 'Q1', id: 'view', name: 'database_view_count', source: 'appflowy' };
    const { rerender } = render(<AnswerMd mdContent='3 [Q1]' sources={[{ metadata, label: 'Database' }]} />);
    const editor = screen.getByTestId('answer-editor');

    expect(editor.textContent).toBe('3 【Database】');
    rerender(<AnswerMd mdContent='3 employees [Q1]' sources={[{ metadata, label: 'Database' }]} />);
    expect(editor.textContent).toBe('3 employees 【Database】');
    // A name that loads after the answer must not blank the answer or move the page.
    rerender(<AnswerMd mdContent='3 employees [Q1]' sources={[{ metadata, label: 'Employees' }]} />);
    expect(editor.textContent).toBe('3 employees 【Employees】');
    expect(screen.getByTestId('answer-editor')).toBe(editor);
  });
});
