import { render } from '@testing-library/react';

import { renderProfileMarkdown } from '../profileMarkdown';

describe('profile description links', () => {
  it.each([
    ['appflowy.com', 'https://appflowy.com'],
    ['docs.appflowy.io/guide?q=a#part', 'https://docs.appflowy.io/guide?q=a#part'],
    ['https://appflowy.com', 'https://appflowy.com'],
    ['mailto:hello@example.org', 'mailto:hello@example.org'],
    ['/guide', '/guide'],
  ])('renders %s as a link', (target, expected) => {
    const { getByRole } = render(<div>{renderProfileMarkdown(`[Profile](${target})`)}</div>);

    expect(getByRole('link', { name: 'Profile' }).getAttribute('href')).toBe(expected);
  });

  it.each(['javascript:example.com', 'data:text/html,example.com', 'user@example.com'])(
    'does not turn %s into a link',
    (target) => {
      const { queryByRole } = render(<div>{renderProfileMarkdown(`[Profile](${target})`)}</div>);

      expect(queryByRole('link')).toBeNull();
    }
  );
});
