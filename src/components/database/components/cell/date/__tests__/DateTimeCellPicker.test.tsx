import { cleanup, fireEvent, render, screen } from '@testing-library/react';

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

function renderPicker({
  isRange = false,
  includeTime = false,
  end,
}: { isRange?: boolean; includeTime?: boolean; end?: Date }) {
  const updateCell = jest.fn();
  const data = String(new Date(2026, 11, 16, 12).getTime() / 1000);
  const endTimestamp = end && String(end.getTime() / 1000);

  render(
    <DateTimeCellPicker
      open
      fieldId='date'
      rowId='row'
      cell={{ data, fieldType: FieldType.DateTime, createdAt: 0, lastModified: 0, isRange, includeTime, endTimestamp }}
      updateCell={updateCell}
      onOpenChange={jest.fn()}
    />
  );

  return updateCell;
}

it.each([false, true])('shows the month of the date typed in the open picker (range %s)', (isRange) => {
  const updateCell = renderPicker({ isRange });
  const input = screen.getAllByTestId('datetime-date-input')[isRange ? 1 : 0];

  expect(screen.getByText('December 2026')).toBeTruthy();
  fireEvent.change(input, { target: { value: isRange ? '01/02/2027' : '04/02/2026' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(updateCell).toHaveBeenCalledTimes(1);
  expect(screen.getByText(isRange ? 'January 2027' : 'April 2026')).toBeTruthy();
  expect(screen.getByRole('gridcell', { name: '2', selected: true })).toBeTruthy();
});

it('keeps the browsed month when a time edit is committed on blur', () => {
  const updateCell = renderPicker({ includeTime: true });

  fireEvent.click(screen.getByRole('button', { name: 'Go to next month' }));
  expect(screen.getByText('January 2027')).toBeTruthy();

  const input = screen.getByTestId('datetime-time-input');

  fireEvent.change(input, { target: { value: '3:45 PM' } });
  fireEvent.blur(input);

  expect(updateCell).toHaveBeenCalledWith(String(new Date(2026, 11, 16, 15, 45).getTime() / 1000), expect.anything());
  expect(screen.getByText('January 2027')).toBeTruthy();
});

it('keeps the clicked day in place when an unchanged end time loses focus', () => {
  renderPicker({ isRange: true, includeTime: true, end: new Date(2027, 1, 4, 15) });
  const day = screen.getByRole('gridcell', { name: '22' });
  const input = screen.getAllByTestId('datetime-time-input')[1];

  fireEvent.focus(input);
  fireEvent.mouseDown(day);
  fireEvent.blur(input);
  expect(screen.getByText('December 2026')).toBeTruthy();
  expect(day.isConnected).toBe(true);
});

it('returns to the selected month when the same date is retyped', () => {
  renderPicker({});
  fireEvent.click(screen.getByRole('button', { name: 'Go to next month' }));
  expect(screen.getByText('January 2027')).toBeTruthy();

  const input = screen.getByTestId('datetime-date-input');

  fireEvent.change(input, { target: { value: '' } });
  fireEvent.change(input, { target: { value: '12/16/2026' } });
  expect(screen.getByText('December 2026')).toBeTruthy();
});

function renderRange() {
  const timestamp = (hour: number) => String(new Date(2026, 11, 16, hour).getTime() / 1000);
  const updateCell = jest.fn();
  const picker = (start: number, end: number, isRange = true) => (
    <DateTimeCellPicker
      open
      fieldId='date'
      rowId='row'
      cell={{
        data: timestamp(start),
        endTimestamp: isRange ? timestamp(end) : undefined,
        fieldType: FieldType.DateTime,
        createdAt: 0,
        lastModified: 0,
        isRange,
        includeTime: true,
      }}
      updateCell={updateCell}
      onOpenChange={jest.fn()}
    />
  );
  const { rerender } = render(picker(10, 17));

  return { updateCell, timestamp, receive: (...args: Parameters<typeof picker>) => rerender(picker(...args)) };
}

it.each([0, 1])('keeps a pending time edit at endpoint %i when the other endpoint changes', (index) => {
  const { updateCell, timestamp, receive } = renderRange();
  const inputs = screen.getAllByTestId<HTMLInputElement>('datetime-time-input');
  const input = inputs[index];
  const draft = index === 0 ? '9:00 AM' : '6:00 PM';

  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: draft } });
  if (index === 0) receive(10, 16);
  else receive(11, 17);

  expect(inputs[1 - index].value).toBe(index === 0 ? '4:00 PM' : '11:00 AM');
  expect(input.value).toBe(draft);
  expect(updateCell).not.toHaveBeenCalled();
  fireEvent.blur(input);
  expect(updateCell).toHaveBeenCalledWith(timestamp(index === 0 ? 9 : 11), {
    endTimestamp: timestamp(index === 0 ? 16 : 18),
    isRange: true,
    includeTime: true,
  });
});

it('does not restore a range another editor turned off', () => {
  const { updateCell, timestamp, receive } = renderRange();

  receive(11, 17, false);
  const input = screen.getByTestId('datetime-time-input');

  fireEvent.change(input, { target: { value: '9:00 AM' } });
  fireEvent.blur(input);
  expect(updateCell).toHaveBeenCalledWith(timestamp(9), {
    endTimestamp: undefined,
    isRange: false,
    includeTime: true,
  });
});

describe('when the row of the open picker leaves the grid', () => {
  const type = (value: string, index = 0) =>
    fireEvent.change(screen.getAllByTestId('datetime-time-input')[index], { target: { value } });

  it('saves the time that is being typed', () => {
    const updateCell = renderPicker({ includeTime: true });

    type('3:45 PM');
    expect(updateCell).not.toHaveBeenCalled();
    cleanup();
    expect(updateCell).toHaveBeenCalledTimes(1);
    expect(updateCell).toHaveBeenCalledWith(String(new Date(2026, 11, 16, 15, 45).getTime() / 1000), {
      endTimestamp: undefined,
      isRange: false,
      includeTime: true,
    });
  });

  it.each([
    ['nothing is typed', () => undefined],
    ['the typed text is not a time yet', () => type('3:4')],
    ['the time is the same again', () => ['11:00 AM', '12:00 PM'].forEach((text) => type(text))],
  ])('writes nothing if %s', (_, edit) => {
    const updateCell = renderPicker({ includeTime: true });

    edit();
    cleanup();
    expect(updateCell).not.toHaveBeenCalled();
  });

  it('does not save a time again', () => {
    const updateCell = renderPicker({ includeTime: true });

    type('3:45 PM');
    fireEvent.blur(screen.getByTestId('datetime-time-input'));
    cleanup();
    expect(updateCell).toHaveBeenCalledTimes(1);
  });

  it('keeps what another editor has changed meanwhile', () => {
    const { updateCell, timestamp, receive } = renderRange();

    // A new start replaces the time that was being typed for it, and stays next to a new end time.
    type('9:00 AM');
    receive(11, 17);
    type('6:00 PM', 1);
    receive(12, 17);
    cleanup();
    expect(updateCell).toHaveBeenCalledTimes(1);
    expect(updateCell).toHaveBeenCalledWith(timestamp(12), {
      endTimestamp: timestamp(18),
      isRange: true,
      includeTime: true,
    });
  });

  it('does not restore a range another editor turned off', () => {
    const { updateCell, receive } = renderRange();

    type('6:00 PM', 1);
    receive(10, 17, false);
    cleanup();
    expect(updateCell).not.toHaveBeenCalled();
  });
});
