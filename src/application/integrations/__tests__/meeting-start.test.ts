import { consumeMeetingStart, requestMeetingStart } from '../meeting-start';

const intent = { workspaceId: 'workspace', userId: 'user', documentId: 'note' };

it('opens the chooser once for the original note, account and workspace', () => {
  requestMeetingStart(intent);
  expect(consumeMeetingStart({ ...intent, documentId: 'other' })).toBe(false);
  expect(consumeMeetingStart(intent)).toBe(true);
  expect(consumeMeetingStart(intent)).toBe(false);
});

it.each(['userId', 'workspaceId'])('discards a pending request on a change to %s', (key) => {
  requestMeetingStart(intent);
  expect(consumeMeetingStart({ ...intent, [key]: 'other' })).toBe(false);
  expect(consumeMeetingStart(intent)).toBe(false);
});

it('cancels failed navigation without clearing a newer request', () => {
  const cancel = requestMeetingStart(intent);

  cancel();
  expect(consumeMeetingStart(intent)).toBe(false);
  requestMeetingStart(intent);
  cancel();
  expect(consumeMeetingStart(intent)).toBe(true);
});

it('does not show the chooser after a stalled navigation', () => {
  jest.useFakeTimers();
  try {
    requestMeetingStart(intent);
    jest.advanceTimersByTime(30_000);
    expect(consumeMeetingStart(intent)).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});
