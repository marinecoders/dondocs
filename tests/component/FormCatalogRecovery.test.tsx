import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { FormCatalogModal } from '@/components/modals/FormCatalogModal';

it('keeps built-ins available and shows the entire published catalog after a failed load is retried', async () => {
  const references = Array.from({ length: 91 }, (_, index) => ({
    id: `reference-${index}`,
    name: `DD ${1000 + index} - Reference form ${index}`,
    directory: `reference-${index}`,
    config: true,
    status: 'published',
  }));
  const fetcher = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ok: true, json: async () => ({ templates: [
    ...references,
    { id: 'future-form', name: 'NAVMC 999 - Sample', directory: 'sample/revisions/v1', config: true, status: 'published' },
    { id: 'unreviewed', name: 'Unreviewed sample', directory: 'candidate', config: true, status: 'candidate' },
  ] }) });
  vi.stubGlobal('fetch', fetcher);
  try {
    const select = vi.fn();
    render(<FormCatalogModal open onOpenChange={() => {}} onSelect={select} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not load');
    expect(screen.getByText('Administrative Action')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Retry library' }));
    expect(screen.getByRole('region', { name: 'Form results' })).toHaveAttribute('tabindex', '0');
    fireEvent.click(await screen.findByRole('button', { name: /NAVMC 999 Sample/ }));
    expect(select).toHaveBeenCalledWith('future-form');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('Unreviewed sample')).not.toBeInTheDocument();
  } finally { vi.unstubAllGlobals(); }
});
