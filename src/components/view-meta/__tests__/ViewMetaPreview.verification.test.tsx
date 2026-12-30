import { act, render, screen } from '@testing-library/react';
import { ReactNode } from 'react';

import { UIVariant, View, ViewLayout } from '@/application/types';
import { Breadcrumb } from '@/components/_shared/breadcrumb/Breadcrumb';
import { getPlatform } from '@/utils/platform';

import ViewMetaPreview from '../ViewMetaPreview';

let mockCrumbs: View[];

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/app.hooks', () => ({ useBreadcrumb: () => mockCrumbs }));
jest.mock('@/components/_shared/breadcrumb/BreadcrumbItem', () => ({
  __esModule: true,
  default: ({ crumb, children }: { crumb: View; children?: ReactNode }) => (
    <span data-testid='link'>
      {crumb.name}
      {children}
    </span>
  ),
}));
jest.mock('@/components/_shared/breadcrumb/BreadcrumbMoreModal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/_shared/cutsom-icon', () => ({ CustomIconPopover: () => null }));
jest.mock('@/components/_shared/view-icon/PageIcon', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/view-meta/ViewCover', () => ({ __esModule: true, default: () => null }));
jest.mock('@/utils/platform', () => ({ getPlatform: jest.fn(() => ({ isMobile: false })) }));
jest.mock('@/components/page-verification/VerificationMark', () => ({
  VerificationMark: ({ targetId }: { targetId: string }) => <span data-testid='verification'>mark {targetId}</span>,
}));
// The control itself decides whether there is a status to show or an action to offer.
jest.mock('@/components/page-verification/PageVerificationControl', () => ({
  PageVerificationControl: ({
    targetId,
    displayMode = 'all',
    readOnly,
  }: {
    targetId: string;
    displayMode?: string;
    readOnly?: boolean;
  }) => (
    <button data-testid='verification'>
      {displayMode} {targetId}
      {readOnly && ' read-only'}
    </button>
  ),
}));

const crumb = (id: string, layout = ViewLayout.Document, extra = {}) =>
  ({ view_id: id, name: id, layout, extra } as View);

const show = (readOnly = false) =>
  render(
    <>
      <nav>
        <Breadcrumb crumbs={mockCrumbs} variant={UIVariant.App} />
      </nav>
      <main>
        <ViewMetaPreview
          viewId='page'
          name='Travel policy'
          layout={ViewLayout.Document}
          readOnly={readOnly}
          workspaceId='workspace'
          visibleViewIds={[]}
        />
      </main>
    </>
  );

const shown = (role: 'navigation' | 'main') =>
  Array.from(screen.getByRole(role).querySelectorAll('[data-testid=verification]'), (item) => item.textContent);

const isBelowTitle = () => {
  const title = screen.getByRole('heading', { level: 1 });
  const control = screen.getByRole('main').querySelector('[data-testid=verification]');

  return !!control && !!(title.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING);
};

describe('the place of the status of a page', () => {
  const width = window.innerWidth;

  const resize = (to: number) =>
    act(() => {
      Object.defineProperty(window, 'innerWidth', { value: to, configurable: true });
      window.dispatchEvent(new Event('resize'));
    });

  /** Phones show every page read-only. */
  const openOnPhone = () => {
    jest.mocked(getPlatform).mockReturnValue({ isMobile: true } as ReturnType<typeof getPlatform>);
    show(true);
    resize(390);
  };

  beforeEach(() => {
    mockCrumbs = [crumb('parent'), crumb('page')];
  });
  afterEach(() => {
    jest.mocked(getPlatform).mockReturnValue({ isMobile: false } as ReturnType<typeof getPlatform>);
    resize(width);
  });

  it('is the bar in a wide window, and Verify stands above the title', async () => {
    show();
    expect(await screen.findByText('action page')).toBeTruthy();
    expect(shown('navigation')).toEqual(['mark parent', 'status page']);
    expect(shown('main')).toEqual(['action page']);
    expect(isBelowTitle()).toBe(false);
  });

  it('is below the title in a narrow window, where the bar has no room for it', () => {
    show();
    resize(390);
    expect(shown('navigation')).toEqual(['mark parent']);
    expect(shown('main')).toEqual(['all page']);
    expect(isBelowTitle()).toBe(true);
  });

  it('is in the link only for the pages above the open one', () => {
    show();
    expect(screen.getAllByTestId('link').map((link) => link.textContent)).toEqual(['parentmark parent', 'page']);
  });

  it('is the status of the database when one of its tabs is open', () => {
    mockCrumbs = [crumb('database', ViewLayout.Grid, { is_database_container: true }), crumb('tab', ViewLayout.Grid)];
    show();
    expect(shown('navigation')).toEqual(['status database']);
  });

  it('can be changed on a phone, where the page itself is read-only', () => {
    openOnPhone();
    expect(shown('main')).toEqual(['all page']);
  });

  it.each([
    ['a locked page on a phone', true],
    ['a page that is read-only in a narrow window', false],
  ])('only informs on %s', (_name, onPhone) => {
    mockCrumbs = [crumb('parent'), { ...crumb('page'), is_locked: onPhone }];
    if (onPhone) {
      openOnPhone();
    } else {
      show(true);
      resize(390);
    }

    expect(shown('main')).toEqual(['all page read-only']);
  });
});
