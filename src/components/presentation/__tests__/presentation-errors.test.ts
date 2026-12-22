import { PRESENTATION_MESSAGES } from '../presentation-errors';

test.each(Object.entries(PRESENTATION_MESSAGES))('%s is a sentence without codes or operator causes', (_, message) => {
  expect(message).toMatch(/^[A-Z].* .*\.$/);
  expect(message).not.toMatch(/provider|quota|\bhost|database service|[A-Z]_[A-Z]/i);
});
