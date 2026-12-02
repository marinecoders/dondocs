import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

export async function downloadRetainedWord(page: Page) {
  const source = page.getByRole('complementary', { name: 'Retained Word source', exact: true });
  const prepare = source.getByRole('button', { name: 'Download original Word file', exact: true });
  const save = source.getByRole('button', { name: 'Save original Word file', exact: true });
  await expect(prepare).toBeEnabled();
  await prepare.focus();
  await expect(prepare).toBeFocused();
  const pending = page.waitForEvent('download', { timeout: 90_000 });
  const [result] = await Promise.all([
    Promise.race([pending, save.waitFor({ timeout: 90_000 }).then(() => null)]),
    prepare.press('Enter'),
  ]);
  if (!result) {
    await expect(save).toBeEnabled();
    await save.press('Enter');
  }
  const file = result ?? await pending;
  expect(await file.failure()).toBeNull();
  return readFile((await file.path())!);
}
