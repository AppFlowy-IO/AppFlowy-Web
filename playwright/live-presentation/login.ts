import { expect, type APIRequestContext, type Page } from '@playwright/test';

import { livePresentationEnvironment, livePresentationPassword } from './environment';

/** Confirm the exact local test workspace before any changes or paid requests. */
export async function signIn(page: Page, request: APIRequestContext) {
  const environment = livePresentationEnvironment();
  const health = await request.get(`${environment.gatewayOrigin}/health`, { timeout: 10_000 });

  expect(health.status(), 'The explicitly configured local Gateway must be healthy').toBe(200);

  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('login-email-input').fill(environment.email);
  await page.getByTestId('login-password-button').click();
  const passwordInput = page.getByTestId('password-input');

  await expect(passwordInput).toBeVisible();
  // Replace any driver error carrying typed text; recordings are disabled in the dedicated config.
  try {
    await passwordInput.fill(livePresentationPassword());
  } catch {
    throw new Error('Unable to enter the privately supplied login password.');
  }

  try {
    await page.getByTestId('password-submit-button').click();
  } catch {
    throw new Error('The login UI could not submit the password.');
  }

  // /app appears before workspace bootstrap finishes. Wait for its actual workspace route,
  // selected name and outline before interacting with the replaceable header subtree.
  await expect(page).toHaveURL(/\/app\/[0-9a-f-]{36}(?:\/|$)/i);
  await expect(page.getByTestId('current-workspace-name')).toHaveText(/\S/);
  await expect(page.getByTestId('space-item').first()).toBeVisible();
  const trigger = page.getByTestId('workspace-dropdown-trigger');
  const workspaceMenu = page.getByTestId('workspace-dropdown-content');
  const currentWorkspace = page.getByTestId('current-workspace-name');
  const targetPath = new RegExp(`/app/${environment.workspaceId}(?:/|$)`);

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // Initial navigation may unmount the open menu. Re-resolve it and reopen only when closed.
      if (!(await workspaceMenu.isVisible())) await trigger.click({ timeout: 5_000 });
      await expect(workspaceMenu.getByText(environment.email, { exact: true })).toBeVisible({ timeout: 5_000 });
      if ((await currentWorkspace.textContent())?.trim() !== environment.workspaceName || !targetPath.test(page.url())) {
        await workspaceMenu
          .getByTestId('workspace-item')
          .filter({
            has: page.getByTestId('workspace-item-name').getByText(environment.workspaceName, { exact: true }),
          })
          .click({ timeout: 5_000 });
      } else {
        await page.keyboard.press('Escape');
      }

      await expect(currentWorkspace).toHaveText(environment.workspaceName, { timeout: 10_000 });
      await expect(page).toHaveURL(targetPath, { timeout: 10_000 });
      await expect(workspaceMenu).toBeHidden({ timeout: 5_000 });
      await expect(page.getByTestId('space-item').first()).toBeVisible({ timeout: 10_000 });
      return;
    } catch {
      if (attempt === 2)
        throw new Error('Unable to confirm the test user and select the target workspace after workspace bootstrap.');
      await page.keyboard.press('Escape');
    }
  }
}
