import { expect, test, type Locator } from '@playwright/test';

import { waitForAtomicCreationCompletion } from '../../../support/atomic-creation-helpers';
import { signInAndWaitForApp } from '../../../support/auth-flow-helpers';
import { DashboardSelectors } from '../../../support/dashboard-test-helpers';
import {
  createDocumentPageAndNavigate,
  linkedDatabasePickerOption,
  openLinkedDashboardPicker,
} from '../../../support/page-utils';
import { AddPageSelectors, DatabaseGridSelectors } from '../../../support/selectors';
import { grantTestProSubscription, mockProBillingResponses } from '../../../support/subscription-test-helpers';
import { generateRandomEmail } from '../../../support/test-config';

test('a linked dashboard uses the document background in both themes', async ({ page, request }) => {
  const seededEmail = process.env.SEEDED_USER_EMAIL;

  if (seededEmail) {
    await signInAndWaitForApp(page, request, seededEmail);
  } else {
    await mockProBillingResponses(page);
    await signInAndWaitForApp(page, request, generateRandomEmail());
    grantTestProSubscription(page);
  }

  await AddPageSelectors.inlineAddButton(page).filter({ visible: true }).first().click();
  const creatingGrid = waitForAtomicCreationCompletion(page, '/v2/page-view/database/default');

  await AddPageSelectors.addGridButton(page).click();
  await expect(DatabaseGridSelectors.grid(page)).toBeVisible();
  const created = await creatingGrid;
  const containerId = (await created.json()).data.result.view_id;
  const gridId = created.request().postDataJSON().database.view_id;
  const docId = await createDocumentPageAndNavigate(page);

  await openLinkedDashboardPicker(page, docId);
  await linkedDatabasePickerOption(page, containerId).click();
  const block = page.locator(`#editor-${docId} [data-block-type="dashboard"]`);
  const dashboard = block.getByTestId('dashboard-view');
  const empty = dashboard.getByTestId('dashboard-empty-placeholder');
  const themes = ['light', 'dark'] as const;
  const setTheme = async (colorScheme: 'light' | 'dark') => {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(colorScheme === 'dark'));
  };
  const expectDocumentBackground = async (content: Locator) => {
    for (const theme of themes) {
      await setTheme(theme);
      const documentColor = await page
        .locator('.appflowy-layout')
        .evaluate((layout) => getComputedStyle(layout).backgroundColor);

      await expect(dashboard).toHaveCSS('background-color', documentColor);
      await expect(content).toHaveCSS('background-color', documentColor);
    }
  };

  await expect(empty).toBeVisible();
  await expectDocumentBackground(empty);
  await empty.getByRole('button', { name: 'New view' }).click();
  await DashboardSelectors.pickerOption(page, gridId).click();
  await expect(dashboard.getByTestId('database-grid')).toBeVisible();
  await expectDocumentBackground(dashboard.getByTestId('dashboard-widget-body'));

  await block.getByRole('button', { name: 'Open as full page' }).click();
  await expect(block).toHaveCount(0);
  for (const theme of themes) {
    await setTheme(theme);
    const dashboardLayer = await page.evaluate(() => {
      const swatch = document.createElement('span').style;

      swatch.backgroundColor = getComputedStyle(document.body).getPropertyValue('--surface-container-layer-00');
      return swatch.backgroundColor;
    });

    await expect(DashboardSelectors.view(page)).toHaveCSS('background-color', dashboardLayer);
  }
});
