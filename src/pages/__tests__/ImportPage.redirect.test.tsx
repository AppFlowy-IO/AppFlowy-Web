import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import Import from '@/components/_shared/more-actions/importer/Import';
import ImportPage from '@/pages/ImportPage';

jest.mock('@/components/_shared/more-actions/importer/Import', () => ({
  __esModule: true,
  default: jest.fn(() => null),
}));

it.each([
  ['/app', true],
  ['https://other.example/done', false],
  ['data:text/plain,example', false],
  ['', false],
])('only overrides the default import confirmation for a local destination (%s)', (url, allowed) => {
  const search = new URLSearchParams({ redirectToImport: String(url) });

  render(
    <MemoryRouter initialEntries={[`/import?${search}`]}>
      <ImportPage />
    </MemoryRouter>
  );
  const props = (Import as jest.Mock).mock.lastCall![0];

  expect(typeof props.onSuccessfulImport === 'function').toBe(allowed);
});
