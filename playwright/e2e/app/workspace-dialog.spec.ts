import { test, expect } from '@playwright/test';

import { signUpAndLoginWithPasswordViaUi } from '../../support/auth-flow-helpers';
import { generateRandomEmail, setupPageErrorHandling } from '../../support/test-config';

test.describe('Workspace edit dialog', () => {
  test.beforeEach(async ({ page }) => {
    setupPageErrorHandling(page);
  });

  test('does not render the shared actions footer or add extra bottom space', async ({ page, request }) => {
    await signUpAndLoginWithPasswordViaUi(page, request, generateRandomEmail());

    await page.getByTestId('workspace-dropdown-trigger').click();
    await page.getByRole('menuitem', { name: 'Create workspace' }).click();

    const dialog = page.locator('.MuiDialog-paper').filter({ hasText: 'Create a new workspace' });
    const actions = page.getByTestId('workspace-edit-actions');

    await expect(dialog).toBeVisible();
    await expect(actions).toBeVisible();
    await expect(dialog.getByTestId('modal-ok-button')).toHaveCount(0);

    const dialogBox = await dialog.boundingBox();
    const actionsBox = await actions.boundingBox();

    expect(dialogBox).not.toBeNull();
    expect(actionsBox).not.toBeNull();

    // The modal keeps its 20px design-system content padding. The old empty
    // shared footer added another 16px through the parent's gap-4.
    expect(dialogBox!.y + dialogBox!.height - (actionsBox!.y + actionsBox!.height)).toBeLessThanOrEqual(24);
  });
});
