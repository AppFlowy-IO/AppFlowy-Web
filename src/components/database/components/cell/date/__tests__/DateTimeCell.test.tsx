import { fireEvent, render, screen } from '@testing-library/react';

import { FieldType } from '@/application/database-yjs/database.type';
import { copyTextToClipboard } from '@/utils/copy';

import { DateTimeCell } from '../DateTimeCell';

const mockRange = '12/16/2026 11:59 PM → 12/17/2026 11:59 PM';

jest.mock('@/application/database-yjs', () => ({
  useDateTimeCellString: (cell: { isRange: boolean }) => cell.isRange ? mockRange : '12/31/2026 8:21 PM',
}));
jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateCellDispatch: () => jest.fn() }));
jest.mock('@/components/database/row-peek/RowPeekNavigation', () => ({ useRowPeekNavigationGuard: jest.fn() }));
jest.mock('@/utils/copy', () => ({ copyTextToClipboard: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../DateTimeCellPicker', () => () => null);

const props = {
  rowId: 'row',
  fieldId: 'date',
  cell: {
    fieldType: FieldType.DateTime as const,
    data: '1797436740',
    endTimestamp: '1797523140',
    includeTime: true,
    isRange: true,
    createdAt: 0,
    lastModified: 0,
  },
  wrap: false,
  isHovering: true,
};

it('shows the whole clipped range on hover and copies both dates even in a read-only grid', async () => {
  render(<DateTimeCell {...props} readOnly />);
  const label = screen.getByText(mockRange);

  Object.defineProperties(label, { clientWidth: { value: 105 }, scrollWidth: { value: 322 } });
  fireEvent.pointerMove(label);
  const tooltip = await screen.findByRole('tooltip');

  expect(tooltip.textContent).toBe(mockRange);
  fireEvent.click(screen.getByRole('button'));
  expect(copyTextToClipboard).toHaveBeenCalledWith(mockRange);
});

it('leaves fitting or wrapped dates readable without an extra tooltip', () => {
  const view = render(<DateTimeCell {...props} />);
  const label = screen.getByText(mockRange);

  Object.defineProperties(label, { clientWidth: { value: 322 }, scrollWidth: { value: 322 } });
  fireEvent.focus(label);
  expect(screen.queryByRole('tooltip')).toBeNull();
  view.rerender(<DateTimeCell {...props} wrap />);
  expect(screen.getByText(mockRange).classList.contains('truncate')).toBe(false);
});

it('keeps the time suffix visible for a single timestamp without changing the copied value', () => {
  render(<DateTimeCell {...props} cell={{ ...props.cell, isRange: false }} />);
  const label = screen.getByText('12/31/2026 8:21 PM');

  expect(label.tagName).toBe('BDI');
  expect(label.parentElement?.dir).toBe('rtl');
  fireEvent.click(screen.getByRole('button'));
  expect(copyTextToClipboard).toHaveBeenCalledWith('12/31/2026 8:21 PM');
});
