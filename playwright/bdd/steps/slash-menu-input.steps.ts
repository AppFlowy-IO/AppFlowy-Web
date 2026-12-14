import { expect } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { ViewLayout } from '../../../src/application/types';
import { signInTestUser } from '../../support/auth-utils';
import { apiGet, apiPost, browserAccessToken } from '../../support/dashboard-shared-helpers';
import { EditorSelectors } from '../../support/selectors';
import { generateRandomEmail, installRuntimeTestConfig } from '../../support/test-config';

const { Given, When } = createBdd();

Given('a new document is open for keyboard input', async ({ page, request }) => {
  // Direct navigation opens the same editable document on tablet and desktop layouts.
  await installRuntimeTestConfig(page.context());
  await page.goto('/login');
  await signInTestUser(page, request, process.env.APPFLOWY_TEST_EMAIL || generateRandomEmail());
  await page.waitForURL(/\/app\/[^/]+\/[^/]+/);

  const workspaceId = new URL(page.url()).pathname.split('/')[2];
  const token = await browserAccessToken(page);
  const workspace = await apiGet<{ children: { view_id: string }[] }>(
    request,
    token,
    `/api/workspace/${workspaceId}/view/${workspaceId}?depth=1`
  );
  const document = await apiPost<{ view_id: string }>(request, token, `/api/workspace/${workspaceId}/page-view`, {
    parent_view_id: workspace.children[0].view_id,
    layout: ViewLayout.Document,
    name: 'Keyboard input',
  });

  await page.goto(`/app/${workspaceId}/${document.view_id}`);
  await expect(EditorSelectors.firstEditor(page)).toHaveAttribute('contenteditable', 'true');
});

When('the keyboard commits the slash after its keydown handler returns', async ({ page }) => {
  const editor = EditorSelectors.firstEditor(page);

  await editor.locator('[data-block-type="paragraph"]').first().click({ position: { x: 8, y: 8 } });
  await expect(editor).toBeFocused();

  // A soft keyboard can deliver text in a later task than the keydown.
  await editor.evaluate((editable) => new Promise<void>((resolve) => {
    editable.dispatchEvent(new KeyboardEvent('keydown', { key: '/', code: 'Slash', bubbles: true, cancelable: true }));
    window.setTimeout(resolve, 0);
  }));
  await page.keyboard.insertText('/');
  await expect(editor.locator('[data-slate-string]').first()).toHaveText('/');
});
