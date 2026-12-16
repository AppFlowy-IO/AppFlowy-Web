import type { Page } from '@playwright/test';

export function seedOutlineExpansion(page: Page, workspaceId: string, ids: string[]) {
  return page.evaluate(({ key, ids }) => {
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(ids.map((id) => [id, true]))));
  }, { key: `outline_expanded_${workspaceId}`, ids });
}

export function readOutlineExpansion(page: Page, workspaceId: string): Promise<Record<string, boolean>> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), `outline_expanded_${workspaceId}`);
}
