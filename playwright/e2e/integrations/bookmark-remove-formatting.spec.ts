import { expect, fixturePath, snapshot, test, url } from '../../support/bookmark';

test('removing a named hyperlink keeps its text, formatting and comment anchor', async ({ page, integrationsURL }) => {
  const text = { text: 'Quarterly plan', bold: true, 'comment-ids': ['plan-discussion'] };
  const link = { ...text, href: url, link_name: text.text, is_page_link: true };
  const seed = { type: 'paragraph', data: {}, children: [{ type: 'text', children: [link] }] };

  await page.evaluate(() => localStorage.removeItem('image-fixture'));
  await page.goto(new URL(`${fixturePath}?seed=${encodeURIComponent(JSON.stringify(seed))}`, integrationsURL).href);
  const href = page.locator('.href-link');
  const leaves = async () => {
    const document = JSON.parse((await snapshot(page).textContent()) || '[]');
    const paragraph = document.find((node: { type: string; children: { children: { text: string }[] }[] }) =>
      node.type === 'paragraph' && node.children[0].children.some((leaf) => leaf.text === text.text)
    );

    return paragraph?.children[0].children;
  };

  await expect(href).toHaveText(text.text);
  await expect.poll(leaves).toEqual([link]);
  await href.hover();
  await page.getByTestId('inline-link-actions').getByRole('button', { name: 'Remove link' }).click();
  await expect(href).toHaveCount(0);
  await expect.poll(leaves).toEqual([text]);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(href).toHaveText(text.text);
  await expect.poll(leaves).toEqual([link]);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(leaves).toEqual([text]);
  await page.reload();
  await expect.poll(leaves).toEqual([text]);
  await expect(href).toHaveCount(0);
});
