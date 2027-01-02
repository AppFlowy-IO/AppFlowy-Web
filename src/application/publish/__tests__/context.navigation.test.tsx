import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { BrowserRouter, Link, Route, Routes, useParams } from 'react-router-dom';

import { PublishProvider, usePublishContext } from '@/application/publish';
import {
  publishedDatabasePayload,
  publishedDocumentPayload,
} from '@/application/publish-snapshot/__fixtures__/published-page-snapshots';
import { normalizePublishedPageSnapshot } from '@/application/publish-snapshot/normalize';
import type { PublishedJsonObject, PublishedPageSnapshot } from '@/application/publish-snapshot/types';
import { UIVariant, View, ViewLayout, YjsDatabaseKey } from '@/application/types';
import { Breadcrumb } from '@/components/_shared/breadcrumb';
import PublishMobileFolder from '@/components/_shared/mobile-topbar/PublishMobileFolder';
import { notify } from '@/components/_shared/notify';
import { Outline } from '@/components/_shared/outline/Outline';
import { PublishedDatabaseRenderer } from '@/components/publish-render/database/PublishedDatabaseRenderer';

const mockGetOutline = jest.fn();
const mockGetViewInfo = jest.fn();

jest.mock('dexie-react-hooks', () => ({ useLiveQuery: jest.fn(() => undefined) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/db', () => ({
  db: { view_metas: { get: jest.fn(), hook: jest.fn(() => ({ unsubscribe: jest.fn() })) } },
}));
jest.mock('@/application/publish-snapshot/data-source', () => ({
  createPublishSnapshotDataSource: jest.fn(() => ({ getPage: jest.fn() })),
}));
jest.mock('@/application/services/domains', () => ({
  PublishService: {
    getOutline: (...args: unknown[]) => mockGetOutline(...args),
    getViewInfo: (...args: unknown[]) => mockGetViewInfo(...args),
    getViewMeta: (_namespace: string, viewId: string) => Promise.resolve({ view_id: viewId, name: viewId, layout: 0 }),
  },
  RowService: { create: jest.fn(), remove: jest.fn() },
}));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));
jest.mock('@/components/_shared/view-icon/PageIcon', () => () => null);
jest.mock('@/components/_shared/view-icon/PublishIcon', () => () => null);
jest.mock('@/components/app/app.hooks', () => ({ useAIEnabled: () => true }));
jest.mock('src/components/view-meta/ViewMetaPreview', () => () => null);
jest.mock('@/components/database', () => ({
  Database: (props: {
    activeViewId: string;
    visibleViewIds: string[];
    onChangeView: (viewId: string) => void;
    onOpenRowPage: (rowId: string) => void;
  }) => (
    <>
      <div role='tablist'>
        {props.visibleViewIds
          .filter((id) => id !== 'projects') // The container of the tabs is in the list, but is no tab.
          .map((id) => (
            <button key={id} role='tab' aria-selected={id === props.activeViewId} onClick={() => props.onChangeView(id)}>
              {id}
            </button>
          ))}
      </div>
      <button onClick={() => props.onOpenRowPage('row')}>Open row</button>
    </>
  ),
}));

const page = (id: string, name: string, children: View[] = [], view: Partial<View> = {}): View => ({
  view_id: id,
  name,
  layout: ViewLayout.Document,
  children,
  icon: null,
  extra: null,
  is_published: true,
  is_private: false,
  ...view,
});
const tab = (id: string, layout: ViewLayout) =>
  page(id, id, [], { layout, extra: { is_space: false, database_id: 'database' } });
const gridTab = tab('Grid', ViewLayout.Grid);
const boardTab = tab('Board', ViewLayout.Board);
const projects = page('projects', 'Projects', [gridTab, boardTab], {
  layout: ViewLayout.Grid,
  extra: { is_space: false, database_id: 'database', is_database_container: true },
});
const slowPage = page('slow', 'Slow page');
const sites: Record<string, View[]> = {
  docs: [page('guide', 'Guide', [projects]), page('news', 'News'), slowPage],
  blog: [page('post', 'Post')],
};

const address = (viewId: string) => ({ namespace: viewId === 'post' ? 'blog' : 'docs', publishName: viewId });

function documentSnapshot(viewId: string) {
  return normalizePublishedPageSnapshot({
    ...publishedDocumentPayload,
    ...address(viewId),
    view: { ...publishedDocumentPayload.view, viewId, name: viewId },
  });
}

function databaseSnapshot(viewId: string, tabs: string[], embedded = false) {
  const { view, database } = publishedDatabasePayload;
  const publishedView = database.views![0];
  const raw = database.raw!;
  const rawViews = raw.database![YjsDatabaseKey.views] as PublishedJsonObject;

  return normalizePublishedPageSnapshot({
    ...publishedDatabasePayload,
    ...address(viewId),
    view: { ...view, viewId, name: viewId, extra: JSON.stringify({ database_id: 'database', embedded }) },
    database: {
      ...database,
      visibleViewIds: viewId === 'projects' ? ['projects', ...tabs] : tabs,
      views: tabs.map((id) => ({ ...publishedView, viewId: id, name: id })),
      raw: {
        ...raw,
        database: {
          ...raw.database,
          [YjsDatabaseKey.views]: Object.fromEntries(tabs.map((id) => [id, rawViews[publishedView.viewId]])),
        },
      },
    },
  });
}

/** A page that is not in here still loads. */
let snapshots: Record<string, PublishedPageSnapshot | undefined>;

/** The page list of a phone. It stays mounted while it is closed, as in the drawer. */
function PageList() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button onClick={() => setOpen(true)}>Open page list</button>
      <nav aria-label='page list' hidden={!open}>
        <PublishMobileFolder onClose={() => setOpen(false)} />
      </nav>
    </>
  );
}

function Page({ snapshot }: { snapshot?: PublishedPageSnapshot }) {
  const { outline, breadcrumbs, toView } = usePublishContext() ?? {};

  return (
    <>
      <Breadcrumb crumbs={breadcrumbs ?? []} toView={toView} variant={UIVariant.Publish} />
      <nav aria-label='sidebar'>
        <Outline outline={outline} navigateToView={toView} variant={UIVariant.Publish} width={240} />
      </nav>
      <PageList />
      {snapshot?.kind === 'database' ? <PublishedDatabaseRenderer snapshot={snapshot} /> : null}
      <button onClick={() => void toView?.('projects')}>Link to Projects</button>
      <button onClick={() => void toView?.('post')}>Link to Post</button>
      <Link to='/app'>Leave</Link>
    </>
  );
}

function Site() {
  const { namespace = '', publishName = '' } = useParams();
  const snapshot = snapshots[publishName];

  return (
    <PublishProvider namespace={namespace} publishName={publishName} snapshot={snapshot}>
      <Page snapshot={snapshot} />
    </PublishProvider>
  );
}

const shownUrl = () => window.location.pathname + window.location.search;
const openTab = () => screen.getByRole('tab', { selected: true }).textContent ?? '';
const sidebar = () => within(screen.getByRole('navigation', { name: 'sidebar' }));
const chooseInSidebar = (name: string) => act(async () => void fireEvent.click(sidebar().getByText(name)));
const pageList = () => screen.queryByRole('navigation', { name: 'page list' });
const tapInPageList = (name: string) => act(async () => void fireEvent.click(within(pageList()!).getByText(name)));
const chooseTab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const click = (name: string) => act(async () => void fireEvent.click(screen.getByText(name)));

async function traverse(direction: 'back' | 'forward', url: string) {
  act(() => window.history[direction]());
  await waitFor(() => expect(shownUrl()).toBe(url));
}

async function openSite(url: string) {
  window.history.pushState(null, '', '/before');
  window.history.pushState(null, '', url);
  render(
    <BrowserRouter>
      <Routes>
        <Route path='/app' element={<h1>App</h1>} />
        <Route path='/:namespace/:publishName' element={<Site />} />
      </Routes>
    </BrowserRouter>
  );
  await waitFor(() => expect(sidebar().getByText('Slow page')).toBeTruthy());
}

/** Holds back the addresses of these pages. The answers are in the order of the clicks. */
function delay(...viewIds: string[]) {
  const answers: { send: () => Promise<void>; fail: () => Promise<void> }[] = [];

  mockGetViewInfo.mockImplementation((viewId: string) => {
    if (!viewIds.includes(viewId) || shownUrl() === `/docs/${viewId}`) return Promise.resolve(address(viewId));

    return new Promise((resolve, reject) => {
      answers.push({
        send: () => act(async () => resolve(address(viewId))),
        fail: () => act(async () => reject(new Error('View has not been published yet'))),
      });
    });
  });
  return answers;
}

beforeEach(() => {
  jest.clearAllMocks();
  snapshots = Object.fromEntries(['guide', 'news', 'slow', 'post'].map((id) => [id, documentSnapshot(id)]));
  snapshots.projects = databaseSnapshot('projects', ['Grid', 'Board']);
  mockGetOutline.mockImplementation((namespace: string) => Promise.resolve(sites[namespace]));
  mockGetViewInfo.mockImplementation((viewId: string) => Promise.resolve(address(viewId)));
});

describe('a published page that answers slowly', () => {
  it.each([
    ['before', [0, 1]],
    ['after', [1, 0]],
  ])('does not open when it answers %s the page that was chosen later', async (_, order) => {
    const answers = delay('slow', 'news');

    await openSite('/docs/guide');
    await chooseInSidebar('Slow page');
    await chooseInSidebar('News');

    await answers[order[0]].send();
    expect(shownUrl()).not.toBe('/docs/slow');
    await answers[order[1]].send();
    expect(shownUrl()).toBe('/docs/news');
    await traverse('back', '/docs/guide');
  });

  it('does not undo Back', async () => {
    const answers = delay('slow');

    await openSite('/docs/guide');
    await chooseInSidebar('News');
    await chooseInSidebar('Slow page');
    await traverse('back', '/docs/guide');

    await answers[0].send();
    expect(shownUrl()).toBe('/docs/guide');
  });

  it('does not undo Back and Forward to the page it was chosen on', async () => {
    const answers = delay('slow');

    await openSite('/docs/guide');
    await chooseInSidebar('News');
    await chooseInSidebar('Slow page');
    await traverse('back', '/docs/guide');
    await traverse('forward', '/docs/news');

    await answers[0].send();
    expect(shownUrl()).toBe('/docs/news');
  });

  it('does not close a database tab that was chosen later', async () => {
    const answers = delay('slow');

    await openSite('/docs/projects');
    await chooseInSidebar('Slow page');
    chooseTab('Board');

    await answers[0].send();
    expect(shownUrl()).toBe('/docs/projects?v=Board');
    expect(openTab()).toBe('Board');
  });

  it('does not move a reader who left the site, even after a return to it', async () => {
    const answers = delay('slow');

    await openSite('/docs/guide');
    await chooseInSidebar('Slow page');
    await chooseInSidebar('Slow page');
    await click('Leave');
    expect(screen.getByRole('heading', { name: 'App' })).toBeTruthy();

    await answers[0].send();
    expect(shownUrl()).toBe('/app');
    await traverse('back', '/docs/guide');
    await answers[1].send();
    expect(shownUrl()).toBe('/docs/guide');
  });

  it('opens with its first answer, once, when it is chosen again while it loads', async () => {
    const answers = delay('slow');

    await openSite('/docs/guide');
    await chooseInSidebar('Slow page');
    await chooseInSidebar('Slow page');

    await answers[0].send();
    expect(shownUrl()).toBe('/docs/slow');
    await answers[1].send();
    await traverse('back', '/docs/guide');
  });

  it('does not close the page list that a phone reader opened again after another page', async () => {
    const answers = delay('slow');

    await openSite('/docs/guide');
    await click('Open page list');
    await tapInPageList('Slow page');
    await tapInPageList('News');
    expect(shownUrl()).toBe('/docs/news');
    expect(pageList()).toBeNull();

    await click('Open page list');
    await answers[0].send();
    expect(pageList()).toBeTruthy();
  });

  it('shows one error when a published sidebar link becomes unavailable and keeps the open page', async () => {
    const answers = delay('slow');

    await openSite('/docs/guide');
    await chooseInSidebar('Slow page');
    await answers[0].fail();
    expect(shownUrl()).toBe('/docs/guide');
    expect(notify.error).toHaveBeenCalledTimes(1);
    expect(notify.error).toHaveBeenCalledWith('userError.PAGE_OPEN_PROBLEM');

    await chooseInSidebar('News');
    expect(shownUrl()).toBe('/docs/news');
    expect(notify.error).toHaveBeenCalledTimes(1);
  });

  it('ignores a sidebar failure after the reader follows another link', async () => {
    const answers = delay('slow');

    await openSite('/docs/guide');
    await chooseInSidebar('Slow page');
    await chooseInSidebar('News');
    await answers[0].fail();
    expect(shownUrl()).toBe('/docs/news');
    expect(notify.error).not.toHaveBeenCalled();
  });

  it('reports a failure only while the reader still waits for it', async () => {
    const answers = delay('slow');
    const openParent = () => fireEvent.click(screen.getByTestId('breadcrumb-item-slow-page'));

    mockGetOutline.mockResolvedValue([{ ...slowPage, children: [page('guide', 'Guide', [page('news', 'News')])] }]);
    await openSite('/docs/guide');
    openParent();
    await chooseInSidebar('News');
    await answers[0].fail();
    expect(notify.error).not.toHaveBeenCalled();
    expect(shownUrl()).toBe('/docs/news');

    await traverse('back', '/docs/guide');
    openParent();
    await answers[1].fail();
    expect(notify.error).toHaveBeenCalledWith('View has not been published yet');
  });
});

describe('the sidebar of published sites', () => {
  it.each(['loads', 'fails'])('belongs to the open site when the sidebar of the site that was left %s later', async (end) => {
    let finishBlog = () => Promise.resolve();

    mockGetOutline.mockImplementation((namespace: string) => {
      if (namespace !== 'blog') return Promise.resolve(sites[namespace]);

      return new Promise((resolve, reject) => {
        finishBlog = () => act(async () => (end === 'loads' ? resolve(sites.blog) : reject(new Error('Network Error'))));
      });
    });
    await openSite('/docs/guide');
    await click('Link to Post');
    expect(shownUrl()).toBe('/blog/post');
    await traverse('back', '/docs/guide');

    await finishBlog();
    expect(sidebar().queryByText('Post')).toBeNull();
    expect(sidebar().getByText('Guide')).toBeTruthy();
    expect(notify.error).not.toHaveBeenCalled();
  });
});

describe('choosing a published database in the sidebar', () => {
  it('adds no history entry when the database is already open', async () => {
    await openSite('/docs/projects');
    await chooseInSidebar('Projects');
    await click('Link to Projects');

    expect(openTab()).toBe('Grid');
    await traverse('back', '/before');
  });

  it('adds an entry when it returns from another tab', async () => {
    await openSite('/docs/projects');
    chooseTab('Board');
    await chooseInSidebar('Projects');

    expect(openTab()).toBe('Grid');
    await traverse('back', '/docs/projects?v=Board');
    expect(openTab()).toBe('Board');
  });

  it('adds an entry when it leaves an open row', async () => {
    await openSite('/docs/projects');
    await click('Open row');
    await chooseInSidebar('Projects');

    expect(shownUrl()).toBe('/docs/projects?v=Grid');
    await traverse('back', '/docs/projects?r=row');
  });

  it('adds an entry when the open tab is not in the sidebar any more', async () => {
    mockGetOutline.mockResolvedValue([{ ...projects, children: [gridTab] }, slowPage]);
    await openSite('/docs/projects');
    chooseTab('Board');
    await chooseInSidebar('Projects');

    expect(openTab()).toBe('Grid');
    await traverse('back', '/docs/projects?v=Board');
  });

  it('adds an entry when the page was published with its tabs in another order', async () => {
    snapshots.projects = databaseSnapshot('projects', ['Board', 'Grid']);
    await openSite('/docs/projects');
    expect(openTab()).toBe('Board');
    await chooseInSidebar('Projects');

    expect(openTab()).toBe('Grid');
    await traverse('back', '/docs/projects');
    expect(openTab()).toBe('Board');
  });

  it.each([
    ['below a page', true],
    ['in a space', false],
  ])('adds an entry only for another tab when a database %s is published under its second tab', async (_, embedded) => {
    const database = { ...projects, is_published: false, children: [{ ...gridTab, is_published: false }, boardTab] };

    snapshots.Board = databaseSnapshot('Board', ['Grid', 'Board'], embedded);
    mockGetOutline.mockResolvedValue([embedded ? page('guide', 'Guide', [database]) : database, slowPage]);
    await openSite('/docs/Board');
    const shownTab = openTab();
    const otherTab = shownTab === 'Grid' ? 'Board' : 'Grid';

    await chooseInSidebar(otherTab);
    expect(openTab()).toBe(otherTab);
    await traverse('back', '/docs/Board');
    expect(openTab()).toBe(shownTab);

    await chooseInSidebar(shownTab);
    expect(openTab()).toBe(shownTab);
    await traverse('back', '/before');
  });

  it('adds no entry when it is chosen again while its page still loads', async () => {
    delete snapshots.projects;
    await openSite('/docs/guide');
    await click('Link to Projects');
    await chooseInSidebar('Projects');

    expect(shownUrl()).toBe('/docs/projects?v=Grid');
    await traverse('back', '/docs/guide');
  });

  it('keeps the entry of a tab that still loads when another tab is chosen', async () => {
    delete snapshots.projects;
    await openSite('/docs/projects?v=Board');
    await chooseInSidebar('Projects');

    expect(shownUrl()).toBe('/docs/projects?v=Grid');
    await traverse('back', '/docs/projects?v=Board');
  });
});
