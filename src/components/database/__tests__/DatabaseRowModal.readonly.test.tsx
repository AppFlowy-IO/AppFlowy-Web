import { fireEvent, render, screen } from '@testing-library/react';

import { mockResizeObserver } from '@/__mocks__/resizeObserver';
import { useReadOnly } from '@/application/database-yjs';
import { RowTemplateMenuProvider, useRegisterRowTemplate } from '@/components/database/components/template/RowTemplateMenu';
import DatabaseRowModal from '@/components/database/DatabaseRowModal';

mockResizeObserver();

jest.mock('@/application/database-yjs', () => ({
  useDatabaseContextOptional: jest.fn(() => ({})),
  useDatabase: () => undefined,
  useDatabaseView: () => undefined,
  useReadOnly: jest.fn(),
  useRowOrdersSelector: () => [],
  useNavigateToRow: () => undefined,
}));

jest.mock('@/application/database-yjs/dispatch', () => ({
  useDuplicateRowDispatch: jest.fn(() => jest.fn()),
  useTrashAwareDeleteRowsDispatch: jest.fn(() => jest.fn()),
}));

jest.mock('@/components/database/DatabaseRow', () => ({
  DatabaseRow: ({ rowId }: { rowId: string }) => <div data-testid={`database-row-${rowId}`} />,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mockUseReadOnly = useReadOnly as jest.MockedFunction<typeof useReadOnly>;

describe('DatabaseRowModal readonly actions', () => {
  it('keeps readonly navigation available but removes duplicate and delete controls', () => {
    mockUseReadOnly.mockReturnValue(true);
    const openPage = jest.fn();

    render(<DatabaseRowModal onOpenChange={jest.fn()} open openPage={openPage} rowId='row-1' />);

    expect(screen.getByTestId('database-row-row-1')).toBeTruthy();
    expect(screen.queryByTestId('row-detail-more-actions')).toBeNull();
    expect(screen.queryByTestId('row-detail-duplicate')).toBeNull();
    expect(screen.queryByTestId('row-detail-delete')).toBeNull();
    expect(screen.getByTestId('row-detail-open-full-page')).toBeTruthy();
  });

  it('does not borrow Apply from a full page behind a peek of the same row', () => {
    mockUseReadOnly.mockReturnValue(false);

    function FullPageEditor() {
      useRegisterRowTemplate('row-1', jest.fn());
      return null;
    }

    render(
      <RowTemplateMenuProvider>
        <FullPageEditor />
        <DatabaseRowModal onOpenChange={jest.fn()} open rowId='row-1' />
      </RowTemplateMenuProvider>
    );
    const trigger = screen.getByRole('button', { name: 'grid.rowPage.moreRowActions' });

    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.getByTestId('row-detail-duplicate')).toBeTruthy();
    expect(screen.queryByTestId('apply-template')).toBeNull();
  });

  it('keeps an open menu, which can hold the form of an automation, until it is closed', () => {
    const modal = () => <DatabaseRowModal onOpenChange={jest.fn()} open rowId='row-1' />;

    mockUseReadOnly.mockReturnValue(false);
    const { rerender } = render(modal());

    fireEvent.keyDown(screen.getByTestId('row-detail-more-actions'), { key: 'Enter' });
    const menu = screen.getByRole('menu');

    mockUseReadOnly.mockReturnValue(true);
    rerender(modal());
    expect(screen.getByRole('menu')).toBe(menu);
    expect(screen.getByTestId('row-detail-duplicate').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('row-detail-delete').getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByTestId('row-detail-more-actions')).toBeNull();
  });

  it('keeps the row mutation menu available for editable databases', () => {
    mockUseReadOnly.mockReturnValue(false);

    render(<DatabaseRowModal onOpenChange={jest.fn()} open openPage={jest.fn()} rowId='row-1' />);

    expect(screen.getByTestId('row-detail-open-full-page')).toBeTruthy();
    expect(screen.getByTestId('row-detail-more-actions')).toBeTruthy();
  });
});
