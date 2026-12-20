import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import RelationPropertyMenuContent from '@/components/database/components/property/relation/RelationPropertyMenuContent';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const mockUpdate = jest.fn();
const mockOption = {
  database_id: 'events',
  is_two_way: true,
  reciprocal_field_id: 'tasks',
  reciprocal_field_name: 'Subtasks',
};

jest.mock('@/application/database-yjs', () => ({
  useDatabaseContext: () => ({ databaseDoc: { guid: 'events' }, databasePageId: 'events' }),
  useFieldSelector: () => ({ field: { get: () => 'Parent' } }),
  parseRelationTypeOption: () => mockOption,
}));
jest.mock('@/components/database/components/property/relation/useRelationData', () => ({
  useRelationData: () => ({
    relationOption: mockOption,
    relatedDatabaseId: mockOption.database_id,
    databaseCandidates: [],
    onUpdateTypeOption: mockUpdate,
  }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/_shared/view-icon/PageIcon', () => () => null);

async function renderMenu() {
  const result = render(
    <DropdownMenu open>
      <DropdownMenuTrigger>Parent</DropdownMenuTrigger>
      <DropdownMenuContent>
        <RelationPropertyMenuContent fieldId='parent' />
      </DropdownMenuContent>
    </DropdownMenu>
  );

  fireEvent.click(screen.getByText('grid.relation.twoWayRelation'));
  await screen.findByTestId('relation-two-way-enable');
  return result;
}

describe('two-way relation property editing', () => {
  beforeEach(() => {
    mockUpdate.mockReset().mockResolvedValue(undefined);
    mockOption.is_two_way = true;
  });

  it('sends a single enable action when the switch is clicked', async () => {
    mockOption.is_two_way = false;
    await renderMenu();
    fireEvent.click(screen.getByTestId('relation-two-way-enable'));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ is_two_way: true }));
  });

  it.each(['cancel', 'confirm'])('only deletes the reciprocal after confirmation (%s)', async (choice) => {
    await renderMenu();
    fireEvent.click(screen.getByTestId('relation-two-way-enable'));
    await screen.findByRole('alertdialog');
    expect(mockUpdate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(`button.${choice}`));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(mockUpdate.mock.calls).toEqual(choice === 'confirm' ? [[{ is_two_way: false }]] : []);
  });

  it('saves the last valid edit when the menu closes before the debounce expires', async () => {
    const { unmount } = await renderMenu();

    fireEvent.change(screen.getByTestId('relation-reciprocal-name'), { target: { value: 'Child tasks' } });
    unmount();
    expect(mockUpdate.mock.calls).toEqual([[{ reciprocal_field_name: 'Child tasks' }]]);
  });
});
