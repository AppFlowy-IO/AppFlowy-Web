import { fireEvent, render, screen } from '@testing-library/react';

import { FieldType } from '@/application/database-yjs/database.type';

import DateTimeCellPicker from '../DateTimeCellPicker';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs', () => ({
  FieldType: { DateTime: 2 },
  useDatabaseViewLayout: () => 0,
  useDatabaseContext: () => ({}),
  useFieldSelector: () => ({}),
  getTypeOptions: jest.fn(),
  getFieldDateTimeFormats: () => ({ dateFormat: 0, timeFormat: 0 }),
}));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUser: () => undefined }));
jest.mock('../DateTimeFormatMenu', () => () => null);

it.each([false, true])('shows the month of the date typed in the open picker (range %s)', (isRange) => {
  const updateCell = jest.fn();
  const data = String(new Date(2026, 11, 16, 12).getTime() / 1000);

  render(
    <DateTimeCellPicker
      open
      fieldId='date'
      rowId='row'
      cell={{ data, fieldType: FieldType.DateTime, createdAt: 0, lastModified: 0, isRange }}
      updateCell={updateCell}
      onOpenChange={jest.fn()}
    />
  );
  const input = screen.getAllByTestId('datetime-date-input')[isRange ? 1 : 0];

  expect(screen.getByText('December 2026')).toBeTruthy();
  fireEvent.change(input, { target: { value: isRange ? '01/02/2027' : '04/02/2026' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(updateCell).toHaveBeenCalledTimes(1);
  expect(screen.getByText(isRange ? 'January 2027' : 'April 2026')).toBeTruthy();
  expect(screen.getByRole('gridcell', { name: '2', selected: true })).toBeTruthy();
});
