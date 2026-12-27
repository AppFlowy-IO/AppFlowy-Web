import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import {
  publishedDatabasePayload,
  publishedDocumentPayload,
} from '../../../src/application/publish-snapshot/__fixtures__/published-page-snapshots';
import { BreadcrumbSelectors, DatabaseGridSelectors, PageSelectors } from '../../support/selectors';

import type {
  PublishedDocumentSnapshotPayload,
  PublishedViewPayload,
} from '../../../src/application/publish-snapshot/types';

const { Given, When, Then } = createBdd();
const initialTimeOrigins = new WeakMap<Page, number>();

const guide = {
  ...publishedDocumentPayload,
  publishName: 'guide',
  view: { ...publishedDocumentPayload.view, name: 'Guide' },
};
const reference = {
  ...publishedDocumentPayload,
  publishName: 'reference',
  view: { ...publishedDocumentPayload.view, viewId: '89142872-2159-4bfc-bd28-8f46d440220b', name: 'Reference' },
};
// The published URL belongs to the container. The grid keeps its own ID in the snapshot and ?v=.
const database = {
  ...publishedDatabasePayload,
  view: { ...publishedDatabasePayload.view, viewId: '643d9af9-3bc9-4058-befc-64d711f8eed9' },
};
const { namespace } = guide;
const { activeViewId, databaseId } = database.database;

async function stubPublishedData(page: Page, path: string, data: unknown) {
  await page.route(`**/api/workspace/${path}{,?**}`, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { code: 0, data, message: '' },
    })
  );
}

Given('a published guide with a nested database and a separate reference document', async ({ page }) => {
  for (const snapshot of [guide, reference, database]) {
    await stubPublishedData(page, `v2/published/${namespace}/${snapshot.publishName}/snapshot`, snapshot);
    await stubPublishedData(page, `v1/published-info/${snapshot.view.viewId}`, {
      namespace,
      publish_name: snapshot.publishName,
      view_id: snapshot.view.viewId,
      publish_timestamp: new Date(0).toISOString(),
      comments_enabled: false,
      duplicate_enabled: false,
    });
  }

  const outlineItem = (view: PublishedViewPayload) => ({
    view_id: view.viewId,
    name: view.name,
    layout: view.layout,
    is_published: true,
    children: [],
  });
  const grid = {
    ...outlineItem({ ...database.view, viewId: activeViewId, name: 'Grid' }),
    parent_view_id: database.view.viewId,
    extra: { database_id: databaseId },
  };
  const container = {
    ...outlineItem(database.view),
    parent_view_id: guide.view.viewId,
    extra: { database_id: databaseId, is_database_container: true },
    children: [grid],
  };

  await stubPublishedData(page, `published-outline/${namespace}`, {
    children: [{ ...outlineItem(guide.view), children: [container] }, outlineItem(reference.view)],
  });
});

async function expectDocument(page: Page, document: PublishedDocumentSnapshotPayload) {
  await expect(page).toHaveURL(`/${namespace}/${document.publishName}`);
  await expect(page.getByRole('heading', { level: 1, name: document.view.name })).toBeVisible();
}

Given('I open the published guide', async ({ page }) => {
  await page.goto(`/${namespace}/${guide.publishName}`);
  await expectDocument(page, guide);
  initialTimeOrigins.set(page, await page.evaluate(() => performance.timeOrigin));
});

When('I select the reference document in the published sidebar', async ({ page }) => {
  await PageSelectors.nameContaining(page, reference.view.name).click();
});

Then('I see the published reference document', async ({ page }) => {
  await expectDocument(page, reference);
});

When('I go forward in the browser history', async ({ page }) => {
  await page.goForward();
});

Then('the published site has not reloaded', async ({ page }) => {
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(initialTimeOrigins.get(page));
});

Then('I see the published guide', async ({ page }) => {
  await expectDocument(page, guide);
});

Given('I open the published database with its grid tab selected', async ({ page }) => {
  const url = `/${namespace}/${database.publishName}?v=${activeViewId}`;

  await page.goto(url);
  await expect(DatabaseGridSelectors.grid(page)).toContainText('First published row');
  await expect(page.getByRole('tab', { name: 'Grid', selected: true })).toBeVisible();
  await expect(page).toHaveURL(url);
});

When('I click the guide in the published breadcrumbs', async ({ page }) => {
  await BreadcrumbSelectors.navigation(page).getByText(guide.view.name, { exact: true }).click();
});
