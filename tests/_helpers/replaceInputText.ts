import { expect, type Locator } from '@playwright/test';

export async function replaceInputText(input: Locator, text: string): Promise<void> {
  await expect(input).toBeEditable();
  await input.click();
  await expect(input).toBeFocused();
  await input.press('ControlOrMeta+a');
  if (text) await input.page().keyboard.insertText(text);
  else await input.press('Backspace');
  await expect(input).toHaveValue(text);
}
