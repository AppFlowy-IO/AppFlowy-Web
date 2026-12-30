import { APIRequestContext, expect, Locator, Page } from '@playwright/test';
import { createBdd, defineParameterType } from 'playwright-bdd';

import { signInWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { createDocumentPageAndNavigate } from '../../support/page-utils';
import { EditorSelectors, PageSelectors, ShareSelectors, SidebarSelectors } from '../../support/selectors';
import {
  SPM0622_ACCOUNTS as SPM_ACCOUNTS,
  SPM0622_PASSWORD as PASSWORD,
  type Spm0622AccountAlias as SpmAccountAlias,
} from '../../support/spm0622-fixture';
import { setupPageErrorHandling, TestConfig } from '../../support/test-config';

const { When, Then, Before, After } = createBdd();

const TEMPORARY_PAGE_PREFIX = 'bdd share group page';
const TEMPORARY_PRIVATE_SPACE_PREFIX = 'bdd share group private space';
const TEMPORARY_PRIVATE_PAGE_PREFIX = 'bdd share group private page';
const TEMPORARY_GROUP_PREFIX = 'bdd share group';
const SPM_GROUP_NAME = 'spm0622 Full Access Space Group';
const SPM_PRIVATE_PAGE_ID = 'd79a7c58-79fb-4c98-a550-83bc4a8685c5';
const SPM_PRIVATE_PAGE_TITLE = 'spm0622 Private Matrix Page';
const SPACE_PERMISSION_PRIVATE = 1;
const VIEW_LAYOUT_DOCUMENT = 0;
const UID_FIELD_REGEX = /"uid"\s*:\s*(\d{16,})/g;
const ACCESS_LEVEL_READ_ONLY = 10;
const NOT_ENOUGH_PERMISSIONS = 1012;
const NOT_ENOUGH_PERMISSION_TO_READ = 1103;
const INVALID_REQUEST = 1008;
const RECORDING = process.env.PLAYWRIGHT_VIDEO === 'on';

/** What a scenario shares and removes: the temporary page, or the private space above it. */
type SharedTarget = 'page' | 'private space';

defineParameterType({
  name: 'sharedTarget',
  regexp: /page|private space/,
  transformer: (value: string) => value as SharedTarget,
});

type ApiResponse<T> = {
  code?: number;
  message?: string;
  data?: T;
};

type UserWorkspaceInfoPayload = {
  visiting_workspace?: {
    workspace_id?: string;
  };
};

type WorkspaceGroup = {
  group_id: string;
  name: string;
  member_count: number;
  associated_space_count?: number;
};

type WorkspaceGroupsPayload = {
  groups: WorkspaceGroup[];
};

type WorkspaceGroupViewPermissionsPayload = {
  groups?: Array<{ group_id: string }>;
};

type WorkspaceMember = {
  uid?: string | number;
  email: string;
};

type ScenarioState = {
  documents: Map<string, { viewId: string; title: string }>;
  viewId?: string;
  privateSpaceId?: string;
  pageTitle?: string;
  workspaceId?: string;
  ownerToken?: string;
  group?: WorkspaceGroup;
  pendingInviteEmail?: string;
  fixtureBacked?: boolean;
};

const stateByPage = new WeakMap<Page, ScenarioState>();

Before(async ({ page }) => {
  setupPageErrorHandling(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  stateByPage.set(page, { documents: new Map() });
});

After(async ({ page, request }) => {
  const state = stateByPage.get(page);

  if (!state?.group && !state?.viewId && !state?.privateSpaceId) return;

  const token = state.ownerToken || (await getAuthToken(page));

  if (!token) {
    if (state.fixtureBacked) throw new Error('Seeded group-share cleanup has no owner token');
    return;
  }

  const workspaceId = state.workspaceId || (await getCurrentWorkspaceId(request, token).catch(() => undefined));

  if (!workspaceId) {
    if (state.fixtureBacked) throw new Error('Seeded group-share cleanup has no workspace id');
    return;
  }

  if (state.fixtureBacked) {
    if (!state.group || !state.viewId) {
      throw new Error('Seeded group-share cleanup is missing its fixed group or page');
    }

    if (await hasExactGroupPageGrant(request, token, workspaceId, state.viewId, state.group.group_id)) {
      await deleteApiStrict(
        request,
        token,
        `/api/workspace/${workspaceId}/views/${state.viewId}/group/${state.group.group_id}`
      );
    }

    return;
  }

  if (state.group) {
    if (state.viewId) {
      await deleteApi(
        request,
        token,
        `/api/workspace/${workspaceId}/views/${state.viewId}/group/${state.group.group_id}`
      );
    }

    await deleteApi(request, token, `/api/workspace/${workspaceId}/groups/${state.group.group_id}`);
  }

  for (const viewId of [state.viewId, state.privateSpaceId].filter((value): value is string => Boolean(value))) {
    await postApi<void>(request, token, `/api/workspace/${workspaceId}/page-view/${viewId}/move-to-trash`, {});
  }
});

When('I create a temporary share-menu document page', async ({ page }) => {
  const state = requireState(page);
  const viewId = await createDocumentPageAndNavigate(page);
  const pageName = `${TEMPORARY_PAGE_PREFIX} ${Date.now().toString(36)}`;
  const titleInput = page.getByTestId('page-title-input').first();

  state.viewId = viewId;

  await expect(titleInput).toBeVisible({ timeout: 15000 });
  await titleInput.click({ force: true });
  await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+A`);
  await page.keyboard.type(pageName, { delay: 10 });
  await page.keyboard.press('Enter');
  await expect(titleInput).toHaveText(pageName, { timeout: 15000 });
});

When('I create a temporary private-space share-menu page', async ({ page, request }) => {
  const state = requireState(page);
  const token = await requireAuthToken(page);
  const workspaceId = await getCurrentWorkspaceId(request, token);
  const suffix = Date.now().toString(36);
  const spaceName = `${TEMPORARY_PRIVATE_SPACE_PREFIX} ${suffix}`;
  const pageTitle = `${TEMPORARY_PRIVATE_PAGE_PREFIX} ${suffix}`;
  const space = await postApi<{ view_id: string }>(request, token, `/api/workspace/${workspaceId}/space`, {
    name: spaceName,
    space_icon: 'lock',
    space_icon_color: '#555555',
    space_permission: SPACE_PERMISSION_PRIVATE,
  });
  const pageResponse = await postApi<{ view_id: string }>(request, token, `/api/workspace/${workspaceId}/page-view`, {
    parent_view_id: space.view_id,
    layout: VIEW_LAYOUT_DOCUMENT,
    name: pageTitle,
  });

  state.ownerToken = token;
  state.workspaceId = workspaceId;
  state.privateSpaceId = space.view_id;
  state.viewId = pageResponse.view_id;
  state.pageTitle = pageTitle;
});

When('I create a temporary structured private-space share-menu page', async ({ page, request }) => {
  await createStructuredSharePage(page, request, 'private');
});

When('I create a temporary custom-space share-menu page', async ({ page, request }) => {
  await createStructuredSharePage(page, request, 'custom');
});

async function createStructuredSharePage(page: Page, request: APIRequestContext, visibility: 'private' | 'custom') {
  const state = requireState(page);
  const token = await requireAuthToken(page);
  const workspaceId = await getCurrentWorkspaceId(request, token);
  const suffix = Date.now().toString(36);
  const spaceName = `${TEMPORARY_PRIVATE_SPACE_PREFIX} ${suffix}`;
  const pageTitle = `${TEMPORARY_PRIVATE_PAGE_PREFIX} ${suffix}`;
  // Structured private spaces resolve every workspace member's canonical access, which is the
  // path that used to surface group-only members as individual share rows.
  const space = await postApi<{ view_id: string }>(request, token, `/api/workspace/${workspaceId}/spaces`, {
    name: spaceName,
    space_icon: 'lock',
    space_icon_color: '#555555',
    permission: {
      visibility,
      owner_access_level: 50,
      member_default_access_level: visibility === 'custom' ? ACCESS_LEVEL_READ_ONLY : 30,
      everyone_else_access_level: null,
      invite_policy: 'owners_only',
      sidebar_edit_policy: 'owners_only',
      invite_link_enabled: false,
      security: { disable_guests: false, disable_public_links: false, disable_export: false },
    },
  });
  const pageResponse = await postApi<{ view_id: string }>(request, token, `/api/workspace/${workspaceId}/page-view`, {
    parent_view_id: space.view_id,
    layout: VIEW_LAYOUT_DOCUMENT,
    name: pageTitle,
  });

  state.ownerToken = token;
  state.workspaceId = workspaceId;
  state.privateSpaceId = space.view_id;
  state.viewId = pageResponse.view_id;
  state.pageTitle = pageTitle;
}

When('I grant the temporary group Can view on its custom space', async ({ page, request }) => {
  const { ownerToken, workspaceId, privateSpaceId } = requireState(page);
  const group = requireTemporaryGroup(page);

  if (!ownerToken || !workspaceId || !privateSpaceId) throw new Error('Expected a temporary custom space');
  await postApi(
    request,
    ownerToken,
    '/api/workspace/' + workspaceId + '/spaces/' + privateSpaceId + '/group/' + group.group_id,
    {
      role: 'member',
      access_level: ACCESS_LEVEL_READ_ONLY,
    }
  );
});

When(
  'I add seeded spm0622 {string} and {string} to the custom space',
  async ({ page, request }, first: string, second: string) => {
    const { ownerToken, workspaceId, privateSpaceId } = requireState(page);

    if (!ownerToken || !workspaceId || !privateSpaceId) throw new Error('Expected a temporary custom space');
    for (const member of [first, second]) {
      const uid = await findWorkspaceMemberUid(request, ownerToken, workspaceId, spmAccountEmail(member));

      if (!uid || !/^\d+$/.test(uid)) throw new Error('Expected a seeded space member');
      await postRawApi<void>(
        request,
        ownerToken,
        `/api/workspace/${workspaceId}/spaces/${privateSpaceId}/members`,
        `{"uid":${uid},"role":"member","access_level":${ACCESS_LEVEL_READ_ONLY}}`
      );
    }
  }
);

When(
  'I change the inherited access of seeded spm0622 {string} to {string} and confirm unlinking',
  async ({ page }, member: string, access: string) => {
    const trigger = ShareSelectors.personRow(page, spmAccountEmail(member)).getByRole('button', { name: 'Can view' });

    await expect(trigger).toHaveAttribute('title', /Inherited from/, { timeout: 45000 });
    await trigger.click();
    await page.getByRole('menuitem', { name: new RegExp('^' + access) }).click();
    await confirmUnlink(page);
  }
);

async function selectInheritedGroupAction(page: Page, action: 'Can comment' | 'No access') {
  const row = shareGroupRow(page, requireTemporaryGroup(page).name);
  const trigger = row.getByRole('button', { name: 'Can view' });

  await expect(page.getByTestId('page-sharing-policy')).toHaveCount(0);
  await expect(page.getByText('Customize permissions')).toHaveCount(0);
  await expect(trigger).toHaveAttribute('title', /Inherited from/, { timeout: 45000 });
  await trigger.click();
  await expect(page.getByRole('menuitem', { name: /^Can edit/ })).toBeVisible();
  await page.getByRole('menuitem', { name: new RegExp('^' + action) }).click();
  const dialog = page.getByRole('alertdialog');

  await expect(dialog).toContainText(requireTemporaryGroup(page).name);
  await expect(dialog).toContainText('linked subpages');
}

async function bounds(locator: Locator) {
  return locator.evaluate((element) => {
    const { top, bottom, width } = element.getBoundingClientRect();

    return { top, bottom, width };
  });
}

async function confirmUnlink(page: Page) {
  const dialog = page.getByRole('alertdialog');
  const confirm = dialog.getByRole('button', { name: 'Change and unlink' });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });

  await expect(confirm).toBeVisible();
  await expect(cancel).toBeVisible();
  const [primary, secondary] = await Promise.all([bounds(confirm), bounds(cancel)]);

  expect(primary.bottom).toBeLessThanOrEqual(secondary.top);
  expect(primary.width).toBeCloseTo(secondary.width, 0);
  await confirm.click();

  const policy = page.getByTestId('page-sharing-policy');

  await expect(policy).toContainText('unlinked from', { timeout: 45000 });
  await expect(policy.getByRole('button', { name: 'More options' })).toBeVisible();
  await expect(policy.getByText('Restore inherited permissions')).toHaveCount(0);
  const [input, notice, person] = await Promise.all([
    bounds(inviteInput(page)),
    bounds(policy),
    bounds(page.getByTestId('share-person-row').first()),
  ]);

  expect(input.bottom).toBeLessThanOrEqual(notice.top);
  expect(notice.bottom).toBeLessThanOrEqual(person.top);
}

When('I remove the inherited group from this page and subpages', async ({ page }) => {
  await selectInheritedGroupAction(page, 'No access');
  await confirmUnlink(page);
});

Then('the temporary group still belongs to the custom space', async ({ page, request }) => {
  const { ownerToken, workspaceId, privateSpaceId } = requireState(page);
  const group = requireTemporaryGroup(page);

  if (!ownerToken || !workspaceId || !privateSpaceId) throw new Error('Expected a temporary custom space');
  const grants = await getApi<WorkspaceGroupViewPermissionsPayload>(
    request,
    ownerToken,
    '/api/workspace/' + workspaceId + '/spaces/' + privateSpaceId + '/group'
  );

  expect(grants.groups?.map((item) => item.group_id)).toContain(group.group_id);
});

async function createShareMenuGroup(page: Page, request: APIRequestContext, memberAliases: string[]) {
  const state = requireState(page);
  const token = await requireAuthToken(page);
  const workspaceId = state.workspaceId || (await getCurrentWorkspaceId(request, token));

  state.ownerToken = token;
  state.workspaceId = workspaceId;
  state.group = await postApi<WorkspaceGroup>(request, token, `/api/workspace/${workspaceId}/groups`, {
    name: `${TEMPORARY_GROUP_PREFIX} ${Date.now().toString(36)}`,
  });

  for (const alias of memberAliases) {
    const email = spmAccountEmail(alias);
    const uid = await findWorkspaceMemberUid(request, token, workspaceId, email);

    if (!uid) throw new Error(`No workspace member UID found for ${email}`);

    await addWorkspaceGroupMember(request, token, workspaceId, state.group.group_id, uid);
  }
}

When('I create a temporary share-menu group', async ({ page, request }) => {
  await createShareMenuGroup(page, request, []);
});

When('I create a temporary share-menu group with seeded spm0622 {string}', async ({ page, request }, member: string) => {
  await createShareMenuGroup(page, request, [member]);
});

When(
  'I create a temporary share-menu group with seeded spm0622 {string} and {string}',
  async ({ page, request }, first: string, second: string) => {
    await createShareMenuGroup(page, request, [first, second]);
  }
);

When('I prepare the seeded restricted Custom page and workspace group for sharing', async ({ page, request }) => {
  const state = requireState(page);
  const token = await requireAuthToken(page);
  const workspaceId = await getCurrentWorkspaceId(request, token);
  const groups = await getApi<WorkspaceGroupsPayload>(request, token, `/api/workspace/${workspaceId}/groups`);
  const group = groups.groups.find((candidate) => candidate.name === SPM_GROUP_NAME);

  if (!group) {
    throw new Error(`Seeded workspace group not found: ${SPM_GROUP_NAME}`);
  }

  const permissions = await getApi<WorkspaceGroupViewPermissionsPayload>(
    request,
    token,
    `/api/workspace/${workspaceId}/views/${SPM_PRIVATE_PAGE_ID}/group`
  );

  if (permissions.groups?.some((permission) => permission.group_id === group.group_id)) {
    await deleteApiStrict(
      request,
      token,
      `/api/workspace/${workspaceId}/views/${SPM_PRIVATE_PAGE_ID}/group/${group.group_id}`
    );
  }

  state.ownerToken = token;
  state.workspaceId = workspaceId;
  state.viewId = SPM_PRIVATE_PAGE_ID;
  state.pageTitle = SPM_PRIVATE_PAGE_TITLE;
  state.group = group;
  state.fixtureBacked = true;

  await openTemporaryPage(page, workspaceId, SPM_PRIVATE_PAGE_ID, SPM_PRIVATE_PAGE_TITLE);
});

When('I open the temporary share-menu page as owner', async ({ page }) => {
  const pageDetails = requireTemporaryPage(page);

  await openTemporaryPage(page, pageDetails.workspaceId, pageDetails.viewId, pageDetails.pageTitle);
});

When(
  'I sign in as seeded spm0622 {string} and cannot open the temporary share-menu page',
  async ({ page, request }, accountAliasValue: string) => {
    const pageDetails = requireTemporaryPage(page);

    await signInSeededSpmAccount(page, accountAliasValue);
    await waitForTemporaryPageNoAccess(
      request,
      await requireAuthToken(page),
      pageDetails.workspaceId,
      pageDetails.viewId
    );
    await page.goto(`/app/${pageDetails.workspaceId}/${pageDetails.viewId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('No access to this page', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('heading', { name: pageDetails.pageTitle, exact: true })).toHaveCount(0);
    await expect(PageSelectors.titleInput(page)).toHaveCount(0);
  }
);

Then(
  'seeded spm0622 {string} cannot open the seeded group-share page',
  async ({ page, request }, accountAliasValue: string) => {
    const pageDetails = requireTemporaryPage(page);

    await signInSeededSpmAccount(page, accountAliasValue);
    await waitForTemporaryPageNoAccess(
      request,
      await requireAuthToken(page),
      pageDetails.workspaceId,
      pageDetails.viewId
    );
    await page.goto(`/app/${pageDetails.workspaceId}/${pageDetails.viewId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('No access to this page', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText(pageDetails.pageTitle, { exact: true })).toHaveCount(0);
    await expect(PageSelectors.titleInput(page)).toHaveCount(0);
  }
);

When(
  'I sign in as seeded spm0622 {string} and open the temporary share-menu page as owner',
  async ({ page }, accountAliasValue: string) => {
    const pageDetails = requireTemporaryPage(page);

    await signInSeededSpmAccount(page, accountAliasValue);
    await openTemporaryPage(page, pageDetails.workspaceId, pageDetails.viewId, pageDetails.pageTitle);
  }
);

When(
  'I sign in as seeded spm0622 {string} and open the seeded group-share page as owner',
  async ({ page }, accountAliasValue: string) => {
    const pageDetails = requireTemporaryPage(page);

    await signInSeededSpmAccount(page, accountAliasValue);
    await openTemporaryPage(page, pageDetails.workspaceId, pageDetails.viewId, pageDetails.pageTitle);
  }
);

When('I search the share invite input for the temporary share-menu group', async ({ page }) => {
  const group = requireTemporaryGroup(page);
  const input = inviteInput(page);

  await expect(input).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => input.evaluate((element) => (element as HTMLInputElement).readOnly)).toBe(false);
  await input.fill(group.name);
});

When('I search the share invite input for the seeded workspace group', async ({ page }) => {
  const group = requireTemporaryGroup(page);
  const input = inviteInput(page);

  await expect(input).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => input.evaluate((element) => (element as HTMLInputElement).readOnly)).toBe(false);
  await input.fill(group.name);
});

Then('the share invite suggestions show the temporary share-menu group', async ({ page }) => {
  const group = requireTemporaryGroup(page);

  await expect(shareInviteSuggestion(page, group.name)).toBeVisible({ timeout: 15000 });
});

Then('the share invite suggestions show the seeded workspace group', async ({ page }) => {
  const group = requireTemporaryGroup(page);

  await expect(shareInviteSuggestion(page, group.name)).toBeVisible({ timeout: 15000 });
});

When('I tag seeded spm0622 {string} in the share invite input', async ({ page }, accountAliasValue: string) => {
  const email = spmAccountEmail(accountAliasValue);
  const input = inviteInput(page);

  await expect(input).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => input.evaluate((element) => (element as HTMLInputElement).readOnly)).toBe(false);
  await input.fill(email);
  await shareInviteSuggestion(page, email).click();
  await expect(input).toHaveValue('', { timeout: 15000 });
  requireState(page).pendingInviteEmail = email;
});

When('I tag the temporary share-menu group in the share invite input', async ({ page }) => {
  const group = requireTemporaryGroup(page);
  const input = inviteInput(page);

  await expect(input).toBeVisible({ timeout: 15000 });
  await input.fill(group.name);
  await shareInviteSuggestion(page, group.name).click({ force: true });
  await expect(ShareSelectors.emailTagInput(page).getByText(group.name, { exact: true })).toBeVisible({
    timeout: 15000,
  });
});

When('I tag the seeded workspace group in the share invite input', async ({ page }) => {
  const group = requireTemporaryGroup(page);
  const input = inviteInput(page);

  await expect(input).toBeVisible({ timeout: 15000 });
  await input.fill(group.name);
  await shareInviteSuggestion(page, group.name).click({ force: true });
  await expect(ShareSelectors.emailTagInput(page).getByText(group.name, { exact: true })).toBeVisible({
    timeout: 15000,
  });
});

When('I set the share panel invitation access to {string}', async ({ page }, accessText: string) => {
  const accessSelector = ShareSelectors.emailTagInput(page)
    .getByRole('button', { name: /Can view|Can edit|Can comment|Full access/ })
    .first();

  await expect(accessSelector).toBeVisible({ timeout: 15000 });
  await accessSelector.click({ force: true });

  const accessOptions = page.locator('[data-slot="popover-content"]').last();

  await expect(accessOptions).toBeVisible({ timeout: 15000 });
  await accessOptions.getByText(accessText, { exact: true }).first().click();
  await expect(accessSelector).toContainText(accessText, { timeout: 15000 });
});

async function expectShareWrite(
  page: Page,
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  invite?: { viewId: string; email: string }
) {
  const response = await page.waitForResponse(
    (candidate) => {
      const request = candidate.request();

      if (request.method() !== method || !new URL(candidate.url()).pathname.endsWith(path)) return false;
      if (!invite) return true;

      const body = request.postDataJSON() as { view_id: string; emails: string[] };

      return body.view_id === invite.viewId && body.emails.includes(invite.email);
    },
    { timeout: invite ? 60000 : 30000 }
  );

  expect(response.ok()).toBe(true);
  expect((await response.json()).code).toBe(0);
}

When('I send the share panel invites', async ({ page }) => {
  const state = requireState(page);
  const { group, viewId, workspaceId, pendingInviteEmail } = state;
  const inviteButton = ShareSelectors.inviteButton(page);

  await expect(inviteButton).toBeEnabled({ timeout: 15000 });
  // One click can start two independent writes. On a seeded page the
  // person grant can finish well after the group is visible.
  if (!viewId || !workspaceId) throw new Error('Missing share invitation target');

  const grants = [];

  // Inherited access scenarios also set up a group for person-only invitations.
  if (group && (await ShareSelectors.emailTagInput(page).getByText(group.name, { exact: true }).isVisible())) {
    grants.push(expectShareWrite(page, 'POST', `/views/${viewId}/group/${group.group_id}`));
  }

  if (pendingInviteEmail) {
    grants.push(
      expectShareWrite(page, 'PUT', `/sharing/workspace/${workspaceId}/view`, { viewId, email: pendingInviteEmail })
    );
  }

  await Promise.all([...grants, inviteButton.click()]);
  state.pendingInviteEmail = undefined;
});

Then(
  'the share panel shows shared person {string} with {string}',
  async ({ page }, email: string, accessText: string) => {
    const row = ShareSelectors.personRow(page, email);

    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row.getByText(accessText, { exact: true }).first()).toBeVisible();
  }
);

Then('the share panel does not show shared person {string}', async ({ page }, email: string) => {
  await expect(ShareSelectors.sharePopover(page).getByText(email, { exact: true })).toHaveCount(0);
});

Then(
  'the share panel shows shared group {string} with {string}',
  async ({ page }, groupName: string, accessText: string) => {
    const row = shareGroupRow(page, groupName);

    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(row.getByText(groupName, { exact: true })).toBeVisible();
    await expect(row.getByText('Group', { exact: true })).toBeVisible();
    await expect(row.getByText(accessText, { exact: true })).toBeVisible();
  }
);

When('I invite the temporary share-menu group from the share panel', async ({ page }) => {
  const group = requireTemporaryGroup(page);

  await selectShareInviteSuggestion(page, group.name);
  await expect(ShareSelectors.inviteButton(page)).toBeEnabled({ timeout: 15000 });
  await ShareSelectors.inviteButton(page).click();
});

Then('the share panel shows the temporary share-menu group with {string}', async ({ page }, accessText: string) => {
  const group = requireTemporaryGroup(page);
  const row = shareGroupRow(page, group.name);

  await expect(row).toBeVisible({ timeout: 15000 });
  await expect(row.getByText(group.name, { exact: true })).toBeVisible();
  await expect(row.getByText('Group', { exact: true })).toBeVisible();
  await expect(row.getByText(accessText, { exact: true })).toBeVisible();
});

Then('the share panel shows the seeded workspace group with {string}', async ({ page }, accessText: string) => {
  const group = requireTemporaryGroup(page);
  const row = shareGroupRow(page, group.name);

  await expect(row).toBeVisible({ timeout: 15000 });
  await expect(row.getByText(group.name, { exact: true })).toBeVisible();
  await expect(row.getByText('Group', { exact: true })).toBeVisible();
  await expect(row.getByText(accessText, { exact: true })).toBeVisible();
});

When(
  'I remove the direct invite for seeded spm0622 {string} from the share panel',
  async ({ page }, member: string) => {
    const { viewId } = requireTemporaryPage(page);
    const row = ShareSelectors.personRow(page, spmAccountEmail(member));

    await row.getByRole('button', { name: 'Can view' }).click();

    await Promise.all([
      expectShareWrite(page, 'POST', `/view/${viewId}/revoke-access`),
      page.getByRole('menuitem', { name: 'Remove access' }).click(),
    ]);
  }
);

async function removeGroupAccess(page: Page) {
  const group = requireTemporaryGroup(page);
  const { viewId } = requireState(page);
  const row = shareGroupRow(page, group.name);

  await expect(row).toBeVisible({ timeout: 15000 });
  // The effective roster renders first. Editing waits for confirmation that
  // this grant belongs to the current page rather than an ancestor.
  const accessButton = row.getByRole('button', { name: /Can view|Can edit|Can comment|Full access/ });

  await expect(accessButton).toBeEnabled({ timeout: 30000 });
  await accessButton.click();

  await Promise.all([
    expectShareWrite(page, 'DELETE', `/views/${viewId}/group/${group.group_id}`),
    page.getByRole('menuitem', { name: 'Remove access' }).click(),
  ]);
}

When('I remove the temporary share-menu group access from the share panel', async ({ page }) => removeGroupAccess(page));

When('I remove the seeded workspace group access from the share panel', async ({ page }) => removeGroupAccess(page));

Then('the temporary share-menu group is not shown in the share panel', async ({ page }) => {
  const group = requireTemporaryGroup(page);

  await expect(shareGroupRow(page, group.name)).toHaveCount(0, { timeout: 15000 });
});

Then('the seeded workspace group is not shown in the share panel', async ({ page }) => {
  const group = requireTemporaryGroup(page);

  await expect(shareGroupRow(page, group.name)).toHaveCount(0, { timeout: 15000 });
});

When(
  'I sign in as seeded spm0622 {string} and open the temporary share-menu page',
  async ({ page, request }, accountAliasValue: string) => {
    const pageDetails = requireTemporaryPage(page);

    await signInSeededSpmAccount(page, accountAliasValue);
    await waitForTemporaryPageReadAccess(
      request,
      await requireAuthToken(page),
      pageDetails.workspaceId,
      pageDetails.viewId
    );
    await openTemporaryPage(page, pageDetails.workspaceId, pageDetails.viewId, pageDetails.pageTitle);
  }
);

When(
  'I sign in as seeded spm0622 {string} and open the seeded group-share page',
  async ({ page, request }, accountAliasValue: string) => {
    const pageDetails = requireTemporaryPage(page);

    await signInSeededSpmAccount(page, accountAliasValue);
    await waitForTemporaryPageReadAccess(
      request,
      await requireAuthToken(page),
      pageDetails.workspaceId,
      pageDetails.viewId
    );
    await openTemporaryPage(page, pageDetails.workspaceId, pageDetails.viewId, pageDetails.pageTitle);
  }
);

Then('the temporary share-menu page is readable', async ({ page }) => {
  const pageDetails = requireTemporaryPage(page);

  await expectTemporaryPageTitle(page, pageDetails.pageTitle);
});

Then('the temporary share-menu page is read only', async ({ page }) => {
  const editor = EditorSelectors.firstEditor(page);

  await expect(editor).toBeVisible({ timeout: 30000 });
  await expect(editor).toHaveAttribute('contenteditable', 'false');
});

Then('the temporary share-menu page is editable', async ({ page }) => {
  await expect(EditorSelectors.firstEditor(page)).toHaveAttribute('contenteditable', 'true', { timeout: 30000 });
});

Then('the seeded group-share page is editable but share controls are read only', async ({ page }) => {
  const group = requireTemporaryGroup(page);
  const titleInput = PageSelectors.titleInput(page).first();
  const editor = EditorSelectors.firstEditor(page);
  const input = inviteInput(page);
  const groupRow = shareGroupRow(page, group.name);
  const groupAccessButton = groupRow.getByRole('button', { name: /Can view|Can edit|Can comment|Full access/ }).first();

  await expect(titleInput).toBeVisible({ timeout: 15000 });
  await expect(titleInput).toBeEnabled();
  await expect(editor).toBeVisible({ timeout: 30000 });
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(input).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => input.evaluate((element) => (element as HTMLInputElement).readOnly)).toBe(true);
  await expect(ShareSelectors.inviteButton(page)).toBeDisabled();
  // A viewer who cannot manage the share sees the group's access as a plain
  // label (no dropdown); older builds rendered a disabled button instead.
  await expect(groupRow).toBeVisible({ timeout: 15000 });
  await expect(groupRow.getByText('Can edit', { exact: true })).toBeVisible({ timeout: 15000 });
  if ((await groupAccessButton.count()) > 0) {
    await expect(groupAccessButton).toBeDisabled();
  }
});

When('I expand the temporary share-menu group in the share panel', async ({ page }) => {
  const group = requireTemporaryGroup(page);
  const toggle = ShareSelectors.groupMembersToggle(page, group.group_id);

  await expect(toggle).toBeVisible({ timeout: 15000 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(ShareSelectors.groupMembersList(page, group.group_id)).toBeVisible({ timeout: 15000 });
});

When('I collapse the temporary share-menu group in the share panel', async ({ page }) => {
  const group = requireTemporaryGroup(page);
  const toggle = ShareSelectors.groupMembersToggle(page, group.group_id);

  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

Then('the temporary share-menu group members are hidden', async ({ page }) => {
  const group = requireTemporaryGroup(page);

  await expect(ShareSelectors.groupMembersList(page, group.group_id)).toHaveCount(0, { timeout: 15000 });
  await expect(ShareSelectors.groupRow(page, group.group_id)).toBeVisible();
});

Then('the expanded temporary share-menu group has no members', async ({ page }) => {
  const group = requireTemporaryGroup(page);
  const members = ShareSelectors.groupMembersList(page, group.group_id);

  const emptyState = members.getByText('No members in this group', { exact: true });

  await expect(emptyState).toBeVisible({ timeout: 15000 });
  // The access list is height-capped; the expanded content must be scrolled into view, not
  // merely rendered below the fold.
  await expect(emptyState).toBeInViewport();
  await expect(ShareSelectors.groupMemberRows(page, group.group_id)).toHaveCount(0);
  await expect(ShareSelectors.groupRow(page, group.group_id).getByText('0 members', { exact: true })).toBeVisible();
});

Then(
  'the expanded temporary share-menu group lists seeded spm0622 {string}',
  async ({ page }, accountAliasValue: string) => {
    const group = requireTemporaryGroup(page);
    const email = spmAccountEmail(accountAliasValue);
    const memberRow = ShareSelectors.groupMemberRows(page, group.group_id).filter({ hasText: email });

    await expect(memberRow).toHaveCount(1, { timeout: 15000 });
    // Seeded accounts have no display name, so the row shows the email as both name and email.
    await expect(memberRow).toContainText(email);
    // The access list is height-capped; a group near the bottom must scroll its members into
    // view instead of rendering them below the fold.
    await expect(memberRow).toBeInViewport();
    await expect(ShareSelectors.groupRow(page, group.group_id).getByText('1 member', { exact: true })).toBeVisible();
  }
);

Then(
  'seeded spm0622 {string} is listed only inside the temporary share-menu group',
  async ({ page }, accountAliasValue: string) => {
    const group = requireTemporaryGroup(page);
    const email = spmAccountEmail(accountAliasValue);

    await expect(ShareSelectors.groupMemberRows(page, group.group_id).filter({ hasText: email })).toBeVisible();
    await expect(ShareSelectors.personRow(page, email)).toHaveCount(0);
  }
);

Then(
  'the expanded temporary share-menu group lists both seeded spm0622 {string} and {string}',
  async ({ page }, first: string, second: string) => {
    const group = requireTemporaryGroup(page);
    const rows = ShareSelectors.groupMemberRows(page, group.group_id);

    await expect(rows).toHaveCount(2, { timeout: 15000 });
    for (const alias of [first, second]) {
      await expect(rows.filter({ hasText: spmAccountEmail(alias) })).toBeVisible();
    }
  }
);

// Cloud 0.24.4 returns effective members without a source on structured
// pages. The UI must retain those rows. Never infer this contract from a
// missing field: a missing source on a newer or unknown build must fail.
async function expectStructuredRoster(page: Page, groupOnly: string, direct?: string) {
  const { workspaceId, viewId } = requireTemporaryPage(page);
  const legacy = process.env.PLAYWRIGHT_CLOUD_RELEASE === '0.24.4';
  const details = await getApi<{ shared_with: { email: string; access_source?: string }[] }>(
    page.request,
    await requireAuthToken(page),
    `/api/sharing/workspace/${workspaceId}/access-details/v2?type=page&page_id=${viewId}`
  );
  const members = [[groupOnly, 'workspace_group']];

  if (direct) members.push([direct, 'direct_share']);
  for (const [member, source] of members) {
    const email = spmAccountEmail(member);
    const users = details.shared_with.filter((person) => person.email === email);

    expect(users, `Access details for ${member}`).toHaveLength(1);
    expect(users[0].access_source, `Source for ${member}`).toBe(legacy ? undefined : source);

    const row = ShareSelectors.personRow(page, email);

    if (legacy || source === 'direct_share') {
      await expect(row).toBeVisible();
      await expect(row.getByText('Can view', { exact: true })).toBeVisible();
    } else {
      await expect(row).toHaveCount(0);
    }
  }
}

Then(
  'the structured page roster reflects group-only access for {string}',
  async ({ page }, groupOnly: string) => expectStructuredRoster(page, groupOnly)
);

Then(
  'the structured page roster reflects direct access for {string} and group-only access for {string}',
  async ({ page }, direct: string, groupOnly: string) => expectStructuredRoster(page, groupOnly, direct)
);

When("the owner revokes the temporary group's access to the page", async ({ page, request }) => {
  const { workspaceId, viewId } = requireTemporaryPage(page);
  const group = requireTemporaryGroup(page);
  const { ownerToken } = requireState(page);

  if (!ownerToken) throw new Error('Missing owner token for the temporary page');
  await deleteApiStrict(request, ownerToken, `/api/workspace/${workspaceId}/views/${viewId}/group/${group.group_id}`);
});

When(
  'the temporary share-menu group can view the temporary share-menu {sharedTarget}',
  async ({ page, request }, target: SharedTarget) => {
    const state = requireState(page);
    const group = requireTemporaryGroup(page);
    const viewId = requireSharedTargetViewId(page, target);

    if (!state.ownerToken || !state.workspaceId) {
      throw new Error('No owner session has prepared this scenario');
    }

    await postApi<unknown>(
      request,
      state.ownerToken,
      `/api/workspace/${state.workspaceId}/views/${viewId}/group/${group.group_id}`,
      { access_level: ACCESS_LEVEL_READ_ONLY }
    );
    await caption(page, `Owner: a workspace group has "Can view" on the private ${target}`);
  }
);

Then('"Shared with me" lists the temporary share-menu {sharedTarget}', async ({ page }, target: SharedTarget) => {
  await expect(sharedWithMeRow(page, requireSharedTargetViewId(page, target))).toBeVisible({ timeout: 30000 });
  await caption(page, `Signed in as a member of that group: "Shared with me" lists the ${target}`);
});

When(
  'I remove my own access to the temporary share-menu {sharedTarget} from "Shared with me"',
  async ({ page }, target: SharedTarget) => {
    const viewId = requireSharedTargetViewId(page, target);
    const row = sharedWithMeRow(page, viewId);

    await expect(row).toBeVisible({ timeout: 30000 });
    await caption(page, `More actions on the ${target} → Remove your own access → Remove`);
    // The row's actions are mounted only while it is hovered.
    await row.hover();
    await row.getByTestId('shared-page-more-actions').click();
    await page.getByRole('menuitem', { name: 'Remove your own access', exact: true }).click();

    const dialog = page.getByRole('alertdialog');

    await expect(dialog).toBeVisible({ timeout: 15000 });

    const [response] = await Promise.all([
      page.waitForResponse(
        (candidate) =>
          candidate.request().method() === 'POST' &&
          new URL(candidate.url()).pathname.endsWith(`/view/${viewId}/revoke-access`),
        { timeout: 30000 }
      ),
      dialog.getByRole('button', { name: 'Remove', exact: true }).click(),
    ]);

    // The reported bug answered OK here as well: the request succeeding proves nothing by itself.
    expect(response.ok()).toBe(true);
    expect((await response.json()).code).toBe(0);
    await expect(page.getByText(/^Access removed successfully for /)).toBeVisible({ timeout: 15000 });
    await expect(dialog).toHaveCount(0);
  }
);

Then('the sidebar no longer lists the temporary share-menu {sharedTarget}', async ({ page }, target: SharedTarget) => {
  const viewId = requireSharedTargetViewId(page, target);

  // Not under "Shared with me", where it is a page row, and not among the spaces either.
  await expect(page.getByTestId(`page-${viewId}`)).toHaveCount(0, { timeout: 30000 });
  await expect(page.getByTestId(`space-${viewId}`)).toHaveCount(0);
  await caption(page, `The ${target} is no longer in the sidebar`);
});

When('I reload the app and the sidebar has loaded', async ({ page }) => {
  const { workspaceId } = requireTemporaryPage(page);
  // The sidebar is drawn from two answers: the workspace outline and the "Shared with me" list.
  // Wait for the reloaded page's own copies, so that "no longer lists" is asserted against what
  // the server says now and not against a sidebar that has not been drawn yet.
  const answered = (pathname: string) =>
    page.waitForResponse(
      (candidate) =>
        candidate.request().method() === 'GET' &&
        new URL(candidate.url()).pathname === pathname &&
        candidate.status() < 400,
      { timeout: 60000 }
    );
  const outline = answered(`/api/workspace/${workspaceId}/view/${workspaceId}`);
  const sharedWithMe = answered(`/api/sharing/workspace/${workspaceId}/view/${workspaceId}`);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await Promise.all([outline, sharedWithMe]);
  await expect(SidebarSelectors.pageHeader(page)).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('space-item').first()).toBeVisible({ timeout: 30000 });
  await caption(page, 'After a reload');
});

Then('the temporary share-menu page no longer opens for me', async ({ page, request }) => {
  const pageDetails = requireTemporaryPage(page);

  await waitForTemporaryPageNoAccess(request, await requireAuthToken(page), pageDetails.workspaceId, pageDetails.viewId);
  await page.goto(`/app/${pageDetails.workspaceId}/${pageDetails.viewId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('No access to this page', { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(PageSelectors.titleInput(page)).toHaveCount(0);
  await caption(page, 'Opening the page by its link: the member has no access');
});

Then('the temporary share-menu group cannot be expanded in the share panel', async ({ page }) => {
  const group = requireTemporaryGroup(page);

  await expect(ShareSelectors.groupRow(page, group.group_id)).toBeVisible({ timeout: 15000 });
  await expect(ShareSelectors.groupMembersToggle(page, group.group_id)).toHaveCount(0);
  await expect(ShareSelectors.groupMembersList(page, group.group_id)).toHaveCount(0);
});

function requireState(page: Page): ScenarioState {
  const state = stateByPage.get(page);

  if (!state) {
    throw new Error('Share group invite scenario state has not been initialized');
  }

  return state;
}

function requireSharedTargetViewId(page: Page, target: SharedTarget): string {
  const state = requireState(page);
  const viewId = target === 'page' ? state.viewId : state.privateSpaceId;

  if (!viewId) {
    throw new Error(`No temporary share-menu ${target} has been created for this scenario`);
  }

  return viewId;
}

/** A row of the sidebar's "Shared with me" section. */
function sharedWithMeRow(page: Page, viewId: string) {
  return page.getByTestId('shared-with-me-section').getByTestId(`page-${viewId}`);
}

/** Recorded runs (PLAYWRIGHT_VIDEO=on) say on screen what each step does and checks. */
async function caption(page: Page, text: string): Promise<void> {
  if (!RECORDING) return;
  await page.evaluate((value) => {
    let el = document.getElementById('bdd-caption');

    if (!el) {
      el = document.createElement('div');
      el.id = 'bdd-caption';
      Object.assign(el.style, {
        position: 'fixed',
        left: '50%',
        bottom: '24px',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        maxWidth: '80%',
        padding: '10px 16px',
        borderRadius: '8px',
        background: 'rgba(17, 24, 39, 0.9)',
        color: '#fff',
        font: '600 15px/1.45 system-ui, sans-serif',
        whiteSpace: 'pre-line',
        textAlign: 'center',
        pointerEvents: 'none',
      });
      document.body.appendChild(el);
    }

    el.textContent = value;
  }, text);
  await page.waitForTimeout(1500);
}

function requireTemporaryGroup(page: Page): WorkspaceGroup {
  const group = requireState(page).group;

  if (!group) {
    throw new Error('No temporary share-menu group has been created for this scenario');
  }

  return group;
}

function requireTemporaryPage(page: Page): { workspaceId: string; viewId: string; pageTitle: string } {
  const state = requireState(page);

  if (!state.workspaceId || !state.viewId || !state.pageTitle) {
    throw new Error('No temporary share-menu page has been created for this scenario');
  }

  return {
    workspaceId: state.workspaceId,
    viewId: state.viewId,
    pageTitle: state.pageTitle,
  };
}

function inviteInput(page: Page) {
  return ShareSelectors.emailTagInput(page).locator('input[type="text"]');
}

function shareGroupRow(page: Page, groupName: string) {
  return ShareSelectors.sharePopover(page)
    .getByTestId(/^share-group-row-/)
    .filter({ has: page.getByText(groupName, { exact: true }) });
}

/**
 * Turn a typed invite suggestion into a tag.
 *
 * Scenarios share one seeded workspace, so share or group mutations made by parallel workers
 * arrive here as permission-changed events. Each one reloads the access list, which briefly
 * disables the invite input and closes the suggestion popover; a single click can land on a
 * detached suggestion. Re-search and retry until the tag is present.
 */
async function selectShareInviteSuggestion(page: Page, text: string) {
  const input = inviteInput(page);
  const tag = ShareSelectors.emailTagInput(page).getByText(text, { exact: true });
  let lastError: unknown;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await expect
        .poll(
          async () =>
            input.evaluate((element) => {
              const field = element as HTMLInputElement;

              return field.readOnly || field.disabled;
            }),
          { timeout: 15000 }
        )
        .toBe(false);

      if ((await input.inputValue()) !== text) {
        await input.fill(text);
      }

      const suggestion = shareInviteSuggestion(page, text);

      await expect(suggestion).toBeVisible({ timeout: 5000 });
      await suggestion.click({ force: true, timeout: 5000 });
      await expect(tag).toBeVisible({ timeout: 5000 });
      return;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Could not select share invite suggestion ${text}`);
}

function shareInviteSuggestion(page: Page, text: string) {
  return page
    .locator('[data-slot="popover-content"]')
    .filter({ hasText: text })
    .last()
    .getByText(text, {
      exact: true,
    })
    .first();
}

async function openTemporaryPage(page: Page, workspaceId: string, viewId: string, pageTitle: string) {
  await page.goto(`/app/${workspaceId}/${viewId}`, { waitUntil: 'domcontentloaded' });
  await expectTemporaryPageTitle(page, pageTitle);
  await expect(EditorSelectors.firstEditor(page)).toBeVisible({ timeout: 30000 });
}

async function expectTemporaryPageTitle(page: Page, pageTitle: string) {
  const editableTitle = PageSelectors.titleInput(page).first();
  const readOnlyTitle = page.getByRole('heading', { name: pageTitle, exact: true }).first();

  await expect(editableTitle.or(readOnlyTitle).first()).toHaveText(pageTitle, { timeout: 30000 });
}

async function waitForTemporaryPageReadAccess(
  request: APIRequestContext,
  token: string,
  workspaceId: string,
  viewId: string
) {
  let lastError: unknown;

  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      await getApi<unknown>(request, token, `/api/workspace/${workspaceId}/page-view/${viewId}`);
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Timed out waiting for access to temporary page ${viewId}`);
}

async function waitForTemporaryPageNoAccess(
  request: APIRequestContext,
  token: string,
  workspaceId: string,
  viewId: string
) {
  // Network failures, expired credentials and missing fixtures must never count as a denial.
  await expect
    .poll(async () => {
      const response = await request.get(`${TestConfig.apiUrl}/api/workspace/${workspaceId}/page-view/${viewId}`, {
        headers: apiHeaders(token),
      });
      const body = (await response.json()) as ApiResponse<unknown>;

      return body.code === NOT_ENOUGH_PERMISSIONS || body.code === NOT_ENOUGH_PERMISSION_TO_READ
        ? 'denied'
        : body.code;
    }, { timeout: 10000 })
    .toBe('denied');
}

async function hasExactGroupPageGrant(
  request: APIRequestContext,
  token: string,
  workspaceId: string,
  viewId: string,
  groupId: string
): Promise<boolean> {
  const permissions = await getApi<WorkspaceGroupViewPermissionsPayload>(
    request,
    token,
    `/api/workspace/${workspaceId}/views/${viewId}/group`
  );

  return Boolean(permissions.groups?.some((permission) => permission.group_id === groupId));
}

async function getCurrentWorkspaceId(request: APIRequestContext, token: string): Promise<string> {
  const payload = await getApi<UserWorkspaceInfoPayload>(request, token, '/api/user/workspace');
  const workspaceId = payload.visiting_workspace?.workspace_id;

  if (!workspaceId) {
    throw new Error(`No visiting workspace id in /api/user/workspace response: ${JSON.stringify(payload)}`);
  }

  return workspaceId;
}

async function getApi<T>(request: APIRequestContext, token: string, path: string): Promise<T> {
  return getApiResponse<T>(request, token, path, false);
}

async function getApiPreservingUid<T>(request: APIRequestContext, token: string, path: string): Promise<T> {
  return getApiResponse<T>(request, token, path, true);
}

async function getApiResponse<T>(
  request: APIRequestContext,
  token: string,
  path: string,
  preserveUid: boolean
): Promise<T> {
  const response = await request.get(`${TestConfig.apiUrl}${path}`, {
    headers: apiHeaders(token),
    failOnStatusCode: false,
  });
  const text = await response.text();
  const body = parseApiResponse<T>(text, preserveUid);

  if (!response.ok() || body?.code !== 0 || body.data === undefined) {
    throw new Error(`API GET failed for ${path}: HTTP ${response.status()} ${text}`);
  }

  return body.data;
}

async function postApi<T>(
  request: APIRequestContext,
  token: string,
  path: string,
  data: Record<string, unknown>
): Promise<T> {
  const response = await request.post(`${TestConfig.apiUrl}${path}`, {
    headers: apiHeaders(token),
    data,
    failOnStatusCode: false,
  });
  const body = (await response.json().catch(() => null)) as ApiResponse<T> | null;

  if (!response.ok() || body?.code !== 0) {
    throw new Error(`API POST failed for ${path}: HTTP ${response.status()} ${JSON.stringify(body)}`);
  }

  return body?.data as T;
}

async function postRawApi<T>(request: APIRequestContext, token: string, path: string, data: string): Promise<T> {
  const response = await request.post(`${TestConfig.apiUrl}${path}`, {
    headers: apiHeaders(token),
    data,
    failOnStatusCode: false,
  });
  const text = await response.text();
  const body = parseApiResponse<T>(text, true);

  if (!response.ok() || body?.code !== 0) {
    throw new Error(`API POST failed for ${path}: HTTP ${response.status()} ${text}`);
  }

  return body?.data as T;
}

async function deleteApi(request: APIRequestContext, token: string, path: string): Promise<void> {
  const response = await request.delete(`${TestConfig.apiUrl}${path}`, {
    headers: apiHeaders(token),
    failOnStatusCode: false,
  });
  const text = await response.text();
  const body = parseApiResponse<void>(text, false);

  if (response.status() === 404 || (response.ok() && (!text || body?.code === 0))) return;

  console.warn(`API DELETE cleanup failed for ${path}: HTTP ${response.status()} ${text}`);
}

async function deleteApiStrict(request: APIRequestContext, token: string, path: string): Promise<void> {
  const response = await request.delete(`${TestConfig.apiUrl}${path}`, {
    headers: apiHeaders(token),
    failOnStatusCode: false,
  });
  const text = await response.text();
  const body = parseApiResponse<void>(text, false);

  if (response.status() === 404 || (response.ok() && (!text || body?.code === 0))) return;

  throw new Error(`API DELETE failed for ${path}: HTTP ${response.status()} ${text}`);
}

function apiHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function findWorkspaceMemberUid(
  request: APIRequestContext,
  token: string,
  workspaceId: string,
  email: string
): Promise<string | undefined> {
  const members = await getApiPreservingUid<WorkspaceMember[]>(
    request,
    token,
    `/api/workspace/${workspaceId}/member?include_pending=true`
  );
  const member = members.find((workspaceMember) => workspaceMember.email.toLowerCase() === email.toLowerCase());

  if (member?.uid === undefined || member.uid === null) return undefined;
  return String(member.uid);
}

async function addWorkspaceGroupMember(
  request: APIRequestContext,
  token: string,
  workspaceId: string,
  groupId: string,
  uid: string
) {
  if (!/^\d+$/.test(uid)) {
    throw new Error(`Workspace group member UID must be numeric, got: ${uid}`);
  }

  await postRawApi<void>(request, token, `/api/workspace/${workspaceId}/groups/${groupId}/members`, `{"uid":${uid}}`);
}

function parseApiResponse<T>(text: string, preserveUid: boolean): ApiResponse<T> | null {
  if (!text) return null;

  try {
    return JSON.parse(preserveUid ? text.replace(UID_FIELD_REGEX, '"uid":"$1"') : text) as ApiResponse<T>;
  } catch {
    return null;
  }
}

async function resetBrowserSession(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' }).catch(() => undefined);
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();

    const indexedDatabase = indexedDB as IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> };

    if (!indexedDatabase.databases) return;

    const databases = await indexedDatabase.databases();

    await Promise.all(
      databases
        .map((database) => database.name)
        .filter((name): name is string => Boolean(name))
        .map(
          (name) =>
            new Promise<void>((resolve) => {
              const request = indexedDB.deleteDatabase(name);

              request.onsuccess = () => resolve();
              request.onerror = () => resolve();
              request.onblocked = () => resolve();
            })
        )
    );
  });
  await page.context().clearCookies();
}

async function signInSeededSpmAccount(page: Page, accountAliasValue: string) {
  await resetBrowserSession(page);
  await signInWithPasswordViaUi(page, spmAccountEmail(accountAliasValue), PASSWORD, 2000);
  await expect(SidebarSelectors.pageHeader(page)).toBeVisible({ timeout: 30000 });
}

function spmAccountEmail(accountAliasValue: string): string {
  const alias = accountAliasValue as SpmAccountAlias;
  const email = SPM_ACCOUNTS[alias];

  if (!email) {
    throw new Error(`Unknown spm0622 account alias: ${accountAliasValue}`);
  }

  return email;
}

async function requireAuthToken(page: Page): Promise<string> {
  const token = await getAuthToken(page);

  if (!token) {
    throw new Error('No auth token in browser storage');
  }

  return token;
}

async function getAuthToken(page: Page): Promise<string> {
  return page.evaluate(() => {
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
}

When('I cancel removing the inherited group', async ({ page }) => {
  await selectInheritedGroupAction(page, 'No access');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByTestId('page-sharing-policy')).toHaveCount(0);
});

When('I change the inherited group to Can comment and confirm unlinking', async ({ page }) => {
  await selectInheritedGroupAction(page, 'Can comment');
  await confirmUnlink(page);
});

When('I select Only people invited in General access and confirm unlinking', async ({ page }) => {
  await page.getByTestId('general-access-menu').click();
  await page.getByRole('menuitem', { name: 'Only people invited' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Everyone else loses inherited access.');
  await confirmUnlink(page);
});

When('I preview restoring inherited permissions', async ({ page }) => {
  const policy = page.getByTestId('page-sharing-policy');

  await expect(policy.getByText('Restore inherited permissions')).toHaveCount(0);
  await policy.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Restore inherited permissions' }).click();
});

Then('the preview shows seeded spm0622 {string} gaining access', async ({ page }, member: string) => {
  const preview = page.getByTestId('page-sharing-preview');

  await expect(preview.getByTitle(spmAccountEmail(member)).locator('..')).toContainText('Gains access');
});

When('I confirm restoring inherited permissions', async ({ page }) => {
  const policy = page.getByTestId('page-sharing-policy');

  await page.getByRole('alertdialog').getByRole('button', { name: 'Restore permissions' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(policy).toHaveCount(0, { timeout: 15000 });
});

When('I create a share-menu {string} document', async ({ page, request }, name: string) => {
  const state = requireState(page);
  const { workspaceId, viewId } = requireTemporaryPage(page);
  const { ownerToken, privateSpaceId } = state;

  if (!ownerToken || !privateSpaceId) throw new Error('Expected a temporary custom space');
  const title = `QA ${name} ${Date.now().toString(36)}`;
  const created = await postApi<{ view_id: string }>(request, ownerToken, `/api/workspace/${workspaceId}/page-view`, {
    parent_view_id: name === 'sibling' ? privateSpaceId : viewId,
    layout: VIEW_LAYOUT_DOCUMENT,
    name: title,
  });

  state.documents.set(name, { viewId: created.view_id, title });
});

function relatedDocument(page: Page, name: string) {
  const document = requireState(page).documents.get(name);

  if (!document) throw new Error(`Missing related share-menu document: ${name}`);
  return document;
}

Then('I can open the share-menu {string} document read only', async ({ page }, name: string) => {
  const { workspaceId } = requireTemporaryPage(page);
  const { viewId, title } = relatedDocument(page, name);

  await openTemporaryPage(page, workspaceId, viewId, title);
  await expect(EditorSelectors.firstEditor(page)).toHaveAttribute('contenteditable', 'false');
});

Then('I cannot open the share-menu {string} document by link', async ({ page, request }, name: string) => {
  const { workspaceId } = requireTemporaryPage(page);
  const { viewId, title } = relatedDocument(page, name);

  await waitForTemporaryPageNoAccess(request, await requireAuthToken(page), workspaceId, viewId);
  await page.goto(`/app/${workspaceId}/${viewId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('No access to this page', { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  await expect(EditorSelectors.firstEditor(page)).toHaveCount(0);
});

Then('I see the inherited page settings without permission management controls', async ({ page }) => {
  const policy = page.getByTestId('page-sharing-policy');

  await expect(ShareSelectors.sharePopover(page).getByText('General access', { exact: true })).toBeVisible();
  await expect(policy).toHaveCount(0);
  await expect(page.getByTestId('general-access-menu')).toHaveCount(0);
});

When('I withdraw the temporary group from the custom space itself', async ({ page, request }) => {
  const { ownerToken, workspaceId, privateSpaceId } = requireState(page);
  const group = requireTemporaryGroup(page);

  if (!ownerToken || !workspaceId || !privateSpaceId) throw new Error('Expected a temporary custom space');
  const path = `/api/workspace/${workspaceId}/spaces/${privateSpaceId}/group`;

  await deleteApiStrict(request, ownerToken, `${path}/${group.group_id}`);
  const result = await getApi<WorkspaceGroupViewPermissionsPayload>(request, ownerToken, path);

  expect(result.groups?.map((item) => item.group_id)).not.toContain(group.group_id);
});

When('I cancel restoring the unlinked page', async ({ page }) => {
  const policy = page.getByTestId('page-sharing-policy');

  await expect(page.getByTestId('page-sharing-preview')).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('page-sharing-preview')).toHaveCount(0);
  await expect(policy).toContainText('unlinked from');
});

Then('the preview shows seeded spm0622 {string} losing access', async ({ page }, member: string) => {
  const preview = page.getByTestId('page-sharing-preview');

  await expect(preview.getByTitle(spmAccountEmail(member)).locator('..')).toContainText('Loses access');
});

Then('the preview omits seeded spm0622 {string}', async ({ page }, member: string) => {
  const preview = page.getByTestId('page-sharing-preview');

  await expect(preview).toBeVisible();
  await expect(preview.getByTitle(spmAccountEmail(member))).toHaveCount(0);
});

When('seeded spm0622 {string} joins the group outside the Share menu', async ({ page, request }, member: string) => {
  const { ownerToken, workspaceId } = requireState(page);
  const group = requireTemporaryGroup(page);

  if (!ownerToken || !workspaceId) throw new Error('Expected a temporary group with an owner');
  const uid = await findWorkspaceMemberUid(request, ownerToken, workspaceId, spmAccountEmail(member));

  if (!uid) throw new Error('Expected a seeded group member');
  await addWorkspaceGroupMember(request, ownerToken, workspaceId, group.group_id, uid);
});

When('I submit the outdated restore preview', async ({ page }) => {
  const { viewId } = requireTemporaryPage(page);
  const [response] = await Promise.all([
    page.waitForResponse(
      (res) => res.request().method() === 'POST' && new URL(res.url()).pathname.endsWith(`/views/${viewId}/sharing-policy`)
    ),
    page.getByRole('alertdialog').getByRole('button', { name: 'Restore permissions' }).click(),
  ]);

  expect((await response.json()).code).toBe(INVALID_REQUEST);
});

Then('the Share menu keeps the page unlinked', async ({ page }) => {
  const policy = page.getByTestId('page-sharing-policy');

  await expect(policy.getByRole('button', { name: 'More options' })).toBeVisible();
  await expect(policy).toContainText('unlinked from');
  await expect(page.getByTestId('page-sharing-preview')).toHaveCount(0);
});

When('the direct group list becomes unavailable', async ({ page }) => {
  const { viewId } = requireTemporaryPage(page);

  await page.route(`**/views/${viewId}/group`, (route) =>
    route.fulfill({ status: 503, json: { message: 'Group lookup temporarily unavailable' } })
  );
});

When('page permission reads are temporarily unavailable', async ({ page }) => {
  const { viewId } = requireTemporaryPage(page);

  await page.route(`**/views/${viewId}/sharing-policy*`, (route) =>
    route.fulfill({ status: 503, json: { message: 'Temporary policy failure' } })
  );
});

Then('no general audience is shown while permissions are unknown', async ({ page }) => {
  const panel = ShareSelectors.sharePopover(page);

  await expect(panel.getByText('Unable to load page permissions.')).toBeVisible();
  await expect(panel.getByText('General access', { exact: true })).toHaveCount(0);
  await expect(panel.getByTestId('page-sharing-policy')).toHaveCount(0);
});

When('I retry loading the page permissions', async ({ page }) => {
  const { viewId } = requireTemporaryPage(page);

  await page.unroute(`**/views/${viewId}/sharing-policy*`);
  await ShareSelectors.sharePopover(page).getByRole('alert').getByRole('button').click();
});

Then('the Share menu shows verified page permissions', async ({ page }) => {
  const panel = ShareSelectors.sharePopover(page);

  await expect(panel.getByTestId('page-sharing-policy')).toHaveCount(0);
  await expect(panel.getByTestId('general-access-menu')).toBeVisible();
  await expect(panel.getByText('General access', { exact: true })).toBeVisible();
});

Then('I can inspect the row audience without editing the containing database', async ({ page }) => {
  const panel = ShareSelectors.sharePopover(page);

  await expect(panel.getByText('General access', { exact: true })).toBeVisible();
  const list = panel.getByTestId('share-access-list');

  await expect(list.getByTestId('share-person-row').first()).toBeVisible();
  await expect(list.getByRole('button', { name: /Can view|Can edit|Can comment|Full access/ })).toHaveCount(0);
  await expect(panel.getByTestId('general-access-menu')).toHaveCount(0);
  await expect(panel.getByTestId('page-sharing-policy')).toHaveCount(0);
  await expect(panel.getByRole('textbox')).toHaveCount(0);
});
