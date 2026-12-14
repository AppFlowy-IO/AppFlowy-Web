import { expect, Locator, Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import {
  documentDashboardBlocks,
  documentDashboardWidget,
  expectWidgetRendersLayout,
  expectWidgetRowsInOrder,
} from '../../support/dashboard-linked-copy-helpers';
import { WIDGET_TIMEOUT } from '../../support/dashboard-shared-helpers';
import { splitList } from '../../support/dashboard-test-helpers';
import { currentViewIdFromUrl } from '../../support/page-utils';

/**
 * What the dashboard block of the open document renders, widget by widget: the
 * title, the kind of view and the rows. Desktop checks the same with
 * `the dashboard widget {n} …` (`dashboard_linked_existing_cloud.feature`).
 */
const { Then } = createBdd();

/**
 * The n-th widget (1-based, reading order) of the open document's dashboard,
 * scrolled to: a dashboard makes the view of a widget once it comes into sight.
 */
async function widgetOfDocument(page: Page, index: number): Promise<Locator> {
  const widget = documentDashboardWidget(page, currentViewIdFromUrl(page), index);

  await widget.scrollIntoViewIfNeeded(WIDGET_TIMEOUT);
  return widget;
}

Then("the document's dashboard has {int} widgets", async ({ page }, count: number) => {
  await expect(documentDashboardBlocks(page, currentViewIdFromUrl(page)).getByTestId('dashboard-widget')).toHaveCount(
    count,
    WIDGET_TIMEOUT
  );
});

Then("widget {int} of the document's dashboard is titled {string}", async ({ page }, index: number, title: string) => {
  const widget = await widgetOfDocument(page, index);

  await expect(widget.getByTestId('dashboard-widget-title')).toHaveText(title, WIDGET_TIMEOUT);
});

Then(
  "widget {int} of the document's dashboard renders a {string} view",
  async ({ page }, index: number, layout: string) => {
    await expectWidgetRendersLayout(await widgetOfDocument(page, index), layout);
  }
);

Then(
  "widget {int} of the document's dashboard renders the gallery cards {string}",
  async ({ page }, index: number, titles: string) => {
    await expectWidgetRowsInOrder(await widgetOfDocument(page, index), 'Gallery', splitList(titles));
  }
);

Then(
  "widget {int} of the document's dashboard shows the rows in order {string}",
  async ({ page }, index: number, titles: string) => {
    await expectWidgetRowsInOrder(await widgetOfDocument(page, index), 'Grid', splitList(titles));
  }
);
