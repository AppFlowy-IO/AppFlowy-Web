import { View, ViewLayout } from '@/application/types';
import { getPlatform } from '@/utils/platform';

import { getBreadcrumbVerificationTarget, isLockedPage, isVerificationReadOnly } from '../breadcrumb';

jest.mock('@/utils/platform', () => ({ getPlatform: jest.fn(() => ({ isMobile: false })) }));

const view = (view_id: string, layout = ViewLayout.Document, extra = {}): View => ({ view_id, layout, extra } as View);

it('uses the database title rather than the active tab for verification', () => {
  const database = view('database', ViewLayout.Grid, { is_database_container: true });
  const tab = view('grid', ViewLayout.Grid);

  expect(getBreadcrumbVerificationTarget([view('space'), database, tab])).toBe(database);
});

it('keeps row pages and ordinary documents as their own targets', () => {
  const database = view('database', ViewLayout.Grid, { is_database_container: true });
  const row = view('row');

  expect(getBreadcrumbVerificationTarget([database, row])).toBe(row);
  expect(getBreadcrumbVerificationTarget([row])).toBe(row);
  expect(getBreadcrumbVerificationTarget()).toBeUndefined();
});

it('supports a database without a container and a container opened directly', () => {
  const database = view('database', ViewLayout.Grid);

  expect(getBreadcrumbVerificationTarget([view('space'), database])).toBe(database);
  const container = view('container', ViewLayout.Grid, { is_database_container: true });

  expect(getBreadcrumbVerificationTarget([view('space'), container])).toBe(container);
});

describe('a locked page', () => {
  const locked = (page: View): View => ({ ...page, is_locked: true });
  const container = view('container', ViewLayout.Grid, { is_database_container: true });
  const tab = view('board', ViewLayout.Board);
  const row = view('row');

  it('is locked itself or belongs to a locked database', () => {
    expect(isLockedPage([view('parent'), locked(view('page'))])).toBe(true);
    expect(isLockedPage([locked(container), tab])).toBe(true);
    expect(isLockedPage([locked(container), row])).toBe(true);
    expect(isLockedPage([locked(container), tab, row])).toBe(true);
    expect(isLockedPage([container, locked(tab), row])).toBe(true);
  });

  it('is not locked by a page above it', () => {
    expect(isLockedPage([locked(view('parent')), view('page')])).toBe(false);
    expect(isLockedPage([locked(view('parent')), container, tab, row])).toBe(false);
    expect(isLockedPage()).toBe(false);
  });

  it('is the only one whose verification cannot be changed in the browser of a phone', () => {
    const isReadOnly = (crumbs: View[], id: string) => isVerificationReadOnly(crumbs, id, true);

    expect(isReadOnly([view('page')], 'page')).toBe(true);
    jest.mocked(getPlatform).mockReturnValue({ isMobile: true } as ReturnType<typeof getPlatform>);
    expect(isReadOnly([view('page')], 'page')).toBe(false);
    expect(isReadOnly([container, tab], 'container')).toBe(false);
    expect(isReadOnly([container, row], 'row')).toBe(false);
    expect(isReadOnly([locked(container), row], 'row')).toBe(true);
    // The row of a database in a page. Nothing here says whether that database is locked.
    expect(isReadOnly([view('page')], 'embedded-row')).toBe(true);
  });
});
