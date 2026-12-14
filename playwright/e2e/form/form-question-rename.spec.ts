import { expect, test } from '@playwright/test';

import { addFormQuestion, openFormPreview, signInAndAddFormViewViaTabBar } from '../../support/form-test-helpers';
import { FormSelectors, GridFieldSelectors } from '../../support/selectors';
import { generateRandomEmail } from '../../support/test-config';

test('editing a question title renames the same property in Responses and Preview', async ({ page, request }) => {
  await signInAndAddFormViewViaTabBar(page, request, generateRandomEmail());
  await addFormQuestion(page, 'RichText');
  const card = FormSelectors.questionCards(page).last();
  const heading = card.getByRole('heading');
  const original = (await heading.innerText()).replace(/\s*\(Text\)$/, '');
  const responses = page.getByRole('tab', { name: 'Responses', exact: true });
  const builder = page.getByRole('tab', { name: 'Form builder', exact: true });

  await responses.click();
  const headers = GridFieldSelectors.allFieldHeaders(page);
  const originalHeader = headers.filter({ hasText: original }).last();

  await expect(originalHeader).toBeVisible();
  const headerTestId = (await originalHeader.getAttribute('data-testid'))!;

  await builder.click();
  await heading.click();
  const input = card.getByRole('textbox');

  await expect(input).toBeFocused();
  await expect(input).toHaveValue(original);
  await input.press('ControlOrMeta+A');
  await input.pressSequentially('Discarded draft');
  await input.press('Escape');
  await expect(heading).toHaveText(`${original} (Text)`);

  await heading.click();
  await input.press('ControlOrMeta+A');
  await input.pressSequentially('First draft');
  await input.press('Enter');
  await expect(heading).toHaveText('First draft (Text)');

  await heading.click();
  await expect(input).toHaveValue('First draft');
  await input.press('ControlOrMeta+A');
  await input.pressSequentially('What worked well?');
  await responses.click();
  const renamedHeader = page.getByTestId(headerTestId).last();

  await renamedHeader.hover();
  await expect(renamedHeader).toBeInViewport();
  await expect(renamedHeader).toHaveText('What worked well?');
  await expect(headers.filter({ hasText: original })).toHaveCount(0);
  await builder.click();
  await page.reload();
  await expect(heading).toHaveText('What worked well? (Text)');
  await openFormPreview(page);
  const preview = FormSelectors.previewDialog(page);
  const previewTitle = preview.getByRole('heading', { name: 'What worked well? (Text)' });

  await expect(previewTitle).toBeVisible();
  await previewTitle.click();
  await expect(previewTitle).toBeVisible();
  await expect(previewTitle.getByRole('textbox')).toHaveCount(0);
  await expect(previewTitle.getByRole('button')).toHaveCount(0);
});
