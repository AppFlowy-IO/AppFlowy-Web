import { meetingTimeFormatter } from '../meeting-time';

it('formats recent times like Desktop, switching to a local date after 24 hours', () => {
  const { label } = meetingTimeFormatter('en-US');
  const now = new Date(2026, 11, 30, 10).getTime();
  const ago = (minutes: number) => label(now - minutes * 60_000, now, 'Just now');

  expect(ago(0)).toBe('Just now');
  expect(ago(2)).toBe('2 minutes ago');
  expect(ago(60)).toBe('1 hour ago');
  expect(ago(16 * 60)).toBe('16 hours ago');
  expect(ago(24 * 60)).toBe('Dec 29');
  expect(label(new Date(2025, 11, 29).getTime(), now, 'Just now')).toBe('Dec 29, 2025');
});
