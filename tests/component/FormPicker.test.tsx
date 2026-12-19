import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { FormPicker } from '@/components/editor/FormPicker';
import { useFormStore } from '@/stores/formStore';
import { useDocumentStore } from '@/stores/documentStore';
import { fixtureInstance } from '../_helpers/formFixture';

const catalog = [
  { formType: 'alpha', name: 'FORM 1 - Alpha', number: 'FORM 1', title: 'Alpha', category: 'General', keywords: ['first'] },
  { formType: 'beta', name: 'FORM 2 - Beta', number: 'FORM 2', title: 'Beta', category: 'General', keywords: ['second'] },
];
vi.mock('@/services/formCatalog', () => ({ useFormCatalog: () => catalog }));
beforeEach(() => {
  useFormStore.setState({ favoriteForms: [], recentForms: [] });
  useDocumentStore.setState({ genericForm: undefined });
});

it('searches and selects with arrow keys and Enter while exposing the active option', async () => {
  const onSelect = vi.fn();
  render(<FormPicker value="alpha" onSelect={onSelect} />);
  const trigger = screen.getByRole('button', { name: 'FORM 1 - Alpha' });
  expect(trigger).toHaveAccessibleDescription('Change form type');
  fireEvent.click(trigger);
  const search = screen.getByRole('combobox', { name: 'Search forms' });
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  const active = document.getElementById(search.getAttribute('aria-activedescendant')!);
  expect(active).toHaveTextContent('Beta');
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(onSelect).toHaveBeenCalledWith('beta');
  expect(screen.queryByRole('listbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'FORM 1 - Alpha' }));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'first' } });
  expect(screen.getAllByRole('option')).toHaveLength(1);
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
  expect(onSelect).toHaveBeenLastCalledWith('alpha');
  await act(async () => {});
});

it('puts favorites and recent forms first', () => {
  useFormStore.setState({ favoriteForms: ['beta'], recentForms: ['alpha'] });
  render(<FormPicker value="alpha" onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'FORM 1 - Alpha' }));
  expect(within(screen.getByRole('group', { name: 'Favorites' })).getByRole('option')).toHaveTextContent('Beta');
  expect(within(screen.getByRole('group', { name: 'Recent' })).getByRole('option')).toHaveTextContent('Alpha');
});

it('names an open saved form even when it has been retired from the catalog', () => {
  useDocumentStore.setState({ genericForm: fixtureInstance() });
  render(<FormPicker value="fixture" onSelect={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Fixture form' })).toHaveTextContent('Fixture form');
});

it('keeps keyboard selection by form identity when favorites reorder the list', () => {
  const onSelect = vi.fn();
  render(<FormPicker value="alpha" onSelect={onSelect} />);
  fireEvent.click(screen.getByRole('button', { name: 'FORM 1 - Alpha' }));
  const search = screen.getByRole('combobox', { name: 'Search forms' });
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  act(() => useFormStore.setState({ favoriteForms: ['beta'] }));
  expect(document.getElementById(search.getAttribute('aria-activedescendant')!)).toHaveTextContent('Alpha');
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
  expect(onSelect).not.toHaveBeenCalled();
  expect(search).toBeVisible();
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('alpha');
});

it('renders each stored shortcut once and gives it a unique keyboard target', () => {
  useFormStore.setState({ favoriteForms: ['removed', 'beta', 'beta'], recentForms: ['beta', 'alpha', 'alpha'] });
  const onSelect = vi.fn();
  render(<FormPicker value="alpha" onSelect={onSelect} />);
  fireEvent.click(screen.getByRole('button', { name: 'FORM 1 - Alpha' }));
  const options = screen.getAllByRole('option');
  expect(options.map(option => option.textContent)).toEqual(['FORM 2 Beta', 'FORM 1 Alpha']);
  expect(new Set(options.map(option => option.id)).size).toBe(2);
  const search = screen.getByRole('combobox');
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('alpha');
});
