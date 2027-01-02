import { renderToStaticMarkup } from 'react-dom/server.node';

import { PersonCellLabel } from '@/components/database/components/cell/person/PersonCellLabel';

import { HumanQuestionBubble } from '../human-question';

// Only the image loader needs a browser. Keep the real monogram in both places.
jest.mock('@/components/ui/avatar', () => ({
  ...jest.requireActual('@/components/ui/avatar'),
  AvatarImage: () => null,
}));

it.each(['Nathan', 'Nora', '李华'])('uses the same avatar colors as the Meetings attendee for %s', (name) => {
  // This version of jsdom drops CSS variables set through style.backgroundColor.
  // Read the rendered attributes so a missing or overridden color cannot pass.
  const root = document.createElement('div');

  root.innerHTML = renderToStaticMarkup(
    <>
      <PersonCellLabel displayName={name} avatarSize='sm' />
      <HumanQuestionBubble name={name}>What did we decide?</HumanQuestionBubble>
    </>
  );
  const [attendee, question] = root.querySelectorAll('[data-slot="avatar-fallback"]');
  const colors = attendee.getAttribute('style');

  expect(colors).toContain('var(--badge-color-');
  expect(question.getAttribute('style')).toBe(colors);
  expect(question.textContent).toBe(attendee.textContent);
});
