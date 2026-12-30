import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import DateTimeInput from '../DateTimeInput';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

// The typed day must not roll over when the base date's day is past the end of the typed month.
it.each([
  ['an empty input on Oct 31', undefined, '09/12/2026', new Date(2026, 8, 12, 12)],
  ['an existing Jan 31 date', new Date(2026, 0, 31, 9, 30), '02/15/2026', new Date(2026, 1, 15, 9, 30)],
])('typing a shorter month keeps the typed date for %s', (_, date, typed, expected) => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 9, 31, 12));
  const onDateChange = jest.fn();

  render(<DateTimeInput date={date} dateFormat='MM/DD/YYYY' timeFormat='HH:mm' onDateChange={onDateChange} />);
  fireEvent.change(screen.getByTestId('datetime-date-input'), { target: { value: typed } });

  expect(onDateChange).toHaveBeenLastCalledWith(expected, 'date');
});

describe('leaving a field', () => {
  const current = new Date(2026, 11, 16, 11);

  function open(date: Date | undefined = current, formats = { dateFormat: 'MM/DD/YYYY', timeFormat: 'h:mm A' }) {
    const onDateChange = jest.fn();
    const onValidityChange = jest.fn();

    render(
      <DateTimeInput
        includeTime
        date={date}
        {...formats}
        onDateChange={onDateChange}
        onValidityChange={onValidityChange}
      />
    );
    const field = (name: 'date' | 'time') => screen.getByTestId<HTMLInputElement>(`datetime-${name}-input`);

    return {
      onDateChange,
      field,
      isValid: () => onValidityChange.mock.lastCall?.[0],
      type: (name: 'date' | 'time', value: string) => {
        act(() => field(name).focus());
        fireEvent.change(field(name), { target: { value } });
      },
      leave: (name: 'date' | 'time') => act(() => field(name).blur()),
    };
  }

  it.each([
    ['MM/DD/YYYY', '3/1/2027'],
    ['DD/MM/YYYY', '1/3/2027'],
    ['YYYY/MM/DD', '2027/3/1'],
    ['MMM DD, YYYY', 'Mar 1, 2027'],
  ])('takes a date without its zeros (%s)', (dateFormat, text) => {
    const { onDateChange, type, leave, isValid } = open(current, { dateFormat, timeFormat: 'HH:mm' });

    type('date', text);
    // It can still go on.
    expect(onDateChange).not.toHaveBeenCalled();
    leave('date');
    expect(onDateChange).toHaveBeenCalledTimes(1);
    expect(onDateChange).toHaveBeenCalledWith(new Date(2027, 2, 1, 11), 'date');
    expect(isValid()).toBe(true);
  });

  it('takes it with Enter as well, and only once', () => {
    const { onDateChange, type, field } = open();

    type('date', '3/1/2027');
    fireEvent.keyDown(field('date'), { key: 'Enter' });
    expect(onDateChange).toHaveBeenCalledTimes(1);
    type('time', '5:30 PM');
    fireEvent.keyDown(field('time'), { key: 'Enter' });
    expect(onDateChange).toHaveBeenCalledTimes(2);
    expect(onDateChange).toHaveBeenLastCalledWith(new Date(2026, 11, 16, 17, 30), 'time');
  });

  it.each([
    ['date', '99/99/2027'],
    ['date', '1 March 2027'],
    ['date', '3/1/27'],
    ['date', ''],
    ['time', '17:30'],
    ['time', 'noon!'],
    ['time', ' '],
  ] as const)('keeps the date when the %s "%s" cannot be read, and says so', (name, text) => {
    const { onDateChange, type, leave, field, isValid } = open();

    expect(isValid()).toBe(true);
    type(name, text);
    leave(name);
    expect(onDateChange).not.toHaveBeenCalled();
    expect(isValid()).toBe(false);
    expect(field(name).value).toBe(text);
    expect(field(name).getAttribute('aria-invalid')).toBe('true');
  });

  it('shows the date again after its text was deleted, where nothing saves it', () => {
    const onDateChange = jest.fn();

    render(
      <DateTimeInput
        includeTime
        date={current}
        dateFormat='MM/DD/YYYY'
        timeFormat='h:mm A'
        onDateChange={onDateChange}
      />
    );
    for (const [id, value] of [
      ['datetime-date-input', '12/16/2026'],
      ['datetime-time-input', '11:00 AM'],
    ]) {
      const field = screen.getByTestId<HTMLInputElement>(id);

      act(() => field.focus());
      fireEvent.change(field, { target: { value: '' } });
      act(() => field.blur());
      expect(field.value).toBe(value);
    }

    expect(onDateChange).not.toHaveBeenCalled();
  });

  it('sets no date in an empty field', () => {
    const onDateChange = jest.fn();

    render(<DateTimeInput includeTime dateFormat='MM/DD/YYYY' timeFormat='HH:mm' onDateChange={onDateChange} />);
    for (const id of ['datetime-date-input', 'datetime-time-input']) {
      act(() => screen.getByTestId(id).focus());
      act(() => screen.getByTestId(id).blur());
    }

    expect(onDateChange).not.toHaveBeenCalled();
  });
});
