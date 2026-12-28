import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';

import strings from '@/@types/translations/en.json';
import { usePublishedRowOrders } from '@/application/database-yjs/row-orders-store';
import {
  ruleApi,
  type AutomationText,
  type DatabaseRule,
  type ScheduleState,
  type TextPart,
} from '@/application/services/js-services/http/automation-api';
import { searchMentions } from '@/application/services/js-services/http/workspace-api';
import { MentionTargetKind } from '@/application/types';

import { InvocationFields } from '../InvocationFields';
import { PendingRuleFields } from '../pending-rule-fields';
import { RichActionContext } from '../RichActionText';
import { TextFields } from '../TextFields';
import { validTimezone } from '../TimezoneInput';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, args: Record<string, unknown> = {}) => {
      const text = key.split('.').reduce<unknown>((o, name) => (o as Record<string, unknown>)?.[name], strings);

      return String(text || key).replace(/{{(\w+)}}/g, (_, name) => String(args[name]));
    },
    i18n: { language: 'en' },
  }),
}));
jest.mock('@/application/database-yjs', () => ({
  FieldType: jest.requireActual('@/application/database-yjs/database.type').FieldType,
  useDatabaseContextOptional: jest.fn(),
  useDatabaseFields: jest.fn(),
}));
jest.mock('@/application/database-yjs/row-orders-store', () => ({ usePublishedRowOrders: jest.fn() }));
jest.mock('@/application/services/js-services/http/automation-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/automation-api'),
  ruleApi: { get: jest.fn(), getSchedule: jest.fn(), putSchedule: jest.fn(), run: jest.fn() },
}));
jest.mock('@/application/services/js-services/http/workspace-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/workspace-api'),
  searchMentions: jest.fn(),
}));

const rule: DatabaseRule = {
  id: 'annual',
  revision: 9,
  status: 'active',
  name: 'Publish a new report',
  enabled: true,
  timezone: 'UTC',
  trigger: { type: 'scheduled' },
  actions: [{ type: 'create_row' }],
  conditions: [],
  requires_source_row: false,
};
const first = '11111111-0ef1-490c-884a-df8dfee92f98';
const second = '22222222-0ef1-490c-884a-df8dfee92f98';
const props = { rule, workspace: 'team', database: 'reports', back: jest.fn(), customRecurrence: true };
const api = jest.mocked(ruleApi);
const mentions = jest.mocked(searchMentions);

beforeEach(() => {
  jest.resetAllMocks();
  api.get.mockResolvedValue(rule);
});
afterEach(() => jest.restoreAllMocks());

it('uses case-sensitive IANA names while allowing the user to enter aliases', () => {
  for (const name of [
    'UTC',
    'Europe/Paris',
    'US/Eastern',
    'Asia/Kolkata',
    'US/East-Indiana',
    'Chile/EasterIsland',
    'Etc/UTC',
    'GMT',
    'America/New_York',
  ]) {
    expect(validTimezone(name)).toBe(true);
    expect(validTimezone(name.toLowerCase())).toBe(false);
  }

  for (const name of [
    'Utc',
    'Europe/PARIS',
    'US/eastern',
    'US/EASTERN',
    'Us/Eastern',
    'Asia/KOLKATA',
    'CST',
    'PST',
    'America/New_york',
    'GMT+2',
    '+02:00',
  ]) {
    expect(validTimezone(name)).toBe(false);
  }
});

it.each([
  ['America/New_York', '2027-03-15T02:53:00Z', '3/14/2027, 10:53:00 PM'],
  ['Europe/Paris', '2027-03-28T01:30:00Z', '3/28/2027, 3:30:00 AM'],
  ['Europe/Paris', '2027-03-27T02:30:00Z', '3/27/2027, 3:30:00 AM'],
])('shows the saved instant %s %s in the rule zone and clears a stale preview', async (timezone, next, expected) => {
  const calendar: ScheduleState = {
    revision: rule.revision,
    frequency: 'daily',
    local_time: timezone === 'Europe/Paris' ? '03:30:00' : '22:53:00',
    starts_on: '2027-03-01',
    timezone,
    next_due_at: next,
  };

  api.getSchedule.mockResolvedValue(calendar);
  api.putSchedule.mockResolvedValue(calendar);
  render(<InvocationFields {...props} />);
  await screen.findByText('Next run: ' + expected + ' · ' + timezone);
  const save = screen.getByRole('button', { name: 'Save' });
  const zone = screen.getByLabelText('Time zone');

  fireEvent.change(zone, { target: { value: 'Invalid/Zone' } });
  expect(screen.queryByText(/^Next run/)).toBeNull();
  expect(zone.getAttribute('aria-invalid')).toBe('true');
  expect(save.hasAttribute('disabled')).toBe(true);
  fireEvent.change(zone, { target: { value: 'UTC' } });
  fireEvent.change(screen.getByLabelText('End date (optional)'), { target: { value: '2027-02-01' } });
  expect(save.hasAttribute('disabled')).toBe(true);
  fireEvent.change(screen.getByLabelText('End date (optional)'), { target: { value: '2027-05-01' } });
  fireEvent.click(save);
  // The data returned by PUT can differ from the user's draft. Keep the
  // server's confirmed timezone and instant visible until the user goes Back.
  await screen.findByRole('status');
  expect(screen.getByText('Next run: ' + expected + ' · ' + timezone)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  expect(props.back).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(props.back).toHaveBeenCalledTimes(1);
  expect(api.putSchedule).toHaveBeenCalledWith(
    'team',
    'reports',
    'annual',
    9,
    expect.objectContaining({
      timezone: 'UTC',
      local_time: calendar.local_time,
      ends_on: '2027-05-01',
    })
  );
});

it.each(['scheduled', 'manual'])(
  'a %s automation that somebody changed meanwhile is reloaded and then sent with its new revision',
  async (type) => {
    const current = { ...rule, trigger: { type } };
    const calendar: ScheduleState = {
      revision: 9,
      frequency: 'daily',
      local_time: '09:00:00',
      starts_on: '2027-03-01',
      timezone: 'UTC',
      next_due_at: '2027-03-01T09:00:00Z',
    };
    const send = type === 'scheduled' ? api.putSchedule : api.run;
    const button = strings.databaseAutomation[type === 'scheduled' ? 'save' : 'run'];

    api.get.mockResolvedValue(current);
    api.getSchedule.mockResolvedValue(calendar);
    mentions.mockResolvedValue(results());
    send.mockRejectedValueOnce({
      code: 1008,
      diagnosticMessage: 'Invalid request:automation_revision_conflict:annual:10',
    });
    render(<InvocationFields {...props} rule={current} fixedRow={first} />);
    await waitFor(() => expect(screen.getByText<HTMLButtonElement>(button).disabled).toBe(false));
    fireEvent.click(screen.getByText(button));
    expect((await screen.findByRole('alert')).textContent).toContain(strings.databaseAutomation.conflict);
    expect(screen.getByText<HTMLButtonElement>(button).disabled).toBe(true);

    api.get.mockResolvedValue({ ...current, revision: 10 });
    api.getSchedule.mockResolvedValue({ ...calendar, revision: 10 });
    fireEvent.click(screen.getByText(strings.databaseAutomation.reload));
    await waitFor(() => expect(screen.getByText<HTMLButtonElement>(button).disabled).toBe(false));
    fireEvent.click(screen.getByText(button));
    await waitFor(() => expect(send.mock.calls.map((call) => call[3])).toEqual([9, 10]));
  }
);

// Monday, December 28, 2026.
const now = Date.parse('2026-12-28T10:00:00Z');

it.each<['scheduleStopped' | 'scheduleEnded', Partial<ScheduleState>]>([
  ['scheduleStopped', {}],
  ['scheduleStopped', { ends_on: '2026-12-29' }],
  ['scheduleEnded', { ends_on: '2026-12-28' }],
  ['scheduleStopped', { ends_on: '2026-12-28', timezone: 'America/New_York' }],
  ['scheduleEnded', { ends_on: '2026-12-30', interval: 3 }],
  ['scheduleStopped', { ends_on: '2026-12-31', interval: 3 }],
  ['scheduleEnded', { ends_on: '2027-01-10', frequency: 'weekly', interval: 2, starts_on: '2026-12-16', weekdays: [1] }],
  ['scheduleStopped', { ends_on: '2027-01-10', frequency: 'weekly', interval: 2, starts_on: '2026-12-16' }],
  // Its first day is a Sunday, the last one of an ISO week.
  ['scheduleStopped', { ends_on: '2027-01-03', frequency: 'weekly', interval: 2, starts_on: '2026-12-20' }],
  ['scheduleEnded', { ends_on: '2027-03-30', frequency: 'monthly', interval: 4, starts_on: '2026-10-31' }],
  ['scheduleStopped', { ends_on: '2027-01-30', frequency: 'monthly', starts_on: '2026-10-31' }],
  ['scheduleEnded', { ends_on: '2027-12-27', frequency: 'yearly', starts_on: '2024-12-28' }],
  ['scheduleStopped', { ends_on: '2027-12-28', frequency: 'yearly', starts_on: '2024-12-28' }],
])('tells with %s why a saved schedule has no next run %j', async (text, calendar) => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  api.getSchedule.mockResolvedValue({
    revision: rule.revision,
    frequency: 'daily',
    local_time: '09:00:00',
    starts_on: '2026-12-01',
    timezone: 'UTC',
    next_due_at: null,
    ...calendar,
  });
  render(<InvocationFields {...props} />);
  await screen.findByText(strings.databaseAutomation[text]);
  expect(screen.queryAllByText(/^This schedule has/)).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Local time'), { target: { value: '12:00:00' } });
  expect(screen.queryByText(/^This schedule has/)).toBeNull();
  expect(screen.getByText(strings.databaseAutomation.calendarChanged)).toBeTruthy();
});

it('does not call a schedule stopped before one was saved', async () => {
  api.getSchedule.mockRejectedValue({ code: -2 });
  render(<InvocationFields {...props} />);
  await waitFor(() => expect(screen.getByLabelText('Start date').matches(':disabled')).toBe(false));
  expect(screen.queryByText(/^This schedule has/)).toBeNull();
});

it.each([true, false])('says beside the next run that the automation is off (enabled: %s)', async (enabled) => {
  const calendar: ScheduleState = {
    revision: rule.revision,
    frequency: 'daily',
    local_time: '09:00:00',
    starts_on: '2027-03-01',
    timezone: 'UTC',
    next_due_at: '2027-03-01T09:00:00Z',
  };
  const { scheduleOff } = strings.databaseAutomation;

  api.get.mockResolvedValue({ ...rule, enabled });
  api.getSchedule.mockResolvedValue(calendar);
  api.putSchedule.mockResolvedValue(calendar);
  render(<InvocationFields {...props} />);
  await screen.findByText(/^Next run/);
  expect(screen.queryAllByText(scheduleOff)).toHaveLength(enabled ? 0 : 1);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const saved = within(await screen.findByRole('status'));

  expect(saved.getByText(/^Next run/)).toBeTruthy();
  expect(saved.queryAllByText(scheduleOff)).toHaveLength(enabled ? 0 : 1);
});

const item = (row_id: string, title: string, database_id = 'reports') => ({
  title,
  mention: { type: MentionTargetKind.DatabaseRow, database_id, row_id },
});
const results = (...items: ReturnType<typeof item>[]) =>
  ({ sections: [{ items }] } as unknown as Awaited<ReturnType<typeof searchMentions>>);
const manual = { ...rule, trigger: { type: 'manual' } };

it('chooses a duplicate title by keyboard without leaking inaccessible rows or allowing an old lookup to win', async () => {
  let deliver!: (value: Awaited<ReturnType<typeof searchMentions>>) => void;

  mentions
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deliver = resolve;
        })
    )
    .mockResolvedValueOnce(
      results(
        item(first, 'Report'),
        item(second, 'Report'),
        item(first, 'Other database', 'other'),
        Object.assign(item(first, 'Restricted'), { can_access_context: false })
      )
    );
  api.run.mockResolvedValue('queued');
  render(<InvocationFields {...props} rule={manual} />);
  const row = screen.getByLabelText('Row');

  fireEvent.change(row, { target: { value: 'old' } });
  await waitFor(() => expect(mentions).toHaveBeenCalledTimes(1));
  fireEvent.change(row, { target: { value: 'Report' } });
  await screen.findByRole('option', { name: /Report 22222222/ });
  expect(mentions.mock.calls[0][2]?.signal?.aborted).toBe(true);
  expect(mentions).toHaveBeenLastCalledWith(
    'team',
    { query: 'Report', include: ['database_row'], filter: { database_ids: ['reports'] }, limit: 20 },
    expect.anything()
  );
  await act(async () => deliver(results(item(first, 'Old report'))));
  expect(screen.getAllByRole('option')).toHaveLength(2);
  expect(screen.getByRole('option', { name: 'Report 11111111' })).toBeTruthy();
  fireEvent.keyDown(row, { key: 'ArrowDown' });
  fireEvent.keyDown(row, { key: 'ArrowDown' });
  fireEvent.keyDown(row, { key: 'Enter' });
  expect(row.getAttribute('data-row-id')).toBe(second);
  expect(screen.queryByRole('listbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
  await screen.findByText('Run queued.');
  expect(api.run).toHaveBeenCalledWith('team', 'reports', rule.id, 9, second, expect.any(String));
});

it('ignores retained orders from an unmounted view and runs a row found by remote search', async () => {
  jest.mocked(usePublishedRowOrders).mockReturnValue({ published: false, rows: [{ id: first, height: 36 }] });
  mentions.mockResolvedValue(results(item(second, 'Remote report')));
  api.run.mockResolvedValue('queued');
  render(<InvocationFields {...props} rule={manual} />);
  fireEvent.focus(screen.getByLabelText('Row'));
  const match = await screen.findByRole('option', { name: 'Remote report 22222222' });

  expect(screen.getAllByRole('option')).toHaveLength(1);
  fireEvent.click(match);
  fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
  await screen.findByText('Run queued.');
  expect(api.run).toHaveBeenCalledWith('team', 'reports', rule.id, 9, second, expect.any(String));
});

it.each([
  ['Run now', 1079, 'Could not start the run. Too many requests were made. Please wait before trying again.', false],
  ['Run now', 1008, 'Could not start the run.', false],
  ['Run now', -2, 'This automation no longer exists.', true],
  ['Save', 1012, "Could not save your change. Your edits are still here. You don't have permission to do this.", false],
  ['Save', -2, 'This automation no longer exists.', true],
] as const)('says why %s was refused with %i', async (name, code, sentence, over) => {
  const refused = { code, message: 'internal detail' };

  api.run.mockRejectedValue(refused);
  api.putSchedule.mockRejectedValue(refused);
  api.getSchedule.mockResolvedValue({
    revision: rule.revision,
    row_id: first,
    frequency: 'daily',
    local_time: '09:00:00',
    starts_on: '2027-03-01',
    timezone: 'UTC',
  });
  mentions.mockResolvedValue(results(item(first, 'My report')));
  render(<InvocationFields {...props} rule={name === 'Save' ? rule : manual} fixedRow={first} />);
  await screen.findByDisplayValue('My report');
  const submit = screen.getByRole('button', { name });

  await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false));
  fireEvent.click(submit);
  expect(submit.getAttribute('aria-busy')).toBe('true');
  await screen.findByText(sentence);
  expect(submit.hasAttribute('disabled')).toBe(over);
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});

it.each([
  ['somebody else', '77', first, 1],
  ['the owner', '52', first, 0],
  // Only the owner gets here.
  ['a whole database', '77', undefined, 0],
])('says for %s whether saving the schedule changes the owner', async (_, viewerUid, rowScope, notes) => {
  api.get.mockResolvedValue({ ...rule, owner_uid: '52' });
  api.getSchedule.mockRejectedValue({ code: -2 });
  render(<InvocationFields {...props} {...{ viewerUid, rowScope }} fixedRow={rowScope} />);
  await waitFor(() => expect(screen.getByLabelText('Start date').matches(':disabled')).toBe(false));
  expect(screen.queryAllByText(strings.databaseAutomation.ownerChange)).toHaveLength(notes);
});

it('opens the schedule of a deleted automation with a sentence and without a retry', async () => {
  api.get.mockRejectedValue({ code: -2, message: 'Record not found' });
  render(<InvocationFields {...props} />);
  await screen.findByText('This automation no longer exists.');
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true);
});

it('requests only the fixed row title and cannot switch the row-scoped invocation', async () => {
  mentions.mockResolvedValue(results(item(first, 'My report'), item(second, 'Hidden report')));
  api.run.mockResolvedValue('accepted');
  render(<InvocationFields {...props} rule={manual} fixedRow={first} rowScope={first} />);
  const input = await screen.findByDisplayValue('My report');

  expect(usePublishedRowOrders).not.toHaveBeenCalled();
  expect(mentions).toHaveBeenCalledWith(
    'team',
    {
      query: '',
      include: ['database_row'],
      limit: 1,
      filter: { database_ids: ['reports'], database_row_ids: [first] },
    },
    expect.anything()
  );
  expect(input.hasAttribute('readonly')).toBe(true);
  fireEvent.change(input, { target: { value: second } });
  fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
  await screen.findByText('Run queued.');
  expect(api.run).toHaveBeenCalledWith('team', 'reports', rule.id, 9, first, expect.any(String), first);
});

function Message({ initial }: { initial: AutomationText }) {
  const [value, change] = useState(initial);
  const [pending, update] = useState(0);

  return (
    <PendingRuleFields.Provider value={update}>
      <RichActionContext.Provider value={{ workspace: 'team', rich: true, related: false }}>
        <TextFields label='Message' fields={[]} previous={[]} {...{ value, change }} />
      </RichActionContext.Provider>
      <output>{JSON.stringify(value)}</output>
      <button disabled={pending > 0}>Save</button>
    </PendingRuleFields.Provider>
  );
}

it('protects dynamic parts during plain text conversion, cancellation and undo', async () => {
  const parts: TextPart[] = [
    { type: 'text', value: 'Review ' },
    { type: 'person', user_id: first },
    { type: 'expression', expression: 'now()' },
    { type: 'text', value: ' today' },
  ];

  render(<Message initial={{ parts }} />);
  const exact = () => JSON.parse(screen.getByRole('status').textContent!);
  const button = (name: string) => screen.getByRole('button', { name });

  fireEvent.click(button('Use plain text'));
  expect(button('Save').hasAttribute('disabled')).toBe(true);
  expect(exact()).toEqual({ parts });
  fireEvent.click(button('Cancel'));
  expect(exact()).toEqual({ parts });
  expect(button('Save').hasAttribute('disabled')).toBe(false);
  fireEvent.click(button('Use plain text'));
  fireEvent.click(button('Convert to plain text'));
  expect(exact()).toBe('Review  today');
  await act(async () => fireEvent.click(button('Restore template')));
  expect(exact()).toEqual({ parts });
});

it('inserts an expression inline at the caret and retains both literal segments', () => {
  render(<Message initial='Due now' />);
  const editor = screen.getByLabelText<HTMLInputElement>('Message');

  editor.setSelectionRange(4, 4);
  fireEvent.click(screen.getByRole('button', { name: '∑ Formula' }));
  fireEvent.change(screen.getByLabelText('Formula expression'), { target: { value: 'today()' } });
  expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual({
    parts: [
      { type: 'text', value: 'Due ' },
      { type: 'expression', expression: 'today()' },
      { type: 'text', value: 'now' },
    ],
  });
});

it('recovers from an unfinished required row search and submits the confirmed row after dismissal', async () => {
  mentions.mockResolvedValue(results(item(first, 'Review launch plan'), item(second, 'Review access')));
  api.run.mockResolvedValue('queued');
  render(<InvocationFields {...props} rule={manual} />);
  const row = screen.getByRole<HTMLInputElement>('combobox', { name: 'Row' });
  const run = screen.getByRole<HTMLButtonElement>('button', { name: 'Run now' });

  fireEvent.change(row, { target: { value: 'unconfirmed' } });
  fireEvent.blur(row);
  expect(row.value).toBe('unconfirmed');
  expect(row.getAttribute('aria-invalid')).toBe('true');
  expect(document.getElementById(row.getAttribute('aria-describedby')!)?.textContent).toBe(
    strings.databaseAutomation.selectRow
  );
  expect(run.disabled).toBe(true);

  fireEvent.focus(row);
  fireEvent.click(await screen.findByRole('option', { name: /Review launch plan/ }));
  expect(row.getAttribute('aria-describedby')).toBeNull();
  expect(row.getAttribute('aria-invalid')).toBe('false');

  for (const dismissal of ['Escape', 'blur']) {
    fireEvent.change(row, { target: { value: 'Rev' } });
    expect(row.value).toBe('Rev');
    expect(row.getAttribute('data-row-id')).toBe(first);
    expect(fireEvent.keyDown(row, { key: 'Enter' })).toBe(false);
    expect(api.run).not.toHaveBeenCalled();
    if (dismissal === 'Escape') {
      expect(fireEvent.keyDown(row, { key: 'Escape' })).toBe(false);
      expect(fireEvent.keyDown(row, { key: 'Escape' })).toBe(true);
    } else {
      fireEvent.blur(row);
    }

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(row.value).toBe('Review launch plan');
    expect(row.getAttribute('data-row-id')).toBe(first);
    expect(run.disabled).toBe(false);
  }

  fireEvent.click(run);
  await screen.findByText('Run queued.');
  expect(api.run).toHaveBeenCalledWith('team', 'reports', rule.id, 9, first, expect.any(String));
});

it('does not save a schedule without the row whose title was typed and not chosen', async () => {
  api.getSchedule.mockRejectedValue({ code: -2 });
  mentions.mockResolvedValue(results(item(first, 'March report')));
  render(<InvocationFields {...props} />);
  fireEvent.change(await screen.findByLabelText('Start date'), { target: { value: '2027-03-01' } });
  const row = screen.getByRole<HTMLInputElement>('combobox', { name: 'Row (optional)' });
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });

  await waitFor(() => expect(save.disabled).toBe(false));
  fireEvent.focus(row);
  fireEvent.change(row, { target: { value: 'March' } });
  fireEvent.blur(row);
  expect(row.value).toBe('March');
  expect(row.getAttribute('aria-invalid')).toBe('true');
  expect(save.disabled).toBe(true);

  // The search goes on where it was left, and Escape ends it.
  fireEvent.focus(row);
  expect(await screen.findByRole('option', { name: /March report/ })).toBeTruthy();
  expect(row.value).toBe('March');
  fireEvent.keyDown(row, { key: 'Escape' });
  expect(row.value).toBe('');
  expect(save.disabled).toBe(false);
});

it('retains a saved calendar row until explicitly cleared and toggles individual weekdays without modifiers', async () => {
  const calendar: ScheduleState = {
    revision: rule.revision,
    frequency: 'weekly',
    local_time: '09:00:00',
    starts_on: '2027-03-01',
    timezone: 'UTC',
    row_id: first,
    weekdays: [1],
    next_due_at: '2027-03-01T09:00:00Z',
  };

  api.getSchedule.mockResolvedValue(calendar);
  api.putSchedule.mockResolvedValue(calendar);
  mentions.mockResolvedValue(results(item(first, 'March report')));
  render(<InvocationFields {...props} />);
  const row = await screen.findByDisplayValue<HTMLInputElement>('March report');

  fireEvent.change(row, { target: { value: 'April' } });
  fireEvent.blur(row);
  expect(row.value).toBe('March report');
  expect(screen.getByText(/^Next run/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(row.value).toBe('');
  expect(screen.queryByText(/^Next run/)).toBeNull();

  const days = screen.getByRole<HTMLSelectElement>('listbox', { name: 'Weekdays' });
  const selected = () =>
    Array.from(days.options)
      .filter((option) => option.selected)
      .map((option) => option.value);
  const click = (name: string) => {
    const option = screen.getByRole('option', { name });

    expect(fireEvent.mouseDown(option)).toBe(false);
    fireEvent.click(option);
  };

  click('Friday');
  click('Tuesday');
  expect(selected()).toEqual(['1', '2', '5']);
  click('Tuesday');
  expect(selected()).toEqual(['1', '5']);
  fireEvent.keyDown(days, { key: 'ArrowUp' });
  expect(selected()).toEqual(['1', '5']);
  expect(document.getElementById(days.getAttribute('aria-activedescendant')!)?.textContent).toBe('Monday');
  fireEvent.keyDown(days, { key: 'Enter' });
  expect(selected()).toEqual(['5']);
  fireEvent.keyDown(days, { key: 'W' });
  fireEvent.keyDown(days, { key: 'e' });
  expect(selected()).toEqual(['5']);
  fireEvent.keyDown(days, { key: ' ' });
  expect(selected()).toEqual(['3', '5']);
  expect(api.putSchedule).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.putSchedule).toHaveBeenCalledTimes(1));
  expect(api.putSchedule.mock.calls[0][4]).toMatchObject({ row_id: undefined, weekdays: [3, 5] });
});
