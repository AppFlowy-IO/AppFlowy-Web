import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { defaultRule, openTemplateSchedule, type TemplateScope } from '@/application/database-yjs/template/schedule';

import { TemplateRepeatDialog } from '../TemplateRepeatDialog';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue: string }) => options?.defaultValue ?? key }),
}));
jest.mock('@/application/db', () => ({}));
jest.mock('@/application/database-yjs/template/schedule', () => ({
  ...jest.requireActual('@/application/database-yjs/template/schedule'),
  openTemplateSchedule: jest.fn(),
}));

const load = jest.mocked(openTemplateSchedule);

function open() {
  const close = jest.fn();

  render(<TemplateRepeatDialog name='Check-in' templateId='test' scope={{} as TemplateScope} onClose={close} />);
  return close;
}

function expectFieldError(field: HTMLElement, message: string) {
  expect(field.getAttribute('aria-invalid')).toBe('true');
  expect(document.getElementById(field.getAttribute('aria-describedby') ?? '')?.textContent).toBe(message);
}

it('describes each invalid field independently and saves the corrected rule', async () => {
  const save = jest.fn();
  const rule = { ...defaultRule(), start: '2028-02-29T09:45' };

  load.mockResolvedValueOnce({ rule, save });
  const close = open();
  const preset = await screen.findByRole('combobox', { name: 'Repeat' });

  expect(screen.getByRole<HTMLInputElement>('spinbutton').disabled).toBe(true);
  fireEvent.change(preset, { target: { value: 'custom' } });
  const interval = await screen.findByRole('spinbutton', { name: 'Interval' });
  const zone = screen.getByLabelText('Time zone');
  const start = screen.getByLabelText('First occurrence');
  const submit = screen.getByRole('button', { name: 'Save' });

  for (const value of ['0', '366', '1.5', '']) {
    fireEvent.change(interval, { target: { value } });
    expectFieldError(interval, 'Enter a whole number from 1 to 365.');
    expect(submit.hasAttribute('disabled')).toBe(true);
  }

  fireEvent.change(zone, { target: { value: 'Nowhere/Fiction' } });
  fireEvent.change(start, { target: { value: '1960-03-25T09:00' } });
  expectFieldError(zone, 'Select a time zone such as Europe/Paris.');
  expectFieldError(start, 'Enter a date and time from 1970 through 2200.');
  fireEvent.submit(screen.getByTestId('template-repeat-dialog'));
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(start, { target: { value: rule.start } });
  fireEvent.change(interval, { target: { value: '2' } });
  expect(submit.hasAttribute('disabled')).toBe(true);
  fireEvent.change(zone, { target: { value: 'Europe/Paris' } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(submit.hasAttribute('disabled')).toBe(false);
  fireEvent.click(submit);
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith({ ...rule, interval: 2, timezone: 'Europe/Paris' });
});

it('explains an unsupported endpoint without suggesting a retry', async () => {
  load.mockRejectedValueOnce({ httpStatus: 404 });
  open();
  expect((await screen.findByRole('alert')).textContent).toContain('does not support');
  expect(screen.queryByRole('button', { name: 'button.retry' })).toBeNull();
});

it('allows retry after a transient load failure', async () => {
  load.mockRejectedValueOnce({ httpStatus: 503 }).mockResolvedValueOnce({ rule: null, save: jest.fn() });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'button.retry' }));
  await screen.findByRole('combobox', { name: 'Repeat' });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('reopens custom schedules and resets the interval when switching back to a preset', async () => {
  const save = jest.fn();
  const rule = { ...defaultRule(), interval: 3, start: '2029-03-04T14:00', timezone: 'Asia/Tokyo' };

  load.mockResolvedValueOnce({ rule, save });
  const close = open();
  const preset = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Repeat' });

  expect(preset.value).toBe('custom');
  expect(screen.getByLabelText<HTMLSelectElement>('Frequency').value).toBe(rule.frequency);
  expect(screen.getByRole<HTMLInputElement>('spinbutton').value).toBe('3');
  fireEvent.change(preset, { target: { value: 'monthly' } });
  expect(screen.getByRole<HTMLInputElement>('spinbutton').disabled).toBe(true);
  expect(screen.getByRole<HTMLInputElement>('spinbutton').value).toBe('1');
  expect(screen.getByLabelText<HTMLSelectElement>('Frequency').disabled).toBe(true);
  expect(screen.getByLabelText<HTMLSelectElement>('Frequency').value).toBe('monthly');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith({ ...rule, frequency: 'monthly', interval: 1 });
});

it('keeps the same fields and draft values when switching off, but ignores disabled errors on save', async () => {
  const save = jest.fn();

  load.mockResolvedValueOnce({ rule: null, save });
  const close = open();
  const preset = await screen.findByRole('combobox', { name: 'Repeat' });
  const interval = screen.getByRole<HTMLInputElement>('spinbutton');
  const unit = screen.getByLabelText<HTMLSelectElement>('Frequency');
  const zone = screen.getByLabelText<HTMLInputElement>('Time zone');
  const start = screen.getByLabelText<HTMLInputElement>('First occurrence');
  const fields = [interval, unit, zone, start];

  expect(fields.every((field) => field.disabled)).toBe(true);
  fireEvent.change(preset, { target: { value: 'custom' } });
  expect(fields.every((field) => !field.disabled)).toBe(true);
  fireEvent.change(interval, { target: { value: '' } });
  fireEvent.change(zone, { target: { value: 'Not/AZone' } });
  expect(screen.getAllByRole('alert')).toHaveLength(2);
  fireEvent.change(preset, { target: { value: '' } });
  expect(fields.every((field) => field.isConnected && field.disabled)).toBe(true);
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.change(preset, { target: { value: 'custom' } });
  expect(interval.value).toBe('');
  expect(zone.value).toBe('Not/AZone');
  expect(screen.getAllByRole('alert')).toHaveLength(2);
  fireEvent.change(preset, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith(null);
});
