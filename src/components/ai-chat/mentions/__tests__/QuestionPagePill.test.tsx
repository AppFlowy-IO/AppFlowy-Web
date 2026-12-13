import { act, fireEvent, screen, within } from '@testing-library/react';

import { APP_EVENTS } from '@/application/constants';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { CoverType, type View, ViewIconType, ViewLayout } from '@/application/types';

import { QuestionPagePill } from '../QuestionPagePill';

import { app, BUDGET, card, hover, PLAN, pills, type Reader, renderForReader, resetApp, settle, view } from './mention-fixtures';

// The repository's lodash mock runs a debounced function at once. The pause before a card is part of what is tested.
jest.unmock('lodash-es');

// The server's batched read of several pages.
const mockGetMultiple = jest.fn<Promise<View[]>, [string, string[], number]>();

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: jest.requireActual('./english').inEnglish }),
}));
jest.mock('@/application/services/domains', () => ({
  ViewService: {
    getMultiple: (...args: [string, string[], number]) => mockGetMultiple(...args),
    getCachedMetadata: () => undefined,
    getCached: () => undefined,
  },
}));
// The cover is drawn by the app's own component. What it is asked to draw is what matters here.
jest.mock('@/components/view-meta/ViewCoverContent', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => <div data-testid='cover-art' data-cover={JSON.stringify(props)} />,
}));

/** A question whose sender saw the page as "Q3 Plan". The pill is given the page, never that title. */
function renderPill(reader?: Reader) {
  return renderForReader(
    <p data-testid='bubble'>
      Summarize <QuestionPagePill viewId={PLAN} /> please
      <button>elsewhere</button>
    </p>,
    reader
  );
}

const pill = () => pills()[0];
const bubble = () => screen.getByTestId('bubble').textContent;
const pageRequests = () => ({ batched: mockGetMultiple.mock.calls.length, alone: app.loadViewMeta.mock.calls.length });

beforeEach(() => {
  resetApp();
  // The store asks for pages in a microtask, which must run as it does in a browser.
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  mockGetMultiple.mockResolvedValue([]);
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('a page in a sent question', () => {
  it('shows the icon and the title the page has now', () => {
    app.outline = [view(PLAN, 'Q3 Plan (final)', { icon: { ty: ViewIconType.Emoji, value: '📈' } })];
    renderPill();

    expect(pill().textContent).toBe('📈Q3 Plan (final)');
    expect(screen.getByRole('button', { name: 'Page: Q3 Plan (final)' })).toBe(pill());
    expect(pill().dataset).toMatchObject({ mentionKind: 'page', status: 'available' });
    expect(pill().className).not.toContain('bg-fill-info-light');
    expect(pill().querySelector('.mention-inline.underline .mention-content')?.textContent).toBe('Q3 Plan (final)');
    expect(pill().querySelector('.mention-icon')).not.toBeNull();
    expect(pill().className).toContain('max-w-[240px]');
    expect(bubble()).toBe('Summarize 📈Q3 Plan (final) pleaseelsewhere');
  });

  it('follows the page when it is renamed while the chat is open', () => {
    renderPill();

    act(() => void app.emitter.emit(APP_EVENTS.VIEW_META_CHANGED, view(PLAN, 'Q4 Plan')));

    expect(pill().textContent).toBe('Q4 Plan');
    expect(screen.getByRole('button', { name: 'Page: Q4 Plan' })).toBe(pill());
  });

  it('calls a page without a title Untitled', () => {
    app.outline = [view(PLAN, '')];
    renderPill();

    expect(pill().textContent).toBe('Untitled');
    expect(screen.getByRole('button', { name: 'Page: Untitled' })).toBe(pill());
  });

  it('writes a title with its own characters in the name a screen reader hears', () => {
    app.outline = [view(PLAN, 'R&D <2027>')];
    renderPill();

    expect(pill().getAttribute('aria-label')).toBe('Page: R&D <2027>');
  });

  it('is a placeholder with no title while the page is looked up', async () => {
    app.outline = [];
    app.loadViewMeta.mockReturnValue(new Promise(() => undefined));
    renderPill();
    await settle();

    expect(pill().dataset.status).toBe('resolving');
    expect(pill().getAttribute('aria-busy')).toBe('true');
    expect(bubble()).toBe('Summarize Loading... pleaseelsewhere');
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it.each<[string, () => Promise<View | null>, string, string]>([
    ['is closed to the reader', () => Promise.reject({ code: 403 }), 'denied', 'No access'],
    ['does not exist', () => Promise.reject({ code: 404 }), 'not_found', 'Page not found'],
    ['was deleted', () => Promise.reject({ code: 410 }), 'deleted', 'Page not found'],
    ['is in the trash', () => Promise.reject(new ViewMetadataError('in_trash')), 'in_trash', 'Page in Trash'],
    ['could not be loaded', () => Promise.reject(new Error('Network Error')), 'load_failed', 'Couldn’t load page'],
    ['needs the reader to sign in', () => Promise.reject({ code: 401 }), 'unauthorized', 'Sign in required'],
  ])('says so, and shows no title, when the page %s', async (_case, answer, status, label) => {
    app.outline = [];
    app.loadViewMeta.mockImplementation(answer);
    renderPill();
    await settle();

    expect(pill().dataset.status).toBe(status);
    expect(pill().textContent).toBe(label);
    expect(pill().className).not.toContain('bg-fill-info-light');
    // On its grey, secondary text does not reach 4.5:1.
    expect(pill().className).toContain('text-text-primary');
    expect(screen.getByRole('button', { name: `Page: ${label}` })).toBe(pill());
  });

  it('shows a guest No access for a page outside their outline, and asks the server for nothing', async () => {
    // All a guest has of the workspace is what was shared with them.
    app.outline = [view('shared', 'Shared with me', { children: [view(BUDGET, 'Budget')] })];
    renderPill({ reader: 'guest' });
    await settle();

    expect(pill().textContent).toBe('No access');
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });
});

describe('what a page pill does', () => {
  it('opens the page beside the chat on a click, and does nothing else', async () => {
    renderPill();

    fireEvent.click(pill());
    await settle();

    expect(app.onOpenView.mock.calls).toEqual([[PLAN]]);
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
    expect(card()).toBeNull();
  });

  it('opens the page on Enter', () => {
    renderPill();
    pill().focus();

    fireEvent.keyDown(pill(), { key: 'Enter' });

    expect(app.onOpenView.mock.calls).toEqual([[PLAN]]);
  });

  it('shows its card under the pointer, and neither opens nor loads the page for that', async () => {
    renderPill();

    const shown = hover(pill());

    await settle();
    expect(shown.getAttribute('aria-label')).toBe('Page: Q3 Plan (final)');
    expect(within(shown).getByTestId('chat-mention-page-title').textContent).toBe('Q3 Plan (final)');
    expect(app.onOpenView).not.toHaveBeenCalled();
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('opens nothing for a page the reader cannot open: a click shows why', async () => {
    app.outline = [];
    app.loadViewMeta.mockRejectedValue({ code: 403 });
    renderPill();
    await settle();

    fireEvent.click(pill());

    expect(app.onOpenView).not.toHaveBeenCalled();
    expect(card()?.textContent).toContain('You don’t have permission to view this page.');
  });
});

describe('the card of a page', () => {
  const cover = { type: CoverType.CustomImage, value: 'https://example.com/cover.png', offset: 0.5 };

  it('shows the cover, the title, the place, the kind and the state of the page, from what the reader already has', () => {
    app.outline = [
      view('space', 'General', {
        extra: { is_space: true },
        is_private: true,
        children: [
          view('plans', 'Plans', {
            children: [view(PLAN, 'Q3 Plan (final)', { extra: { is_space: false, cover }, is_locked: true })],
          }),
        ],
      }),
    ];
    renderPill();

    const shown = within(hover(pill()));

    expect(shown.getByTestId('chat-mention-page-cover').className).toContain('h-[72px]');
    expect(JSON.parse(shown.getByTestId('cover-art').dataset.cover ?? '')).toEqual({
      coverType: 'custom',
      coverValue: cover.value,
      coverOffset: 0.5,
      // The strip is small: the picture is decoded at the size it is drawn in.
      decodeAtDisplaySize: 'cover',
    });
    expect(shown.getByTestId('chat-mention-page-title').textContent).toBe('Q3 Plan (final)');
    expect(shown.getByTestId('chat-mention-page-title').className).toContain('line-clamp-2');
    expect(shown.getByTestId('chat-mention-page-path').textContent).toBe('General / Plans');
    expect(shown.getByTestId('chat-mention-page-layout').textContent).toBe('Document');
    // The page is in a private space, and locked.
    expect(shown.getByTestId('chat-mention-page-private').textContent).toBe('Private');
    expect(shown.getByTestId('chat-mention-page-private').className).toContain('text-text-primary');
    expect(shown.getByTestId('chat-mention-page-locked').textContent).toBe('Locked');
    expect(card()?.className).toContain('w-[280px]');
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('has no cover, place or badge for a page that has none', async () => {
    app.outline = [];
    app.loadViewMeta.mockResolvedValue(view(PLAN, 'Q3 Plan (final)', { layout: ViewLayout.Grid }));
    renderPill();
    await settle();

    const shown = within(hover(pill()));

    expect(shown.getByTestId('chat-mention-page-layout').textContent).toBe('Grid');
    for (const part of ['cover', 'path', 'private', 'locked']) {
      expect(shown.queryByTestId(`chat-mention-page-${part}`)).toBeNull();
    }
  });

  it('names a deep page by the two ends of its path', () => {
    const page = view(PLAN, 'Q3 Plan (final)');
    const nested = ['Drafts', '2026', 'Plans'].reduce((child, name) => view(name, name, { children: [child] }), page);

    app.outline = [view('space', 'General', { extra: { is_space: true }, children: [nested] })];
    renderPill();

    expect(within(hover(pill())).getByTestId('chat-mention-page-path').textContent).toBe('General / … / Drafts');
  });

  it('opens the page beside the chat from its Open button, and gives the focus back to the pill', () => {
    renderPill();
    pill().focus();
    fireEvent.keyDown(pill(), { key: 'ArrowDown' });
    const open = screen.getByRole('button', { name: 'Open' });

    expect(document.activeElement).toBe(open);
    fireEvent.click(open);

    expect(app.onOpenView.mock.calls).toEqual([[PLAN]]);
    expect(card()).toBeNull();
    // Closing the page returns to what had the focus when it opened.
    expect(document.activeElement).toBe(pill());
  });

  it('explains a page that is closed to the reader, names no page and offers nothing to press', async () => {
    app.outline = [];
    app.loadViewMeta.mockRejectedValue({ code: 403 });
    renderPill();
    await settle();

    const shown = hover(pill());

    expect(shown.textContent).toBe(
      'No accessYou don’t have permission to view this page. Ask the page owner to share it with you.'
    );
    expect(within(shown).queryByRole('button')).toBeNull();
  });

  it('offers to try again for a page that could not be loaded, and keeps the focus on the pill meanwhile', async () => {
    app.outline = [];
    app.loadViewMeta.mockRejectedValue(new Error('Network Error'));
    renderPill();
    await settle();
    const element = pill();

    element.focus();
    fireEvent.keyDown(element, { key: 'ArrowDown' });
    app.loadViewMeta.mockResolvedValue(view(PLAN, 'Q3 Plan (final)'));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    // The card is gone and the pill is a placeholder until the server has answered.
    expect(card()).toBeNull();
    expect(pill().dataset.status).toBe('resolving');
    expect(document.activeElement).toBe(pill());
    await settle();

    expect(app.loadViewMeta).toHaveBeenLastCalledWith(PLAN, undefined, { authoritative: true });
    expect(pill().textContent).toBe('Q3 Plan (final)');
    expect(pill()).toBe(element);
    expect(document.activeElement).toBe(element);
  });
});
