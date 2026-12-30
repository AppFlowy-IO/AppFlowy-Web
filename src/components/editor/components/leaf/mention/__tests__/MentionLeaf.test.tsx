import { render, screen } from '@testing-library/react';

import { MentionType } from '@/application/types';

import { MentionLeaf } from '../MentionLeaf';

const mockMentionDatabase = jest.fn(({ title }: { title?: string }) => (
  <span data-testid='mention-database'>{title}</span>
));
const mockMentionPage = jest.fn(() => <span data-testid='mention-page' />);

jest.mock('slate-react', () => ({
  useReadOnly: () => false,
  useSlateStatic: () => ({ isElementReadOnly: () => false }),
}));

jest.mock('@/components/editor/components/leaf/leaf.hooks', () => ({
  useLeafSelected: () => ({ isSelected: false, select: jest.fn(), isCursorBefore: false }),
}));

jest.mock('@/components/editor/components/leaf/mention/MentionDatabase', () => ({
  __esModule: true,
  default: (props: { title?: string }) => mockMentionDatabase(props),
}));

jest.mock('@/components/editor/components/leaf/mention/MentionPage', () => ({
  __esModule: true,
  default: () => mockMentionPage(),
}));

jest.mock('@/components/editor/components/leaf/mention/MentionDate', () => () => null);
jest.mock('@/components/editor/components/leaf/mention/MentionExternalLink', () => () => null);
jest.mock('@/components/editor/components/leaf/mention/MentionPerson', () => ({ MentionPerson: () => null }));

describe('MentionLeaf database references', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders a titled database reference without requiring a row id', () => {
    render(
      <MentionLeaf
        mention={{
          type: MentionType.PageRef,
          page_id: 'database-view-id',
          database_id: 'database-id',
          database_view_id: 'database-view-id',
          data: { title: 'Project tracker' },
        }}
        text={{ text: '' }}
      >
        {' '}
      </MentionLeaf>
    );

    expect(screen.getByTestId('mention-database').textContent).toBe('Project tracker');
    expect(screen.queryByTestId('mention-page')).toBeNull();
  });

  it.each([undefined, 'Project tracker'])('resolves a desktop tab with only a view ID and optional name %s', (name) => {
    render(
      <MentionLeaf
        mention={{
          type: MentionType.PageRef,
          database_view_id: 'database-view-id',
          data: name ? { database_name: name } : undefined,
        }}
        text={{ text: '' }}
      >
        {' '}
      </MentionLeaf>
    );

    expect(screen.getByTestId('mention-database').textContent).toBe(name ?? '');
    expect(mockMentionDatabase).toHaveBeenCalledWith(expect.objectContaining({ databaseViewId: 'database-view-id' }));
    expect(screen.queryByTestId('mention-page')).toBeNull();
  });

  it('keeps legacy title-less database references on the page renderer', () => {
    render(
      <MentionLeaf
        mention={{
          type: MentionType.PageRef,
          page_id: 'database-view-id',
          database_id: 'database-id',
          database_view_id: 'database-view-id',
        }}
        text={{ text: '' }}
      >
        {' '}
      </MentionLeaf>
    );

    expect(screen.getByTestId('mention-page')).toBeTruthy();
    expect(screen.queryByTestId('mention-database')).toBeNull();
  });

  it('renders a desktop-authored database row reference without a database id', () => {
    render(
      <MentionLeaf
        mention={{
          type: MentionType.PageRef,
          page_id: 'database-view-id',
          row_id: 'row-id',
          data: { title: 'PRJ-001' },
        }}
        text={{ text: '' }}
      >
        {' '}
      </MentionLeaf>
    );

    expect(screen.getByTestId('mention-database').textContent).toBe('PRJ-001');
    expect(screen.queryByTestId('mention-page')).toBeNull();
  });
});
