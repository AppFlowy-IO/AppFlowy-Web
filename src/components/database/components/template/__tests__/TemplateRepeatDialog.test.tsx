import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { defaultRule, openTemplateSchedule, type TemplateScope } from '@/application/database-yjs/template/schedule';

import { TemplateRepeatDialog } from '../TemplateRepeatDialog';

let mockLanguage = 'en';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: mockLanguage },
    t: (key: string, options?: { defaultValue: string }) => options?.defaultValue ?? key,
  }),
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

async function choose(button: HTMLElement, value: string) {
  fireEvent.keyDown(button, { key: 'Enter' });
  const items = await screen.findAllByRole('menuitemradio');
  const item = items.find((item) => item.dataset.value === value);

  expect(item).toBeDefined();
  fireEvent.click(item!);
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  expect(button.dataset.value).toBe(value);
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
  const preset = await screen.findByRole('button', { name: 'Repeat' });

  expect(screen.getByRole<HTMLInputElement>('spinbutton').disabled).toBe(true);
  await choose(preset, 'custom');
  const interval = await screen.findByRole('spinbutton', { name: 'Interval' });
  const zone = screen.getByLabelText('Time zone');
  const start = screen.getByLabelText('First occurrence');
  const submit = screen.getByRole('button', { name: 'Save' });

  for (const value of ['0', '366', '1.5', '']) {
    fireEvent.change(interval, { target: { value } });
    expectFieldError(interval, 'Enter a whole number from 1 to 365.');
    expect(screen.queryByText('1 week')).toBeNull();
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

it('rejects a fixed offset while allowing a legacy rule to be disabled', async () => {
  const save = jest.fn();

  load.mockResolvedValueOnce({ rule: { ...defaultRule(), timezone: '+09:00' }, save });
  const close = open();
  const preset = await screen.findByRole('button', { name: 'Repeat' });

  expectFieldError(screen.getByLabelText('Time zone'), 'Select a time zone such as Europe/Paris.');
  expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true);
  await choose(preset, '');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith(null);
});

it('starts keyboard navigation at the selected preset and keeps it when dismissed', async () => {
  load.mockResolvedValueOnce({ rule: { ...defaultRule(), interval: 2 }, save: jest.fn() });
  open();
  const preset = await screen.findByRole('button', { name: 'Repeat' });

  fireEvent.keyDown(preset, { key: 'ArrowDown' });
  const selected = await screen.findByRole('menuitemradio', { name: 'Custom', checked: true });

  await waitFor(() => expect(document.activeElement).toBe(selected));
  fireEvent.keyDown(selected, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(preset));
  expect(preset.dataset.value).toBe('custom');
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
  await screen.findByRole('button', { name: 'Repeat' });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('reopens custom schedules and resets the interval when switching back to a preset', async () => {
  const save = jest.fn();
  const rule = { ...defaultRule(), interval: 3, start: '2029-03-04T14:00', timezone: 'Asia/Tokyo' };

  load.mockResolvedValueOnce({ rule, save });
  const close = open();
  const preset = await screen.findByRole<HTMLButtonElement>('button', { name: 'Repeat' });

  expect(preset.dataset.value).toBe('custom');
  expect(screen.getByText('3 weeks')).toBeTruthy();
  expect(screen.getByLabelText<HTMLButtonElement>('Frequency').dataset.value).toBe(rule.frequency);
  expect(screen.getByRole<HTMLInputElement>('spinbutton').value).toBe('3');
  await choose(preset, 'monthly');
  expect(screen.getByText('1 month')).toBeTruthy();
  expect(screen.getByRole<HTMLInputElement>('spinbutton').disabled).toBe(true);
  expect(screen.getByRole<HTMLInputElement>('spinbutton').value).toBe('1');
  expect(screen.getByLabelText<HTMLButtonElement>('Frequency').disabled).toBe(true);
  expect(screen.getByLabelText<HTMLButtonElement>('Frequency').dataset.value).toBe('monthly');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith({ ...rule, frequency: 'monthly', interval: 1 });
});

it('keeps the same fields and draft values when switching off, but ignores disabled errors on save', async () => {
  const save = jest.fn();

  load.mockResolvedValueOnce({ rule: null, save });
  const close = open();
  const preset = await screen.findByRole('button', { name: 'Repeat' });
  const interval = screen.getByRole<HTMLInputElement>('spinbutton');
  const unit = screen.getByLabelText<HTMLButtonElement>('Frequency');
  const zone = screen.getByLabelText<HTMLInputElement>('Time zone');
  const start = screen.getByLabelText<HTMLInputElement>('First occurrence');
  const fields = [interval, unit, zone, start];

  expect(fields.every((field) => field.disabled)).toBe(true);
  expect(interval.hasAttribute('aria-describedby')).toBe(false);
  await choose(preset, 'custom');
  expect(fields.every((field) => !field.disabled)).toBe(true);
  fireEvent.change(interval, { target: { value: '' } });
  fireEvent.change(zone, { target: { value: 'Not/AZone' } });
  expect(screen.getAllByRole('alert')).toHaveLength(2);
  await choose(preset, '');
  expect(fields.every((field) => field.isConnected && field.disabled)).toBe(true);
  expect(screen.queryByRole('alert')).toBeNull();
  await choose(preset, 'custom');
  expect(interval.value).toBe('');
  expect(zone.value).toBe('Not/AZone');
  expect(screen.getAllByRole('alert')).toHaveLength(2);
  await choose(preset, '');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith(null);
});

function day(name: string) {
  return screen.getByRole<HTMLButtonElement>('button', { name });
}

it('follows the start weekday until days are chosen and keeps a non-empty selection in custom mode', async () => {
  const save = jest.fn();
  const rule = { ...defaultRule(), start: '2028-02-29T09:45' };

  load.mockResolvedValueOnce({ rule, save });
  const close = open();
  const preset = await screen.findByRole('button', { name: 'Repeat' });

  expect(screen.getByRole('group', { name: 'Repeat on' })).toBeTruthy();
  expect(day('Tuesday').getAttribute('aria-pressed')).toBe('true');
  expect(day('Tuesday').disabled).toBe(true);
  const start = '2028-03-01T09:45';

  fireEvent.change(screen.getByLabelText('First occurrence'), { target: { value: start } });
  expect(day('Wednesday').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(day('Thursday'));
  fireEvent.click(day('Wednesday'));
  expect(day('Thursday').disabled).toBe(true);
  expect(screen.getByLabelText<HTMLInputElement>('Start date').value).toBe(start);
  fireEvent.click(day('Thursday'));
  expect(day('Thursday').getAttribute('aria-pressed')).toBe('true');
  await choose(preset, 'custom');
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '2' } });
  fireEvent.click(day('Tuesday'));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith({ ...rule, start, interval: 2, weekdays: [2, 4] });
});

it('reopens an explicit single day and omits the field when switched back to the start weekday', async () => {
  const save = jest.fn();
  const rule = { ...defaultRule(), start: '2028-02-29T09:45' };

  load.mockResolvedValueOnce({ rule: { ...rule, weekdays: [7] }, save });
  const close = open();

  await screen.findByRole('button', { name: 'Repeat' });
  expect(day('Sunday').getAttribute('aria-pressed')).toBe('true');
  expect(day('Tuesday').getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(day('Tuesday'));
  fireEvent.click(day('Sunday'));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0][0]).toStrictEqual(rule);
});

it('keeps controls stationary while off, restores draft days and drops them for a non-weekly unit', async () => {
  const save = jest.fn();
  const rule = { ...defaultRule(), interval: 2 };

  load.mockResolvedValueOnce({ rule: { ...rule, weekdays: [2, 4] }, save });
  const close = open();
  const preset = await screen.findByRole('button', { name: 'Repeat' });
  const tuesday = day('Tuesday');

  await choose(preset, '');
  expect(tuesday.isConnected && tuesday.disabled).toBe(true);
  await choose(preset, 'custom');
  expect(tuesday.getAttribute('aria-pressed')).toBe('true');
  expect(day('Thursday').getAttribute('aria-pressed')).toBe('true');
  const frequency = screen.getByLabelText('Frequency');

  await choose(frequency, 'monthly');
  expect(tuesday.isConnected && tuesday.disabled).toBe(true);
  await choose(frequency, 'weekly');
  expect(tuesday.getAttribute('aria-pressed')).toBe('true');
  expect(day('Thursday').getAttribute('aria-pressed')).toBe('true');
  await choose(frequency, 'monthly');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith({ ...rule, frequency: 'monthly' });
});

it('uses the app language for the interval and removes the summary when stopped', async () => {
  mockLanguage = 'fr-FR';
  try {
    load.mockResolvedValueOnce({ rule: { ...defaultRule(), interval: 2 }, save: jest.fn() });
    open();
    const preset = await screen.findByRole('button', { name: 'Repeat' });
    const interval = screen.getByRole('spinbutton');

    expect(screen.getByText('2 semaines').id).toBe(interval.getAttribute('aria-describedby'));
    await choose(preset, '');
    expect(screen.queryByText('2 semaines')).toBeNull();
    expect(interval.hasAttribute('aria-describedby')).toBe(false);
  } finally {
    mockLanguage = 'en';
  }
});

it.each(['fr-FR', 'pt-BR', 'pt-PT', 'pl-PL', 'ar-SA', 'vi-VN'])(
  'shows distinct compact weekdays and full accessible names in %s',
  async (locale) => {
    mockLanguage = locale;
    try {
      load.mockResolvedValueOnce({ rule: defaultRule(), save: jest.fn() });
      open();
      await screen.findByRole('button', { name: 'Repeat' });
      const days = Array.from({ length: 7 }, (_, index) => screen.getByTestId('template-repeat-weekday-' + (index + 1)));

      expect(new Set(days.map((day) => day.textContent)).size).toBe(7);
      const monday = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2024, 0, 1));

      expect(days[0].getAttribute('aria-label')).toBe(monday);
      if (locale === 'fr-FR')
        expect(days.map((day) => day.textContent)).toEqual(['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim']);
      if (locale === 'pt-BR')
        expect(days.map((day) => day.textContent)).toEqual(['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom']);
    } finally {
      mockLanguage = 'en';
    }
  }
);
