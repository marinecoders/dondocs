import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FindReplaceModal } from '@/components/modals/FindReplaceModal';
import { useUIStore } from '@/stores/uiStore';
import { getSerializedSession, useDocumentStore } from '@/stores/documentStore';
import { captureDocumentScope, changeDocumentHistory, newCorrespondenceDocument, openFormInstance, useDocumentsStore } from '@/stores/documentsStore';
import { useFormStore } from '@/stores/formStore';
import { compileFormDefinition } from '@/services/forms/model';
import dd368Definition from '../../public/templates/dd/0368/2024-11-26/form.json';
import { fixtureInstance } from '../_helpers/formFixture';

beforeEach(() => {
  useDocumentsStore.setState({ docs: {}, trash: {}, currentId: null, baseline: null, hydrated: true });
  newCorrespondenceDocument();
  useUIStore.setState({ findReplaceOpen: true });
  useDocumentStore.getState().resetForm();
  useDocumentStore.setState({ documentCategory: 'correspondence', formType: 'navmc_10274', paragraphs: [{ text: 'Alpha alpha', header: 'Alpha', level: 0 }] });
  useDocumentStore.getState().setField('subject', 'Alpha letter');
  useFormStore.getState().clearNavmc10274();
  useFormStore.getState().clearNavmc11811();
});

async function enterSearch() {
  await userEvent.type(screen.getByLabelText('Find', { exact: true }), 'alpha');
  await userEvent.type(screen.getByLabelText('Replace with', { exact: true }), '$& done');
}

describe('find and replace scope', () => {
  it.each(['navmc_10274', 'navmc_118_11'] as const)('only changes active %s text and signatures', async (formType) => {
    useDocumentStore.setState({ documentCategory: 'forms', formType });
    useFormStore.getState().setNavmc10274Field('natureOfAction', 'Alpha action');
    useFormStore.getState().setNavmc11811Field('remarksText', 'Alpha remarks');
    useFormStore.getState().setNavmc10274Field('signatureBlocks', [{ name: 'Alpha', statement: 'Alpha approved' }]);
    useFormStore.getState().setNavmc11811Field('signatureBlocks', [{ name: 'Alpha', statement: 'Alpha acknowledged' }]);
    render(<FindReplaceModal />);
    await enterSearch();
    expect(screen.getByText('1 of 3')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    const forms = useFormStore.getState();
    const active = formType === 'navmc_10274' ? forms.navmc10274 : forms.navmc11811;
    expect(active.signatureBlocks[0].name).toBe('$& done');
    expect(active.signatureBlocks[0].statement).toContain('$& done');
    expect(formType === 'navmc_10274' ? forms.navmc10274.natureOfAction : forms.navmc11811.remarksText).toContain('$& done');
    expect(formType === 'navmc_10274' ? forms.navmc11811.remarksText : forms.navmc10274.natureOfAction).toContain('Alpha');
    expect(useDocumentStore.getState().formData.subject).toBe('Alpha letter');
    expect(useDocumentStore.getState().paragraphs[0].text).toBe('Alpha alpha');
    expect(screen.getByText('No matches')).toBeVisible();
  });

  it('replaces correspondence text and headings literally, preserving forms', async () => {
    useFormStore.getState().setNavmc10274Field('natureOfAction', 'Alpha action');
    render(<FindReplaceModal />);
    await enterSearch();
    await userEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    expect(useDocumentStore.getState().paragraphs[0]).toMatchObject({ text: '$& done $& done', header: '$& done' });
    expect(useDocumentStore.getState().formData.subject).toBe('$& done letter');
    expect(useFormStore.getState().navmc10274.natureOfAction).toBe('Alpha action');
  });

  it('keeps the selected match valid when replacing the last match', async () => {
    render(<FindReplaceModal />);
    await enterSearch();
    await userEvent.click(screen.getByRole('button', { name: 'Previous match' }));
    expect(screen.getByText('4 of 4')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(screen.getByText('3 of 3')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(screen.getByText('2 of 2')).toBeVisible();
  });

  it('searches and saves the active DD Form 368 answers without touching a saved NAVMC draft or its backing fields', async () => {
    const workspace = useDocumentsStore.getState();
    workspace.newDocument('navmc_10274');
    const navmcId = useDocumentsStore.getState().currentId!;
    useFormStore.getState().setNavmc10274Field('natureOfAction', 'NAVMC-ONLY control');
    workspace.syncCurrent();
    const answers = { unit: 'JASPERPROBE Unit', recruiter_name: 'JASPERPROBE Recruiter', approved: true };
    openFormInstance({ definition: compileFormDefinition(dd368Definition), answers, rows: {}, answerRevision: 0 });
    const dd368Id = useDocumentsStore.getState().currentId!;
    expect(dd368Id).not.toBe(navmcId);
    render(<FindReplaceModal />);
    const search = screen.getByLabelText('Find', { exact: true });
    await userEvent.type(search, 'navmc-only');
    expect(screen.getByText('No matches')).toBeVisible();
    await userEvent.clear(search);
    await userEvent.type(search, 'jasperprobe');
    expect(screen.getByText('1 of 2')).toBeVisible();
    await userEvent.type(screen.getByLabelText('Replace with'), '$& Maple');
    await userEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    expect(screen.getByRole('status')).toHaveTextContent('Replaced 2 matches.');
    const replaced = { unit: '$& Maple Unit', recruiter_name: '$& Maple Recruiter', approved: true };
    expect(getSerializedSession().genericForm?.answers).toEqual(replaced);
    expect(useFormStore.getState().navmc10274.natureOfAction).toBe('NAVMC-ONLY control');
    act(() => { expect(changeDocumentHistory('undo', captureDocumentScope())).toBe('applied'); });
    expect(getSerializedSession().genericForm?.answers).toEqual(answers);
    act(() => { expect(changeDocumentHistory('redo', captureDocumentScope())).toBe('applied'); });

    act(() => workspace.switchTo(navmcId));
    expect(useFormStore.getState().navmc10274.natureOfAction).toBe('NAVMC-ONLY control');
    act(() => workspace.switchTo(dd368Id));
    expect(getSerializedSession().genericForm?.answers).toEqual(replaced);
  });

  it('edits configured row text without substituting a matching choice identifier', async () => {
    const instance = fixtureInstance();
    instance.definition.rowGroups.roster.columns.date = { kind: 'text', label: 'Notes' };
    instance.answers = { name: 'YES', decision: 'yes' };
    instance.rows = { roster: [{ id: 'row-a', answers: { date: 'YES', grade: 'e1' } }] };
    openFormInstance(instance);
    render(<FindReplaceModal />);
    await userEvent.type(screen.getByLabelText('Find', { exact: true }), 'yes');
    expect(screen.getByText('1 of 2')).toBeVisible();
    await userEvent.type(screen.getByLabelText('Replace with'), 'Updated');
    await userEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    expect(getSerializedSession().genericForm).toMatchObject({
      answers: { name: 'Updated', decision: 'yes' },
      rows: { roster: [{ id: 'row-a', answers: { date: 'Updated', grade: 'e1' } }] },
    });
  });

  it('leaves native date controls out of free-text replacement', async () => {
    const instance = fixtureInstance();
    instance.answers.name = '2026 identifier';
    instance.rows = { roster: [{ id: 'row-a', answers: { date: '2026-12-03' } }] };
    openFormInstance(instance);
    render(<FindReplaceModal />);
    await userEvent.type(screen.getByLabelText('Find', { exact: true }), '2026');
    expect(screen.getByText('1 of 1')).toBeVisible();
    await userEvent.type(screen.getByLabelText('Replace with'), 'Updated');
    await userEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    expect(getSerializedSession().genericForm).toMatchObject({
      answers: { name: 'Updated identifier' },
      rows: { roster: [{ id: 'row-a', answers: { date: '2026-12-03' } }] },
    });
  });

  it('does not replace an authored letter when the query matches only part of its lowercase expansion', async () => {
    useDocumentStore.getState().updateParagraph(0, { text: 'İ! i?' });
    render(<FindReplaceModal />);
    await userEvent.type(screen.getByLabelText('Find', { exact: true }), 'i');
    expect(screen.getByText('1 of 1')).toBeVisible();
    await userEvent.type(screen.getByLabelText('Replace with'), 'X');
    await userEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    expect(useDocumentStore.getState().paragraphs[0].text).toBe('İ! X?');
  });

  it('supports Enter for both searching from a textbox and activating the focused Replace button', async () => {
    render(<FindReplaceModal />);
    await enterSearch();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByText('2 of 4')).toBeVisible();
    screen.getByRole('button', { name: 'Replace' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(useDocumentStore.getState().paragraphs[0].text).toBe('Alpha $& done');
    expect(screen.getByRole('status')).toHaveTextContent('Replaced 1 match.');
  });

  it.each([
    { source: 'İpek filed CORK?! and cork?, 🗂️ in the test.', query: 'cork?', sensitive: false, all: false, expected: 'İpek filed $& preserved! and cork?, 🗂️ in the test.' },
    { source: 'İpek filed CORK?! and 🗂️ CORK?, in the test.', query: 'cork?', sensitive: false, all: true, expected: 'İpek filed $& preserved! and 🗂️ $& preserved, in the test.' },
    { source: 'İpek filed CORK?! in the test.', query: 'CORK?', sensitive: true, all: true, expected: 'İpek filed $& preserved! in the test.' },
    { source: 'Ipek filed CORK?! in the test.', query: 'cork?', sensitive: false, all: true, expected: 'Ipek filed $& preserved! in the test.' },
    { source: 'İ! I?', query: 'i\u0307', sensitive: false, all: true, expected: '$& preserved! I?' },
  ])('preserves original UTF-16 boundaries for $source ($query, sensitive=$sensitive, all=$all)', async ({ source, query, sensitive, all, expected }) => {
    useDocumentStore.getState().updateParagraph(0, { text: source });
    render(<FindReplaceModal />);
    if (sensitive) await userEvent.click(screen.getByLabelText('Case sensitive'));
    await userEvent.type(screen.getByLabelText('Find', { exact: true }), query);
    await userEvent.type(screen.getByLabelText('Replace with'), '$& preserved');
    await userEvent.click(screen.getByRole('button', { name: all ? 'Replace All' : 'Replace' }));
    expect(useDocumentStore.getState().paragraphs[0].text).toBe(expected);
    act(() => { expect(changeDocumentHistory('undo', captureDocumentScope())).toBe('applied'); });
    expect(useDocumentStore.getState().paragraphs[0].text).toBe(source);
  });
});

it('identifies the active field and highlights the original text through navigation and replacement', async () => {
  useDocumentStore.getState().updateParagraph(0, { text: 'Fruit: lemon. Fruit: lime.', header: 'Fruit choices' });
  render(<FindReplaceModal />);
  await userEvent.type(screen.getByLabelText('Find', { exact: true }), 'fruit');
  expect(screen.getByText('Paragraph 1', { exact: true })).toBeVisible();
  const highlight = () => screen.getByText('Fruit', { selector: 'mark', exact: true });
  expect(highlight().parentElement).toHaveTextContent('Fruit: lemon. Fruit: lime.');
  expect(highlight().previousSibling).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Next match' }));
  expect(highlight().previousSibling?.textContent).toBe('Fruit: lemon. ');
  await userEvent.type(screen.getByLabelText('Replace with'), 'Snack');
  await userEvent.click(screen.getByRole('button', { name: /^Replace$/ }));
  expect(useDocumentStore.getState().paragraphs[0].text).toBe('Fruit: lemon. Snack: lime.');
  expect(screen.getByText('Paragraph 1 heading', { exact: true })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Previous match' }));
  expect(screen.getByText('Paragraph 1', { exact: true })).toBeVisible();
});

it('advances past new matches inside a replacement to the next original occurrence', async () => {
  useDocumentStore.getState().updateParagraph(0, { text: 'Apple pie. Apple tart.', header: '' });
  render(<FindReplaceModal />);
  await userEvent.type(screen.getByLabelText('Find', { exact: true }), 'apple');
  await userEvent.type(screen.getByLabelText('Replace with'), 'Apple and apple');
  await userEvent.click(screen.getByRole('button', { name: /^Replace$/ }));
  expect(screen.getByText('3 of 3')).toBeVisible();
  expect(screen.getByText('Apple', { selector: 'mark' }).nextSibling?.textContent).toBe(' tart.');
  await userEvent.click(screen.getByRole('button', { name: /^Replace$/ }));
  expect(useDocumentStore.getState().paragraphs[0].text).toBe('Apple and apple pie. Apple and apple tart.');
});

it('advances when the current match already has the replacement casing', async () => {
  useDocumentStore.getState().updateParagraph(0, { text: 'Apple pie. apple tart.', header: '' });
  render(<FindReplaceModal />);
  await userEvent.type(screen.getByLabelText('Find', { exact: true }), 'apple');
  await userEvent.type(screen.getByLabelText('Replace with'), 'Apple');
  await userEvent.click(screen.getByRole('button', { name: /^Replace$/ }));
  expect(screen.getByRole('status')).toHaveTextContent('No text changed.');
  expect(screen.getByText('2 of 2')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: /^Replace$/ }));
  expect(useDocumentStore.getState().paragraphs[0].text).toBe('Apple pie. Apple tart.');
});

it('stops at the end of a replacement pass before selecting newly inserted text', async () => {
  useDocumentStore.getState().updateParagraph(0, { text: 'Apple tart.', header: '' });
  render(<FindReplaceModal />);
  await userEvent.type(screen.getByLabelText('Find', { exact: true }), 'apple');
  await userEvent.type(screen.getByLabelText('Replace with'), 'Apple and apple');
  await userEvent.click(screen.getByRole('button', { name: /^Replace$/ }));
  expect(screen.getByText(/No later matches/)).toBeVisible();
  expect(screen.getByRole('button', { name: /^Replace$/ })).toBeDisabled();
  expect(useDocumentStore.getState().paragraphs[0].text).toBe('Apple and apple tart.');
  await userEvent.click(screen.getByRole('button', { name: 'Next match' }));
  expect(screen.getByText('1 of 2')).toBeVisible();
  expect(screen.getByRole('button', { name: /^Replace$/ })).toBeEnabled();
});
