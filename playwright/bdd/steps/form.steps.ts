import { BrowserContext, expect, Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import type { AtomicCreationReceipt } from '../../../src/application/atomic-creation/types';
import { DatabaseViewLayout } from '../../../src/application/types';
import { assertSuccessfulAppFlowyResponse } from '../../support/appflowy-response';
import { signInWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { signInAndCreateDatabaseView } from '../../support/database-ui-helpers';
import {
  FormFieldType,
  FormFieldTypeName,
  addFormQuestion,
  addFormViewToTabBar,
  addFormViewToTabBarRaw,
  closeFormPreview,
  openFormPreview,
  openSharePopover,
  openSharePageInNewTab,
  openSharePageInSameContext,
  readRespondentForRowByName,
  readShareUrl,
  selectShareTier,
  signInAndAddFormViewViaTabBar,
  toggleAnonymousSwitch,
  toggleQuestionMenuItem,
  waitForGridRowCount,
} from '../../support/form-test-helpers';
import { createNamedGridDatabase } from '../../support/relation-test-helpers';
import {
  AuthSelectors,
  DatabaseGridSelectors,
  DatabaseViewSelectors,
  FormSelectors,
  PublicFormSelectors,
  WorkspaceSelectors,
} from '../../support/selectors';
import { generateRandomEmail, setupPageErrorHandling, TestConfig } from '../../support/test-config';

const { Given, When, Then, Before, After } = createBdd();

const NATHAN_EMAIL = process.env.NATHAN_EMAIL || 'nathan@appflowy.io';
const NATHAN_PASSWORD = process.env.NATHAN_PASSWORD || process.env.SEEDED_USER_PASSWORD || 'AppFlowy!@123';
const EVA_EMAIL = process.env.EVA_EMAIL || 'eva@appflowy.io';
const EVA_PASSWORD = process.env.EVA_PASSWORD || process.env.SEEDED_USER_PASSWORD || 'AppFlowy!@123';
const MEMBER_FORM_DATABASE_PREFIX = 'Form member submission';

type FormShareScenarioState = {
  formTabOrder?: string[];
  capturedUrl?: string;
  evaUserId?: string;
  respondentContext?: BrowserContext;
  respondentPage?: Page;
  temporaryDatabase?: { workspaceId: string; pageId: string };
  workspaceName?: string;
};

type WorkspaceSummary = {
  role?: string;
  workspace_name?: string;
};

type UserWorkspaceResponse = {
  code?: number;
  data?: {
    visiting_workspace?: WorkspaceSummary;
    workspaces?: WorkspaceSummary[];
  };
};

const sharedState = new WeakMap<Page, FormShareScenarioState>();

Before(async ({ page }) => {
  setupPageErrorHandling(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  sharedState.set(page, {});
});

After(async ({ page, request }) => {
  const state = sharedState.get(page);

  await state?.respondentContext?.close().catch(() => undefined);

  if (state?.temporaryDatabase) {
    const { workspaceId, pageId } = state.temporaryDatabase;
    const headers = { Authorization: `Bearer ${await readAuthToken(page)}` };
    const workspaceUrl = `${TestConfig.apiUrl}/api/workspace/${workspaceId}`;

    // Trash still occupies the Free plan's Form slot. Delete the exact fixture
    // container permanently so retries can create a Form in this shared workspace.
    // Use the API because a failed scenario may leave a menu or dialog open.
    const trashed = await request.post(`${workspaceUrl}/page-view/${pageId}/move-to-trash`, { headers });

    assertSuccessfulAppFlowyResponse({
      bodyText: await trashed.text(),
      ok: trashed.ok(),
      status: trashed.status(),
      operation: 'Trash form fixture',
    });
    const deleted = await request.delete(`${workspaceUrl}/trash/${pageId}`, { headers });

    assertSuccessfulAppFlowyResponse({
      bodyText: await deleted.text(),
      ok: deleted.ok(),
      status: deleted.status(),
      operation: 'Delete form fixture',
    });
  }

  sharedState.delete(page);
});

// ── Setup ────────────────────────────────────────────────────────────

Given('a Grid with a Form tab is open', async ({ page, request }) => {
  await signInAndAddFormViewViaTabBar(page, request, generateRandomEmail());
});

Given('Nathan has a Grid with a Form tab open in his workspace', async ({ page, $testInfo }) => {
  // The seeded workspace can need the controller's full five-attempt
  // permission bootstrap before the separate member session can submit.
  $testInfo.setTimeout(240_000);
  const databaseName = `${MEMBER_FORM_DATABASE_PREFIX} ${Date.now().toString(36)}`;

  await signInWithPasswordViaUi(page, NATHAN_EMAIL, NATHAN_PASSWORD, 2000);
  const workspaceName = await switchWorkspaceMatching(page, /nathan.*workspace/i);
  const workspaceId = new URL(page.url()).pathname.split('/')[2];

  sharedState.set(page, { ...sharedState.get(page), workspaceName });
  await Promise.all([
    // Record the server-created container, not a possibly stale selected page.
    page.waitForResponse((response) =>
      new URL(response.url()).pathname === `/api/workspace/${workspaceId}/v2/page-view/database/default` &&
      response.request().method() === 'POST' &&
      response.request().postDataJSON()?.database?.layout === DatabaseViewLayout.Grid
    ).then(async (response) => {
      const bodyText = await response.text();

      assertSuccessfulAppFlowyResponse({
        bodyText, ok: response.ok(), status: response.status(), operation: 'Create form fixture',
      });
      const { data } = JSON.parse(bodyText) as { data: AtomicCreationReceipt<'database'> };

      sharedState.set(page, {
        ...sharedState.get(page),
        temporaryDatabase: { workspaceId, pageId: data.result.view_id },
      });
    }),
    createNamedGridDatabase(page, databaseName, []),
  ]);
  await addFormViewToTabBar(page);
});

// ── Question authoring ──────────────────────────────────────────────

When('I add a {string} question', async ({ page }, typeName: string) => {
  if (!(typeName in FormFieldType)) {
    throw new Error(`Unknown form question type ${typeName}; valid: ${Object.keys(FormFieldType).join(', ')}`);
  }

  await addFormQuestion(page, typeName as FormFieldTypeName);
});

Then('the form has {int} question card(s)', async ({ page }, count: number) => {
  await expect(FormSelectors.questionCards(page)).toHaveCount(count, {
    timeout: 10000,
  });
});

// ── Preview ─────────────────────────────────────────────────────────

When('I open the form preview', async ({ page }) => {
  await openFormPreview(page);
});

When('I close the form preview', async ({ page }) => {
  await closeFormPreview(page);
});

Then('the form preview dialog is visible', async ({ page }) => {
  await expect(FormSelectors.previewDialog(page)).toBeVisible();
});

Then('the form preview dialog is hidden', async ({ page }) => {
  await expect(FormSelectors.previewDialog(page)).toBeHidden();
});

// Network spy for the preview-submit regression. Stores requests on the
// Page so the assertion step can read them back after the click. Each
// scenario gets a fresh array (the step initializes it). Without this,
// the preview dialog's Submit button would send a real POST to the
// public-form submit endpoint with the sentinel token "preview",
// which 404s (user-reported in Image #67).
type PreviewSubmitSpy = { calls: string[]; off: () => void };

const previewSubmitSpies = new WeakMap<object, PreviewSubmitSpy>();

When('I record network calls to the public-form submit endpoint', async ({ page }) => {
  const calls: string[] = [];
  const listener = (request: import('@playwright/test').Request): void => {
    // The public submit endpoint is `/api/.../public-form/{token}/submit`.
    // Anchor on the path tail so dev/prod hosts don't matter.
    if (request.method() === 'POST' && /\/public-form\/[^/]+\/submit(\?|$)/.test(request.url())) {
      calls.push(request.url());
    }
  };

  page.on('request', listener);
  previewSubmitSpies.set(page, {
    calls,
    off: () => page.off('request', listener),
  });
});

When('I submit the form preview', async ({ page }) => {
  const dialog = FormSelectors.previewDialog(page);

  await expect(dialog).toBeVisible({ timeout: 10000 });
  // The preview reuses `FormBody`, which renders the same
  // `public-form-submit` testid as the public route. Scope the click
  // to the dialog so we never hit a stray submit button outside it.
  await dialog.getByTestId('public-form-submit').click();
});

When('I enter {string} in the form preview', async ({ page }, answer: string) => {
  const input = FormSelectors.previewDialog(page).getByRole('textbox');

  await input.click();
  await input.pressSequentially(answer);
});

Then('the form preview success feedback is visible', async ({ page }) => {
  const dialog = FormSelectors.previewDialog(page);

  await expect(dialog).toBeVisible({ timeout: 10000 });
  await expect(page.locator('[data-sonner-toast][data-type="success"]')).toContainText('Submission valid — looks good!');
  await expect(dialog.getByTestId('public-form-confirmation')).toHaveCount(0);
});

Then('the form preview answer remains {string}', async ({ page }, answer: string) => {
  await expect(FormSelectors.previewDialog(page).getByRole('textbox')).toHaveValue(answer);
});

Then('no public-form submit request was sent', async ({ page }) => {
  const spy = previewSubmitSpies.get(page);

  if (!spy) {
    throw new Error(
      'No request spy registered — call "I record network calls to the public-form submit endpoint" first.'
    );
  }
  // Give any in-flight request a beat to land before we assert
  // emptiness — the click already completed but the request handler
  // is async on Playwright's side.
  await page.waitForTimeout(500);
  const sent = spy.calls.slice();

  spy.off();
  previewSubmitSpies.delete(page);
  expect(sent, 'preview-mode submit must not hit /public-form/.../submit').toEqual([]);
});

// ── Question 3-dot menu / per-card state ────────────────────────────

When('I toggle {string} on question {int}', async ({ page }, label: string, oneBasedIndex: number) => {
  await toggleQuestionMenuItem(page, oneBasedIndex - 1, label);
});

Then('question {int} is marked required', async ({ page }, oneBasedIndex: number) => {
  await expect(FormSelectors.questionCardAt(page, oneBasedIndex - 1)).toHaveAttribute('data-required', 'true');
});

Then('question {int} shows the description input', async ({ page }, oneBasedIndex: number) => {
  await expect(FormSelectors.questionCardAt(page, oneBasedIndex - 1)).toHaveAttribute(
    'data-description-visible',
    'true'
  );
});

Then('question {int} uses the long answer body', async ({ page }, oneBasedIndex: number) => {
  await expect(FormSelectors.questionCardAt(page, oneBasedIndex - 1)).toHaveAttribute('data-long-answer', 'true');
});

// ── Tab-bar auto-create modal (raw variant — no auto-dismiss) ───────

Given('a Grid is open as a starter database', async ({ page, request }) => {
  await signInAndCreateDatabaseView(page, request, generateRandomEmail(), 'Grid', {
    verify: async (p) => {
      await expect(p.locator('[class*="appflowy-database"]')).toBeVisible({
        timeout: 15000,
      });
      await expect(DatabaseViewSelectors.viewTab(p).first()).toBeVisible({
        timeout: 10000,
      });
    },
  });
});

When('I add a Form view via the tab bar without dismissing modals', async ({ page }) => {
  const originalTabs = await DatabaseViewSelectors.viewTab(page).evaluateAll((tabs) =>
    tabs.map((tab) => tab.getAttribute('data-testid'))
  );
  const created = page.waitForResponse((response) =>
    response.request().method() === 'POST' &&
    new URL(response.url()).pathname.endsWith('/v2/page-view/database-view/default') &&
    response.request().postDataJSON()?.view.layout === DatabaseViewLayout.Form
  );

  await addFormViewToTabBarRaw(page);
  const response = await created;
  const body = await response.json();
  const { view } = response.request().postDataJSON();

  expect(response.ok()).toBe(true);
  expect(body.code).toBe(0);
  expect(view.responses_view_id).toEqual(expect.any(String));
  expect(body.data.result.view_ids).toEqual([view.view_id, view.responses_view_id]);
  sharedState.get(page)!.formTabOrder = [
    ...originalTabs as string[],
    `view-tab-${view.view_id}`,
    `view-tab-${view.responses_view_id}`,
  ];
});

Then('the auto-create form questions dialog is visible', async ({ page }) => {
  await expect(FormSelectors.autoCreateDialog(page)).toBeVisible({
    timeout: 5000,
  });
});

Then('the auto-create form questions dialog is hidden', async ({ page }) => {
  await expect(FormSelectors.autoCreateDialog(page)).toBeHidden({
    timeout: 5000,
  });
});

When('I click start from scratch in the auto-create form questions dialog', async ({ page }) => {
  await FormSelectors.autoCreateStartFromScratch(page).click();
});

// ── Database view tab bar (order regression) ─────────────────────────

Then('the database view tab bar has {int} tabs', async ({ page }, expected: number) => {
  // Active assertion (not just count snapshot) so the matcher waits
  // until the new tab actually mounts — the YJS folder update can
  // arrive a frame after the auto-create dialog closes.
  await expect(DatabaseViewSelectors.viewTab(page)).toHaveCount(expected, {
    timeout: 10000,
  });
});

Then('the Form and Responses tabs follow the original Grid after reload', async ({ page }) => {
  const expectedOrder = sharedState.get(page)?.formTabOrder;

  expect(expectedOrder).toHaveLength(3);
  const assertOrder = async () => {
    await expect.poll(() => DatabaseViewSelectors.viewTab(page).evaluateAll((tabs) =>
      tabs.map((tab) => tab.getAttribute('data-testid'))
    )).toEqual(expectedOrder);
    await expect(DatabaseViewSelectors.viewTab(page).nth(2)).toContainText('Responses');
  };

  await assertOrder();
  await page.reload();
  await assertOrder();
});

Then('database view tab {int} is a {string} layout', async ({ page }, position: number, layout: string) => {
  // 1-based index from the feature file → 0-based locator nth().
  // `viewTab(page)` (no viewId) returns all `[data-testid^="view-tab-"]`
  // anchors, preserving DOM order = visual left-to-right order.
  const tab = DatabaseViewSelectors.viewTab(page).nth(position - 1);

  await expect(tab).toBeVisible({ timeout: 10000 });
  // The tab label is the layout's default name ("Grid" / "Board" /
  // "Form" / "Calendar" / "Chart"). Build a case-insensitive regex
  // anchored on the label so trailing whitespace / icons don't
  // confuse the match.
  await expect(tab).toContainText(new RegExp(layout, 'i'));
});

// ── Share popover ───────────────────────────────────────────────────

When('I open the share popover', async ({ page }) => {
  // CI observed ~14s per permission check in the seeded workspace. Five
  // GET/mint attempts plus backoff can outlast the ordinary 60s wait.
  await openSharePopover(page, sharedState.get(page)?.temporaryDatabase ? 150_000 : 60_000);
});

Then('the share popover shows the share controls', async ({ page }) => {
  // The share rows render the "Who can fill out" submenu trigger when
  // `info` is non-null. Anchor on that since it's stable across tiers.
  await expect(page.getByRole('button', { name: /Who can fill out/i })).toBeVisible({ timeout: 15000 });
});

Then('the share URL is non-empty', async ({ page }) => {
  const url = await readShareUrl(page);

  expect(url.length).toBeGreaterThan(0);
});

Then('the share popover surface is not blank', async ({ page }) => {
  // The popover's textContent must contain something human-readable.
  // Regression target: the loading skeleton (image #44) used
  // `bg-fill-content` for the pulsing bars — that token matched the
  // popover's `bg-surface-layer-03` background in dark mode, so the
  // bars rendered invisibly. The testid was present, but the user saw
  // an empty rectangle. This test catches that class of regression by
  // requiring readable text after the share controls have loaded.
  const text = await page.locator('[data-slot="popover-content"]').first().innerText();

  expect(text.replace(/\s+/g, '').length).toBeGreaterThan(0);
});

When('I switch the share tier to {string}', async ({ page }, tier: string) => {
  if (tier !== 'workspace' && tier !== 'public' && tier !== 'closed') {
    throw new Error(`Unknown tier ${tier}`);
  }

  await selectShareTier(page, tier as 'workspace' | 'public' | 'closed');
});

When('I disable anonymous responses', async ({ page }) => {
  const toggle = page.getByTestId('form-share-anonymous-toggle');

  await expect(toggle).toBeVisible({ timeout: 10000 });
  if ((await toggle.getAttribute('aria-checked')) !== 'false') {
    await toggleAnonymousSwitch(page);
  }

  await expect(FormSelectors.accessBanner(page)).toHaveAttribute('data-tier', 'workspace', { timeout: 10000 });
  await expect(FormSelectors.accessBanner(page)).toHaveAttribute('data-anonymous', 'false', { timeout: 10000 });
});

Then('the access banner reflects the {string} tier', async ({ page }, tier: string) => {
  // `toHaveAttribute` polls the DOM directly, so it works whether
  // or not the popover is open in front of the banner. Don't dismiss
  // the popover here — downstream steps may need it open to click
  // the next toggle.
  await expect(FormSelectors.accessBanner(page)).toHaveAttribute('data-tier', tier, { timeout: 10000 });
});

// ── Share-link submission ──────────────────────────────────────────
//
// Respondent pages can use either the author's session, an isolated
// signed-in member session, or a truly anonymous BrowserContext. State
// is keyed by Playwright's fixture page and cleared by the After hook.

When('I copy the share URL from the popover', async ({ page }) => {
  const url = await readShareUrl(page);

  sharedState.set(page, { ...sharedState.get(page), capturedUrl: url });
});

When('I open the share URL in a fresh anonymous tab', async ({ page }) => {
  const state = sharedState.get(page);

  if (!state?.capturedUrl) {
    throw new Error('share URL was not captured before opening the tab');
  }

  await state.respondentContext?.close().catch(() => undefined);
  const respondent = await openSharePageInNewTab(page, state.capturedUrl);

  sharedState.set(page, {
    ...state,
    respondentContext: respondent.context(),
    respondentPage: respondent,
  });
});

When('I open the share URL in the same context', async ({ page }) => {
  // Same BrowserContext = same cookies = same GoTrue session, so
  // the cloud sees the request as the authoring user. Required for
  // Workspace-tier respondent identification — a fresh-context
  // submission would 401 against the auth_required gate.
  const state = sharedState.get(page);

  if (!state?.capturedUrl) {
    throw new Error('share URL was not captured before opening the tab');
  }

  const respondent = await openSharePageInSameContext(page, state.capturedUrl);

  sharedState.set(page, { ...state, respondentPage: respondent });
});

When('Eva signs in and opens the captured share URL', async ({ page, browser, request }) => {
  const state = sharedState.get(page);

  if (!state?.capturedUrl || !state.workspaceName) {
    throw new Error('Nathan workspace and share URL must be captured before Eva opens the form');
  }

  await state.respondentContext?.close().catch(() => undefined);
  // The server may serve public forms from a different origin than the editor.
  // Sign in on the share origin so that its respondent page retains Eva's session.
  const evaContext = await browser.newContext({ baseURL: new URL(state.capturedUrl).origin });
  const evaPage = await evaContext.newPage();

  setupPageErrorHandling(evaPage);
  sharedState.set(page, {
    ...state,
    respondentContext: evaContext,
    respondentPage: evaPage,
  });

  await signInWithPasswordViaUi(evaPage, EVA_EMAIL, EVA_PASSWORD, 2000);
  const accessToken = await readAuthToken(evaPage);
  const evaUserId = userIdFromJwt(accessToken);
  const workspaceResponse = await request.get(`${TestConfig.apiUrl}/api/user/workspace`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    failOnStatusCode: false,
  });
  const responseText = await workspaceResponse.text();

  if (!workspaceResponse.ok()) {
    throw new Error(`Eva workspace lookup failed: HTTP ${workspaceResponse.status()} ${responseText}`);
  }

  const workspaceBody = JSON.parse(responseText) as UserWorkspaceResponse;
  const evaWorkspaces = [
    ...(workspaceBody.data?.workspaces ?? []),
    ...(workspaceBody.data?.visiting_workspace ? [workspaceBody.data.visiting_workspace] : []),
  ];
  const nathanWorkspace = evaWorkspaces.find(({ workspace_name }) => workspace_name === state.workspaceName);

  expect(workspaceBody.code).toBe(0);
  expect(nathanWorkspace?.role?.toLowerCase()).toBe('member');
  sharedState.set(page, { ...sharedState.get(page), evaUserId });
  await evaPage.goto(state.capturedUrl, { waitUntil: 'domcontentloaded' });
});

function getRespondent(page: Page): Page {
  const r = sharedState.get(page)?.respondentPage;

  if (!r) {
    throw new Error('respondent tab not opened — call `I open the share URL in a fresh anonymous tab` first');
  }
  return r;
}

Then('the public form body is visible', async ({ page }) => {
  await expect(PublicFormSelectors.body(getRespondent(page))).toBeVisible({
    timeout: 30000,
  });
});

Then('the public form has no question cards', async ({ page }) => {
  const respondent = getRespondent(page);
  // Body still has to be present — the schema rendered, it just has
  // an empty `questions` array. Hard-asserts on `[data-question-kind]`
  // count being zero are stronger than asserting individual kinds
  // because they catch any future question kind that lands without an
  // explicit per-kind selector.
  await expect(PublicFormSelectors.body(respondent)).toBeVisible({
    timeout: 30000,
  });
  await expect(respondent.locator('[data-question-kind]')).toHaveCount(0);
});

When('I fill the first text input with {string}', async ({ page }, value: string) => {
  const respondent = getRespondent(page);
  // First text question = first input under any text-kind FormQuestion.
  // Anchor by the kind attribute on the question container so we don't
  // accidentally hit a Number / URL input.
  const textQuestion = PublicFormSelectors.questionByKind(respondent, 'text').first();

  await expect(textQuestion).toBeVisible({ timeout: 10000 });
  await textQuestion.locator('input, textarea').first().fill(value);
});

When('I submit the public form', async ({ page }) => {
  const respondent = getRespondent(page);

  await PublicFormSelectors.submitButton(respondent).click();
});

Then('the public form confirmation page is visible', async ({ page }) => {
  await expect(PublicFormSelectors.confirmation(getRespondent(page))).toBeVisible({ timeout: 15000 });
});

When('I click submit another response', async ({ page }) => {
  // The confirmation screen renders "Submit another response" when
  // `schema.allow_another_response` is true (default for our forms).
  // Anchor by visible text — there's only one such button on the
  // confirmation surface.
  const respondent = getRespondent(page);

  await respondent.getByRole('button', { name: /Submit another response/i }).click();
});

When(
  'I submit the public form {int} times with name prefix {string}',
  async ({ page }, count: number, prefix: string) => {
    // Loop: fill → submit → wait for confirmation → click submit-another
    // → fill again. On iteration N, the form body must be visible
    // (resetSubmitState ran). On the last iteration we stop at the
    // confirmation screen (no extra submit-another click) so subsequent
    // assertions can read the final state.
    const respondent = getRespondent(page);

    for (let i = 1; i <= count; i += 1) {
      const value = `${prefix}${i}`;
      const textQuestion = PublicFormSelectors.questionByKind(respondent, 'text').first();

      await expect(textQuestion).toBeVisible({ timeout: 10000 });
      await textQuestion.locator('input, textarea').first().fill(value);
      const submitButton = PublicFormSelectors.submitButton(respondent);

      // Five rapid responses can exhaust the server's burst allowance. Retry
      // only transient admission limits, keeping this response's answers and
      // idempotency key while the UI enforces the server's retry cooldown.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await expect(submitButton).toBeEnabled({ timeout: 15000 });
        const [response] = await Promise.all([
          respondent.waitForResponse(
            (response) =>
              response.request().method() === 'POST' &&
              /\/api\/workspace\/public-form\/[^/]+\/submit$/.test(new URL(response.url()).pathname)
          ),
          submitButton.click(),
        ]);

        if (response.status() !== 429) {
          expect(response.status()).toBe(200);
          break;
        }

        expect(await response.json()).toMatchObject({ error: 'rate_limited' });
        expect(attempt, 'Form submission remained rate-limited after three attempts').toBeLessThan(2);
      }

      await expect(PublicFormSelectors.confirmation(respondent)).toBeVisible({
        timeout: 15000,
      });

      if (i < count) {
        await respondent.getByRole('button', { name: /Submit another response/i }).click();
        // After clicking, the form body re-mounts. Wait for the next
        // iteration's `toBeVisible` poll to settle on the input.
        await expect(PublicFormSelectors.body(respondent)).toBeVisible({
          timeout: 10000,
        });
      }
    }
  }
);

When('I switch back to the authoring tab', async ({ page }) => {
  // The authoring tab is `page` itself — Playwright doesn't auto-focus
  // a new tab the way a browser would, but the WebSocket on `page` is
  // still subscribed. Bring `page` to the front so any focus-gated
  // YJS handlers fire.
  await page.bringToFront();
});

Then('the source grid has at least {int} rows', async ({ page }, expected: number) => {
  // Flip to the Grid tab (index 0). Then poll for the new row.
  await DatabaseViewSelectors.viewTab(page).first().click();
  const count = await waitForGridRowCount(page, expected);

  expect(count).toBeGreaterThanOrEqual(expected);
});

Then('the respondent for the row with name {string} is identified', async ({ page }, nameSubstring: string) => {
  // Flip to the Grid tab so the submission row is in the rendered
  // DOM (it lands on the underlying database, not the Form view's
  // projection).
  await DatabaseViewSelectors.viewTab(page).first().click();
  const respondentText = await readRespondentForRowByName(page, nameSubstring);

  // "Identified" = NOT the anonymous sentinel. We deliberately don't
  // pin the exact display name because the GoTrue profile that
  // signed in is whatever `generateRandomEmail()` produced for this
  // run.
  expect(respondentText).not.toMatch(/^[·\s]*Anonymous[·\s]*$/);
  expect(respondentText.replace(/\s+/g, '').length).toBeGreaterThan(0);
});

Then('the respondent for the row with name {string} is anonymous', async ({ page }, nameSubstring: string) => {
  await DatabaseViewSelectors.viewTab(page).first().click();
  const respondentText = await readRespondentForRowByName(page, nameSubstring);

  // The Person cell renders `·Anonymous` for the nil-UUID sentinel
  // (bullet separator + "Anonymous" label). Strip the bullet/space
  // ornamentation to assert on the bare token.
  expect(respondentText.replace(/[·\s]/g, '')).toBe('Anonymous');
});

Then('the respondent for the row with name {string} is Eva', async ({ page }, nameSubstring: string) => {
  await DatabaseViewSelectors.viewTab(page).first().click();
  const evaUserId = sharedState.get(page)?.evaUserId;

  if (!evaUserId) throw new Error('Eva user ID was not captured from her authenticated session');

  await expect
    .poll(() => readRespondentIdsForRowByName(page, nameSubstring), {
      timeout: 45000,
      message: `Waiting for the Respondent cell to contain Eva's UUID ${evaUserId}`,
    })
    .toEqual([evaUserId]);
});

// ── Access-level respondent landing states ─────────────────────────

Then('the public form shows the login required prompt', async ({ page }) => {
  await expect(PublicFormSelectors.authRequiredPage(getRespondent(page))).toBeVisible({ timeout: 15000 });
});

Then('the public form offers login and sign up', async ({ page }) => {
  const respondent = getRespondent(page);
  const authRequiredPage = PublicFormSelectors.authRequiredPage(respondent);

  await expect(authRequiredPage.getByRole('button', { name: 'Log in', exact: true })).toBeVisible();
  await expect(authRequiredPage.getByRole('button', { name: 'Sign up', exact: true })).toBeVisible();
});

When('I choose to log in from the public form', async ({ page }) => {
  const respondent = getRespondent(page);
  const loginButton = PublicFormSelectors.authRequiredPage(respondent).getByRole('button', {
    name: 'Log in',
    exact: true,
  });

  await Promise.all([
    respondent.waitForURL((url) => url.pathname === '/login' && url.searchParams.get('force') === 'true'),
    loginButton.click(),
  ]);
});

Then('the public form respondent sees the login form', async ({ page }) => {
  const respondent = getRespondent(page);

  await expect(AuthSelectors.emailInput(respondent)).toBeVisible({ timeout: 15000 });
  await expect(AuthSelectors.passwordSignInButton(respondent)).toBeVisible();
});

Then('authentication will return to the public form', async ({ page }) => {
  const state = sharedState.get(page);
  const respondent = getRespondent(page);

  if (!state?.capturedUrl) {
    throw new Error('share URL was not captured before checking the authentication continuation');
  }

  const loginUrl = new URL(respondent.url());
  const expectedFormUrl = new URL(state.capturedUrl);
  const { storedRedirectTo, continuation } = await respondent.evaluate(() => ({
    storedRedirectTo: localStorage.getItem('redirectTo'),
    continuation: JSON.parse(sessionStorage.getItem('publicFormAuthContinuation') ?? 'null') as {
      flowId: string;
      redirectTo: string;
      expiresAt: number;
    } | null,
  }));

  expect(loginUrl.pathname).toBe('/login');
  expect(loginUrl.searchParams.get('force')).toBe('true');
  expect(loginUrl.searchParams.has('redirectTo')).toBe(false);
  // Form bearer links use an expiring, tab-scoped continuation. The login
  // URL carries only its opaque flow ID, and persistent storage stays empty.
  expect(storedRedirectTo).toBeNull();
  expect(continuation?.flowId).toMatch(/^[a-f0-9]{32}$/);
  expect(loginUrl.searchParams.get('formAuth')).toBe(continuation?.flowId);
  expect(continuation?.redirectTo).toBe(`${expectedFormUrl.pathname}${expectedFormUrl.search}${expectedFormUrl.hash}`);
  expect(continuation?.expiresAt).toBeGreaterThan(Date.now());
});

Then('the public form shows the closed page', async ({ page }) => {
  await expect(PublicFormSelectors.closedPage(getRespondent(page))).toBeVisible({ timeout: 15000 });
});

Then('the public form is closed when somebody opens its link again', async ({ page }) => {
  const respondent = getRespondent(page);

  // The app closes the link in the background.
  await expect(async () => {
    await respondent.reload({ waitUntil: 'domcontentloaded' });
    await expect(PublicFormSelectors.closedPage(respondent)).toBeVisible({ timeout: 5000 });
  }).toPass({ timeout: 30000 });
});

// ── Popover anonymous + submission-access ──────────────────────────

When('I toggle the Anonymous switch', async ({ page }) => {
  await toggleAnonymousSwitch(page);
});

// `toHaveAttribute` polls the DOM regardless of visibility, so the
// popover can stay open while we assert on the banner state — no
// Escape dance needed. (Earlier iteration closed the popover here,
// which broke any subsequent step that needed to click another
// popover row.)
Then('the access banner reports anonymous responses as {string}', async ({ page }, value: string) => {
  await expect(FormSelectors.accessBanner(page)).toHaveAttribute('data-anonymous', value, { timeout: 10000 });
});

Then('the access banner reports submission access as {string}', async ({ page }, value: string) => {
  await expect(FormSelectors.accessBanner(page)).toHaveAttribute('data-submission-access', value, { timeout: 10000 });
});

// ── Files question / Media upload (Phase-2) ────────────────────────

Then('the public form shows the Files question', async ({ page }) => {
  await expect(PublicFormSelectors.questionByKind(getRespondent(page), 'files')).toBeVisible({ timeout: 15000 });
  await expect(PublicFormSelectors.mediaUploadButton(getRespondent(page))).toBeVisible();
});

When('I attach the file {string} with content {string}', async ({ page }, name: string, content: string) => {
  // Drive `setInputFiles` on the hidden file input directly — this
  // bypasses the OS file chooser, which Playwright can't dismiss in
  // headless mode on some runners.
  const respondent = getRespondent(page);
  await PublicFormSelectors.mediaFileInput(respondent).setInputFiles({
    name,
    mimeType: inferMime(name),
    buffer: Buffer.from(content, 'utf-8'),
  });
});

When('I attempt to attach a {string} byte file named {string}', async ({ page }, sizeStr: string, name: string) => {
  const size = Number.parseInt(sizeStr, 10);
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error(`Invalid file size: ${sizeStr}`);
  }
  // A buffer of zeros is fine for the size-cap path — the client
  // rejects before it hits the wire, so the actual content never
  // leaves the page.
  const respondent = getRespondent(page);
  await PublicFormSelectors.mediaFileInput(respondent).setInputFiles({
    name,
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(size),
  });
});

Then('the public form attachments list shows {string} as {string}', async ({ page }, name: string, status: string) => {
  const respondent = getRespondent(page);
  const row = PublicFormSelectors.mediaAttachmentByName(respondent, name);
  await expect(row).toBeVisible({ timeout: 30000 });
  // `uploaded` is the post-success terminal state; `uploading` is the
  // in-flight one. Polling `toHaveAttribute` waits out the PUT so we
  // don't race the presigned upload to MinIO.
  await expect(row).toHaveAttribute('data-status', status, {
    timeout: 30000,
  });
});

When('I remove the attachment {string}', async ({ page }, name: string) => {
  const respondent = getRespondent(page);
  const row = PublicFormSelectors.mediaAttachmentByName(respondent, name);
  await row.getByRole('button', { name: /Remove attachment/i }).click();
});

Then('the public form attachments list is empty', async ({ page }) => {
  await expect(PublicFormSelectors.mediaAttachmentList(getRespondent(page))).toBeHidden({ timeout: 5000 });
});

async function readAuthToken(page: Page): Promise<string> {
  const accessToken = await page.evaluate(() => {
    const directToken = localStorage.getItem('af_auth_token');

    if (directToken) return directToken;
    const rawToken = localStorage.getItem('token');

    if (!rawToken) return '';
    try {
      return (JSON.parse(rawToken) as { access_token?: string }).access_token || '';
    } catch {
      return '';
    }
  });

  if (!accessToken) throw new Error('Form test session has no access token');
  return accessToken;
}

function userIdFromJwt(accessToken: string): string {
  const payloadSegment = accessToken.split('.')[1];

  if (!payloadSegment) throw new Error('Eva access token is not a JWT');

  const payload = JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf8')) as { sub?: unknown };

  if (typeof payload.sub !== 'string' || !payload.sub) {
    throw new Error('Eva access token has no subject');
  }

  return payload.sub;
}

/**
 * Read the persisted Person-cell UUIDs instead of its display text. The
 * visible chip depends on a separate workspace-member directory cache,
 * while the row's YJS cell is the authoritative Form submission result.
 */
async function readRespondentIdsForRowByName(page: Page, nameSubstring: string): Promise<string[]> {
  // Keep each poll observation synchronous. Row orders can precede their
  // canonical row data; nested locator waits or an extra ensureRow request
  // can consume the entire outer poll budget before it can observe again.
  return page.evaluate(
    (nameSubstring) => {
      const row = Array.from(document.querySelectorAll('[data-testid^="grid-row-"]')).find((element) =>
        element.textContent?.includes(nameSubstring)
      );
      const rowId = row?.getAttribute('data-testid')?.replace(/^grid-row-/, '');

      if (!rowId) return [];
      const personCellTestId = row?.querySelector('[data-testid^="person-cell-"]')?.getAttribute('data-testid');
      const fieldId = personCellTestId?.slice(`person-cell-${rowId}-`.length);

      if (!fieldId) return [];
      const ctx = (window as any).__TEST_DATABASE_CONTEXT__;
      const rowDoc = ctx?.rowMap?.[rowId];
      const rowData = rowDoc?.getMap('data')?.get('data');
      const data = rowData?.get('cells')?.get(fieldId)?.get('data');

      if (typeof data?.toArray === 'function') return data.toArray().map(String);
      if (Array.isArray(data)) return data.map(String);
      if (typeof data !== 'string') return [];

      try {
        const parsed = JSON.parse(data) as unknown;

        return Array.isArray(parsed) ? parsed.map(String) : [];
      } catch {
        return [];
      }
    },
    nameSubstring
  );
}

async function switchWorkspaceMatching(page: Page, workspaceName: RegExp): Promise<string> {
  const currentWorkspaceName = page.getByTestId('current-workspace-name');
  const currentName = (await currentWorkspaceName.textContent())?.trim();

  if (currentName && workspaceName.test(currentName)) return currentName;

  await WorkspaceSelectors.dropdownTrigger(page).click();
  await expect(WorkspaceSelectors.dropdownContent(page)).toBeVisible({ timeout: 15000 });
  await WorkspaceSelectors.item(page).filter({ hasText: workspaceName }).first().click();
  await expect(currentWorkspaceName).toHaveText(workspaceName, { timeout: 30000 });
  const selectedName = (await currentWorkspaceName.textContent())?.trim();

  if (!selectedName) throw new Error(`Selected workspace has no name matching ${workspaceName}`);
  return selectedName;
}

function inferMime(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'txt':
      return 'text/plain';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'pdf':
      return 'application/pdf';
    default:
      return 'application/octet-stream';
  }
}
