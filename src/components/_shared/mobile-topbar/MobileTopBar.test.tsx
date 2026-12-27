import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { UIVariant } from '@/application/types';
import { RowTemplateMenuProvider, useRegisterRowTemplate } from '@/components/database/components/template/RowTemplateMenu';

import MobileTopBar from './MobileTopBar';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/_shared/breadcrumb', () => ({ Breadcrumb: () => null }));
jest.mock('@/components/_shared/breadcrumb/withAppBreadcrumb', () => ({ withAppBreadcrumb: () => () => null }));
jest.mock('@/components/_shared/breadcrumb/withPublishBreadcrumb', () => ({ withPublishBreadcrumb: () => () => null }));
jest.mock('./MobileFolder', () => () => null);
jest.mock('./PublishMobileFolder', () => () => null);
jest.mock('@/components/_shared/more-actions/MoreActionsContent', () => () => <div>Settings</div>);
jest.mock('@/utils/open_schema', () => ({ openOrDownload: jest.fn() }));

function openMobileMenu(variant: UIVariant) {
  const apply = jest.fn();

  function Editor() {
    useRegisterRowTemplate('weekly', apply);
    return null;
  }

  render(
    <MemoryRouter initialEntries={['/?r=weekly']}>
      <RowTemplateMenuProvider>
        <MobileTopBar variant={variant} />
        <Editor />
      </RowTemplateMenuProvider>
    </MemoryRouter>
  );
  const trigger = screen.getByRole('button', {
    name: variant === UIVariant.App ? 'grid.rowPage.moreRowActions' : 'button.more',
  });

  expect(screen.queryByTestId('apply-template')).toBeNull();
  fireEvent.click(trigger);
  return { apply, trigger };
}

it('closes the mobile row drawer and gives Apply the persistent trigger', () => {
  const { apply, trigger } = openMobileMenu(UIVariant.App);

  fireEvent.click(screen.getByTestId('apply-template'));
  expect(apply).toHaveBeenCalledWith(trigger);
  expect(screen.queryByTestId('apply-template')).toBeNull();
});

it('does not offer row actions on published pages', () => {
  openMobileMenu(UIVariant.Publish);
  expect(screen.getByText('Settings')).toBeTruthy();
  expect(screen.queryByTestId('apply-template')).toBeNull();
});
