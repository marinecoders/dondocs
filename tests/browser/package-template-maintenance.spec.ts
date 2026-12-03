import { choosePackage, newPackage, openPackageDisclosure as expand, openPackageWorkspace, packageSection, selectedPackageRevision, showPackageLibrary } from './_helpers/packageWorkspace';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { replaceInputText } from '../_helpers/replaceInputText';
import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { compileFormDefinition } from '../../src/services/forms/model';
test.use({ serviceWorkers: 'block', trace: 'retain-on-first-failure', actionTimeout: 15_000 });
test.setTimeout(120_000);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
async function template(revision = '1') {
  const pdf = await PDFDocument.create(); pdf.addPage([612, 792]).drawText(`EXACT TEMPLATE BACKGROUND ${revision}`, { x: 40, y: 740, size: 14 });
  const bytes = Buffer.from(await pdf.save()), digest = sha(bytes);
  const definition = compileFormDefinition({ schemaVersion: 2, formId: 'maintenance_browser', label: 'Synthetic maintained form', definitionRevision: revision, templateRevision: digest, directory: 'maintenance-browser',
    pages: [{ file: 'page1.pdf', width: 612, height: 792, sha256: digest }], fields: { name: { kind: 'text', label: 'Fictional name', requiredAt: 'export' } },
    placements: [{ fieldId: 'name', page: 1, appearance: 'text', box: { left: 40, top: 690, width: 450, height: 24 } }], sections: [{ id: 'identity', title: 'Identity', fields: ['name'] }], rowGroups: {} });
  const session = { documentMode: 'compliant', documentCategory: 'forms', docType: 'naval_letter', formType: definition.formId, genericForm: { definition, answers: {}, rows: {}, answerRevision: 0 },
    formData: {}, paragraphs: [], references: [], enclosures: [], copyTos: [], distributions: [], endItems: [], publicationTables: {}, timestamp: 0 };
  return { kind: 'dondocs-package-template', version: 2, id: `synthetic_maintenance_${revision}`, name: `Synthetic maintained form ${revision}`, createdAt: 0,
    program: { revision, questions: [{ id: 'name', label: 'Fictional person', kind: 'text', required: true }], participantGroups: [], requirements: [] },
    members: [{ key: 'main', kind: 'native', label: 'Synthetic person form', role: 'basic-letter', required: true, draft: { kind: 'dondocs-draft', version: 2, documentKind: 'configured-form', ...session },
      pages: { 'page1.pdf': { name: 'page1.pdf', type: 'application/pdf', data: bytes.toString('base64') } }, links: [{ questionId: 'name', target: { kind: 'configured-form', formId: definition.formId, definitionRevision: revision, templateRevision: digest, definitionSha256: sha(Buffer.from(JSON.stringify(definition))), fieldId: 'name' }, format: 'field' }] }] };
}
async function importTemplate(container: Locator, value: Awaited<ReturnType<typeof template>>) {
  const library = await expand(container, 'Reusable package templates');
  const input = library.getByLabel('Import package template', { exact: true });
  await expect(input).toBeVisible();
  await expect(input).toBeEnabled();
  await input.setInputFiles({ name: `template-${value.program.revision}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
  await library.getByRole('checkbox', { name: /^I reviewed this template's retained text/ }).check(); await library.getByRole('button', { name: 'Import reviewed package template', exact: true }).click();
  const selected = library.getByLabel('Saved package templates', { exact: true }); await expect(selected.locator('option:checked')).toHaveText(value.name);
  const id = await selected.inputValue(); expect(id).toMatch(/^template_/); expect(id).not.toBe(value.id); return { ...value, id };
}
async function stored(page: Page, prefix: string) {
  return page.evaluate(async prefix => { const db = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open('dondocs'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); try { return await new Promise<Array<{ key: string; value: unknown }>>((resolve, reject) => { const tx = db.transaction('app', 'readonly'), request = tx.objectStore('app').getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`)); tx.oncomplete = () => resolve(request.result); tx.onerror = () => reject(tx.error); }); } finally { db.close(); } }, prefix);
}
for (const theme of ['light', 'dark', 'classic']) for (const width of [1440, 320]) {
  test(`template maintenance uses independent expectations and saves no sample person in ${theme} at ${width}px`, async ({ page, context }, info) => {
    await page.setViewportSize({ width, height: 950 }); await context.addInitScript(theme => { localStorage.setItem('browser-test-visitor', 'returning'); localStorage.setItem('dondocs_ui', JSON.stringify({ version: 1, state: { theme, editorLayout: 'focused' } })); }, theme);
    await page.goto('/');
    const dialog = await openPackageWorkspace(page);
    await newPackage(dialog);
    const original = await importTemplate(await expand(dialog, 'Saved templates and imports'), await template());
    await showPackageLibrary(dialog);
    const editor = await expand(await expand(dialog, 'Advanced'), 'Maintain package templates'); await editor.getByRole('button', { name: 'Refresh maintained template sources', exact: true }).click(); await editor.getByLabel('Maintainer template source', { exact: true }).selectOption(original.id); await editor.getByRole('button', { name: 'Edit a separate template revision', exact: true }).click();
    await editor.getByLabel('Maintained template name', { exact: true }).fill('Separately maintained qualification'); await editor.getByLabel('Maintained template revision', { exact: true }).fill('3');
    const contents = await expand(editor, 'Inspect retained starter text and assets'); await contents.getByRole('button', { name: 'Inspect Synthetic person form background page1.pdf', exact: true }).click(); await expect(contents.locator('canvas').first()).toBeVisible(); await contents.getByRole('button', { name: 'Close template asset preview', exact: true }).click();
    const scenarios = await expand(editor, 'Validate intake scenarios'); await scenarios.getByLabel('Fictional person', { exact: true }).fill('TEST SCENARIO PERSON');
    await scenarios.getByRole('button', { name: 'Add this expected scenario', exact: true }).click(); await scenarios.getByRole('button', { name: 'Validate template scenarios', exact: true }).click(); await expect(editor.getByText('Template is not ready to save.', { exact: true })).toBeVisible();
    await scenarios.getByRole('button', { name: 'Remove scenario 1', exact: true }).click(); await scenarios.getByRole('checkbox', { name: 'Expected document: Synthetic person form', exact: true }).check(); await scenarios.getByRole('button', { name: 'Add this expected scenario', exact: true }).click(); await scenarios.getByRole('button', { name: 'Validate template scenarios', exact: true }).click();
    await expect(editor.getByText('Scenarios passed; template ready for review.', { exact: true })).toBeVisible(); const save = editor.getByRole('button', { name: 'Save reviewed template revision', exact: true }); await expect(save).toBeDisabled(); await editor.getByRole('checkbox', { name: /^I reviewed all declarations/ }).check(); await save.click(); await expect(editor.getByText('Separate maintained template saved. Existing actions are unchanged.', { exact: true })).toBeVisible();
    const saved = await stored(page, 'package-template:'); expect(saved).toHaveLength(2); expect(JSON.stringify(saved)).not.toContain('TEST SCENARIO PERSON'); expect(saved.map(row => (row.value as { id: string }).id)).toContain(original.id); expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true); await editor.scrollIntoViewIfNeeded(); await page.screenshot({ path: info.outputPath(`template-maintenance-${theme}-${width}px.png`) });
  });
  test(`form definition and template membership upgrade separately and preserve newer values in ${theme} at ${width}px`, async ({ page, context }, info) => {
    await page.setViewportSize({ width, height: 950 }); await context.addInitScript(theme => { localStorage.setItem('browser-test-visitor', 'returning'); localStorage.setItem('dondocs_ui', JSON.stringify({ version: 1, state: { theme, editorLayout: 'focused' } })); }, theme);
    await page.goto('/');
    let dialog = await openPackageWorkspace(page);
    await newPackage(dialog);
    const original = await importTemplate(await expand(dialog, 'Saved templates and imports'), await template());
    let replacement = await template('2');
    const intake = dialog.getByRole('region', { name: 'Action intake', exact: true }); await expand(intake, 'Use a saved conditional template'); await intake.getByRole('button', { name: 'Load saved conditional templates', exact: true }).click(); await intake.getByRole('combobox', { name: /^Saved conditional template/ }).selectOption(original.id); await intake.getByRole('button', { name: 'Use selected conditional template', exact: true }).click();
    await intake.getByLabel('Package name', { exact: true }).fill('Independently upgraded action'); await intake.getByLabel('Fictional person', { exact: true }).fill('Alex Example'); await intake.getByRole('button', { name: 'Review changes', exact: true }).click(); await intake.getByRole('button', { name: /^(Create package|Apply changes)$/ }).click(); await expect(dialog.getByRole('heading', { name: 'Independently upgraded action', exact: true, level: 1 })).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-busy', 'false');
    const overview = dialog.getByRole('region', { name: 'Package overview', exact: true });
    const openSharedInformation = async () => (await expand(overview, 'Field links'))
      .getByRole('region', { name: 'Package information', exact: true });
    const information = await openSharedInformation();
    await information.getByRole('button', { name: 'Add shared value', exact: true }).click();
    const note = { label: 'Newer coordination note', value: 'Preserve this newer work' };
    await replaceInputText(information.getByLabel('Value label 2', { exact: true }), note.label);
    const noteField = information.getByLabel('Value 2', { exact: true });
    await replaceInputText(noteField, note.value);
    await information.getByRole('button', { name: /^(Review changes|Preview package changes)$/ }).click();
    const applyValues = information.getByRole('button', { name: 'Apply package changes', exact: true });
    await expect(applyValues).toBeVisible();
    const confirmValues = information.getByRole('checkbox', { name: /^I reviewed the package values, linked field changes/ });
    if (await confirmValues.isVisible()) await confirmValues.check();
    await applyValues.click();
    await expect(dialog).toHaveAttribute('aria-busy', 'false');
    const savedInformation = await openSharedInformation();
    await expect(savedInformation.getByText('Package changes saved as a new revision.', { exact: true })).toBeVisible();
    await expect(savedInformation.getByLabel('Value 2', { exact: true })).toHaveValue(note.value);

    const advanced = await expand(overview, 'Advanced');
    replacement = await importTemplate(advanced, replacement);
    const upgrades = await expand(advanced, 'Template and form upgrades');
    await upgrades.getByRole('button', { name: 'Refresh upgrade templates', exact: true }).click();
    await upgrades.getByLabel('Upgrade template source', { exact: true }).selectOption(replacement.id);
    await upgrades.getByRole('button', { name: 'Load upgrade declarations', exact: true }).click();
    const migrate = await expand(upgrades, 'Migrate one form definition'); await migrate.getByLabel('Form to upgrade', { exact: true }).selectOption({ label: 'Synthetic person form' }); await migrate.getByLabel('Upgraded form blueprint', { exact: true }).selectOption('main');
    for (const decision of await migrate.locator('select[aria-label^="Definition link decision"]').all()) await decision.selectOption('remap');
    await migrate.getByRole('checkbox', { name: /^Keep any signature answers/ }).check();
    await migrate.getByRole('button', { name: 'Preview form definition upgrade', exact: true }).click();
    await migrate.getByRole('checkbox', { name: /^I reviewed the exact definition/ }).check();
    const beforeFormUpgrade = await selectedPackageRevision(dialog);
    await migrate.getByRole('button', { name: 'Apply reviewed form definition upgrade', exact: true }).click();
    await expect(dialog).not.toHaveAttribute('data-revision-id', beforeFormUpgrade);
    await expect(upgrades.getByRole('button', { name: 'Load upgrade declarations', exact: true })).toBeVisible();
    await upgrades.getByRole('button', { name: 'Refresh upgrade templates', exact: true }).click();
    await upgrades.getByLabel('Upgrade template source', { exact: true }).selectOption(replacement.id);
    await upgrades.getByRole('button', { name: 'Load upgrade declarations', exact: true }).click();
    await upgrades.getByRole('checkbox', { name: /^Preserve unmapped answers/ }).check();
    await upgrades.getByRole('button', { name: 'Preview template adoption', exact: true }).click();
    await upgrades.getByRole('checkbox', { name: /^I reviewed the intake, document changes/ }).check();
    const beforeTemplateUpgrade = await selectedPackageRevision(dialog);
    await upgrades.getByRole('button', { name: 'Apply action changes', exact: true }).click();
    await expect(dialog).not.toHaveAttribute('data-revision-id', beforeTemplateUpgrade);
    await expect(upgrades.getByRole('button', { name: 'Apply action changes', exact: true })).not.toBeVisible();
    await page.reload(); dialog = await openPackageWorkspace(page);
    await choosePackage(dialog, 'Independently upgraded action');
    await packageSection(dialog, 'Overview');
    const records = await stored(page, 'action-package:');
    const value = records.find(row => (row.value as { name: string }).name === 'Independently upgraded action')!.value as {
      currentRevisionId: string;
      revisions: Array<{
        id: string;
        templateState: { upgrades: unknown[] };
        information: { facts: Array<{ label: string; value: string }> };
        members: Array<{ session: { genericForm: { definition: { definitionRevision: string }; answers: { name: string } } } }>;
      }>;
    };
    const current = value.revisions.find(item => item.id === value.currentRevisionId)!;
    expect(current.members[0].session.genericForm.definition.definitionRevision).toBe('2');
    expect(current.members[0].session.genericForm.answers.name).toBe('Alex Example');
    expect(current.templateState.upgrades).toHaveLength(1);
    for (const id of [beforeFormUpgrade, beforeTemplateUpgrade, current.id]) {
      const revision = value.revisions.find(item => item.id === id);
      expect(revision?.information.facts, `Saved coordination note in revision ${id}`)
        .toContainEqual(expect.objectContaining(note));
    }
    expect(value.revisions.length).toBeGreaterThan(2);
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await expect(dialog).toHaveAttribute('data-revision-id', current.id);
    const restoredUpgrades = await expand(await expand(overview, 'Advanced'), 'Template and form upgrades');
    const refresh = restoredUpgrades.getByRole('button', { name: 'Refresh upgrade templates', exact: true });
    await expect(refresh).toBeEnabled();
    await refresh.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`template-upgrades-${theme}-${width}px.png`) });
  });
}
