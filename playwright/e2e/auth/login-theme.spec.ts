import { expect, test } from '@playwright/test';

for (const theme of ['light', 'dark']) {
  test(`email sign-in and verification follow the ${theme} theme`, async ({ page }) => {
    await page.route('**/api/server-info/auth-providers', (route) =>
      route.fulfill({ json: { code: 0, data: { providers: ['email'] } } })
    );
    await page.goto(`/login?theme=${theme}`, { waitUntil: 'domcontentloaded' });
    const email = page.getByTestId('login-email-input');

    await expect(email).toBeFocused();
    await expect(page.locator('html')).toHaveAttribute('data-dark-mode', String(theme === 'dark'));

    // Resolve colors outside the login panel so a local token override cannot mask a regression.
    const colors = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('span'));
      const color = (token: string) => {
        probe.style.color = `var(${token})`;
        return getComputedStyle(probe).color;
      };

      const result = {
        fill: color('--fill-theme-thick'),
        hover: color('--fill-theme-thick-hover'),
        label: color('--text-on-fill'),
        border: color('--border-theme-thick'),
        link: color('--text-action'),
        placeholder: color('--text-tertiary'),
      };

      probe.remove();
      return result;
    });

    await expect(email).toHaveCSS('caret-color', colors.fill);
    await expect(email).toHaveCSS('border-top-color', colors.border);
    expect(await email.evaluate((input) => getComputedStyle(input, '::placeholder').color)).toBe(colors.placeholder);
    await expect(page.getByRole('main')).toHaveCSS('background-image', 'none');
    const submit = page.getByTestId('login-magic-link-button');
    const signUp = page.getByTestId('login-create-account-button');

    await expect(submit).toHaveCSS('background-color', colors.fill);
    await expect(submit).toHaveCSS('color', colors.label);
    await expect(signUp).toHaveCSS('color', colors.link);
    await submit.hover();
    await expect(submit).toHaveCSS('background-color', colors.hover);

    await signUp.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(signUp).toBeFocused();
    await expect(signUp).toHaveCSS('outline-style', 'solid');
    await expect(signUp).toHaveCSS('outline-offset', '2px');
    await expect(signUp).toHaveCSS('box-shadow', 'none');

    // Open the verification step without sending a real email.
    await page.mouse.move(0, 0);
    await page.goto(`/login?theme=${theme}&action=checkEmail&email=test@example.com`);
    const enterCode = page.getByTestId('enter-code-manually-button');

    await expect(enterCode).toHaveCSS('background-color', colors.fill);
    await expect(enterCode).toHaveCSS('color', colors.label);
    await enterCode.press('Enter');
    await expect(page.getByTestId('otp-code-input')).toHaveCSS('caret-color', colors.fill);
    await expect(page.getByTestId('otp-submit-button')).toHaveCSS('background-color', colors.fill);
  });
}
