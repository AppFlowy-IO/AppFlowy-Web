import { fireEvent, render, screen } from '@testing-library/react';

import { TEMPLATE_PARENT_ROW } from '@/application/database-yjs/template/metadata';

import { TemplateParentContext } from '../TemplateParentContext';
import { TemplateRelationFilter } from '../TemplateRelationFilter';

const mockLoadViewMeta = jest.fn();

jest.mock('@/application/database-yjs/context', () => ({
  useDatabase: () => ({ get: () => 'notes' }),
  useDatabaseContext: () => ({ activeViewId: 'view', loadViewMeta: mockLoadViewMeta }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options: { defaultValue: string }) => options.defaultValue }),
}));
jest.mock('@/components/database/components/cell/relation/RelationCellMenuContent', () => ({
  __esModule: true,
  default: ({ relationRowIds }: { relationRowIds: string[] }) => (
    <div data-testid='rows'>{relationRowIds.join(',')}</div>
  ),
}));

describe('This page in relation filters', () => {
  const parent = { documentId: 'template', databaseId: 'projects', depth: 1, changed: jest.fn(), loaded: jest.fn() };
  const props = {
    relatedDatabaseId: 'projects',
    relationRowIds: ['row'],
    onAddRelationRowId: jest.fn(),
    onRemoveRelationRowId: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockLoadViewMeta.mockResolvedValue({ parent_view_id: 'template' });
  });

  it('only offers the parent in a template with a matching relation', () => {
    const { rerender } = render(<TemplateRelationFilter {...props} />);

    expect(screen.queryByRole('checkbox')).toBeNull();
    rerender(
      <TemplateParentContext.Provider value={parent}>
        <TemplateRelationFilter {...props} relatedDatabaseId='other' />
      </TemplateParentContext.Provider>
    );
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(mockLoadViewMeta).not.toHaveBeenCalled();
  });

  it('adds and removes the marker without sending it to the normal row loader', async () => {
    const { rerender } = render(
      <TemplateParentContext.Provider value={parent}>
        <TemplateRelationFilter {...props} />
      </TemplateParentContext.Provider>
    );

    fireEvent.click(await screen.findByRole('checkbox', { name: 'This page' }));
    expect(props.onAddRelationRowId).toHaveBeenCalledWith(TEMPLATE_PARENT_ROW);
    rerender(
      <TemplateParentContext.Provider value={parent}>
        <TemplateRelationFilter {...props} relationRowIds={['row', TEMPLATE_PARENT_ROW]} />
      </TemplateParentContext.Provider>
    );
    expect(screen.getByTestId('rows').textContent).toBe('row');
    fireEvent.click(screen.getByRole('checkbox'));
    expect(props.onRemoveRelationRowId).toHaveBeenCalledWith(TEMPLATE_PARENT_ROW);
  });

  it('does not carry ownership between templates and respects read-only filters', async () => {
    const { rerender } = render(
      <TemplateParentContext.Provider value={parent}>
        <TemplateRelationFilter {...props} disabled />
      </TemplateParentContext.Provider>
    );

    fireEvent.click(await screen.findByRole('checkbox'));
    expect(props.onAddRelationRowId).not.toHaveBeenCalled();
    rerender(
      <TemplateParentContext.Provider value={{ ...parent, documentId: 'other' }}>
        <TemplateRelationFilter {...props} />
      </TemplateParentContext.Provider>
    );
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
