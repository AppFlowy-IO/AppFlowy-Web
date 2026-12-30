import { render, screen } from '@testing-library/react';

import { CardField } from '../CardField';

import type { CSSProperties, ReactNode } from 'react';

// `ty` 20 is Verification.
const mockField = { get: (key: string) => (key === 'ty' ? 20 : undefined) };

jest.mock('@/application/database-yjs', () => ({
  FieldType: jest.requireActual('@/application/database-yjs/database.type').FieldType,
  useFieldSelector: () => ({ field: mockField, clock: 0 }),
  useReadOnly: () => false,
}));
jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateCellDispatch: () => jest.fn() }));
jest.mock('@/components/database/components/cell/Cell', () => ({
  // The row stores nothing for Verification: its value comes from Cloud.
  CellValue: ({ children }: { children: (cell: undefined) => ReactNode }) => children(undefined),
  Cell: ({ readOnly, style }: { readOnly?: boolean; style?: CSSProperties }) => (
    <span data-testid='value' style={style}>
      {readOnly ? 'read only' : 'editable'}
    </span>
  ),
}));
jest.mock('@/components/database/components/cell/primary', () => ({ PrimaryCell: () => null }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('shows Verification on a card although the row has no stored value for it', () => {
  render(<CardField fieldId='verification' rowId='row' />);

  expect(screen.getByTestId('value').textContent).toBe('read only');
  expect(screen.getByTestId('value').style.fontSize).toBe('12px');
});
