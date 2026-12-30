/**
 * Page verification (`page-verification.feature`, `verification-property*.feature`): works with the
 * badge, the menus and the table the way a person does, and reads what the screen says.
 *
 * "I" am the owner of the scenario's workspace, "the teammate" is the member whom a scenario invites.
 * Rows go by their titles. Verification columns go by their type, because a column that had another
 * type before keeps its name.
 */
import { APIRequestContext, APIResponse, expect, Locator, Page } from '@playwright/test';
import dayjs, { type Dayjs } from 'dayjs';
import { v4 as uuidv4 } from 'uuid';

import { createFixtureFields } from './dashboard-fixture-api';
import {
  apiHeaders,
  canonicalJson,
  escapeRegExp,
  plainYjs,
  readServerDatabaseDoc,
  sendUntilNotBusy,
} from './dashboard-shared-helpers';
import { templatePerson } from './dashboard-template-2-helpers';
import { createDocumentPage } from './dashboard-template-3-helpers';
import {
  apiGet,
  apiPost,
  dashboardWorld,
  FieldType,
  fixtureDatabase,
  memberPage,
  openPathAsMember,
} from './dashboard-test-helpers';
import { USE_CASE_TIMEOUT } from './dashboard-usecase-helpers';
import { addFilterByFieldName, clickFilterChip } from './filter-test-helpers';
import { openRowDetailByRowId } from './row-detail-helpers';
import {
  BreadcrumbSelectors,
  DatabaseFilterSelectors,
  DatabaseGridSelectors,
  GridFieldSelectors,
  RowDetailSelectors,
} from './selectors';
import { visibleRowTitles } from './side-peek-helpers';
import { TestConfig } from './test-config';

const WAIT = { timeout: USE_CASE_TIMEOUT };
/** For one of several attempts. */
const SOON = { timeout: 2000 };
/** An open page asks Cloud again every 30 seconds. What another person did must arrive long before that. */
const AT_ONCE = { timeout: 10_000 };
/** How an account that has chosen no date format sees a day. */
const DAY = 'MM/DD/YYYY';

// ---------------------------------------------------------------------------
// People and pages
// ---------------------------------------------------------------------------

const isTeammate = (person: string) => person === 'the teammate';

/** The browser of "I", "me" or "the teammate". */
export function pageOf(page: Page, person: string): Page {
  return isTeammate(person) ? memberPage(page) : page;
}

/** The documents of the scenario by their names. Databases are in the fixture world. */
const documents = new WeakMap<Page, Map<string, string>>();

function documentsOf(page: Page) {
  let known = documents.get(page);

  if (!known) documents.set(page, (known = new Map()));
  return known;
}

export async function addDocumentPage(page: Page, request: APIRequestContext, name: string, parent?: string) {
  const parentId = parent && pageIdOf(page, parent);

  documentsOf(page).set(name, await createDocumentPage(page, request, name, parentId));
}

/** The page of a document or a database. */
function pageIdOf(page: Page, name: string): string {
  return documentsOf(page).get(name) ?? fixtureDatabase(page, name).pageId;
}

export async function openPage(page: Page, person: string, name: string) {
  const path = `/app/${dashboardWorld(page).workspaceId}/${pageIdOf(page, name)}`;
  const isDocument = documentsOf(page).has(name);

  if (!isTeammate(person)) await page.goto(path);
  else if (dashboardWorld(page).member?.page) await memberPage(page).goto(path);
  else await openPathAsMember(page, path);
  const scope = pageOf(page, person);

  if (isDocument) await expectTitle(scope, name);
  else await expect(DatabaseGridSelectors.dataRows(scope).first()).toBeVisible(WAIT);
}

const expectTitle = (page: Page, name: string) =>
  expect(page.locator('h1').filter({ hasText: name })).toBeVisible(WAIT);

/** The bar shows a page above the open one with its mark, which says who verified it and is part of the link. */
export async function chooseMarkInBar(page: Page, name: string) {
  const link = BreadcrumbSelectors.items(page).filter({ hasText: name });

  await link.getByRole('img', { name: /^Verified by / }).click(WAIT);
}

/** The status of the open page itself. Without its word, it still says it to a screen reader. */
export async function expectMarkInBar(page: Page, status: string, { withWord }: { withWord: boolean }) {
  const mark = button(BreadcrumbSelectors.navigation(page), status);

  await expect(mark.locator('svg')).toBeInViewport({ ratio: 1, ...WAIT });
  await expect(mark.getByText(status)).toBeVisible({ visible: withWord });
}

export async function expectOpenPage(page: Page, name: string) {
  await expect(page).toHaveURL(new RegExp(pageIdOf(page, name)), WAIT);
  await expectTitle(page, name);
}

// ---------------------------------------------------------------------------
// What Cloud stores
// ---------------------------------------------------------------------------

interface CloudStatus {
  status: 'unverified' | 'verified' | 'expired';
}

const verificationPath = (page: Page, targetId: string) =>
  `/api/workspace/${dashboardWorld(page).workspaceId}/page/${targetId}/verification`;

async function verifyThroughCloud(
  page: Page,
  request: APIRequestContext,
  targetId: string,
  expiration: Record<string, unknown>,
  propertyId?: string
) {
  const { text, body } = await sendUntilNotBusy(() =>
    request.put(`${TestConfig.apiUrl}${verificationPath(page, targetId)}`, {
      headers: apiHeaders(dashboardWorld(page).owner.accessToken),
      data: { expiration, property_id: propertyId },
    })
  );

  expect(body?.code, `verifying ${targetId}: ${text}`).toBe(0);
}

export async function verifyForSeconds(page: Page, request: APIRequestContext, name: string, seconds: number) {
  await verifyThroughCloud(page, request, pageIdOf(page, name), {
    kind: 'custom',
    expires_at: dayjs().add(seconds, 'second').toISOString(),
  });
}

const propertyPath = (page: Page, database: string) =>
  `/api/workspace/${dashboardWorld(page).workspaceId}/database/${
    fixtureDatabase(page, database).databaseId
  }/verification-property`;

/** The columns stay, as after a restored version of the database. */
export async function deletePropertyInCloud(page: Page, request: APIRequestContext, database: string) {
  const { owner } = dashboardWorld(page);
  const path = propertyPath(page, database);
  const { property } = await apiGet<{ property: { id: string } }>(request, owner.accessToken, path);
  const { text, body } = await sendUntilNotBusy(() =>
    request.delete(`${TestConfig.apiUrl}${path}/${property.id}`, { headers: apiHeaders(owner.accessToken) })
  );

  expect(body?.code, `deleting the property: ${text}`).toBe(0);
}

/**
 * Adds the property without the app, and verifies the rows for an unlimited time. `sourceType` is the
 * type that the column had before.
 */
export async function verifyRowsThroughCloud(
  page: Page,
  request: APIRequestContext,
  database: string,
  rows: string[],
  sourceType?: FieldType
) {
  const { owner, workspaceId } = dashboardWorld(page);
  const { databaseId, rowIds } = fixtureDatabase(page, database);
  const property = await apiPost<{ id: string }>(request, owner.accessToken, propertyPath(page, database), {});

  await createFixtureFields(request, owner.accessToken, workspaceId, databaseId, [
    {
      name: 'Verification',
      type: FieldType.Verification,
      typeOptionData: {
        property_id: property.id,
        ...(sourceType === undefined ? {} : { previous_field_type: sourceType }),
      },
    },
  ]);
  for (const row of rows) {
    await verifyThroughCloud(page, request, rowIds[row], { kind: 'indefinitely' }, property.id);
  }
}

/** The titles of the rows that Cloud counts as verified. */
export async function verifiedRows(page: Page, request: APIRequestContext, database: string): Promise<string[]> {
  const { owner } = dashboardWorld(page);
  const rows = Object.entries(fixtureDatabase(page, database).rowIds);
  const statuses = await Promise.all(
    rows.map(([, rowId]) => apiGet<CloudStatus>(request, owner.accessToken, verificationPath(page, rowId)))
  );

  return rows.filter((_, index) => statuses[index].status === 'verified').map(([title]) => title);
}

// ---------------------------------------------------------------------------
// The badge and its menu
// ---------------------------------------------------------------------------

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const badge = (scope: Page | Locator, status: string) => button(scope, status).first();
const verifyButton = (scope: Page | Locator) => button(scope, 'Verify').first();
/** The open popover of a badge or of an empty cell. On phones it is a sheet. */
const popover = (page: Page) =>
  page.locator('[data-slot="popover-content"]:visible, [data-sheet="verification"]:visible').last();
/** What a person can do with a verification: rows of a menu, and buttons in the sheet of a phone. */
const actions = (details: Locator, name?: string) =>
  details.getByRole('menuitem', { name, exact: true }).or(details.getByRole('button', { name, exact: true }));

/**
 * Opens a menu and chooses in it. Another change of the workspace, such as the row verified just
 * before, can close the menu again, so this can need another try.
 */
async function chooseIn(page: Page, open: () => Promise<void>, name: string) {
  const choice = popover(page).getByText(name, { exact: true });

  await expect(async () => {
    if (!(await choice.isVisible())) await open();
    await choice.click(SOON);
  }).toPass(WAIT);
  await expect(choice).toHaveCount(0, WAIT);
}

/** A click that follows another one within half a second at the same place counts as a double click. */
const afterDoubleClick = (page: Page) => page.waitForTimeout(500);

/** The action appears while the pointer is over the title. */
export async function askToVerifyPage(page: Page) {
  await page.locator('h1').first().hover();
  await verifyButton(page).click();
}

export async function verifyPageFor(page: Page, period: string) {
  await chooseIn(page, () => askToVerifyPage(page), period);
}

/** The 15th is in every month, and never a day of the month before or after that the calendar also shows. */
export const fifteenthOfNextMonth = () => dayjs().add(1, 'month').date(15).endOf('day');

async function openCalendar(page: Page) {
  const calendar = popover(page).getByRole('grid');

  await expect(async () => {
    if (await calendar.isVisible()) return;
    // The calendar has the name of this choice as its title.
    const choice = actions(popover(page), 'Pick a date');

    if (!(await choice.isVisible())) await askToVerifyPage(page);
    await choice.click(SOON);
    await expect(calendar).toBeVisible(SOON);
  }).toPass(WAIT);
  await afterDoubleClick(page);
}

async function verifyUntilChosenDay(page: Page) {
  await button(popover(page), 'Verify').click();
  await expect(badge(page, 'Verified')).toBeVisible(WAIT);
}

export async function verifyPageUntilFifteenth(page: Page) {
  await openCalendar(page);
  // The calendar opens at the month of the day it suggests, which may be the next one already.
  const month = popover(page).getByText(fifteenthOfNextMonth().format('MMMM YYYY'));

  if (!(await month.isVisible()))
    await popover(page)
      .getByRole('button', { name: /next month/i })
      .click();
  await expect(month).toBeVisible(WAIT);
  await popover(page).getByText('15', { exact: true }).click();
  await verifyUntilChosenDay(page);
}

/** The text stays as it is typed until the button takes the focus. */
export async function verifyPageUntilTyped(page: Page, day: string) {
  await openCalendar(page);
  await popover(page).getByTestId('datetime-date-input').fill(day);
  await verifyUntilChosenDay(page);
}

export async function expectBadge(page: Page, status: string, atOnce: boolean) {
  await expect(badge(page, status)).toBeVisible(atOnce ? AT_ONCE : WAIT);
}

export async function expectNoBadge(page: Page, atOnce: boolean) {
  await expect(button(page, 'Verified')).toHaveCount(0, atOnce ? AT_ONCE : WAIT);
  await expect(button(page, 'Expired')).toHaveCount(0);
}

/**
 * Does something with the details of a page, which open from its badge, whatever the status is, or from
 * the value of a row. A notification about the page closes them again, so this can need another try.
 */
async function withDetails(
  page: Page,
  act: (details: Locator) => Promise<void>,
  status = badge(page, 'Verified').or(badge(page, 'Expired')).first()
) {
  await expect(async () => {
    if (await popover(page).count()) await closePopover(page);
    await status.click(SOON);
    await expect(popover(page).getByText('Verified by', { exact: true })).toBeVisible(SOON);
    await act(popover(page));
  }).toPass(WAIT);
}

async function closePopover(page: Page) {
  await page.keyboard.press('Escape');
  await expect(popover(page)).toHaveCount(0, SOON);
  // The keyboard goes on from the control that opened it.
  await expect(page.locator(':focus')).toHaveAttribute('aria-haspopup', 'dialog', SOON);
}

/** "today + 30", "Indefinitely" or an exact time, as the details show them. */
function expirationText(expires: string | Dayjs): string {
  if (typeof expires !== 'string') return expires.format(`${DAY} h:mm A`);
  if (expires === 'Indefinitely') return 'Never';
  const days = /^today \+ (\d+)$/.exec(expires);

  return days ? dayjs().add(Number(days[1]), 'day').format(DAY) : expires;
}

export async function expectDetails(
  root: Page,
  request: APIRequestContext,
  reader: string,
  verifier: string,
  expires: string | Dayjs
) {
  const page = pageOf(root, reader);
  const { name } = await templatePerson(root, request, isTeammate(verifier) ? verifier : 'me');

  await withDetails(page, async (details) => {
    // The letter of the picture stands before the name.
    await expect(details.locator('dd').nth(0)).toContainText(name, SOON);
    await expect(details.locator('dd').nth(2)).toContainText(expirationText(expires), SOON);
  });
  await closePopover(page);
}

export async function renewVerification(page: Page, period: string) {
  await chooseIn(page, () => askToRenew(page), period);
}

export async function askToRenew(page: Page) {
  await withDetails(page, (details) => actions(details, 'Renew verification').click(SOON));
  await afterDoubleClick(page);
}

export async function doubleClickInDetails(page: Page, name: string) {
  await withDetails(page, (details) => actions(details, name).dblclick(SOON));
}

export async function askToRemove(page: Page, status?: Locator) {
  await withDetails(page, (details) => actions(details, 'Remove verification').click(SOON), status);
  await expectQuestionReady(page);
}

export async function removeVerification(page: Page, status?: Locator) {
  await askToRemove(page, status);
  await answer(page, 'Remove');
  await expectDialogClosed(page);
}

export async function expectNoActionInDetails(page: Page) {
  await withDetails(page, (details) => expect(actions(details)).toHaveCount(0));
  await closePopover(page);
}

export async function expectVerifyOffered(page: Page, offered: boolean) {
  const title = page.locator('h1').first();

  if (offered) {
    await title.hover();
    return expect(verifyButton(page)).toBeVisible(WAIT);
  }

  // Until the status is known there is no action for anybody, so ask for it once more and wait for the answer.
  const answered = page.waitForResponse(
    (response) => response.url().includes('/verification/batch') && response.ok(),
    WAIT
  );

  await page.reload();
  await answered;
  await title.hover(WAIT);
  await page.waitForTimeout(500);
  await expect(button(page, 'Verify')).toHaveCount(0);
}

export async function expectUpgrade(page: Page) {
  await expect(button(popover(page), 'Upgrade to Pro')).toBeVisible(WAIT);
  await expect(popover(page).getByText('For 90 days')).toHaveCount(0);
  await closePopover(page);
}

/** The comparison is wider than a phone, so it must start at the plan that is offered. */
export async function compareThePlans(page: Page) {
  await button(popover(page), 'Upgrade to Pro').click(WAIT);
  await expect(page.getByRole('dialog').getByText('Compare & select plan')).toBeVisible(WAIT);
  await expect(page.getByTestId('pricing-plan-pro').getByRole('button', { name: 'Upgrade' })).toBeInViewport(WAIT);
}

export async function expectChoices(page: Page) {
  await expect(popover(page).getByText('For 90 days')).toBeVisible(WAIT);
  await expect(popover(page).getByText('Upgrade to Pro')).toHaveCount(0);
  await closePopover(page);
}

// ---------------------------------------------------------------------------
// The property in a table
// ---------------------------------------------------------------------------

type DocumentMap = { get: (key: string) => DocumentMap | undefined } & Record<string, (...args: never[]) => unknown>;
type TestWindow = {
  __TEST_DATABASE_CONTEXT__: { databaseDoc: { getMap: (name: string) => DocumentMap }; activeViewId: string };
};

/** The types of all columns by their IDs. */
function fieldTypes(page: Page): Promise<Record<string, FieldType>> {
  return page.evaluate(() => {
    // The table is not there yet after a reload.
    const context = (window as unknown as Partial<TestWindow>).__TEST_DATABASE_CONTEXT__;
    const fields = (context?.databaseDoc.getMap('data').get('database')?.get('fields')?.toJSON() ?? {}) as Record<
      string,
      { ty: unknown }
    >;

    return Object.fromEntries(Object.entries(fields).map(([id, field]) => [id, Number(field.ty)]));
  });
}

/** The IDs of the Verification columns that the table shows, from left to right. */
async function verificationColumns(page: Page): Promise<string[]> {
  const types = await fieldTypes(page);
  const headers = await GridFieldSelectors.allFieldHeaders(page).evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('data-testid')?.replace('grid-field-header-', '') ?? '')
  );

  return [...new Set(headers)].filter((id) => types[id] === FieldType.Verification);
}

export async function expectColumns(page: Page, count: number) {
  await expect.poll(() => verificationColumns(page), WAIT).toHaveLength(count);
}

/** The first column is the one with the smallest ID: groups, numbers and the setup use it. */
async function column(page: Page, position: 'first' | 'second' = 'first'): Promise<string> {
  const index = position === 'first' ? 0 : 1;

  await expect.poll(async () => (await verificationColumns(page)).length, WAIT).toBeGreaterThan(index);
  return (await verificationColumns(page)).sort()[index];
}

const cell = (page: Page, root: Page, row: string, fieldId: string) =>
  DatabaseGridSelectors.cellByIds(page, rowIdOf(root, row), fieldId);

function rowIdOf(root: Page, row: string): string {
  const rowId = Object.values(dashboardWorld(root).databases)
    .map(({ rowIds }) => rowIds[row])
    .find(Boolean);

  if (!rowId) throw new Error(`The scenario has no row "${row}"`);
  return rowId;
}

function propertyIdOf(page: Page, name: string): string {
  const fieldId = Object.values(dashboardWorld(page).databases)
    .map(({ fieldIds }) => fieldIds[name])
    .find(Boolean);

  if (!fieldId) throw new Error(`The scenario has no property "${name}"`);
  return fieldId;
}

/** "Until today + 90" with the date that a cell shows for it. */
function cellText(verification: string): RegExp {
  const days = /^Until today \+ (\d+)$/.exec(verification);
  const text = days ? `Until ${dayjs().add(Number(days[1]), 'day').format(DAY)}` : verification;

  return new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`);
}

export async function expectVerifications(
  root: Page,
  person: string,
  rows: Record<string, string>[],
  { every, atOnce }: { every: boolean; atOnce: boolean }
) {
  const page = pageOf(root, person);
  const wait = atOnce ? AT_ONCE : WAIT;

  await column(page);
  const columns = await verificationColumns(page);

  for (const fieldId of every ? columns : columns.slice(0, 1)) {
    for (const { row, verification } of rows) {
      const target = cell(page, root, row, fieldId);

      await expect(target, `${row} in the column ${fieldId}`).toHaveText(cellText(verification), wait);
      // A cell is empty, too, while it loads and when its column has lost the Cloud property.
      if (!verification) await expect(button(target, 'Verify'), `${row} can be verified`).toBeVisible(wait);
    }
  }
}

/** From the "+" of the table to the type menu of the new column. */
async function openTypeMenuOfNewColumn(page: Page) {
  await page.getByTestId('grid-new-property-button').last().click();
  const option = page.getByTestId(`property-type-option-${FieldType.Verification}`);

  if (!(await option.isVisible())) await page.getByTestId('property-type-trigger').first().click();
  await option.scrollIntoViewIfNeeded();
  return option;
}

export async function addProperty(page: Page) {
  await (await openTypeMenuOfNewColumn(page)).click();
  await expectColumns(page, 1);
}

/**
 * Cloud has answered both people before either of the browsers hears of it, so both add their column.
 * Before that, the app reads the property once more. That answer is ready as well, so that no browser
 * waits until the column of the other one has arrived.
 */
export async function addPropertyTogether(pages: Page[]) {
  let answered = 0;
  let release = () => undefined as void;
  const everyone = new Promise<void>((resolve) => {
    release = resolve;
  });
  const url = '**/verification-property';

  for (const page of pages) {
    let state: APIResponse | undefined;

    await page.route(url, async (route) => {
      if (route.request().method() === 'GET') return state ? route.fulfill({ response: state }) : route.fallback();
      const response = await route.fetch();

      state = await page.request.get(route.request().url(), { headers: await route.request().allHeaders() });
      if ((answered += 1) === pages.length) release();
      await everyone;
      await route.fulfill({ response });
    });
  }

  await Promise.all(pages.map(async (page) => (await openTypeMenuOfNewColumn(page)).click()));
  await Promise.all(pages.map((page) => expectColumns(page, pages.length)));
  await Promise.all(pages.map((page) => page.unroute(url)));
}

export async function verifyRow(root: Page, person: string, row: string, period: string) {
  const page = pageOf(root, person);
  const target = cell(page, root, row, await column(page));

  // The button is there as soon as the status is known. Until then a click would be lost.
  await chooseIn(page, () => button(target, 'Verify').click(), period);
}

// ---------------------------------------------------------------------------
// The page of a row
// ---------------------------------------------------------------------------

export async function openRowPage(page: Page, row: string) {
  await openRowDetailByRowId(page, rowIdOf(page, row));
}

export async function verifyOpenRowPage(page: Page, period: string) {
  const modal = RowDetailSelectors.modal(page);

  const open = async () => {
    await RowDetailSelectors.titleInput(page).hover();
    await verifyButton(modal).click();
  };

  await chooseIn(page, open, period);
}

/** The page of a row shows its verification as the value of the property. */
const rowPageValue = (page: Page, verification: string | RegExp) =>
  RowDetailSelectors.modal(page).getByRole('button').filter({ hasText: verification });

export async function expectRowPageValue(page: Page, verification: string) {
  await expect(rowPageValue(page, cellText(verification))).toBeVisible(WAIT);
}

export async function removeOnRowPage(page: Page) {
  await removeVerification(page, rowPageValue(page, /^(Until|Expired|Indefinitely)/));
}

// ---------------------------------------------------------------------------
// The menu of the column and its questions
// ---------------------------------------------------------------------------

const dialog = (page: Page) => page.getByRole('dialog').filter({ has: page.locator('[data-slot="dialog-title"]') });

/** For a moment, a click at the same place is still the second one of a double click. */
async function expectQuestionReady(page: Page) {
  await expect(dialog(page)).toBeVisible(WAIT);
  await afterDoubleClick(page);
}

const openMenuOf = (page: Page, fieldId: string) => GridFieldSelectors.fieldHeader(page, fieldId).last().click();

async function openColumnMenu(page: Page, position: 'first' | 'second') {
  await openMenuOf(page, await column(page, position));
}

export async function askToDelete(page: Page, position: 'first' | 'second' = 'first') {
  await openColumnMenu(page, position);
  await page.getByTestId('grid-field-delete').click();
  await expectQuestionReady(page);
}

async function centerOf(target: Locator) {
  const box = await target.boundingBox();

  if (!box) throw new Error('It is not on the screen');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * The question opens in the middle of the window. In a window of the right size, "Delete" in the
 * question comes to the place of "Delete" in the menu, where the second click still goes.
 */
export async function doubleClickDelete(page: Page) {
  const item = page.getByTestId('grid-field-delete');

  await openColumnMenu(page, 'first');
  const place = await centerOf(item);

  await item.click();
  await expectQuestionReady(page);
  const first = await centerOf(button(dialog(page), 'Delete'));
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };

  await answer(page, 'Cancel');
  await expectDialogClosed(page);
  await page.setViewportSize({
    width: Math.round(width + 2 * (place.x - first.x)),
    height: Math.round(height + 2 * (place.y - first.y)),
  });
  await openColumnMenu(page, 'first');
  await item.dblclick();
  await expect(dialog(page)).toBeVisible();
  const second = await centerOf(button(dialog(page), 'Delete'));

  // Otherwise the scenario would prove nothing.
  expect(Math.hypot(second.x - place.x, second.y - place.y)).toBeLessThan(10);
}

export async function askToClear(page: Page) {
  await openColumnMenu(page, 'first');
  await page.getByTestId('grid-field-clear').click();
  await expectQuestionReady(page);
}

const TYPES: Record<string, FieldType> = { Number: FieldType.Number, Select: FieldType.SingleSelect };

/** The column of the last question about a type. */
const changedColumns = new WeakMap<Page, string>();

export async function askToChangeType(page: Page, position: 'first' | 'second', type: string) {
  changedColumns.set(page, await column(page, position));
  await openColumnMenu(page, position);
  await page.getByTestId('grid-field-edit-property').click();
  await page.getByTestId('property-type-trigger').first().click();
  await page.getByTestId(`property-type-option-${TYPES[type]}`).click();
  await expectQuestionReady(page);
}

/** Nobody is asked, because no verification can get lost. */
export async function changeTypeToVerification(page: Page, name: string) {
  await openMenuOf(page, propertyIdOf(page, name));
  await page.getByTestId('grid-field-edit-property').click();
  await page.getByTestId('property-type-trigger').first().click();
  await page.getByTestId(`property-type-option-${FieldType.Verification}`).click();
  await expectColumns(page, 1);
  await expectDialogClosed(page);
}

export async function expectChangedColumn(page: Page, type: string) {
  const fieldId = changedColumns.get(page) ?? '';

  await expect.poll(async () => (await fieldTypes(page))[fieldId], WAIT).toBe(TYPES[type]);
  await expect(GridFieldSelectors.fieldHeader(page, fieldId).last()).toBeVisible();
}

export async function expectQuestion(page: Page, text: string) {
  await expect(dialog(page)).toContainText(text);
}

export async function answer(page: Page, name: string) {
  // The cross in the corner of a dialog is called "Close", too.
  await button(dialog(page), name).first().click();
}

export async function expectDialogClosed(page: Page) {
  await expect(dialog(page)).toHaveCount(0, WAIT);
  // The menu that led to the question stays open after "Cancel".
  await expect
    .poll(async () => {
      if (!(await page.locator('[role="menu"]:visible').count())) return 'closed';
      await page.keyboard.press('Escape');
      return 'open';
    }, WAIT)
    .toBe('closed');
}

export async function expectChangeRefused(page: Page) {
  await expect(dialog(page)).toContainText('Could not update this property. Please try again.', WAIT);
}

// ---------------------------------------------------------------------------
// Filters and groups
// ---------------------------------------------------------------------------

const CONDITIONS = ['Is', 'Is not', 'Is empty', 'Is not empty'];
const STATUSES = ['Unverified', 'Verified', 'Expired'];

async function chooseFilter(page: Page, condition: string, status: string) {
  const menu = page.getByTestId('verification-filter');

  await menu.getByTestId('filter-condition-trigger').click();
  await page.getByTestId(`filter-condition-${CONDITIONS.indexOf(condition)}`).click();
  await menu.getByTestId(`verification-filter-${STATUSES.indexOf(status)}`).click();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}

export async function filterByVerification(page: Page, condition: string, status: string) {
  const name = (
    await GridFieldSelectors.fieldHeader(page, await column(page))
      .last()
      .innerText()
  ).trim();

  await addFilterByFieldName(page, name);
  if (!(await page.getByTestId('verification-filter').isVisible())) await clickFilterChip(page);
  await chooseFilter(page, condition, status);
}

export async function changeVerificationFilter(page: Page, condition: string, status: string) {
  await clickFilterChip(page);
  await chooseFilter(page, condition, status);
}

export async function expectFilterText(page: Page, text: string) {
  await expect(DatabaseFilterSelectors.filterCondition(page).first()).toContainText(text, WAIT);
}

export async function expectRows(page: Page, titles: string[]) {
  await expect.poll(() => visibleRowTitles(page), WAIT).toEqual(titles);
}

const calculation = async (page: Page) => page.getByTestId(`grid-calculate-cell-${await column(page)}`).last();

export async function chooseCalculation(page: Page, name: string) {
  await (await calculation(page)).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

export async function expectCalculation(page: Page, value: number) {
  await expect((await calculation(page)).locator('span').last()).toHaveText(String(value), WAIT);
}

/** Moves the mouse like a hand. A submenu closes when the mouse jumps to it from its entry in the menu. */
async function moveTo(page: Page, target: Locator) {
  let box = await target.boundingBox();

  // A menu that opens still moves.
  await expect
    .poll(async () => {
      const before = JSON.stringify(box);

      box = await target.boundingBox();
      return JSON.stringify(box) === before;
    }, WAIT)
    .toBe(true);
  if (!box) throw new Error('The target of the mouse has gone away');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 20 });
}

/** Connects the columns with a new property in Cloud. */
export async function connectPropertyAgain(page: Page) {
  const entry = page.getByTestId('verification-setup');

  await page.getByTestId('database-actions-settings').click();
  await moveTo(page, page.getByTestId('database-properties-settings-trigger'));
  await moveTo(page, entry);
  await entry.click();
  await answer(page, 'Reconnect Verification');
  await expectDialogClosed(page);
}

export async function undo(page: Page) {
  await page.keyboard.press('ControlOrMeta+z');
}

export async function groupByVerification(page: Page, position: 'first' | 'second') {
  await groupByColumn(page, await column(page, position));
}

export async function groupByProperty(page: Page, name: string) {
  await groupByColumn(page, propertyIdOf(page, name));
}

async function groupByColumn(page: Page, fieldId: string) {
  await page.getByTestId('database-actions-settings').click();
  // A table without groups offers the properties at once.
  await page.getByTestId('grid-group-settings-trigger').click();
  await page.getByTestId(`grid-group-by-field-${fieldId}`).click();
  await expect(page.locator('[data-testid^="grid-group-header-"]').first()).toBeVisible(WAIT);
  await expectDialogClosed(page);
}

/** All groups of the table from top to bottom, with their rows. */
export async function expectGroups(root: Page, page: Page, groups: Record<string, string>[]) {
  const headers = groups.map(({ group }) => page.getByTestId(`grid-group-header-${group.toLowerCase()}`));
  const rowsOf = ({ rows }: Record<string, string>) => rows.split(', ').filter(Boolean);
  const top = async (locator: Locator) => (await locator.boundingBox())?.y ?? Number.NaN;

  await expect(page.locator('[data-testid^="grid-group-header-"]')).toHaveCount(groups.length, WAIT);
  for (const [index, header] of headers.entries()) {
    await expect(header.getByTestId('grid-group-row-count')).toHaveText(String(rowsOf(groups[index]).length), WAIT);
  }

  // The counts are right, so now only the places can be wrong.
  await expect(async () => {
    const tops = [...(await Promise.all(headers.map(top))), Number.POSITIVE_INFINITY];

    for (const [index, group] of groups.entries()) {
      for (const row of rowsOf(group)) {
        const line = await top(DatabaseGridSelectors.rowById(page, rowIdOf(root, row)));

        expect(line > tops[index] && line < tops[index + 1], `${row} is in ${group.group}`).toBe(true);
      }
    }
  }).toPass(WAIT);
}

// ---------------------------------------------------------------------------
// What the test does to the document instead of a person
// ---------------------------------------------------------------------------

/** What the server has of a database. `read` gets its `database` map. */
function readSavedDatabase<T>(
  page: Page,
  request: APIRequestContext,
  database: string,
  read: Parameters<typeof readServerDatabaseDoc<T>>[3]
) {
  const { owner, workspaceId } = dashboardWorld(page);

  return readServerDatabaseDoc(
    request,
    { token: owner.accessToken, workspaceId },
    fixtureDatabase(page, database).databaseId,
    read
  );
}

/** The types of all filters of a database as the server has them. */
export async function expectSavedFilterTypes(
  page: Page,
  request: APIRequestContext,
  database: string,
  types: FieldType[]
) {
  const saved = () =>
    readSavedDatabase(page, request, database, (map) => {
      const views = plainYjs(map?.get('views')) as Record<string, { filters?: { ty: unknown }[] }>;

      return Object.values(views).flatMap(({ filters = [] }) => filters.map(({ ty }) => Number(ty)));
    });

  await expect.poll(saved, WAIT).toEqual(types);
}

/** Apps that do not know the type write all filters of a view back with the type 0, text, and keep the rest. */
export async function saveFiltersAsOlderApp(page: Page, request: APIRequestContext, database: string) {
  await expectSavedFilterTypes(page, request, database, [FieldType.Verification]);
  await page.evaluate((type) => {
    const { databaseDoc, activeViewId } = (window as unknown as TestWindow).__TEST_DATABASE_CONTEXT__;
    const filters = databaseDoc
      .getMap('data')
      .get('database')
      ?.get('views')
      ?.get(activeViewId)
      ?.get('filters') as unknown as {
      forEach: (visit: (filter: { set: (key: string, value: unknown) => void }) => void) => void;
    };

    filters.forEach((filter) => filter.set('ty', type));
  }, FieldType.RichText);
  await expectSavedFilterTypes(page, request, database, [FieldType.RichText]);
}

/** A row that the view lists and that no server has, such as one whose upload never finished. */
export async function listMissingRow(page: Page, request: APIRequestContext, database: string) {
  const rowId = uuidv4();

  await openPage(page, 'I', database);
  await page.evaluate((id) => {
    const { databaseDoc, activeViewId } = (window as unknown as TestWindow).__TEST_DATABASE_CONTEXT__;
    const rows = databaseDoc
      .getMap('data')
      .get('database')
      ?.get('views')
      ?.get(activeViewId)
      ?.get('row_orders') as unknown as {
      push: (rows: unknown[]) => void;
    };

    rows.push([{ id, height: 60 }]);
  }, rowId);
  // The next step opens the database again, which must bring the row back.
  await expect
    .poll(() => readSavedDatabase(page, request, database, (map) => canonicalJson(plainYjs(map?.get('views')))), WAIT)
    .toContain(rowId);
}
