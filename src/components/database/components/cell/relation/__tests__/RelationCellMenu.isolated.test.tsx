import { act, fireEvent, render, screen } from '@testing-library/react';
import { Doc } from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';

import RelationCellMenu from '../RelationCellMenu';

import type { ReactNode } from 'react';

const mockContext = { templateEditingRowId: undefined as string | undefined };
const mockUpdateRelationCell = jest.fn();
const mockRelationData = {
  loading: false,
  relations: { 'related-database': 'related-view' },
  selectedView: { view_id: 'related-view', name: 'Related tasks' },
  setSelectedView: jest.fn(),
  onUpdateDatabaseId: jest.fn(),
  views: [{ view_id: 'related-view', name: 'Related tasks' }],
  relatedDatabaseId: '' as string,
};

jest.mock('@/application/database-yjs/context', () => ({
  useDatabaseContext: () => mockContext,
}));

jest.mock('@/application/database-yjs/dispatch/relation', () => ({
  useUpdateRelationCell: () => mockUpdateRelationCell,
}));

jest.mock('@/components/database/components/property/relation/useRelationData', () => ({
  useRelationData: () => mockRelationData,
}));

jest.mock('@/components/database/components/cell/relation/NoDatabaseSelectedContent', () => ({
  __esModule: true,
  default: ({ onSelect }: { onSelect: (view: { view_id: string }) => void }) => (
    <button onClick={() => onSelect({ view_id: 'related-view' })}>Configure related database</button>
  ),
}));

jest.mock('@/components/database/components/cell/relation/RelationCellMenuContent', () => ({
  __esModule: true,
  default: ({
    onAddRelationRowId,
    relationRowIds,
  }: {
    onAddRelationRowId: (id: string) => void;
    relationRowIds: string[];
  }) => (
    <>
      <output>{relationRowIds.join(',')}</output>
      <button onClick={() => onAddRelationRowId('existing-task')}>Existing task</button>
    </>
  ),
}));

jest.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverTrigger: () => null,
}));

describe('RelationCellMenu isolated editing', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockContext.templateEditingRowId = 'draft-row';
    mockRelationData.relatedDatabaseId = '';
  });

  afterEach(() => jest.useRealTimers());

  function openMenu() {
    render(<RelationCellMenu open rowId='draft-row' fieldId='relation-field' />);
    act(() => {
      jest.advanceTimersByTime(100);
    });
  }

  it('reflects additions and removals on the same Yjs array without closing the picker', () => {
    mockContext.templateEditingRowId = undefined;
    mockRelationData.relatedDatabaseId = 'related-database';
    const doc = new Doc();
    const data = doc.getArray<string>('links');
    const menu = () => (
      <RelationCellMenu
        open
        rowId='customer'
        fieldId='orders'
        cell={{ data, fieldType: FieldType.Relation, createdAt: 1, lastModified: 1 }}
      />
    );

    data.push(['order-a']);
    const { rerender } = render(menu());

    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(screen.getByRole('status').textContent).toBe('order-a');
    data.push(['order-b']);
    rerender(menu());
    expect(screen.getByRole('status').textContent).toBe('order-a,order-b');
    data.delete(0, 1);
    rerender(menu());
    expect(screen.getByRole('status').textContent).toBe('order-b');
    doc.destroy();
  });

  it('blocks target schema configuration until the isolated row is saved', () => {
    openMenu();
    const configure = screen.getByRole('button', { name: 'Configure related database' });

    expect(configure.closest('fieldset')?.disabled).toBe(true);
    fireEvent.click(configure);
    expect(mockRelationData.setSelectedView).not.toHaveBeenCalled();
    expect(mockRelationData.onUpdateDatabaseId).not.toHaveBeenCalled();
  });

  it('keeps configured relations editable through the row cell dispatcher', () => {
    mockRelationData.relatedDatabaseId = 'related-database';
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Existing task' }));

    expect(mockUpdateRelationCell).toHaveBeenCalledWith({ insertedRowIds: ['existing-task'] });
    expect(mockRelationData.onUpdateDatabaseId).not.toHaveBeenCalled();
  });

  it('preserves target schema configuration for persisted rows', () => {
    mockContext.templateEditingRowId = undefined;
    openMenu();
    const configure = screen.getByRole('button', { name: 'Configure related database' });

    expect(configure.closest('fieldset')?.disabled).toBe(false);
    fireEvent.click(configure);
    expect(mockRelationData.setSelectedView).toHaveBeenCalledWith({ view_id: 'related-view' });
    expect(mockRelationData.onUpdateDatabaseId).toHaveBeenCalledWith('related-database');
  });
});
