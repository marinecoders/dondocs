import { expect, test } from '@playwright/test';
import { PDFDocument, degrees } from 'pdf-lib';
import { signingPdfDownload } from '../_helpers/signingBrowser';

test.use({ serviceWorkers: 'block' });
test('retains manual positions across reload and exports real rotated PDF signature widgets', async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem('browser-test-visitor', 'returning'));
  const pdf = await PDFDocument.create();pdf.addPage([400, 600]).setRotation(degrees(90));
  await page.goto('/');
  async function open() { await page.getByRole('button', { name: 'Download', exact: true }).click();await page.getByRole('menuitem', { name: 'Signing workspace', exact: true }).click(); }
  await open();
  const dialog = page.getByRole('dialog', { name: 'Signing workspace', exact: true });
  await dialog.getByLabel('Open PDF').setInputFiles({ name: 'Synthetic.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
  await expect(dialog.getByText('Exact source PDF saved. Add the fields you need.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Add signature box', exact: true }).click();
  await dialog.getByLabel('Signer name', { exact: true }).fill('JANE EXAMPLE');
  await dialog.getByText('Exact position and size', { exact: true }).click();
  const boxButton = dialog.getByRole('button', { name: 'Select signature box for JANE EXAMPLE' });
  await boxButton.press('ArrowLeft');
  await expect(dialog.getByLabel('Left (%)', { exact: true })).toHaveValue('49.5');
  await boxButton.press('Shift+ArrowRight');
  await expect(dialog.getByLabel('Width (%)', { exact: true })).toHaveValue('30.5');
  await dialog.getByLabel('Left (%)', { exact: true }).fill('20');await dialog.getByLabel('Top (%)', { exact: true }).fill('30');
  await dialog.getByLabel('Width (%)', { exact: true }).fill('40');await dialog.getByLabel('Height (%)', { exact: true }).fill('10');
  await dialog.getByRole('button', { name: 'Save signature placement', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('Signature placement saved in this browser.');
  await page.reload();await open();
  await expect(dialog.getByLabel('Signer name', { exact: true })).toHaveValue('JANE EXAMPLE');
  await expect(dialog.getByLabel('Left (%)', { exact: true })).toHaveValue('20');
  await dialog.getByRole('combobox', { name: 'Signing preview zoom', exact: true }).selectOption('1.25');
  await expect(dialog.locator('canvas')).toBeVisible();
  await dialog.getByRole('checkbox').check();
  const delivered = await signingPdfDownload(page, info.project.name, () => dialog.getByRole('button', { name: 'Download PDF with signature boxes', exact: true }).click());
  const output = await PDFDocument.load(delivered);
  const fields = output.getForm().getFields();expect(fields).toHaveLength(1);expect(fields[0].getName()).toContain('JANE EXAMPLE');
  const rect = fields[0].acroField.getWidgets()[0].getRectangle();
  expect(rect.x).toBeCloseTo(120);expect(rect.y).toBeCloseTo(120);
  expect(rect.width).toBeCloseTo(40);expect(rect.height).toBeCloseTo(240);
});

test('draws a handwritten revision, reopens it and downloads its pixels without a companion', async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem('browser-test-visitor', 'returning'));
  const pdf = await PDFDocument.create(); pdf.addPage([300,400]).setRotation(degrees(90));
  await page.goto('/');
  const welcome = page.getByRole('button', { name: 'Start writing', exact: true });
  if (await welcome.isVisible()) await welcome.click();
  async function open() {
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Signing workspace', exact: true }).click();
  }
  await open();
  const workspace = page.getByRole('dialog', { name: 'Signing workspace', exact: true });
  await workspace.getByLabel('Open PDF', {exact:true}).setInputFiles({name:'Training.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())});
  await workspace.getByRole('button', { name:'Add signature box' }).click();
  await workspace.getByRole('button', { name:'Add handwritten signature' }).click();
  await workspace.getByRole('button',{ name:'Draw',exact:true }).click();
  const area = page.getByRole('application',{name:'Signature drawing area'});
  await area.focus(); await area.press('Space'); await area.press('ArrowRight'); await area.press('ArrowDown'); await area.press('Space');
  await page.getByRole('button',{name:'Use signature'}).click();
  await workspace.getByRole('button',{name:'Preview handwritten signature'}).click();
  await workspace.getByRole('button',{name:'Save handwritten revision',exact:true}).click();
  await expect(workspace.getByText('Handwritten revision saved in this browser.')).toBeVisible();
  await page.reload(); await open();
  await expect(workspace.getByRole('button', { name: 'Save handoff of original PDF' })).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'Download original PDF with signature boxes' })).toBeVisible();
  const bytes = await signingPdfDownload(page, info.project.name, () => workspace.getByRole('button',{name:'Download handwritten PDF 1'}).click());
  const reopened = await PDFDocument.load(bytes);
  expect(reopened.getForm().getFields()).toHaveLength(0);
  expect(reopened.getPage(0).node.Resources()?.toString()).toContain('/Image');
});

test('returns handwriting to its assigned page before collecting a signature', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('browser-test-visitor', 'returning'));
  const pdf = await PDFDocument.create();
  pdf.addPage([400, 600]);
  pdf.addPage([400, 600]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Signing workspace', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Signing workspace' });
  await dialog.getByLabel('Open PDF').setInputFiles({ name: 'Training.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
  await dialog.getByRole('button', { name: 'Add signature box', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Signing page', exact: true }).selectOption('1');
  await expect(dialog.getByRole('button', { name: 'Add handwritten signature' })).toHaveCount(0);
  await dialog.getByRole('button', { name: /Go to Signer 1.*page 1/ }).click();
  await expect(dialog.getByRole('button', { name: 'Select signature box for Signer 1' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Add handwritten signature' })).toBeEnabled();
});
