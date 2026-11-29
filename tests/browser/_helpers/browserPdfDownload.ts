import { expect, type Page, type Download } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function readDownload(download: Download, filename: RegExp) {
  expect(await download.failure()).toBeNull();
  expect(download.suggestedFilename()).toMatch(filename);
  return readFile((await download.path())!);
}

/** Chrome on iOS opens a PDF preview tab before offering a download. */
export async function downloadBrowserPdf(page: Page, projectName: string, trigger: () => Promise<void>, filename: RegExp) {
  if (projectName !== 'mobile-chrome-ios') {
    const pending = page.waitForEvent('download');
    await trigger();
    return readDownload(await pending, filename);
  }

  const pending = page.waitForEvent('popup');
  await trigger();
  const popup = await pending;
  try {
    const frame = popup.locator('iframe');
    await expect(frame).toHaveAttribute('src', /^data:application\/pdf;base64,/, { timeout: 30_000 });
    const preview = Buffer.from((await frame.getAttribute('src'))!.split(',')[1], 'base64');
    const saving = popup.waitForEvent('download');
    await popup.getByRole('link', { name: 'Download PDF', exact: true }).click();
    const bytes = await readDownload(await saving, filename);
    expect(bytes).toEqual(preview);
    return bytes;
  } finally {
    await popup.close();
  }
}
