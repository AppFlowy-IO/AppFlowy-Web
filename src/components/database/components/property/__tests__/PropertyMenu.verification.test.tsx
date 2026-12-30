import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { FieldType } from '@/application/database-yjs/database.type';
import { YjsDatabaseKey } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import GridFieldMenu from '@/components/database/components/grid/grid-column/GridFieldMenu';
import PropertyMenu from '@/components/database/components/property/PropertyMenu';

const mockField = new Map<string, unknown>();
const mockSwitchType = jest.fn();
/** The property that Cloud has for the database. */
let mockProperty: { id: string } | undefined;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));
jest.mock('@/application/database-yjs', () => ({
  ...jest.requireActual('@/application/database-yjs/database.type'),
  useFieldSelector: () => ({ field: mockField }),
  useDatabaseView: () => undefined,
  useFieldVisibility: () => 0,
  useFieldWrap: () => false,
}));
jest.mock('@/application/database-yjs/dispatch', () => ({
  useAddAdvancedFilterAndRebuild: () => jest.fn(),
  useAddFilter: () => jest.fn(),
  useAddPropertyLeftDispatch: () => jest.fn(),
  useAddPropertyRightDispatch: () => jest.fn(),
  useDuplicatePropertyDispatch: () => jest.fn(),
  useHidePropertyDispatch: () => jest.fn(),
  useShowPropertyDispatch: () => jest.fn(),
  useSwitchPropertyType: () => mockSwitchType,
  useTogglePropertyWrapDispatch: () => jest.fn(),
  useUpdatePropertyNameDispatch: () => jest.fn(),
}));
jest.mock('@/application/page-verification/database', () => ({
  useDatabaseVerification: () => ({ property: mockProperty }),
}));
jest.mock('@/application/page-verification/native', () => ({
  getVerificationPropertyId: () => 'connected',
}));
jest.mock('@/application/database-yjs/dispatch/relation', () => ({ useUpdateRelationTypeOption: () => jest.fn() }));
jest.mock('@/components/page-verification/useVerificationPropertyConversion', () => ({
  useVerificationPropertyConversion: () => ({ convert: jest.fn(), feedback: null }),
}));
jest.mock('@/components/database/components/conditions/context', () => ({ useConditionsActions: () => ({}) }));
jest.mock('@/components/database/grid/useGridContext', () => ({ useGridContext: () => ({}) }));
jest.mock('@/components/database/components/property/ClearCellsConfirm', () => () => null);
jest.mock('@/components/database/components/property/PropertyProfile', () => () => null);
jest.mock('@/components/database/components/property/PropertySelectTrigger', () => () => null);
jest.mock('@/components/database/components/property/DeletePropertyConfirm', () => () => null);
jest.mock('@/components/database/components/property/number/NumberPropertyMenuContent', () => () => null);
jest.mock('@/components/database/components/property/date/DataTimePropertyMenuContent', () => () => null);
jest.mock('@/components/database/components/property/formula/FormulaPropertyMenuContent', () => () => null);
jest.mock('@/components/database/components/property/media/FileMediaPropertyMenuContent', () => () => null);
jest.mock('@/components/database/components/property/relation/RelationPropertyMenuContent', () => () => null);
jest.mock('@/components/database/components/property/rollup/RollupPropertyMenuContent', () => () => null);
jest.mock('@/components/database/components/property/select/SelectPropertyMenuContent', () => () => null);
jest.mock('@/components/database/components/property/translate/TranslatePropertyMenuContext', () => () => null);
jest.mock(
  '@/components/database/components/property/relation/RelationCreationDialog',
  () =>
    ({ onCreate }: { onCreate: (result: { fieldName: string }) => void }) =>
      <button onClick={() => onCreate({ fieldName: 'Projects' })}>Create relation</button>
);

beforeEach(() => {
  mockField.set(YjsDatabaseKey.type, FieldType.Number);
  mockProperty = undefined;
});

it.each([
  ['row page', 'property-menu', <PropertyMenu key='row' fieldId='field' open />],
  [
    'column header',
    'grid-field',
    <GridFieldMenu key='column' fieldId='field' rowKey='header' menuOpen setMenuOpen={jest.fn()} />,
  ],
])('offers Duplicate in the %s menu for every property but Verification', (_name, prefix, menu) => {
  const { unmount } = render(menu);

  expect(screen.getByTestId(`${prefix}-duplicate`)).toBeTruthy();
  unmount();
  mockField.set(YjsDatabaseKey.type, FieldType.Verification);
  render(menu);
  expect(screen.getByTestId(`${prefix}-delete`)).toBeTruthy();
  expect(screen.queryByTestId(`${prefix}-duplicate`)).toBeNull();
});

it.each([
  ['of another type', FieldType.Number, undefined, true],
  ['that is connected', FieldType.Verification, { id: 'connected' }, true],
  ['that was connected to an earlier property', FieldType.Verification, { id: 'other' }, false],
  ['of a copied database', FieldType.Verification, undefined, false],
])('offers to clear a column %s (%#)', (_name, type, property, offered) => {
  mockField.set(YjsDatabaseKey.type, type);
  mockProperty = property;
  render(<GridFieldMenu fieldId='field' rowKey='header' menuOpen setMenuOpen={jest.fn()} />);
  expect(screen.getByTestId('grid-field-delete')).toBeTruthy();
  expect(!!screen.queryByTestId('grid-field-clear')).toBe(offered);
});

it('tells the person when the property could not become a relation', async () => {
  mockSwitchType.mockRejectedValue(new Error('Field not found'));
  render(<PropertyMenu fieldId='field' />);
  fireEvent.click(screen.getByText('Create relation'));
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('grid.verification.conversionError'));
});
