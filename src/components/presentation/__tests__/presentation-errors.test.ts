import { PRESENTATION_MESSAGES, presentationErrorMessage } from '../presentation-errors';

test.each(Object.entries(PRESENTATION_MESSAGES))('%s is a sentence without codes or operator causes', (_, message) => {
  expect(message).toMatch(/^[A-Z].* .*\.$/);
  expect(message).not.toMatch(/provider|quota|\bhost|database service|[A-Z]_[A-Z]/i);
});

test('a layout failure names no cause, because the server uses one code for size, contrast and overlap', () => {
  const message = presentationErrorMessage('SLIDE_LAYOUT_OVERFLOW');

  expect(message).not.toMatch(/fit|contrast|overlap/);
  // The settings have no slide count. The instructions are where a reader can change the result.
  expect(message).toMatch(/try again.*instructions/i);
});

test('an answer cut off at the output limit asks for less instead of only the same request again', () => {
  expect(presentationErrorMessage('MODEL_OUTPUT_TRUNCATED')).toMatch(/use less content/);
});

test.each(['AI_EXECUTION_TIMEOUT', 'MODEL_OUTPUT_TOO_LARGE', 'MODEL_OUTPUT_TRUNCATED', 'JOB_ATTEMPTS_EXHAUSTED'])(
  '%s can also end a template analysis, a mind map or an export, so its text names no slides', (reason) => {
    expect(presentationErrorMessage(reason)).not.toMatch(/slide|presentation/i);
  });

test('a model that cannot be used now is worth another try', () => {
  // Cloud also sends this code for a short outage, before a job exists.
  expect(presentationErrorMessage('AI_MODEL_UNAVAILABLE')).toMatch(/not available right now\. Please try again\.$/);
});

test.each(['SLIDE_REVIEW_BLOCKED', 'SLIDE_CORRECTION_INTERRUPTED', 'SLIDE_EXPORT_MISMATCH'])(
  '%s can end the first deck of a page, which has no previous version', (reason) => {
    expect(presentationErrorMessage(reason)).not.toMatch(/previous/);
    expect(presentationErrorMessage(reason)).toMatch(/Please try again\.$/);
  });
