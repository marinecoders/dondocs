import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { BlockParagraphsEditor } from '@/components/editor/BlockParagraphsEditor';
import { ClassificationSection } from '@/components/editor/ClassificationSection';
import { PublicationPortionField } from '@/components/editor/PublicationPortionField';
import { TooltipProvider } from '@/components/ui/tooltip';
import { getExportDeploymentPolicy } from '@/config/classification';
import { useDocumentStore } from '@/stores/documentStore';

afterEach(() => vi.unstubAllGlobals());

it('shares a refreshed deployment allowlist while preserving imported and unmarked portions', async () => {
  const user = userEvent.setup();
  const fetchPolicy = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    maxLevel: 'secret', allowedLevels: ['unclassified', 'secret'],
  })));
  vi.stubGlobal('fetch', fetchPolicy);
  await getExportDeploymentPolicy(undefined, true);
  useDocumentStore.getState().resetForm();
  const { formData } = useDocumentStore.getState();
  useDocumentStore.setState({
    formData: { ...formData, classLevel: 'custom' },
    paragraphs: [
      { id: 'unmarked', text: 'Unmarked example', level: 0 },
      { id: 'imported', text: 'Imported example', level: 0, portionMarking: 'C', figure: { portionMarking: 'FOUO' } },
    ],
  });
  const onPublicationChange = vi.fn();
  render(<TooltipProvider>
    <ClassificationSection />
    <BlockParagraphsEditor />
    <PublicationPortionField label="Publication marking" value="C" onChange={onPublicationChange} />
  </TooltipProvider>);

  await user.click(screen.getByRole('button', { name: /Portion marking: Unmarked/ }));
  expect(screen.getByRole('menuitemradio', { name: 'Unmarked' })).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('menuitemradio', { name: '(S) Secret' })).toBeVisible();
  expect(screen.queryByRole('menuitemradio', { name: /Confidential/ })).toBeNull();
  await user.click(screen.getByRole('menuitemradio', { name: '(U) Unclassified' }));
  expect(useDocumentStore.getState().paragraphs[0].portionMarking).toBe('U');
  await user.click(screen.getByRole('button', { name: 'Portion marking: Unclassified. Change' }));
  await user.click(screen.getByRole('menuitemradio', { name: 'Unmarked' }));
  expect(useDocumentStore.getState().paragraphs[0].portionMarking).toBeUndefined();
  expect(screen.getByRole('button', { name: /Portion marking: Confidential.*Outside/ })).toBeVisible();

  const graphic = screen.getByRole('combobox', { name: 'Graphic portion marking' });
  expect(graphic).toHaveValue('FOUO');
  expect(within(graphic).getByRole('option', { name: /FOUO.*Unavailable/ })).toBeDisabled();
  const publication = screen.getByRole('combobox', { name: 'Publication marking' });
  expect(publication).toHaveValue('C');
  expect(within(publication).getByRole('option', { name: /C.*Unavailable/ })).toBeDisabled();

  await user.click(screen.getByText('Classification', { exact: true }));
  expect(await screen.findByText(/Paragraph or graphic markings outside.*\(C\), \(FOUO\)/)).toBeVisible();
  await user.click(screen.getByRole('combobox', { name: 'Classification Level' }));
  expect(screen.getByRole('option', { name: 'SECRET', exact: true })).toBeVisible();
  expect(screen.queryByRole('option', { name: 'CONFIDENTIAL', exact: true })).toBeNull();
  await user.keyboard('{Escape}');

  fetchPolicy.mockResolvedValue(new Response(JSON.stringify({
    maxLevel: 'confidential', allowedLevels: ['unclassified', 'cui', 'confidential'],
  })));
  await act(async () => { await getExportDeploymentPolicy(undefined, true); });
  expect(screen.getByRole('button', { name: 'Portion marking: Confidential. Change' })).toBeVisible();
  expect(within(graphic).queryByRole('option', { name: '(S)' })).toBeNull();
  expect(within(graphic).getByRole('option', { name: '(FOUO)' })).toBeDisabled();
  expect(within(publication).getByRole('option', { name: 'C', exact: true })).toBeEnabled();
  expect(useDocumentStore.getState().paragraphs[1]).toMatchObject({ portionMarking: 'C', figure: { portionMarking: 'FOUO' } });
});
