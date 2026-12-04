import { expect, type Locator } from '@playwright/test';

export async function permanentlyDeleteTrashedDocument(trash: Locator, title?: string) {
  const page = trash.page();
  await expect(trash).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Documents', exact: true })).toBeHidden();
  await expect.poll(() => trash.evaluate(root => root.contains(document.activeElement))).toBe(true);
  await expect(trash.getByText('Loading packages…', { exact: true })).toBeHidden();
  const row = title ? trash.getByRole('listitem').filter({ hasText: title }) : trash;
  const action = { name: 'Delete permanently', exact: true };
  const remove = row.getByRole('button', action);
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await remove.tap();
  else await remove.click();
  const confirmation = page.getByRole('alertdialog', { name: 'Permanently delete this document?', exact: true });
  await confirmation.getByRole('button', action).click();
  await expect(confirmation).toBeHidden();
}
