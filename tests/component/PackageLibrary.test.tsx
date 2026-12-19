import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PackageLibrary } from '@/components/PackageLibrary';
import type { ActionPackage } from '@/lib/actionPackages';

const make = (id: string, value: string): ActionPackage => ({
    id, kind: 'dondocs-action-package-record', version: 1, name: 'Request', sequence: 0, archived: false, currentRevisionId: id,
    revisions: [{ id, createdAt: 1, members: [], outputs: [], information: { version: 1, participants: [],
      facts: [{ id: 'reference', kind: 'identifier', label: 'Case reference', source: { kind: 'entered' }, value }] } }],
  });

it('distinguishes identically named packages by their current case reference', () => {
  const onOpen = vi.fn(), onContinue = vi.fn();
  const first = make('first', 'TRAIN-01'), second = make('second', 'TRAIN-02');
  const location = {version: 1, packageId: 'second', revisionId: 'second', memberId: null, section: 'review'} as const;
  const view = render(<PackageLibrary lastWorkspace={location} onContinue={onContinue} records={[first, second]} loaded disabled={false} onOpen={onOpen} onCreate={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Continue Request · TRAIN-02' }));
  expect(onContinue).toHaveBeenCalledWith(second, location);
  expect(screen.getByText('Review')).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'train-02' } });
  const match = within(screen.getByRole('list', { name: 'Saved packages' })).getByRole('button', { name: /Case reference TRAIN-02/ });
  expect(match).toHaveTextContent('TRAIN-02');
  fireEvent.click(match);
  expect(onOpen).toHaveBeenCalledWith(second);
  const newer = make('second-new', 'TRAIN-03').revisions[0];
  const updated = { ...second, currentRevisionId: newer.id, revisions: [...second.revisions, newer] };
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
  view.rerender(<PackageLibrary lastWorkspace={location} onContinue={onContinue} records={[updated]} loaded disabled={false} onOpen={onOpen} onCreate={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Continue Request · TRAIN-02' })).toBeVisible();
  expect(screen.getByText('Review · Saved version 1')).toBeVisible();
  expect(within(screen.getByRole('list', { name: 'Saved packages' })).getByRole('button', { name: /Case reference TRAIN-03/ })).toHaveTextContent('TRAIN-03');
});

it('offers the earliest open task only on an active package', () => {
  const record = make('open', 'TRAIN-01');
  record.revisions[0].work = { version: 1, tasks: [
    { id: 'done', title: 'Filed', status: 'complete' },
    { id: 'later', title: 'File copy', status: 'pending' },
    { id: 'first', title: 'Check enclosure', status: 'pending', dueDate: '2026-11-30' },
  ] };
  const onNextAction = vi.fn();
  const props = { records: [record], loaded: true, disabled: false, onOpen: vi.fn(), onCreate: vi.fn(), onNextAction };
  const view = render(<PackageLibrary {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Check enclosure' }));
  expect(onNextAction).toHaveBeenCalledWith(record, undefined);
  view.rerender(<PackageLibrary {...props} records={[{ ...record, archived: true }]} />);
  expect(screen.queryByRole('button', { name: 'Check enclosure' })).toBeNull();
});

it('keeps the empty library focused on creating the first package', () => {
  const onCreate = vi.fn();
  render(<PackageLibrary records={[]} loaded disabled={false} onOpen={vi.fn()} onCreate={onCreate} />);
  fireEvent.click(screen.getByRole('button', { name: 'New package' }));
  expect(onCreate).toHaveBeenCalledOnce();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.queryByRole('searchbox')).toBeNull();
});

it('confirms the selected case before moving either of two identically named packages to Trash', async () => {
  const user = userEvent.setup();
  const first = make('first', 'TRAIN-01'), second = make('second', 'TRAIN-02');
  const onTrash = vi.fn();
  render(<PackageLibrary records={[first, second]} loaded disabled={false} onOpen={vi.fn()} onCreate={vi.fn()} onTrash={onTrash} />);
  await user.click(screen.getByRole('button', { name: 'Actions for Request · TRAIN-02' }));
  await user.click(screen.getByRole('menuitem', { name: 'Move to Trash' }));
  const confirmation = await screen.findByRole('alertdialog', { name: 'Move “Request · TRAIN-02” to Trash?' });
  expect(onTrash).not.toHaveBeenCalled();
  await user.click(within(confirmation).getByRole('button', { name: 'Move to Trash' }));
  expect(onTrash).toHaveBeenCalledExactlyOnceWith(second);
});

it('keeps the create and import actions together through empty, loading and busy states', () => {
  const onCreate = vi.fn(), onImport = vi.fn();
  const props = { records: [], onOpen: vi.fn(), onCreate, onImport };
  const view = render(<PackageLibrary {...props} loaded={false} disabled={false} />);
  const create = screen.getByRole('button', { name: 'New package' });
  const load = screen.getByRole('button', { name: 'Import package' });
  expect(create).toBeDisabled();
  expect(load).toBeDisabled();

  view.rerender(<PackageLibrary {...props} loaded disabled={false} />);
  const explanation = screen.getByText(/Keep the documents and supporting files/);
  expect(explanation.parentElement).toContainElement(create);
  expect(create.parentElement).toContainElement(load);
  fireEvent.click(create);
  fireEvent.click(load);
  expect(onCreate).toHaveBeenCalledOnce();
  expect(onImport).toHaveBeenCalledOnce();

  view.rerender(<PackageLibrary {...props} loaded disabled />);
  expect(create).toBeDisabled();
  expect(load).toBeDisabled();
});

it('clears hidden filters when the library becomes empty and preserves them while reloading', () => {
  const initial = make('first', 'TRAIN-01');
  const props = { loaded: true, disabled: false, onOpen: vi.fn(), onCreate: vi.fn() };
  const view = render(<PackageLibrary {...props} records={[initial]} />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'TRAIN-01' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'Archived' } });

  view.rerender(<PackageLibrary {...props} loaded={false} records={[]} />);
  view.rerender(<PackageLibrary {...props} records={[initial]} />);
  expect(screen.getByRole('searchbox')).toHaveValue('TRAIN-01');
  expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('Archived');

  view.rerender(<PackageLibrary {...props} records={[]} />);
  expect(screen.queryByRole('searchbox')).toBeNull();
  view.rerender(<PackageLibrary {...props} records={[make('second', 'TRAIN-02')]} />);
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('All packages');
  expect(screen.getByRole('button', { name: /Case reference TRAIN-02/ })).toBeVisible();
});

it('restores matching entries and moves focus to search when clearing both filters', async () => {
  const user = userEvent.setup();
  render(<PackageLibrary records={[make('first', 'TRAIN-01')]} loaded disabled={false} onOpen={vi.fn()} onCreate={vi.fn()} />);
  const search = screen.getByRole('searchbox');
  const status = screen.getByRole('combobox', { name: 'Status' });
  await user.type(search, 'not in library');
  await user.selectOptions(status, 'Archived');
  expect(screen.getByRole('status')).toHaveTextContent('No matching packages.');
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(search).toHaveFocus();
  expect(search).toHaveValue('');
  expect(status).toHaveValue('All packages');
  expect(screen.getByRole('button', { name: /Case reference TRAIN-01/ })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
});
