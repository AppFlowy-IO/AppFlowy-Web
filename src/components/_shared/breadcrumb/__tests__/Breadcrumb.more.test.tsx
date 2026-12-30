import { render, screen } from '@testing-library/react';

import { View } from '@/application/types';

import { Breadcrumb } from '../Breadcrumb';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: jest.requireActual('@/components/ai-chat/mentions/__tests__/english').inEnglish }),
}));
jest.mock('@/components/_shared/breadcrumb/BreadcrumbItem', () => ({
  __esModule: true,
  default: ({ crumb }: { crumb: View }) => <span>{crumb.name}</span>,
}));
jest.mock('@/components/_shared/breadcrumb/BreadcrumbVerification', () => ({
  BreadcrumbMark: () => null,
  BreadcrumbStatus: () => null,
}));
jest.mock('@/components/_shared/breadcrumb/BreadcrumbMoreModal', () => ({ __esModule: true, default: () => null }));

it('names the button for the hidden pages like the dialog that it opens', () => {
  const crumbs = ['Space', 'A', 'B', 'C', 'D'].map((name) => ({ view_id: name, name }) as View);

  render(<Breadcrumb crumbs={crumbs} />);
  expect(screen.queryByText('A')).toBeNull();
  expect(screen.getByRole('button', { name: 'Breadcrumbs' }).getAttribute('aria-haspopup')).toBe('dialog');
});
