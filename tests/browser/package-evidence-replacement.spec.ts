import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { choosePackageById, downloadPackageExport, expandPackageTools, newPackage, openPackageWorkspace, packageSection, selectedPackageId, selectedPackageRevision } from './_helpers/packageWorkspace';
import type { ActionPackage } from '@/lib/actionPackages';

test('keeps separate receipts and replaces the orders from intake without removing the slot', async ({ page }) => {
  test.setTimeout(120_000);
  async function file(name: string) {
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText(name);
    return { name, mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) };
  }
  const receipts = await Promise.all(['Hotel A.pdf', 'Hotel B.pdf'].map(file));
  const additionalReceipt = await file('Hotel C.pdf');
  const documentReceipt = await file('Hotel D.pdf');
  const updatedReceipt = await file('Hotel B corrected.pdf');
  const orders = await file('Original orders.pdf'), corrected = await file('Amended orders.pdf');
  await page.goto('/');
  await page.getByRole('button', { name: 'Start writing' }).click();
  const workspace = await openPackageWorkspace(page);
  await newPackage(workspace); await expandPackageTools(workspace);
  await workspace.getByRole('button', { name: 'Start Okinawa TLA claim', exact: true }).click();
  await workspace.getByRole('button', { name: 'When was the lodging used?' }).click();
  const intake = workspace.getByRole('region', { name: 'Action intake', exact: true });
  const questions = intake.getByRole('region', { name: 'Intake questions' });
  await questions.getByLabel('When was the lodging used?').selectOption('departure');
  for (const question of ['Did you use off-base lodging?', 'Does your departure require a billeting or barracks letter?', 'Are you departing for separation processing?'])
    await questions.getByLabel(question).selectOption('false');
  const orderSlot = intake.getByLabel('PDF for Orders with applicable endorsements', { exact: true });
  const receiptSlot = intake.getByLabel('PDF for Itemized zero-balance lodging receipts', { exact: true });
  await orderSlot.setInputFiles(orders);
  await expect(intake.getByText('Staged · ' + orders.name, { exact: true })).toBeVisible();
  await receiptSlot.setInputFiles(receipts);
  await expect(intake.getByRole('button', { name: 'Remove Hotel B.pdf' })).toBeVisible();
  async function apply() {
    const revision = await selectedPackageRevision(workspace);
    await intake.getByRole('button', { name: 'Apply changes' }).click();
    await expect(workspace).not.toHaveAttribute('data-revision-id', revision);
  }
  async function originals() {
    const archive = JSON.parse((await downloadPackageExport(page, workspace, 'Export editable package', 'Download editable package')).toString()) as {
      package: ActionPackage; portableResources: { entries: { path: string; data: string }[] };
    };
    const revision = archive.package.revisions.find(item => item.id === archive.package.currentRevisionId)!;
    return revision.members.flatMap(member => member.kind === 'original' ? [{ id: member.id, revisionId: member.revisionId,
      name: member.original.name, data: archive.portableResources.entries.find(entry => entry.path === 'assets/' + member.original.id)?.data }] : []);
  }
  const expected = ({ name, buffer }: Awaited<ReturnType<typeof file>>) => ({ name, data: buffer.toString('base64') });
  await intake.getByRole('button', { name: 'Review changes' }).click();
  await apply();
  const id = await selectedPackageId(workspace);
  await page.reload();
  await openPackageWorkspace(page);
  if (await workspace.getAttribute('data-package-id') !== id) await choosePackageById(workspace, id);
  await packageSection(workspace, 'Overview');
  const edit = intake.getByRole('button', { name: 'Edit details' }); if (await edit.isVisible()) await edit.click();
  await expect(intake.getByText(/^Saved to package · Hotel /)).toHaveText(receipts.map(receipt => 'Saved to package · ' + receipt.name));
  await receiptSlot.setInputFiles(additionalReceipt);
  await expect(intake.getByText('Staged · ' + additionalReceipt.name, { exact: true })).toBeVisible();
  await intake.getByRole('button', { name: 'Review changes' }).click();
  await apply();
  await packageSection(workspace, 'Documents');
  const beforeAdd = await selectedPackageRevision(workspace);
  await workspace.getByLabel('Add files for Itemized zero-balance lodging receipts', { exact: true }).setInputFiles(documentReceipt);
  await expect(workspace).not.toHaveAttribute('data-revision-id', beforeAdd);
  const before = await originals();
  expect(before).toMatchObject([orders, ...receipts, additionalReceipt, documentReceipt].map(expected));

  await packageSection(workspace, 'Overview');
  if (await edit.isVisible()) await edit.click();
  await orderSlot.setInputFiles(corrected);
  await intake.getByRole('button', { name: 'Review changes' }).click();
  await expect(intake.getByText(/Replace Original orders.pdf with Amended orders.pdf/)).toBeVisible();
  await apply();
  const after = await originals();
  expect(after[0]).toMatchObject({ ...expected(corrected), id: before[0].id });
  expect(after[0].revisionId).not.toBe(before[0].revisionId);
  expect(after.slice(1)).toEqual(before.slice(1));

  await packageSection(workspace, 'Documents');
  const nav = workspace.getByRole('navigation', { name: 'Package documents' });
  await nav.getByRole('button', { name: /Hotel B.pdf/ }).click();
  const card = workspace.locator('li[data-selected="true"]');
  await card.getByText('Document details', { exact: true }).click();
  await card.getByLabel('Replace PDF in this slot').setInputFiles(updatedReceipt);
  const beforeReplaceReceipt = await selectedPackageRevision(workspace);
  await card.getByRole('button', { name: 'Replace PDF', exact: true }).click();
  await expect(workspace).not.toHaveAttribute('data-revision-id', beforeReplaceReceipt);
  const replaced = await originals();
  expect(replaced[2]).toMatchObject({ ...expected(updatedReceipt), id: after[2].id });
  expect(replaced[2].revisionId).not.toBe(after[2].revisionId);
  expect(replaced.filter(member => member.id !== after[2].id)).toEqual(after.filter(member => member.id !== after[2].id));
  await nav.getByRole('button', { name: /Hotel B.pdf/ }).click();
  const details = card.locator('details:not([open]) > summary').filter({ hasText: /^Document details$/ });
  if (await details.isVisible()) await details.click();
  await card.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(nav.getByRole('button', { name: /Hotel B.pdf/ })).toHaveCount(0);
  expect(await originals()).toEqual(replaced.filter(member => member.id !== after[2].id));
});
