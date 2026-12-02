import { importSavedRequest } from './_helpers/retiredPackageFixtures';
import { replaceInputText } from '../_helpers/replaceInputText';
import { blockedPackagePdf, choosePackage, openPackageDisclosure, openPackageWorkspace, packageSection, packageVersion, preparePackageExport, selectedPackageRevision } from './_helpers/packageWorkspace';
import { expect, test, type Locator } from '@playwright/test';

test.use({ serviceWorkers: 'block', actionTimeout: 15_000 });
test.setTimeout(180_000);
function overview(dialog: Locator) {
  return dialog.getByRole('region', { name: 'Package overview', exact: true });
}
async function openInformation(dialog: Locator) {
  const panel = overview(dialog);
  const fieldLinks = panel.locator('summary:visible').filter({ hasText: /^Field links$/ });
  if (await fieldLinks.isVisible()) await openPackageDisclosure(panel, 'Field links');
  const information = panel.getByRole('region', { name: /^(Details|Package information)$/ });
  await expect(information).toBeVisible();
  const details = information.getByRole('button', { name: 'Field links and other details', exact: true });
  if (await details.isVisible() && await details.getAttribute('aria-expanded') === 'false') await details.click();
  return information;
}
async function openRelationships(dialog: Locator) {
  const advanced = await openPackageDisclosure(overview(dialog), 'Advanced');
  const disclosure = await openPackageDisclosure(advanced, 'Consistency checks');
  const relationships = disclosure.getByRole('region', { name: 'Package relationships', exact: true });
  await expect(relationships).toBeVisible();
  return relationships;
}
async function saveInformation(dialog: Locator) {
  const information = await openInformation(dialog);
  await information.getByRole('button', { name: /^(Review changes|Preview package changes)$/ }).click();
  await expect(information.getByRole('button', { name: 'Apply package changes', exact: true })).toBeVisible(); if (await information.getByRole('checkbox', { name: /^I reviewed the package values, linked field changes/ }).isVisible()) await information.getByRole('checkbox', { name: /^I reviewed the package values, linked field changes/ }).check();
  await information.getByRole('button', { name: 'Apply package changes', exact: true }).click();
  await expect(dialog).toHaveAttribute('aria-busy', 'false');
  await expect((await openInformation(dialog)).getByText('Package changes saved as a new revision.', { exact: true })).toBeVisible();
}
async function saveRelationships(relationships: Locator) {
  await relationships.getByRole('button', { name: 'Review relationship changes', exact: true }).click();
  await relationships.getByRole('checkbox', { name: /^I reviewed the relationship declarations/ }).check();
  await relationships.getByRole('button', { name: 'Save relationship changes', exact: true }).click();
  await expect(relationships.getByText('Showing saved relationship declarations.', { exact: true })).toBeVisible();
}

for (const theme of ['light', 'dark', 'classic']) for (const width of [1440, 320]) test(`declared relationships gate package output and preserve scoped exceptions in ${theme} at ${width}px`, async ({ page, context }, info) => {
  await page.setViewportSize({ width, height: width === 320 ? 850 : 1000 });
  await context.addInitScript(value => {
    localStorage.setItem('browser-test-visitor', 'returning');
    localStorage.setItem('dondocs_ui', JSON.stringify({ version: 1, state: { theme: value, editorLayout: 'focused' } }));
  }, theme);
  await page.goto('/');
  let dialog = await openPackageWorkspace(page);
  await importSavedRequest(dialog);
  const information = await openInformation(dialog);
  await expect(information.getByLabel('Value label 1', { exact: true })).toBeVisible();
  const first = await information.getByLabel(/^Value label \d+$/).count() + 1;
  for (const [offset, label, value] of [[0, 'Start date', '2026-11-19'], [1, 'End date', '2026-11-17']] as const) {
    await information.getByRole('button', { name: 'Add shared value', exact: true }).click();
    await information.getByLabel(`Value label ${first + offset}`, { exact: true }).fill(label);
    await information.getByLabel(`Value kind ${first + offset}`, { exact: true }).selectOption('date');
    await information.getByLabel(`Value ${first + offset}`, { exact: true }).fill(value);
  }
  await saveInformation(dialog);
  let relationships = await openRelationships(dialog);
  await openPackageDisclosure(relationships, 'Add a relationship');
  await relationships.getByLabel('New relationship label', { exact: true }).fill('Action dates');
  await relationships.getByRole('combobox', { name: /^Relationship type/ }).selectOption('date-on-or-before');
  await relationships.getByRole('combobox', { name: /^First package value/ }).selectOption({ label: 'Package · Start date' });
  await relationships.getByRole('combobox', { name: /^Second package value/ }).selectOption({ label: 'Package · End date' });
  await relationships.getByRole('button', { name: 'Add relationship to changes', exact: true }).click();
  await saveRelationships(relationships);
  const conflictedRevision = await selectedPackageRevision(dialog);
  await relationships.getByRole('button', { name: 'Check declared relationships', exact: true }).click();
  await expect(relationships.getByText(/conflict: The first date is later than the second date/)).toBeVisible();
  await relationships.getByRole('button', { name: /Inspect Package · End date for Action dates/ }).click();
  await expect(information.locator('legend').filter({ hasText: /^End date$/ })).toBeFocused();
  await expect(await blockedPackagePdf(dialog)).toContainText('Action dates');
  await packageSection(dialog, 'Review');
  await dialog.getByRole('button', { name: 'New review copy', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Action dates: The first date is later than the second date.');
  await expect(dialog.getByRole('button', { name: /^Open review / })).toHaveCount(0);
  await packageSection(dialog, 'Overview');
  relationships = await openRelationships(dialog);
  await relationships.getByLabel('Exception reason for Action dates', { exact: true }).fill('Fictional example: approved local date exception for this training scenario.');
  await relationships.getByRole('button', { name: 'Add exception to changes', exact: true }).click();
  await saveRelationships(relationships);
  await page.reload(); dialog = await openPackageWorkspace(page);
  await choosePackage(dialog, 'Request: Attend training');
  relationships = await openRelationships(dialog);
  await relationships.getByRole('button', { name: 'Check declared relationships', exact: true }).click();
  await expect(relationships.getByText(/^excepted:/)).toBeVisible();
  const exceptionRevision = await selectedPackageRevision(dialog);
  expect(exceptionRevision).not.toBe(conflictedRevision);
  await preparePackageExport(dialog, 'pdf', false);
  await expect(dialog.getByRole('button', { name: 'Download PDF', exact: true })).toBeEnabled();
  if (await dialog.getByRole('checkbox', { name: /^I reviewed every included member, privacy findings/ }).isVisible()) await dialog.getByRole('checkbox', { name: /^I reviewed every included member, privacy findings/ }).check();
  await expect(dialog.getByRole('button', { name: 'Download PDF', exact: true })).toBeEnabled();
  await packageSection(dialog, 'Review');
  await dialog.getByRole('button', { name: 'New review copy', exact: true }).click();
  await expect(dialog.getByText('Reviewing exact saved package revision', { exact: true })).toBeVisible();
  await packageSection(dialog, 'Overview');
  relationships = await openRelationships(dialog);
  await expect(relationships.getByRole('textbox', { name: 'Relationship label 1' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Back to current package', exact: true }).click();
  await packageSection(dialog, 'Overview');
  await packageVersion(dialog, conflictedRevision);
  relationships = await openRelationships(dialog);
  await relationships.getByRole('button', { name: 'Check declared relationships', exact: true }).click();
  await expect(relationships.getByText(/^conflict:/)).toBeVisible();
  await packageSection(dialog, 'Overview');
  relationships = await openRelationships(dialog);
  await expect(relationships.getByRole('textbox', { name: 'Relationship label 1' })).toBeDisabled();
  await packageVersion(dialog, exceptionRevision);
  await expect(dialog).toHaveAttribute('data-revision-id', exceptionRevision);
  const startDate = (await openInformation(dialog)).getByLabel(`Value ${first}`, { exact: true });
  await expect(startDate).toHaveValue('2026-11-19');
  await replaceInputText(startDate, '2026-11-20');
  await saveInformation(dialog);
  await relationships.getByRole('button', { name: 'Check declared relationships', exact: true }).click();
  await expect(relationships.getByText('The saved exception does not apply to these current values.', { exact: true })).toBeVisible();
  await expect(await blockedPackagePdf(dialog)).toContainText('Action dates');
  await packageSection(dialog, 'Overview');
  relationships = await openRelationships(dialog);
  await relationships.getByRole('textbox', { name: 'Relationship label 1' }).fill('Unsaved label');
  await expect(dialog.getByRole('button', { name: 'Continue editing', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(relationships.getByRole('textbox', { name: 'Relationship label 1' })).toHaveValue('Unsaved label');
  await relationships.getByRole('button', { name: 'Discard relationship changes', exact: true }).click();
  await expect(relationships.getByRole('textbox', { name: 'Relationship label 1' })).toHaveValue('Action dates');
  await relationships.getByRole('button', { name: 'Check declared relationships', exact: true }).click();
  await relationships.getByText('The saved exception does not apply to these current values.', { exact: true }).scrollIntoViewIfNeeded();
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath(`package-relationships-${theme}-${width}px.png`) });
});
