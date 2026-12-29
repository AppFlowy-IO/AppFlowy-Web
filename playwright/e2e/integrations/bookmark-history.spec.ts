import { test, expect, insert, block, more, snapshot } from '../../support/bookmark';

for (const trigger of ['six-dot', 'three-dot']) {
  for (const initial of ['bookmark', 'embed']) {
    test(`${trigger}: ${initial} conversion supports immediate keyboard Undo and Redo`, async ({ page }) => {
      await insert(page);
      if (initial === 'embed') {
        await (await more(page)).getByRole('button', { name: 'Convert to', exact: true }).hover();
        await page.getByTestId('bookmark-submenu').getByRole('button', { name: 'Embed', exact: true }).click();
        await expect(snapshot(page)).toContainText('"preview_type":"embed"');
      }
      await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
      await block(page).locator('textarea:not([aria-hidden])').pressSequentially('Keep this caption');
      await expect(snapshot(page)).toContainText('Keep this caption');
      const before = await snapshot(page).textContent();

      if (trigger === 'six-dot') {
        await block(page).hover();
        await page.getByTestId('drag-block').click();
      } else await more(page);
      await page.getByTestId('bookmark-menu').getByRole('button', { name: 'Convert to', exact: true }).hover();
      const target = initial === 'bookmark' ? 'Embed' : 'Bookmark';

      await page.getByTestId('bookmark-submenu').getByRole('button', { name: target, exact: true }).click();
      await expect(snapshot(page)).toContainText(`"preview_type":"${target.toLowerCase()}"`);
      const after = await snapshot(page).textContent();

      // Do not click/refocus the editor: the actual menu action owns the handoff.
      for (let cycle = 0; cycle < 2; cycle++) {
        await page.keyboard.press('ControlOrMeta+z');
        await expect(snapshot(page)).toHaveText(before!);
        if (initial === 'embed') await expect(block(page).locator('.bookmark-card')).toHaveClass(/bookmark-card-embed/);
        else await expect(block(page).locator('.bookmark-card')).not.toHaveClass(/bookmark-card-embed/);
        await page.keyboard.press('ControlOrMeta+Shift+z');
        await expect(snapshot(page)).toHaveText(after!);
        if (target === 'Embed') await expect(block(page).locator('.bookmark-card')).toHaveClass(/bookmark-card-embed/);
        else await expect(block(page).locator('.bookmark-card')).not.toHaveClass(/bookmark-card-embed/);
        await expect(block(page).locator('textarea:not([aria-hidden])')).toHaveValue('Keep this caption');
      }
      await page.reload();
      await expect(snapshot(page)).toHaveText(after!);
      await expect(block(page).locator('textarea:not([aria-hidden])')).toHaveValue('Keep this caption');
    });
  }
}

for (const trigger of ['six-dot', 'three-dot']) {
  test(`${trigger}: Page conversion keeps parent keyboard history and caption`, async ({ page }) => {
    await insert(page);
    await (await more(page)).getByRole('button', { name: 'Add caption', exact: true }).click();
    await block(page).getByRole('textbox', { name: 'Bookmark caption', exact: true }).pressSequentially('Child caption');
    await expect(snapshot(page)).toContainText('Child caption');
    const before = await snapshot(page).textContent();

    if (trigger === 'six-dot') {
      await block(page).hover();
      await page.getByTestId('drag-block').click();
    } else await more(page);
    await page.getByTestId('bookmark-menu').getByRole('button', { name: 'Turn into', exact: true }).hover();
    await page.getByTestId('bookmark-submenu').getByRole('button', { name: 'Page', exact: true }).click();
    await expect(snapshot(page)).toContainText('"type":"sub_page"');
    await expect(page.getByTestId('image-created-page')).toContainText('Child caption');
    await expect(page.getByTestId('image-opened-page')).toHaveText('');
    const after = await snapshot(page).textContent();

    for (let cycle = 0; cycle < 2; cycle++) {
      await page.keyboard.press('ControlOrMeta+z');
      await expect(snapshot(page)).toHaveText(before!);
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect(snapshot(page)).toHaveText(after!);
    }
    await page.reload();
    await expect(snapshot(page)).toHaveText(after!);
  });
}
