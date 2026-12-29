import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { useEffect, useRef, useState } from 'react';

import en from '@/@types/translations/en.json';
import fr from '@/@types/translations/fr-FR.json';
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

const mockI18n = createInstance();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockI18n.t }),
}));

jest.mock('@/components/chat/provider/view-loader-provider', () => ({
  useViewLoader: () => ({ getView: mockGetView }),
}));

jest.mock('@/components/chat/chat/context', () => ({
  useChatContext: () => ({ onOpenView: mockOpenView }),
}));

describe('message sources', () => {
  beforeAll(async () => {
    await mockI18n.init({ lng: 'en', fallbackLng: 'en', resources: {
      en: { translation: en }, 'fr-FR': { translation: fr },
    } });
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    mockOpenView.mockReset();
    await mockI18n.changeLanguage('en');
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

  it('hides explicitly unused search hits while preserving cited and legacy sources', async () => {
    const unused = { id: 'unrelated', name: 'Unused hit', source: 'appflowy', citation_id: 'M4', cited: false };
    const used = { id: 'cited', name: 'Cited page', title: 'Cited page', source: 'appflowy', cited: true };
    const legacy = { id: 'old', name: 'Old page', title: 'Old page', source: 'appflowy' };

    const { rerender } = render(<MessageSources sources={[unused, used, legacy]} />);

    expect(screen.getByRole('button', { name: '2 sources found' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cited page' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Old page' })).toBeTruthy();
    expect(screen.queryByText('Unused hit')).toBeNull();
    await waitFor(() => expect(mockGetView.mock.calls).toEqual([['old', false, 'silent']]));
    expect(within(screen.getByRole('button', { name: 'Cited page' })).getByTestId('source-icon-document')).toBeTruthy();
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

  it.each([
    ['database_view_count', 'en', 'Database', '1 source found', '2 sources found'],
    ['database_view_count', 'fr-FR', 'Base de données', '1 source trouvée', '2 sources trouvées'],
    ['database_field_values', 'en', 'Database', '1 source found', '2 sources found'],
    ['database_field_values', 'fr-FR', 'Base de données', '1 source trouvée', '2 sources trouvées'],
    ['database_field_sum', 'en', 'Database', '1 source found', '2 sources found'],
    ['database_value_count', 'en', 'Database', '1 source found', '2 sources found'],
  ])('uses a readable %s citation and a localized count in %s', async (kind, language, fallback, one, other) => {
    await mockI18n.changeLanguage(language);
    let releaseTab!: () => void;
    const tab = new Promise((resolve) => {
      releaseTab = () => resolve({ name: 'Grid', parent_view_id: 'container', extra: { database_id: 'db' } });
    });

    mockGetView.mockImplementation((id: string) => id === 'view' ? tab : Promise.resolve({
      name: 'employees', extra: { database_id: 'db', is_database_container: true },
    }));
    const source = { id: 'view', database_view_id: 'view', name: kind, citation_id: 'Q1', source: 'appflowy' };
    const web = { id: 'https://example.test', name: 'News', source: 'web' };

    function Answer({ sources }: { sources: ChatMessageMetadata[] }) {
      const resolved = useResolvedMessageSources(sources);

      return (
        <>
          <p>{resolveCitationMarkdown('3 employees [Q1]', resolved)}</p>
          <ResolvedMessageSources sources={resolved} />
        </>
      );
    }

    const { rerender } = render(<Answer sources={[source]} />);

    expect(screen.getByText(`3 employees 【${fallback}】`)).toBeTruthy();
    expect(screen.getByRole('button', { name: one })).toBeTruthy();
    releaseTab();
    expect(await screen.findByText('3 employees 【employees】')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'employees' }));
    expect(mockOpenView).toHaveBeenCalledWith('view');
    await act(async () => { rerender(<Answer sources={[source, web]} />); });
    expect(screen.getByRole('button', { name: other })).toBeTruthy();
  });

  it.each([
    [undefined],
    [{ name: 'Project notes', extra: {} }],
    [{ name: 'Another database', extra: { is_database_container: true, database_id: 'another' } }],
  ])('keeps the cited tab label when its parent is unavailable or belongs to another page', async (parent) => {
    mockGetView.mockImplementation(async (id: string) => id === 'view'
      ? { name: 'Archived employees', parent_view_id: 'parent', extra: { database_id: 'db' } }
      : parent);
    render(<MessageSources sources={[{
      id: 'view', database_view_id: 'view', name: 'database_view_count', source: 'appflowy',
    }]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Archived employees' }));
    expect(mockOpenView).toHaveBeenCalledWith('view');
  });

  it('resolves saved tab captions to one container label and opens the cited tab', async () => {
    mockGetView.mockImplementation(async (id: string) => id === 'tab'
      ? { name: 'Grid', parent_view_id: 'directory', extra: { database_id: 'db' } }
      : { name: 'employees', extra: { is_database_container: true, database_id: 'db' } });
    const tab = { id: 'tab', title: 'Grid', source: 'appflowy', database_view_id: 'tab' };

    render(<MessageSources sources={[
      { ...tab, name: 'database_view_count', citation_id: 'Q1' },
      { ...tab, name: 'database_field_values', citation_id: 'F1' },
    ]} />);

    fireEvent.click(await screen.findByRole('button', { name: 'employees' }));
    expect(screen.getByRole('button', { name: '1 source found' })).toBeTruthy();
    expect(mockGetView.mock.calls.map(([id]) => id)).toEqual(['tab', 'directory']);
    expect(mockOpenView).toHaveBeenCalledWith('tab');
  });

  it('labels a legacy row citation when its owning view has no readable title', async () => {
    mockGetView.mockResolvedValue(undefined);
    render(<MessageSources sources={[{
      id: 'row', source: 'appflowy', name: 'database_row', citation_id: 'R4',
      database_view_id: 'view', database_row_id: 'row',
    }]} />);
    const row = await screen.findByRole('button', { name: 'Row R4' });

    fireEvent.click(row);
    expect(mockGetView).toHaveBeenCalledWith('view', false, 'silent');
    expect(mockOpenView).toHaveBeenCalledWith('view', 'row');
    expect(screen.queryByText('database_row')).toBeNull();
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
    expect(within(screen.getByRole('button', { name: 'Roadmap row' })).getByTestId('source-icon-database')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Roadmap row' }));
    expect(mockOpenView).toHaveBeenCalledWith('database-view-id', 'database-row-id');
  });
  it('recognizes a saved database citation from its workspace view when legacy metadata only names the page', async () => {
    mockGetView.mockResolvedValue({ name: 'Departments', layout: 1 });
    render(<MessageSources sources={[{ id: 'departments', source: 'appflowy', name: 'Departments', title: 'Departments' }]} />);
    const chip = screen.getByRole('button', { name: 'Departments' });

    expect(await within(chip).findByTestId('source-icon-database')).toBeTruthy();
    fireEvent.click(chip);
    expect(mockOpenView).toHaveBeenCalledWith('departments');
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
    expect(screen.getByRole('button', { name: '2 sources found' })).not.toBeNull();
    const pages = screen.getAllByRole('button', { name: 'Meeting notes' });

    expect(pages).toHaveLength(2);
    pages.forEach((page) => fireEvent.click(page));
    expect(mockOpenView.mock.calls).toEqual([['page-a'], ['page-b']]);
  });

  it('groups related rows under each database view and keeps every distinct row and view route', async () => {
    mockGetView.mockImplementation(async (id: string) => {
      if (id === 'grid') return { name: 'Grid', parent_view_id: 'container', extra: { database_id: 'db' } };
      if (id === 'container') return { name: 'employees', extra: { database_id: 'db', is_database_container: true } };
      return { name: 'Linked grid' };
    });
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
      { id: 'grid', name: 'database_view_count', title: 'Grid', source: 'appflowy', database_view_id: 'grid', citation_id: 'Q1' },
      { ...row, database_view_id: 'linked-grid', citation_id: 'R4' },
    ];

    render(<MessageSources sources={sources} />);

    expect(screen.getByRole('button', { name: '2 sources found' })).not.toBeNull();
    const menu = await screen.findByRole('button', { name: 'employees' });

    for (const [label, route] of [
      ['Row R1', ['grid', 'a']], ['Budget approval', ['grid', 'b']], ['View database', ['grid']],
    ] as const) {
      fireEvent.keyDown(menu, { key: 'ArrowDown' });
      expect(screen.getAllByRole('menuitem')).toHaveLength(3);
      fireEvent.click(screen.getByRole('menuitem', { name: label }));
      await waitFor(() => expect(mockOpenView).toHaveBeenLastCalledWith(...route));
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

  it('keeps linked views of one database separate when their parent is a document', async () => {
    mockGetView.mockImplementation(async (id: string) => id === 'overview'
      ? { name: 'Tech Stack Overview' }
      : { name: id, parent_view_id: 'overview', extra: { database_id: 'projects' } });
    const row = (view: string, id: string, alias: string) => ({
      id, source: 'appflowy', name: 'database_row', database_id: 'projects',
      database_view_id: view, database_row_id: id, citation_id: alias,
    });
    const sources = [row('Rust developers', 'pipeline', 'R1'), row('React developers', 'toolkit', 'R3')];

    function Answer() {
      const resolved = useResolvedMessageSources(sources);

      return (
        <>
          <p>{resolveCitationMarkdown('Both [R1,R3]', resolved)}</p>
          <ResolvedMessageSources sources={resolved} />
        </>
      );
    }

    render(<Answer />);
    expect(await screen.findByText('Both 【Rust developers】【React developers】')).toBeTruthy();
    expect(screen.getByRole('button', { name: '2 sources found' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Rust developers' }));
    fireEvent.click(screen.getByRole('button', { name: 'React developers' }));
    expect(mockOpenView.mock.calls).toEqual([['Rust developers', 'pipeline'], ['React developers', 'toolkit']]);
    expect(mockGetView).toHaveBeenCalledTimes(3);
  });

  it('uses a cited container title even when a linked view comes first', async () => {
    mockGetView.mockImplementation(async (id: string) => {
      if (id === 'directory') return { name: 'Projects', extra: { is_database_container: true, database_id: 'db' } };
      if (id === 'overview') return { name: 'Tech Stack Overview' };
      return { name: id, parent_view_id: id === 'Rust' ? 'overview' : 'directory', extra: { database_id: 'db' } };
    });
    const common = { source: 'appflowy', database_id: 'db' };

    render(<MessageSources sources={[
      { ...common, id: 'Rust', database_view_id: 'Rust', name: 'database_view_count', citation_id: 'Q1' },
      { ...common, id: 'x', database_view_id: 'Completed', database_row_id: 'x', title: 'Email', name: 'database_row' },
    ]} />);
    const menu = await screen.findByRole('button', { name: 'Projects' });

    expect(screen.getByRole('button', { name: '1 source found' })).toBeTruthy();
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Completed · Email' }));
    await waitFor(() => expect(mockOpenView).toHaveBeenCalledWith('Completed', 'x'));
  });

  it('distinguishes the same named row cited through two standalone linked views', async () => {
    mockGetView.mockImplementation(async (id: string) => ({ name: id, extra: { database_id: 'projects' } }));
    const common = {
      id: 'x', source: 'appflowy', name: 'database_row', database_id: 'projects', database_row_id: 'x', title: 'Pipeline',
    };

    render(<MessageSources sources={[
      { ...common, database_view_id: 'Rust', citation_id: 'R1' },
      { ...common, database_view_id: 'React', citation_id: 'R2' },
    ]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rust · Pipeline' }));
    fireEvent.click(screen.getByRole('button', { name: 'React · Pipeline' }));
    expect(mockOpenView.mock.calls).toEqual([['Rust', 'x'], ['React', 'x']]);
  });

  it('combines employee rows across tabs, preserves their routes and keeps same-named databases separate', async () => {
    mockGetView.mockImplementation(async (id: string) => id === 'directory'
      ? { name: 'Employees', extra: { is_database_container: true, database_id: 'staff' } }
      : { name: id, parent_view_id: 'directory', extra: { database_id: 'staff' } });
    const row = (id: string, view: string, title: string, citation: string) => ({
      id, source: 'appflowy', name: 'database_row', title, citation_id: citation,
      database_id: 'staff', database_row_id: id, database_view_id: view,
    });
    const sources = [
      row('a', 'grid', 'First employee', 'R1'), row('a', 'linked', 'First employee', 'R2'),
      row('b', 'linked', 'Second employee', 'R3'),
      { ...row('c', 'other-view', 'Employees', 'R4'), database_id: 'contractors' },
    ];

    render(<MessageSources sources={sources} />);

    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Employees' })).toHaveLength(2));
    expect(screen.getByRole('button', { name: '2 sources found' })).toBeTruthy();
    const directory = screen.getAllByRole('button', { name: 'Employees' }).find((chip) => chip.hasAttribute('aria-haspopup'))!;

    for (const [label, route] of [
      ['grid', ['grid']], ['grid · First employee', ['grid', 'a']],
      ['linked · First employee', ['linked', 'a']], ['linked · Second employee', ['linked', 'b']],
    ] as const) {
      fireEvent.keyDown(directory, { key: 'ArrowDown' });
      expect(screen.getAllByRole('menuitem')).toHaveLength(4);
      fireEvent.click(screen.getByRole('menuitem', { name: label }));
      await waitFor(() => expect(mockOpenView).toHaveBeenLastCalledWith(...route));
    }
  });

  it('keeps each explicitly cited filtered view available inside its database source', async () => {
    mockGetView.mockImplementation(async (id: string) => id === 'directory'
      ? { name: 'Employees', extra: { is_database_container: true, database_id: 'staff' } }
      : { name: id, parent_view_id: 'directory', extra: { database_id: 'staff' } });
    const views = ['Active employees', 'All employees'].map((id) => ({
      id, database_id: 'staff', database_view_id: id, source: 'appflowy', name: 'database_view_count',
    }));

    render(<MessageSources sources={views} />);
    const menu = await screen.findByRole('button', { name: 'Employees' });

    for (const { id } of views) {
      fireEvent.keyDown(menu, { key: 'ArrowDown' });
      fireEvent.click(screen.getByRole('menuitem', { name: id }));
      await waitFor(() => expect(mockOpenView).toHaveBeenLastCalledWith(id));
    }
  });

  it.each(['View database', 'First employee'])('leaves the keyboard with the source opened by %s', async (label) => {
    const row = { name: 'database_row', source: 'appflowy', database_id: 'staff', database_view_id: 'grid' };
    const sources = [
      { ...row, id: 'a', database_row_id: 'a', title: 'First employee' },
      { ...row, id: 'b', database_row_id: 'b', title: 'Second employee' },
    ];

    function SourcePanel() {
      const ref = useRef<HTMLDivElement>(null);

      useEffect(() => ref.current?.focus(), []);
      return <div ref={ref} tabIndex={-1} data-testid='source-panel' />;
    }

    function Chat() {
      const [open, setOpen] = useState(false);

      mockOpenView.mockImplementation(() => setOpen(true));
      return <><MessageSources sources={sources} />{open && <SourcePanel />}</>;
    }

    mockGetView.mockResolvedValue({ name: 'Employees', extra: { database_id: 'staff' } });
    render(<Chat />);
    const menu = await screen.findByRole('button', { name: 'Employees' });

    menu.focus();
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('menuitem', { name: label }));
    const panel = await screen.findByTestId('source-panel');

    // Let the menu finish closing: it returns the keyboard to its button.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(document.activeElement).toBe(panel);
  });

  it('leaves the keyboard with the source button when its menu is dismissed', async () => {
    const row = { name: 'database_row', source: 'appflowy', database_id: 'staff', database_view_id: 'grid' };

    mockGetView.mockResolvedValue({ name: 'Employees', extra: { database_id: 'staff' } });
    render(<MessageSources sources={[
      { ...row, id: 'a', database_row_id: 'a', title: 'First employee' },
      { ...row, id: 'b', database_row_id: 'b', title: 'Second employee' },
    ]} />);
    const menu = await screen.findByRole('button', { name: 'Employees' });

    menu.focus();
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(menu));
    expect(mockOpenView).not.toHaveBeenCalled();
  });

  it('groups equivalent web URLs and retains distinct fragments, local files and AppFlowy targets', async () => {
    const url = 'https://example.test';
    const web = { id: url, name: 'Article', title: 'Article', source: 'web' };
    const file = { id: url, name: 'Article', title: 'Article', source: 'local_file' };

    mockGetView.mockResolvedValue({ name: 'Article', layout: 1 });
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

    expect(await screen.findByTestId('source-icon-database')).toBeTruthy();
    expect(screen.getByRole('button', { name: '5 sources found' })).not.toBeNull();
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([`${url}/`, `${url}/#notes`]);
    expect(
      screen.getAllByRole('button', { name: 'Article' }).filter((chip) => chip.hasAttribute('disabled'))
    ).toHaveLength(2);
  });
});
