import { reportsUncheckedTask } from './unchecked-task-answer';

it.each([
  'The transfer is pending. [R4]',
  'The checkbox is unchecked and the task is not done. [R4]',
  'It has not yet been marked as completed. [R4]',
  'The “Done” field is false. The task is still open. [R4]',
  'The task isn’t marked complete. [R4]',
])('accepts an explicitly unfinished task: %s', (answer) => {
  expect(reportsUncheckedTask(answer)).toBe(true);
});

it.each([
  'The task is marked as complete but not yet confirmed as done. [R4]',
  'The task is pending. It was completed. [R4]',
  'The task is finished, although the Done checkbox remains unchecked. [R4]',
  'Done: true. The task is pending. [R4]',
  'The data lists a transfer at North Pier before noon. [R4]',
])('rejects a conflicting or missing status: %s', (answer) => {
  expect(reportsUncheckedTask(answer)).toBe(false);
});
