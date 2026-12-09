import { render, screen, waitFor, fireEvent } from '@testing-library/react';

import { resolveCitationMarkdown } from '@/components/chat/components/chat-messages/citation-markdown';
import MessageSources, {
  getAppFlowySourceTarget,
  getMessageSourceLabel,
  getSafeWebSourceUrl,
  ResolvedMessageSources,
  useResolvedMessageSources,
} from '@/components/chat/components/chat-messages/message-sources';
import { ChatMessageMetadata } from '@/components/chat/types';

const mockGetView = jest.fn();
const mockOpenView = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { sourceCount?: number; index?: string | number }) => {
      if (key === 'chat.sources.label') return `${options?.sourceCount ?? 0} sources`;
      if (key === 'grid.formula.untitledRow') return `Row ${options?.index}`;
      if (key === 'tooltip.viewDataBase') return 'View database';

      return key;
    },
  }),
}));

jest.mock('@/components/chat/provider/view-loader-provider', () => ({
  useViewLoader: () => ({ getView: mockGetView }),
}));

jest.mock('@/components/chat/chat/context', () => ({
  useChatContext: () => ({ onOpenView: mockOpenView }),
}));

describe('message sources', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([{}, null, undefined])('opens an uncited saved answer with legacy metadata %p', (metadata) => {
    render(<MessageSources sources={metadata} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(mockGetView).not.toHaveBeenCalled();
  });

  it('prefers the web result title and keeps the URL as its target', () => {
    const source = {
      id: 'https://example.com/article',
      name: 'https://example.com/article',
      source: 'web',
      title: 'Example article',
      citation_id: 'W1',
    };

    expect(getMessageSourceLabel(source)).toBe('Example article');
    expect(getSafeWebSourceUrl(source)).toBe('https://example.com/article');
  });

  it('rejects unsafe web source protocols', () => {
    expect(
      getSafeWebSourceUrl({
        id: 'javascript:alert(1)',
        name: 'unsafe',
        source: 'web',
      })
    ).toBeNull();
  });

  it('keeps legacy source names when no title is available', () => {
    expect(
      getMessageSourceLabel({
        id: 'page-id',
        name: 'Roadmap',
        source: 'appflowy',
      })
    ).toBe('Roadmap');
  });

  it('hides explicitly unused search hits while preserving cited and legacy sources', () => {
    const unused = { id: 'unrelated', name: 'Unused hit', source: 'appflowy', citation_id: 'M4', cited: false };
    const used = { id: 'cited', name: 'Cited page', title: 'Cited page', source: 'appflowy', cited: true };
    const legacy = { id: 'old', name: 'Old page', title: 'Old page', source: 'appflowy' };

    const { rerender } = render(<MessageSources sources={[unused, used, legacy]} />);

    expect(screen.getByRole('button', { name: '2 sources' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cited page' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Old page' })).toBeTruthy();
    expect(screen.queryByText('Unused hit')).toBeNull();
    expect(mockGetView).not.toHaveBeenCalled();
    rerender(<MessageSources sources={[unused]} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders a web source as a safe external link without loading a workspace view', () => {
    render(
      <MessageSources
        sources={[
          {
            id: 'https://example.com/article',
            name: 'https://example.com/article',
            source: 'web',
            title: 'Example article',
          },
        ]}
      />
    );

    const link = screen.getByRole('link', { name: 'Example article' });

    expect(link.getAttribute('href')).toBe('https://example.com/article');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(mockGetView).not.toHaveBeenCalled();
  });

  it('opens AppFlowy sources by object ID', async () => {
    mockGetView.mockResolvedValue({ name: 'Loaded roadmap' });
    render(
      <MessageSources
        sources={[
          {
            id: 'page-id',
            name: 'Roadmap',
            source: 'appflowy',
          },
        ]}
      />
    );

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Loaded roadmap' })).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Loaded roadmap' }));
    expect(mockOpenView).toHaveBeenCalledWith('page-id');
  });

  it('opens cited database rows through their owning database view', async () => {
    const source = {
      id: 'row-document-id',
      name: 'Roadmap row',
      source: 'appflowy',
      title: 'Roadmap row',
      database_id: 'database-id',
      database_view_id: 'database-view-id',
      database_row_id: 'database-row-id',
    };

    expect(getAppFlowySourceTarget(source)).toEqual({
      viewId: 'database-view-id',
      rowId: 'database-row-id',
    });

    render(<MessageSources sources={[source]} />);

    expect(mockGetView).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Roadmap row' }));
    expect(mockOpenView).toHaveBeenCalledWith('database-view-id', 'database-row-id');
  });
  it('groups document passages by destination while preserving every inline citation and both same-named pages', () => {
    function Answer({ sources }: { sources: ChatMessageMetadata[] }) {
      const resolved = useResolvedMessageSources(sources);

      return (
        <>
          <p>{resolveCitationMarkdown('[M1] [M2] [M3]', resolved)}</p>
          <ResolvedMessageSources sources={resolved} />
        </>
      );
    }

    const passage = { id: 'page-a', name: 'document', source: 'appflowy', title: 'Meeting notes' };

    render(
      <Answer
        sources={[
          { ...passage, citation_id: 'M1' },
          { ...passage, source: '', citation_id: 'M2' },
          { ...passage, id: 'page-b', citation_id: 'M3' },
        ]}
      />
    );

    expect(screen.getByText('【Meeting notes】 【Meeting notes】 【Meeting notes】')).not.toBeNull();
    expect(screen.getByRole('button', { name: '2 sources' })).not.toBeNull();
    const pages = screen.getAllByRole('button', { name: 'Meeting notes' });

    expect(pages).toHaveLength(2);
    pages.forEach((page) => fireEvent.click(page));
    expect(mockOpenView.mock.calls).toEqual([['page-a'], ['page-b']]);
  });

  it('groups related rows under each database view and keeps every distinct row and view route', async () => {
    mockGetView.mockImplementation(async (id: string) => ({ name: id === 'grid' ? 'Grid' : 'Linked grid' }));
    const row = {
      id: 'obj-a',
      source: 'appflowy',
      name: 'database_row',
      database_view_id: 'grid',
      database_row_id: 'a',
    };
    const sources = [
      { ...row, citation_id: 'R1' },
      { ...row, id: 'older-row-object', citation_id: 'R2' },
      { ...row, id: 'obj-b', database_row_id: 'b', title: 'Budget approval', citation_id: 'R3' },
      { id: 'grid', name: 'database_view_count', source: 'appflowy', database_view_id: 'grid', citation_id: 'Q1' },
      { ...row, database_view_id: 'linked-grid', citation_id: 'R4' },
    ];

    render(<MessageSources sources={sources} />);

    expect(screen.getByRole('button', { name: '2 sources' })).not.toBeNull();
    const menu = await screen.findByRole('button', { name: 'Grid' });

    for (const label of ['Row R1', 'Budget approval', 'View database']) {
      fireEvent.keyDown(menu, { key: 'ArrowDown' });
      expect(screen.getAllByRole('menuitem')).toHaveLength(3);
      fireEvent.click(screen.getByRole('menuitem', { name: label }));
    }

    fireEvent.click(screen.getByRole('button', { name: 'Linked grid' }));
    expect(mockOpenView.mock.calls).toEqual([['grid', 'a'], ['grid', 'b'], ['grid'], ['linked-grid', 'a']]);
  });

  it('shows the owning view name when multiple named rows are the only sources', async () => {
    mockGetView.mockResolvedValue({ name: 'Experiments' });
    const row = { name: 'database_row', source: 'appflowy', database_view_id: 'view', database_row_id: 'row-a' };

    render(
      <MessageSources
        sources={[
          { ...row, id: 'row-a', title: 'First experiment' },
          { ...row, id: 'row-b', database_row_id: 'row-b', title: 'Second experiment' },
        ]}
      />
    );

    expect(await screen.findByRole('button', { name: 'Experiments' })).not.toBeNull();
    expect(mockGetView).toHaveBeenCalledTimes(1);
  });

  it('groups equivalent web URLs and retains distinct fragments, local files and AppFlowy targets', () => {
    const url = 'https://example.test';
    const web = { id: url, name: 'Article', title: 'Article', source: 'web' };
    const file = { id: url, name: 'Article', title: 'Article', source: 'local_file' };

    render(
      <MessageSources
        sources={[
          web,
          { ...web, id: `${url}/` },
          { ...web, id: `${url}/#notes` },
          file,
          file,
          { ...file, id: 'file-b' },
          { ...file, source: 'appflowy' },
        ]}
      />
    );

    expect(screen.getByRole('button', { name: '5 sources' })).not.toBeNull();
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([`${url}/`, `${url}/#notes`]);
    expect(
      screen.getAllByRole('button', { name: 'Article' }).filter((chip) => chip.hasAttribute('disabled'))
    ).toHaveLength(2);
  });
});
