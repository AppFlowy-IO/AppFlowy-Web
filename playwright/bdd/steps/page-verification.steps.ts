/**
 * Steps of `page-verification.feature` and `verification-property*.feature`. The workspace, its people
 * and the databases come from the steps of the dashboard templates.
 */
import { expect } from '@playwright/test';
import { createBdd, type DataTable } from 'playwright-bdd';

import {
  cleanupDashboardFixture,
  FieldType,
  memberPage,
  splitList,
} from '../../support/dashboard-test-helpers';
import { putWorkspaceOnFreePlan } from '../../support/dashboard-template-4-helpers';
import { pricingCatalog } from '../../support/database-view-creation-helpers';
import {
  addDocumentPage,
  addProperty,
  addPropertyTogether,
  answer,
  askToChangeType,
  askToClear,
  askToDelete,
  askToRemove,
  askToRenew,
  askToVerifyPage,
  changeTypeToVerification,
  changeVerificationFilter,
  chooseCalculation,
  chooseMarkInBar,
  compareThePlans,
  connectPropertyAgain,
  deletePropertyInCloud,
  doubleClickDelete,
  doubleClickInDetails,
  expectBadge,
  expectCalculation,
  expectChangedColumn,
  expectChangeRefused,
  expectChoices,
  expectColumns,
  expectDetails,
  expectDialogClosed,
  expectFilterText,
  expectGroups,
  expectMarkInBar,
  expectNoActionInDetails,
  expectNoBadge,
  expectOpenPage,
  expectQuestion,
  expectRowPageValue,
  expectRows,
  expectSavedFilterTypes,
  expectUpgrade,
  expectVerifications,
  expectVerifyOffered,
  fifteenthOfNextMonth,
  filterByVerification,
  groupByProperty,
  groupByVerification,
  listMissingRow,
  openPage,
  openRowPage,
  pageOf,
  removeOnRowPage,
  removeVerification,
  renewVerification,
  saveFiltersAsOlderApp,
  undo,
  verifiedRows,
  verifyForSeconds,
  verifyOpenRowPage,
  verifyPageFor,
  verifyPageUntilFifteenth,
  verifyPageUntilTyped,
  verifyRow,
  verifyRowsThroughCloud,
} from '../../support/page-verification-helpers';
import { openOnPhone } from '../../support/conditional-color-helpers';
import { closeRowDetail } from '../../support/row-detail-helpers';
import { deleteFilter } from '../../support/filter-test-helpers';
import { mockServerInfoPreservingCapabilities } from '../../support/server-info-helpers';

const { After, Given, When, Then } = createBdd(undefined, { tags: '@page-verification' });

type Position = 'first' | 'second';

// Closes the browser of the teammate as well, which otherwise stays connected until the last test.
After({ tags: '@page-verification' }, async ({ page, request }) => {
  await cleanupDashboardFixture(page, request);
});

// ---------------------------------------------------------------------------
// Before the scenario
// ---------------------------------------------------------------------------

Given('a document page {string}', async ({ page, request }, name: string) => {
  await addDocumentPage(page, request, name);
});

Given('a document page {string} below {string}', async ({ page, request }, name: string, parent: string) => {
  await addDocumentPage(page, request, name, parent);
});

Given('{string} is verified for {int} more seconds', async ({ page, request }, name: string, seconds: number) => {
  await verifyForSeconds(page, request, name, seconds);
});

Given('the workspace has no Pro plan any more', async ({ page }) => {
  if (!process.env.APPFLOWY_TEST_POSTGRES_CONTAINER) {
    throw new Error('Set APPFLOWY_TEST_POSTGRES_CONTAINER: only the database of the server can end a plan');
  }

  await page.route('**/billing/api/v1/pricing', (route) =>
    route.fulfill({ json: { code: 0, message: '', data: pricingCatalog } })
  );
  await putWorkspaceOnFreePlan(page);
});

// The server of these tests is built like the official one, so only its description changes here.
Given('the server is self-hosted', async ({ page }) => {
  await mockServerInfoPreservingCapabilities(page, { self_hosted: true });
});

Given(
  'the rows {string} of {string} are verified in a Verification property',
  async ({ page, request }, rows: string, database: string) => {
    await verifyRowsThroughCloud(page, request, database, splitList(rows));
  }
);

Given(
  'the rows {string} of {string} are verified in a Verification property that was a Text property',
  async ({ page, request }, rows: string, database: string) => {
    await verifyRowsThroughCloud(page, request, database, splitList(rows), FieldType.RichText);
  }
);

Given('{string} lists a row that no server has', async ({ page, request }, database: string) => {
  await listMissingRow(page, request, database);
});

// ---------------------------------------------------------------------------
// A page
// ---------------------------------------------------------------------------

When(/^(I|the teammate) opens? "([^"]+)"$/, async ({ page }, person: string, name: string) => {
  await openPage(page, person, name);
});

When('I reload the page', async ({ page }) => {
  await page.reload();
});

When('I open the page with the browser of a phone', async ({ page }) => {
  await openOnPhone(page);
});

When('I choose the mark of {string} in the bar', async ({ page }, name: string) => {
  await chooseMarkInBar(page, name);
});

When('I make the window {int} pixels wide', async ({ page }, width: number) => {
  await page.setViewportSize({ width, height: page.viewportSize()?.height ?? 900 });
});

Then('the bar shows the mark of the page with the word {string}', async ({ page }, status: string) => {
  await expectMarkInBar(page, status, { withWord: true });
});

Then('the bar shows the mark of the page without a word', async ({ page }) => {
  await expectMarkInBar(page, 'Verified', { withWord: false });
});

Then('I am on the page {string}', async ({ page }, name: string) => {
  await expectOpenPage(page, name);
});

When(/^(I|the teammate) (?:verify|verifies) the page "([^"]+)"$/, async ({ page }, person: string, period: string) => {
  await verifyPageFor(pageOf(page, person), period);
});

When('I verify the page until the 15th of next month', async ({ page }) => {
  await verifyPageUntilFifteenth(page);
});

When('I verify the page until {string}, which I type', async ({ page }, day: string) => {
  await verifyPageUntilTyped(page, day);
});

When(/^(I|the teammate) renews? the verification "([^"]+)"$/, async ({ page }, person: string, period: string) => {
  await renewVerification(pageOf(page, person), period);
});

When(/^(I|the teammate) removes? the verification$/, async ({ page }, person: string) => {
  await removeVerification(pageOf(page, person));
});

When('I ask to remove the verification', async ({ page }) => {
  await askToRemove(page);
});

When('I ask to verify the page', async ({ page }) => {
  await askToVerifyPage(page);
});

When('I ask to renew the verification', async ({ page }) => {
  await askToRenew(page);
});

When('I double-click {string} in the details', async ({ page }, name: string) => {
  await doubleClickInDetails(page, name);
});

// "At once" is before the open page asks Cloud again by itself.
Then(
  /^(I|the teammate) sees? the badge "(Verified|Expired)"( at once)?$/,
  async ({ page }, person: string, status: string, atOnce: string | null) => {
    await expectBadge(pageOf(page, person), status, !!atOnce);
  }
);

Then(/^(I|the teammate) sees? no badge( at once)?$/, async ({ page }, person: string, atOnce: string | null) => {
  await expectNoBadge(pageOf(page, person), !!atOnce);
});

Then(/^the teammate (can|cannot) verify the page$/, async ({ page }, offered: string) => {
  await expectVerifyOffered(memberPage(page), offered === 'can');
});

Then(
  /^the details show (me|the teammate) that it was verified by (me|the teammate) and expires "([^"]+)"$/,
  async ({ page, request }, reader: string, verifier: string, expires: string) => {
    await expectDetails(page, request, reader, verifier, expires);
  }
);

Then(
  'the details show me that it was verified by me and expires at the end of the 15th of next month',
  async ({ page, request }) => {
    await expectDetails(page, request, 'me', 'me', fifteenthOfNextMonth());
  }
);

Then('the details offer the teammate no action', async ({ page }) => {
  await expectNoActionInDetails(memberPage(page));
});

Then('I am told that Pro is needed', async ({ page }) => {
  await expectUpgrade(page);
});

Then('I can compare the plans', async ({ page }) => {
  await compareThePlans(page);
});

Then('I can choose how long it stays verified', async ({ page }) => {
  await expectChoices(page);
});

// ---------------------------------------------------------------------------
// The property in a table
// ---------------------------------------------------------------------------

When('I add the Verification property', async ({ page }) => {
  await addProperty(page);
});

When('the teammate and I add the Verification property at the same moment', async ({ page }) => {
  await addPropertyTogether([page, memberPage(page)]);
});

When(
  /^(I|the teammate) (?:verify|verifies) the row "([^"]+)" "([^"]+)"$/,
  async ({ page }, person: string, row: string, period: string) => {
    await verifyRow(page, person, row, period);
  }
);

Then(/^(I|the teammate) sees? (no|\d+) Verification columns?$/, async ({ page }, person: string, count: string) => {
  await expectColumns(pageOf(page, person), count === 'no' ? 0 : Number(count));
});

Then(
  /^(the|every) Verification column shows (me|the teammate)( at once)?:$/,
  async ({ page }, columns: string, person: string, atOnce: string | null, table: DataTable) => {
    await expectVerifications(page, person, table.hashes(), { every: columns === 'every', atOnce: !!atOnce });
  }
);

// ---------------------------------------------------------------------------
// The page of a row
// ---------------------------------------------------------------------------

When('I open the page of the row {string}', async ({ page }, row: string) => {
  await openRowPage(page, row);
});

When('I verify the page of the row {string}', async ({ page }, period: string) => {
  await verifyOpenRowPage(page, period);
});

When('I remove the verification of the row on its page', async ({ page }) => {
  await removeOnRowPage(page);
});

When('I close the page of the row', async ({ page }) => {
  await closeRowDetail(page);
});

Then('the page of the row shows me {string}', async ({ page }, verification: string) => {
  await expectRowPageValue(page, verification);
});

// ---------------------------------------------------------------------------
// The menu of the column and its questions
// ---------------------------------------------------------------------------

When(
  /^(I|the teammate) asks? to delete the (?:(first|second) )?Verification column$/,
  async ({ page }, person: string, position: Position | null) => {
    await askToDelete(pageOf(page, person), position ?? 'first');
  }
);

When('I double-click "Delete property" in the menu of the Verification column', async ({ page }) => {
  await doubleClickDelete(page);
});

When('I ask to clear the Verification column', async ({ page }) => {
  await askToClear(page);
});

When(
  /^I ask to change the type of the (?:(first|second) )?Verification column to "([^"]+)"$/,
  async ({ page }, position: Position | null, type: string) => {
    await askToChangeType(page, position ?? 'first', type);
  }
);

When('I change the type of {string} to Verification', async ({ page }, name: string) => {
  await changeTypeToVerification(page, name);
});

Then(/^(I|the teammate) reads? "([^"]+)"$/, async ({ page }, person: string, text: string) => {
  await expectQuestion(pageOf(page, person), text);
});

When(/^(I|the teammate) confirms? "([^"]+)"$/, async ({ page }, person: string, name: string) => {
  await answer(pageOf(page, person), name);
});

When('I cancel', async ({ page }) => {
  await answer(page, 'Cancel');
  await expectDialogClosed(page);
});

Then('the changed column has the type {string}', async ({ page }, type: string) => {
  await expectChangedColumn(page, type);
});

When('I undo', async ({ page }) => {
  await undo(page);
});

When(
  'the Verification property of {string} is deleted in Cloud, but not in the database',
  async ({ page, request }, database: string) => {
    await deletePropertyInCloud(page, request, database);
  }
);

When('I connect the Verification property again', async ({ page }) => {
  await connectPropertyAgain(page);
});

Then('I am told that the property could not be changed', async ({ page }) => {
  await expectChangeRefused(page);
});

When('I close the message', async ({ page }) => {
  await answer(page, 'Close');
  await expectDialogClosed(page);
});

Then('{string} has no verified rows', async ({ page, request }, database: string) => {
  await expect.poll(() => verifiedRows(page, request, database)).toEqual([]);
});

Then('the rows {string} of {string} are still verified', async ({ page, request }, rows: string, database: string) => {
  expect(await verifiedRows(page, request, database)).toEqual(splitList(rows));
});

// ---------------------------------------------------------------------------
// Numbers, filters and groups
// ---------------------------------------------------------------------------

When('I choose {string} below the Verification column', async ({ page }, name: string) => {
  await chooseCalculation(page, name);
});

Then('the number below the Verification column is {int}', async ({ page }, value: number) => {
  await expectCalculation(page, value);
});

When('I filter the table by the verification {string} {string}', async ({ page }, condition: string, status: string) => {
  await filterByVerification(page, condition, status);
});

When('I change the verification filter to {string} {string}', async ({ page }, condition: string, status: string) => {
  await changeVerificationFilter(page, condition, status);
});

When('I delete the verification filter', async ({ page }) => {
  await deleteFilter(page);
});

Then('the table shows me the rows {string}', async ({ page }, rows: string) => {
  await expectRows(page, splitList(rows));
});

Then('the filter reads {string}', async ({ page }, text: string) => {
  await expectFilterText(page, text);
});

When('an older app saves the filter of {string} again', async ({ page, request }, database: string) => {
  await saveFiltersAsOlderApp(page, request, database);
});

Then('the filter of {string} is saved as a verification filter', async ({ page, request }, database: string) => {
  await expectSavedFilterTypes(page, request, database, [FieldType.Verification]);
});

When(
  /^I group the table by the (?:(first|second) )?Verification column$/,
  async ({ page }, position: Position | null) => {
    await groupByVerification(page, position ?? 'first');
  }
);

When('I group the table by {string}', async ({ page }, name: string) => {
  await groupByProperty(page, name);
});

Then('the groups of the table are:', async ({ page }, table: DataTable) => {
  await expectGroups(page, page, table.hashes());
});
