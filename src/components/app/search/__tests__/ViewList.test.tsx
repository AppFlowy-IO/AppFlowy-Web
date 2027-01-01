import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';

import { UIVariant, ViewLayout } from '@/application/types';
import type { View } from '@/application/types';
import { useBreadcrumbTitle } from '@/components/_shared/breadcrumb/useBreadcrumbTitle';

import ViewList, { type SearchViewListItem } from '../ViewList';

const mockToView = jest.fn();
let mockOutline: View[] = [];

jest.mock('@/components/_shared/breadcrumb/useBreadcrumbTitle', () => ({
  useBreadcrumbTitle: jest.fn(),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      ({ 'commandPalette.foundInImage': 'Found in an image', 'commandPalette.foundInPdf': 'Found in a PDF' }[key] ??
      options?.defaultValue ??
      key),
  }),
}));

jest.mock('@/components/app/app.hooks', () => ({
  useAppOutline: () => mockOutline,
  useToView: () => mockToView,
}));

jest.mock('@/components/page-verification/VerificationMark', () => ({
  VerificationMark: ({ targetId }: { targetId?: string }) => (
    <span data-testid='verification-badge' data-target={targetId} />
  ),
}));

jest.mock('@/components/_shared/view-icon/PageIcon', () => ({
  __esModule: true,
  default: () => <span />,
}));

jest.mock('@/components/_shared/image-render/ImageRender', () => ({
  ImageRender: ({ src, onError }: { src: string; onError?: () => void }) => (
    <img data-testid='evidence-thumbnail' src={src} alt='' onError={onError} />
  ),
}));

function view(overrides: Partial<View> = {}): View {
  return {
    view_id: 'page-id',
    name: 'Launch plan',
    icon: null,
    layout: ViewLayout.Document,
    extra: null,
    children: [],
    is_published: false,
    is_private: false,
    ...overrides,
  };
}

function renderList(items: SearchViewListItem[], onClose = jest.fn()) {
  render(<ViewList title='Best matches' items={items} loading={false} query='revenue' onClose={onClose} />);
  return onClose;
}

const imageResult: SearchViewListItem = {
  id: 'page-id:',
  view: view(),
  blockId: 'image-block',
  preview: 'Page text that is not shown',
  evidence: {
    kind: 'image',
    matchedText: 'Quarterly revenue chart',
    imageUrl: '/api/file_storage/workspace-id/v1/blob/page-id/chart.png',
  },
};

describe('ViewList', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // jsdom has no layout; the list scrolls the selected result into view.
    Element.prototype.scrollIntoView = jest.fn();
  });

  it('opens the parent from a long recent path without navigating to the child', () => {
    const page = view({ name: 'Returns procedure' });
    const parent = view({ view_id: 'parent', name: 'Operations knowledge center', children: [page] });
    const folder = view({ view_id: 'folder', name: 'Regional workshops and training', children: [parent] });
    const close = jest.fn();

    mockOutline = [view({ view_id: 'space', name: 'Harbor Recovery', children: [folder] })];
    render(<ViewList title='Recent pages' views={[page]} loading={false} onClose={close} />);
    mockOutline = [];

    expect(screen.getByText(page.name)).toBeTruthy();
    fireEvent.click(screen.getByText(parent.name));
    expect(mockToView).toHaveBeenCalledTimes(1);
    expect(mockToView).toHaveBeenCalledWith('parent');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('shows the primary cell for a recent row and navigates by document id', () => {
    const row = view({
      name: 'page-id',
      extra: { row_document: { source: { database_id: 'db', database_view_id: 'list', row_id: 'row' } } },
    });

    jest.mocked(useBreadcrumbTitle).mockReturnValue('Dec 14 - Dec 27');
    render(<ViewList title='Recent pages' views={[row]} loading={false} onClose={jest.fn()} />);

    expect(useBreadcrumbTitle).toHaveBeenCalledWith(row, UIVariant.App);
    expect(screen.queryByText(row.view_id)).toBeNull();
    fireEvent.click(screen.getByText('Dec 14 - Dec 27'));
    expect(mockToView).toHaveBeenCalledWith(row.view_id, undefined);
  });

  it('shows the matched image and its text instead of the page preview', () => {
    renderList([imageResult]);

    const evidence = screen.getByTestId('search-result-evidence');

    expect(evidence.getAttribute('data-kind')).toBe('image');
    expect(evidence.textContent).toContain('Found in an image');
    expect(evidence.textContent).toContain('Quarterly revenue chart');
    expect(screen.getByTestId('evidence-thumbnail').getAttribute('src')).toBe(imageResult.evidence?.imageUrl);
    expect(screen.queryByText('Page text that is not shown')).toBeNull();
  });

  it('shows the thumbnail of another matched image in the same page after one failed to load', () => {
    const list = (items: SearchViewListItem[]) => (
      <ViewList title='Best matches' items={items} loading={false} query='revenue' onClose={jest.fn()} />
    );
    const { rerender } = render(list([imageResult]));

    fireEvent.error(screen.getByTestId('evidence-thumbnail'));
    expect(screen.queryByTestId('evidence-thumbnail')).toBeNull();

    // A new query keeps the item for the same page mounted, and it matched a different image.
    const forecast = '/api/file_storage/workspace-id/v1/blob/page-id/forecast.png';

    rerender(
      list([{ ...imageResult, evidence: { kind: 'image', matchedText: 'Revenue forecast', imageUrl: forecast } }])
    );
    expect(screen.getByTestId('evidence-thumbnail').getAttribute('src')).toBe(forecast);
  });

  it('opens the page at the matched image when the result is clicked', () => {
    const onClose = renderList([imageResult]);

    fireEvent.click(screen.getByText('Launch plan'));

    expect(mockToView).toHaveBeenCalledWith('page-id', 'image-block');
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the selected image result through a final reorder and opens its updated matching block', () => {
    const onClose = jest.fn();
    const other: SearchViewListItem = { id: 'other-page:', view: view({ view_id: 'other-page', name: 'Other page' }) };
    const list = (items: SearchViewListItem[]) => (
      <ViewList title='Best matches' items={items} loading={false} query='revenue' onClose={onClose} />
    );
    const { rerender } = render(list([imageResult, other]));

    fireEvent.keyDown(document, { key: 'Tab', keyCode: 9, which: 9 });
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'auto' }));
    rerender(list([other, { ...imageResult, blockId: 'final-image-block' }]));
    fireEvent.keyDown(document, { key: 'Enter', keyCode: 13, which: 13 });

    expect(mockToView).toHaveBeenCalledWith('page-id', 'final-image-block');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('lets unselected Enter submit and consumes Enter only for a keyboard-selected result', () => {
    const onClose = renderList([imageResult]);
    const enter = { key: 'Enter', keyCode: 13, which: 13 };

    expect(fireEvent.keyDown(document, enter)).toBe(true);
    expect(mockToView).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'ArrowDown', keyCode: 40, which: 40 });
    expect(fireEvent.keyDown(document, { ...enter, isComposing: true })).toBe(true);
    expect(mockToView).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(document, enter)).toBe(false);
    expect(mockToView).toHaveBeenCalledWith('page-id', 'image-block');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the verification of the row that matched, not of its database', () => {
    const grid = view({ view_id: 'grid-id', name: 'Receipts', layout: ViewLayout.Grid });

    renderList([
      { id: 'page-id:', view: view() },
      { id: 'grid-id:row-id', view: grid, rowId: 'row-id', title: 'Fuel' },
      { id: 'grid-id:', view: grid, rowId: null },
    ]);

    const targets = screen.getAllByTestId('verification-badge').map((badge) => badge.getAttribute('data-target'));

    expect(targets).toEqual(['page-id', 'row-id', 'grid-id']);
  });

  it('shows the verification of the database for one of its tabs', () => {
    const board = view({ view_id: 'board-id', name: 'Board', layout: ViewLayout.Board });

    mockOutline = [
      view({
        view_id: 'container-id',
        name: 'Tasks',
        layout: ViewLayout.Grid,
        extra: { is_space: false, is_database_container: true },
        children: [board],
      }),
    ];
    renderList([{ id: 'board-id', view: board }]);
    mockOutline = [];

    expect(screen.getByTestId('verification-badge').getAttribute('data-target')).toBe('container-id');
  });

  it('opens the selected result at its block with the keyboard, and a row as a row', () => {
    const row: SearchViewListItem = {
      id: 'grid-id:row-id',
      view: view({ view_id: 'grid-id', name: 'Receipts', layout: ViewLayout.Grid }),
      rowId: 'row-id',
      evidence: { kind: 'pdf', matchedText: 'Fuel invoice' },
    };

    renderList([imageResult, row]);
    expect(screen.getAllByTestId('search-result-evidence')[1].textContent).toContain('Found in a PDF');

    fireEvent.keyDown(document, { key: 'Tab', keyCode: 9, which: 9 });
    fireEvent.keyDown(document, { key: 'Enter', keyCode: 13, which: 13 });
    expect(mockToView).toHaveBeenLastCalledWith('page-id', 'image-block');

    fireEvent.click(screen.getByText('Receipts'));
    expect(mockToView).toHaveBeenLastCalledWith('grid-id', 'row-id');
  });
});
