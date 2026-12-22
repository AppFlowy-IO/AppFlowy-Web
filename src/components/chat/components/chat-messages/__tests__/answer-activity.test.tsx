import { render, screen } from '@testing-library/react';

import { AnswerActivity, publicProgressText } from '../answer-activity';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));

it('shows the steps of a change that chat makes, before and while it makes it', () => {
  for (const step of [
    'Writing page', 'Writing database', 'Creating page', 'Editing page', 'Moving to the trash',
    'Creating database', 'Editing database',
  ]) {
    expect(publicProgressText(step)).toBe(step);
  }
});

it('shows the activity and leaves out the page that the server names after it', () => {
  expect(publicProgressText('Creating page: Japan Ski Dashboard')).toBe('Creating page');
  expect(publicProgressText('Editing database: Japan ski')).toBe('Editing database');
  expect(publicProgressText('Moving to the trash: Old notes')).toBe('Moving to the trash');
});

it('still hides steps that are not public', () => {
  expect(publicProgressText('Creating pages for everyone')).toBeUndefined();
  expect(publicProgressText('Writing page secretly')).toBeUndefined();
  expect(publicProgressText('internal detail')).toBeUndefined();
});

it('lists what chat is writing and then what it makes, in order', () => {
  render(<AnswerActivity steps={['Reading pages for your question', 'Writing page', 'Creating page']} />);

  const steps = screen.getAllByRole('listitem').map((item) => item.textContent);

  expect(steps).toEqual(['Reading pages for your question', 'Writing page', 'Creating page']);
});
