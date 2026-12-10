/**
 * A dashboard linked into a document (`/Linked Dashboard`): the loading block
 * the document shows while the dashboard is made, and what each widget of the
 * finished block renders.
 */
import { expect, Locator, Page, Route } from '@playwright/test';

import { WIDGET_TIMEOUT } from './dashboard-shared-helpers';
import { gridDataRows } from './dashboard-test-helpers';

/** The dashboard blocks of a document. */
export function documentDashboardBlocks(page: Page, documentId: string): Locator {
  return page.locator(`#editor-${documentId} [data-block-type="dashboard"]`);
}

/** The n-th widget (1-based, reading order) of a document's dashboard block. */
export function documentDashboardWidget(page: Page, documentId: string, index: number): Locator {
  return documentDashboardBlocks(page, documentId)
    .getByTestId('dashboard-widget')
    .nth(index - 1);
}

/**
 * Hold back the request that makes a linked dashboard's view, so that the
 * document can be looked at while the dashboard is still being made. Resolves
 * to the function that lets the request through; later ones are not held.
 */
export async function holdLinkedDashboardCreation(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route(/\/page-view\/[^/]+\/database-view(?:\?.*)?$/, async (route: Route) => {
    if (route.request().method() === 'POST') await released;
    // The page may have been left while the request was held back.
    await route.fallback().catch(() => undefined);
  });
  return release;
}

/** What the hosted service answers to a new chart that has no id of the client's. */
export const CHART_WITHOUT_ID = 'A stable view_id or request_id is required for limited operations.';

/**
 * Answer the requests that copy a chart as `answer` says, and send on every other one. The
 * widget picker makes its charts through another endpoint.
 */
async function answerChartCopies(page: Page, answer: (viewId?: string) => { code: number; message: string } | undefined) {
  await page.route(/\/page-view\/[^/]+\/database-view(?:\?.*)?$/, async (route: Route) => {
    const request = route.request();
    const body = request.method() === 'POST' ? (request.postDataJSON() as { layout?: number; view_id?: string }) : null;
    // The folder's layout of a Chart view.
    const refusal = body?.layout === 5 ? answer(body.view_id) : undefined;

    if (!refusal) return route.fallback();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(refusal) });
  });
}

/**
 * The hosted service refuses a new chart that has no id of the client's. It is also busy at
 * first, as while it still saves the view that was made just before.
 */
export async function answerChartCopiesAsHosted(page: Page) {
  const tried = new Set<string>();

  await answerChartCopies(page, (viewId) => {
    if (!viewId) return { code: 1008, message: CHART_WITHOUT_ID };
    if (tried.has(viewId)) return undefined;
    tried.add(viewId);
    return { code: -5, message: 'Database view admission changed during creation' };
  });
}

/** The server refuses to copy a chart, and only says why in words that are not meant for users. */
export async function refuseChartCopies(page: Page) {
  await answerChartCopies(page, () => ({ code: 1008, message: CHART_WITHOUT_ID }));
}

/** The error toast, with its title, its reason and its button. */
export async function expectErrorToast(page: Page, title: string, reason: string): Promise<Locator> {
  const errorToast = page.locator('[data-sonner-toast][data-type="error"]');

  await expect(errorToast.locator('[data-title]')).toHaveText(title, WIDGET_TIMEOUT);
  await expect(errorToast.locator('[data-description]')).toHaveText(reason);
  return errorToast;
}

/**
 * The document shows one dashboard block, and that block shows a loading
 * placeholder, not a dashboard. Resolves to the id of the block.
 */
export async function expectLoadingDashboardBlock(page: Page, documentId: string): Promise<string> {
  const blocks = documentDashboardBlocks(page, documentId);

  await expect(blocks.getByTestId('database-loading-placeholder')).toBeVisible();
  await expect(blocks).toHaveCount(1);
  await expect(blocks.getByTestId('dashboard-view')).toHaveCount(0);
  // The document is what shows that the dashboard is on its way: the picker is gone.
  await expect(page.getByText('Link to an existing database')).toHaveCount(0);
  const blockId = await blocks.getAttribute('data-block-id');

  if (!blockId) throw new Error('The loading block has no block id');
  return blockId;
}

/** The loading block `blockId` now shows the dashboard, and the document has no other dashboard block. */
export async function expectDashboardInLoadingBlock(page: Page, documentId: string, blockId: string) {
  const blocks = documentDashboardBlocks(page, documentId);

  await expect(blocks.getByTestId('dashboard-view')).toBeVisible(WIDGET_TIMEOUT);
  await expect(blocks).toHaveCount(1);
  await expect(blocks).toHaveAttribute('data-block-id', blockId);
  await expect(blocks.getByTestId('database-loading-placeholder')).toHaveCount(0);
}

/** The kind of each block of a document, in reading order. */
export function documentBlockTypes(page: Page, documentId: string): Promise<(string | null)[]> {
  return page
    .locator(`#editor-${documentId} [data-block-type]`)
    .evaluateAll((blocks) => blocks.map((block) => block.getAttribute('data-block-type')));
}

/**
 * The loading block `loadingBlockId` is gone, and its dashboard is there all
 * the same: in a block of its own where the loading block was, above the
 * paragraph the undo put back. The document has no other dashboard block.
 */
export async function expectDashboardWhereLoadingBlockWas(page: Page, documentId: string, loadingBlockId: string) {
  const blocks = documentDashboardBlocks(page, documentId);

  await expect(blocks.getByTestId('dashboard-view')).toBeVisible(WIDGET_TIMEOUT);
  await expect(blocks).toHaveCount(1);
  await expect(blocks).not.toHaveAttribute('data-block-id', loadingBlockId);
  await expect(blocks.getByTestId('database-loading-placeholder')).toHaveCount(0);
  await expect.poll(() => documentBlockTypes(page, documentId)).toEqual(['dashboard', 'paragraph']);
}

/** What a view of each kind renders at its root. */
const LAYOUT_ROOTS: Record<string, string> = {
  Grid: '[data-testid="database-grid"]',
  Board: '.database-board',
  List: '[data-testid="database-list"]',
  Gallery: '[data-testid="database-gallery"]',
  Chart: '[data-testid="database-chart"]',
  Calendar: '[data-testid="calendar-toolbar"]',
  Timeline: '[data-testid="timeline-view"]',
};

/** The widget renders a view of this kind, and of no other kind. */
export async function expectWidgetRendersLayout(widget: Locator, layout: string) {
  const root = LAYOUT_ROOTS[layout];

  if (!root) throw new Error(`Unknown kind of view "${layout}"`);
  await expect(widget.locator(root)).toBeVisible(WIDGET_TIMEOUT);
  for (const [other, otherRoot] of Object.entries(LAYOUT_ROOTS)) {
    if (other !== layout) await expect(widget.locator(otherRoot)).toHaveCount(0);
  }
}

/** Where a view of each kind shows the title of each of its rows. */
const ROW_TITLES: Record<string, (view: Locator) => Locator> = {
  Grid: (grid) => gridDataRows(grid).locator('.grid-row-cell[data-is-primary="true"]'),
  Gallery: (gallery) => gallery.locator('.gallery-card-title'),
};

/** The widget renders a view of this kind with exactly these rows (or cards), in this order. */
export async function expectWidgetRowsInOrder(widget: Locator, layout: string, titles: string[]) {
  const rowTitles = ROW_TITLES[layout];

  if (!rowTitles) throw new Error(`The rows of a "${layout}" view are not read here`);
  await expectWidgetRendersLayout(widget, layout);
  await expect(rowTitles(widget.locator(LAYOUT_ROOTS[layout]))).toHaveText(titles, WIDGET_TIMEOUT);
}
