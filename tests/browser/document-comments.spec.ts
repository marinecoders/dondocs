import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { closeReviewRounds } from '../_helpers/closeReviewRounds';

test.use({ serviceWorkers: 'block' });
test.setTimeout(180_000);
const NOTE = 'REVIEW_ONLY_NOTE_9817 😀';
const BODY = 'PUBLIC LETTER BODY: confirm training requirements.';

async function openComments(page: Page) {
  await page.getByRole('button', { name: /^Comments(?: \(\d+\))?$/ }).click();
  return page.getByRole('dialog', { name: 'Document comments', exact: true });
}

for (const theme of ['light', 'dark', 'classic']) {
  test(`workspace review navigation preserves context and focus in ${theme}`, async ({ page }, info) => {
    await page.addInitScript(appearance => {
      localStorage.setItem('browser-test-visitor', 'returning');
      localStorage.setItem('dondocs_ui', JSON.stringify({ state: { theme: appearance, editorLayout: 'focused' }, version: 1 }));
    }, theme);
    await page.goto('/');
    const launcher = page.locator('header').getByRole('button', { name: 'Comments', exact: true });
    await expect(launcher).toBeVisible();
    await expect(page.getByRole('main').getByRole('button', { name: 'Comments', exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Document readiness' }).getByRole('button', { name: 'Packages', exact: true })).toHaveCount(0);
    const comments = await openComments(page);
    await expect(comments.getByLabel('Comment on', { exact: true })).toBeFocused();
    await comments.getByLabel('Reviewer name', { exact: true }).fill('Training reviewer');
    await comments.getByLabel('Comment', { exact: true }).fill('Synthetic navigation check.');
    await comments.getByRole('button', { name: 'Post comment', exact: true }).click();
    await comments.getByRole('button', { name: 'Close comments', exact: true }).click();
    const counted = page.locator('header').getByRole('button', { name: 'Comments (1)', exact: true });
    await expect(counted).toBeFocused();
    await page.screenshot({ path: info.outputPath(`workspace-${theme}.png`), scale: 'css' });
    await counted.click();
    await comments.getByRole('button', { name: 'Review rounds…', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Review rounds', exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await closeReviewRounds(page.getByRole('dialog', { name: 'Review rounds', exact: true }));
    await expect(counted).toBeFocused();

    const workspace = page.getByRole('button', { name: 'Open workspace', exact: true });
    const drawer = page.getByRole('dialog', { name: 'Documents', exact: true });
    const mobile = await workspace.isVisible();
    if (mobile) {
      await workspace.click();
      await expect(drawer).toBeVisible();
      await expect.poll(() => drawer.evaluate(root => root.contains(document.activeElement))).toBe(true);
    }
    const packages = (mobile ? drawer : page).getByRole('button', { name: 'Packages', exact: true });
    await expect(packages).toBeVisible();
    await page.screenshot({ path: info.outputPath(`navigation-${theme}.png`), scale: 'css' });
    await packages.click();
    const packageDialog = page.getByRole('dialog', { name: 'Action packages', exact: true });
    await expect(packageDialog).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await packageDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(mobile ? workspace : packages).toBeFocused();
    await expect(counted).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('a comment is enough to save a fresh draft through New document and reload', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('browser-test-visitor', 'returning');
    localStorage.setItem('dondocs_ui', JSON.stringify({ state: { theme: 'light', editorLayout: 'scroll' }, version: 1 }));
  });
  const note = 'COMMENT_ONLY_SAVED_WORK: draft the letter after this review.';
  const newDraft = async () => {
    await expect(page.getByRole('button', { name: /^(?:New document|Open workspace)$/ })).toBeVisible();
    const button = page.getByRole('button', { name: 'New document', exact: true });
    if (!await button.isVisible()) await page.getByRole('button', { name: 'Open workspace', exact: true }).click();
    await button.click();
    await page.getByRole('menuitem', { name: 'New correspondence', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Documents', exact: true })).toHaveCount(0);
  };
  const savedReviewId = () => page.evaluate(async value => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open('dondocs');
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    try {
      const records = await new Promise<Array<{ id: string; session: { reviewComments?: { threads: Array<{ messages: Array<{ text: string }> }> } } }>>((resolve, reject) => {
        const reading = db.transaction('documents', 'readonly').objectStore('documents').getAll();
        reading.onsuccess = () => resolve(reading.result);
        reading.onerror = () => reject(reading.error);
      });
      return records.find(record => record.session.reviewComments?.threads.some(thread => thread.messages.some(message => message.text === value)))?.id;
    } finally { db.close(); }
  }, note);
  await page.goto('/');
  await newDraft();
  let comments = await openComments(page);
  await comments.getByLabel('Reviewer name', { exact: true }).fill('Chief');
  await comments.getByLabel('Comment', { exact: true }).fill(note);
  await comments.getByRole('button', { name: 'Post comment', exact: true }).click();
  await comments.getByRole('button', { name: 'Close comments', exact: true }).click();
  await expect.poll(savedReviewId, { timeout: 15_000 }).toBeTruthy();
  const savedId = await savedReviewId();
  await page.reload();
  comments = await openComments(page);
  await expect(comments.getByRole('article', { name: 'Comment on Whole document', exact: true })).toContainText(note);
  await comments.getByRole('button', { name: 'Close comments', exact: true }).click();
  await newDraft();
  expect(await savedReviewId()).toBe(savedId);
});

test('comments survive editing, reload and draft transfer while clean Word and PDF omit review text', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    localStorage.setItem('browser-test-visitor', 'returning');
    localStorage.setItem('dondocs_ui', JSON.stringify({ state: { theme: 'light', editorLayout: 'scroll' }, version: 1 }));
  });
  await page.goto('/');
  await page.getByLabel('Import draft file').setInputFiles({ name: 'comments.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    documentMode: 'compliant', documentCategory: 'correspondence', docType: 'naval_letter',
    formData: { subject: 'ORIGINAL SUBJECT', from: 'Commanding Officer', to: 'Training Officer', date: '13 Nov 26', sigLast: 'DOE' },
    paragraphs: [{ text: BODY, level: 0 }], references: [], enclosures: [], copyTos: [], distributions: [],
  })) });
  await page.getByRole('button', { name: 'Open as new document', exact: true }).click();
  let comments = await openComments(page);
  await comments.getByLabel('Comment on', { exact: true }).selectOption('subject');
  await comments.getByLabel('Reviewer name', { exact: true }).fill('Chief');
  await comments.getByLabel('Comment', { exact: true }).fill(NOTE);
  await comments.getByRole('button', { name: 'Post comment', exact: true }).click();
  await expect(comments.getByRole('article', { name: 'Comment on Subject', exact: true })).toContainText(NOTE);
  await comments.getByRole('button', { name: 'Edit comment by Chief', exact: true }).click();
  await expect(comments.getByRole('button', { name: 'Save comment', exact: true })).toBeDisabled();
  await comments.getByRole('button', { name: 'Cancel edit', exact: true }).click();
  await comments.getByRole('button', { name: 'Close comments', exact: true }).click();
  await page.getByRole('textbox', { name: 'Subject', exact: true }).fill('LATER SUBJECT');
  comments = await openComments(page);
  await expect(comments.getByRole('article')).toContainText('changed after the comment');
  await comments.getByRole('button', { name: 'Reply', exact: true }).click();
  await comments.getByLabel('Reviewer name', { exact: true }).fill('Drafter');
  await comments.getByLabel('Reply', { exact: true }).fill('Updated without changing the original feedback.');
  await comments.getByRole('button', { name: 'Post reply', exact: true }).click();
  await comments.getByRole('button', { name: 'Resolve', exact: true }).click();
  await comments.getByRole('button', { name: 'Resolved (1)', exact: true }).click();
  expect(await comments.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('resolved-field-comment.png') });
  await comments.getByRole('button', { name: 'Close comments', exact: true }).click();
  await expect(page.locator('[title^="Saved "]').first()).toBeVisible({ timeout: 15_000 });
  await page.reload();
  comments = await openComments(page);
  await comments.getByRole('button', { name: 'Resolved (1)', exact: true }).click();
  await expect(comments.getByRole('article')).toContainText(NOTE);
  await expect(comments.getByRole('article')).toContainText('Updated without changing');
  await comments.getByRole('button', { name: 'Reopen', exact: true }).click();
  await comments.getByRole('button', { name: 'Close comments', exact: true }).click();

  const draftPending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Document actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export draft (.json)', exact: true }).click();
  const draft = JSON.parse(await readFile((await (await draftPending).path())!, 'utf8'));
  expect(draft.kind).toBe('dondocs-draft');expect(draft.version).toBe(2);
  expect(draft.reviewComments.threads[0].messages[0].text).toBe(NOTE);
  await page.getByLabel('Import draft file').setInputFiles({ name: 'returned-comments.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(draft)) });
  await page.getByRole('button', { name: 'Open as new document', exact: true }).click();
  comments = await openComments(page);
  await expect(comments.getByRole('article')).toContainText(NOTE);
  await comments.getByRole('button', { name: 'Close comments', exact: true }).click();

  const wordPending = page.waitForEvent('download', { predicate: download => download.suggestedFilename().endsWith('.docx') });
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Download Word (.docx)', exact: true }).click();
  const zip = await JSZip.loadAsync(await readFile((await (await wordPending).path())!));
  const xml = await zip.file('word/document.xml')!.async('string');
  expect(xml).toContain('PUBLIC LETTER BODY');expect(xml).not.toContain('REVIEW_ONLY_NOTE_9817');
  expect(xml).not.toContain('ORIGINAL SUBJECT');
  const commentsXml = await zip.file('word/comments.xml')?.async('string');
  if (commentsXml) {
    const count = await page.evaluate(value => new DOMParser().parseFromString(value, 'application/xml').getElementsByTagNameNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'comment').length, commentsXml);
    expect(count).toBe(0);expect(commentsXml).not.toContain('REVIEW_ONLY_NOTE_9817');
  }
  const bytes = await downloadPdf(page, testInfo.project.name);
  const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
  try {
    const pages: string[] = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const content = await (await pdf.getPage(index)).getTextContent();
      pages.push(content.items.map(item => 'str' in item ? item.str : '').join(' '));
    }
    const text = pages.join(' ').replace(/\s+/g, ' ');
    expect(text).toContain(BODY);expect(text).not.toContain('REVIEW_ONLY_NOTE_9817');expect(text).not.toContain('ORIGINAL SUBJECT');
  } finally { await pdf.destroy(); }
});

async function downloadPdf(page: Page, project: string): Promise<Uint8Array> {
  const preview = page.getByRole('button', { name: 'Preview', exact: true });
  let exportPdf: () => Promise<void>;
  if (await preview.getAttribute('aria-haspopup') === 'dialog') {
    await preview.click();
    const download = page.getByRole('dialog', { name: 'PDF preview', exact: true }).getByRole('button', { name: 'Download', exact: true });
    await expect(download).toBeVisible({ timeout: 60_000 });
    exportPdf = () => download.click();
  } else {
    if (await preview.getAttribute('aria-pressed') !== 'true') await preview.click();
    await expect(page.locator('.workspace-preview [title="Document preview"]').first()).toBeAttached({ timeout: 60_000 });
    exportPdf = async () => {
      await page.getByRole('button', { name: 'Download', exact: true }).click();
      await page.getByRole('menuitem', { name: /^Download PDF(?:\s|$)/ }).click();
    };
  }
  if (project === 'mobile-chrome-ios') {
    const opening = page.waitForEvent('popup');await exportPdf();const popup = await opening;
    try {
      await expect(popup.locator('iframe')).toHaveAttribute('src', /^data:application\/pdf;base64,/, { timeout: 30_000 });
      const saving = popup.waitForEvent('download');await popup.getByRole('link', { name: 'Download PDF', exact: true }).click();
      const download = await saving;expect(await download.failure()).toBeNull();return await readFile((await download.path())!);
    } finally { await popup.close(); }
  }
  const saving = page.waitForEvent('download');await exportPdf();const download = await saving;
  expect(await download.failure()).toBeNull();return await readFile((await download.path())!);
}
