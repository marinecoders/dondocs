import { expect, type Locator } from '@playwright/test';

export async function replaceParagraphText(paragraph: Locator, text: string): Promise<void> {
  // Fill selects the entire editable region even when the paragraph wraps.
  await paragraph.fill(text);
  await expect(paragraph).toHaveText(text);
}
