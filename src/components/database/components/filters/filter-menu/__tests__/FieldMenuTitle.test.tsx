import { render, screen } from '@testing-library/react';

import FieldMenuTitle from '../FieldMenuTitle';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs', () => ({
  useConditionsReadOnly: () => false,
  useFieldSelector: () => ({ field: new Map([['name', 'Verification']]) }),
}));
jest.mock('@/application/database-yjs/dispatch', () => ({
  useEnterAdvancedMode: () => jest.fn(),
  useRemoveFilter: () => jest.fn(),
}));
jest.mock('@/components/database/components/conditions/context', () => ({ useConditionsContext: () => undefined }));

it('has a spoken name for the menu of the filter', () => {
  render(<FieldMenuTitle fieldId='verification' filterId='filter' renderConditionSelect={null} />);
  expect(screen.getByRole('button', { name: 'button.more' })).toBe(screen.getByTestId('filter-more-options-button'));
});
