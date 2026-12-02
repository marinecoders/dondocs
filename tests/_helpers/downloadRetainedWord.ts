import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

export async function downloadRetainedWord(page: Page) {
  const source = page.getByRole('complementary', { name: 'Retained Word source', exact: true });
  const save = source.getByRole('button', { name: 'Save original Word file', exact: true });
  const pending = page.waitForEvent('download', { timeout: 90_000 });
  await source.getByRole('button', { name: 'Download original Word file', exact: true }).click();
  const result = await Promise.race([pending, save.waitFor({ timeout: 90_000 }).then(() => null)]);
  if (!result) await save.click();
  const file = result ?? await pending;
  expect(await file.failure()).toBeNull();
  return readFile((await file.path())!);
}
