import { expect, test } from '@playwright/test';

const first = { id: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', label: 'Main office' };
const second = { id: 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb', label: 'R&D' };

// Exercise Web in a fresh browser context. Cloud, GoTrue and the redirect
// destination are local fixtures, so no directory or real account is needed.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url());

    if (pathname === '/api/server-info') {
      return route.fulfill({ json: { code: 0, data: { version: '0.22.17', self_hosted: true } } });
    }

    if (pathname === '/api/server-info/auth-providers') {
      return route.fulfill({ json: { code: 0, data: { providers: ['email', 'saml'] } } });
    }

    if (pathname === '/api/user/sso/managed-domain') {
      const domain = searchParams.get('domain');

      if (domain === 'required.example' || domain === 'shared.example') {
        const data = { providers: [first, second], required_provider_id: domain === 'required.example' ? second.id : null };

        return route.fulfill({ json: { code: 0, data } });
      }
    }

    return route.fulfill({ status: 404, json: { code: 404 } });
  });
  await page.route('**/gotrue/**', (route) => route.fulfill({ status: 503 }));
  await page.route('**/gotrue/sso', (route) => route.fulfill({ json: { url: 'https://idp.example/start' } }));
  await page.route('https://idp.example/start', (route) => route.fulfill({ body: 'Sign in with your organization' }));
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Continue with SSO' })).toBeVisible();
});

test('password entry on a required domain shows the selected provider and starts SSO', async ({ page }) => {
  const requests: string[] = [];

  page.on('request', (request) => {
    if (new URL(request.url()).pathname.includes('/gotrue/')) requests.push(new URL(request.url()).pathname);
  });
  await page.getByTestId('login-email-input').fill('employee@Required.EXAMPLE');
  await page.getByTestId('login-password-button').click();
  await expect(page.getByText('Your organization requires single sign-on.')).toBeVisible();
  await expect(page.getByTestId('password-input')).toHaveCount(0);
  await expect(page.getByTestId('login-magic-link-button')).toHaveCount(0);
  const request = page.waitForRequest('**/gotrue/sso');

  await page.getByRole('button', { name: 'Continue with R&D' }).click();
  const body = (await request).postDataJSON();

  expect(body).toMatchObject({ provider_id: second.id, code_challenge_method: 's256' });
  expect(body).not.toHaveProperty('domain');
  await expect(page).toHaveURL('https://idp.example/start');
  expect(requests).toEqual(['/gotrue/sso']);
});

test('an employee can select a different provider on a shared domain', async ({ page }) => {
  await page.getByRole('button', { name: 'Continue with SSO' }).click();
  const dialog = page.getByTestId('saml-login-dialog');
  const email = dialog.getByRole('textbox');

  await email.fill('employee@shared.example');
  await email.press('Enter');
  await expect(dialog.getByRole('radio')).toHaveCount(2);
  await dialog.getByRole('radio', { name: 'R&D' }).check();
  const request = page.waitForRequest('**/gotrue/sso');

  await page.getByRole('dialog').getByRole('button', { name: 'Continue', exact: true }).click();
  expect((await request).postDataJSON().provider_id).toBe(second.id);
  await expect(page).toHaveURL('https://idp.example/start');
});
