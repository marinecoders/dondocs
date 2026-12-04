import { expect, type Locator } from '@playwright/test';

export async function replaceParagraphText(paragraph: Locator, text: string): Promise<void> {
  await paragraph.click();
  await expect(paragraph).toBeFocused();
  await paragraph.evaluate(element => {
    // Select the whole editor, including text split across multiple lines or marks.
    const selection = window.getSelection();
    if (!selection) throw new Error('The browser selection is unavailable.');
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  if (text) await paragraph.page().keyboard.insertText(text);
  else await paragraph.press('Backspace');
  await expect(paragraph).toHaveText(text);
}
