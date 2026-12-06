import { fireEvent, render, screen } from '@testing-library/react';

import Help from './Help';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/compatibility/client-version', () => ({ WEB_CLIENT_VERSION: '0.20.11_test' }));

it('shows the full Web build label when the help menu opens', async () => {
  render(<Help />);
  expect(screen.queryByText('AppFlowy Web 0.20.11_test')).toBeNull();

  fireEvent.click(screen.getByLabelText('questionBubble.help'));
  expect(await screen.findByText('AppFlowy Web 0.20.11_test')).toBeTruthy();
});
