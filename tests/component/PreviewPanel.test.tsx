// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const pendingPaints = vi.hoisted(() => new Map<string, () => void>());
const attemptedLoads = vi.hoisted(() => new Set<string>());
const pendingFailures = vi.hoisted(() => new Map<string, () => void>());

vi.mock('@/hooks/useReducedMotion', () => ({ useReducedMotion: () => false }));

// Same react-pdf stub as PdfViewer.test — the panel lazy-loads the viewer.
vi.mock('react-pdf', async () => {
  const React = await import('react');
  const File = React.createContext('');
  const makeDoc = (numPages: number) => ({
    numPages,
    getPage: () =>
      Promise.resolve({ getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }) }),
  });
  type DocumentProps = { file: string; onLoadSuccess?: (doc: ReturnType<typeof makeDoc>) => void; onLoadError?: () => void; children?: React.ReactNode };
  function Document({ file, onLoadSuccess, onLoadError, children }: DocumentProps) {
    React.useEffect(() => {
      let alive = true;
      void Promise.resolve().then(() => {
        if (!alive) return;
        if (file.endsWith('retry-source')) {
          if (attemptedLoads.has(file) && onLoadError) pendingFailures.set(file, onLoadError);
          else {
            attemptedLoads.add(file);
            onLoadError?.();
          }
        } else if (file.endsWith('failed')) onLoadError?.();
        else onLoadSuccess?.(makeDoc(1));
      });
      return () => {
        alive = false;
        pendingFailures.delete(file);
      };
      // Keyed on file alone on purpose — see PdfViewer.test.tsx.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [file]);
    return React.createElement(File.Provider, { value: file },
      React.createElement('div', { 'data-testid': `doc:${file}` }, children));
  }
  type PageProps = { pageNumber: number; onRenderSuccess?: () => void };
  function Page({ pageNumber, onRenderSuccess }: PageProps) {
    const file = React.useContext(File);
    React.useEffect(() => {
      if (file.includes('manual-paint') && onRenderSuccess) {
        pendingPaints.set(file, onRenderSuccess);
        return () => { pendingPaints.delete(file); };
      }
      const t = setTimeout(() => onRenderSuccess?.(), 0);
      return () => clearTimeout(t);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return React.createElement('canvas', { 'data-testid': `page:${pageNumber}` });
  }
  return { Document, Page, pdfjs: { GlobalWorkerOptions: {}, version: 'test' } };
});

import { PreviewPanel } from '@/components/layout/PreviewPanel';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useUIStore } from '@/stores/uiStore';
import { useDocumentStore } from '@/stores/documentStore';

function renderPanel(props: Partial<React.ComponentProps<typeof PreviewPanel>>) {
  return render(
    <TooltipProvider>
      <PreviewPanel onDownloadPdf={() => {}} pdfUrl={null} isCompiling={false} error={null} {...props} />
    </TooltipProvider>
  );
}

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
});

beforeEach(() => {
  // Desktop panel path, preview open.
  useUIStore.setState({ isMobile: false, previewVisible: true });
  pendingPaints.clear();
  attemptedLoads.clear();
  pendingFailures.clear();
});

// The viewer is lazy-loaded (React.lazy), so the `doc:` node only mounts after
// the dynamic import resolves. Under a saturated CI/parallel test pool that can
// take longer than waitFor's 1s default, which flaked these waits; a generous
// ceiling removes the race without slowing the happy path (waitFor still returns
// the instant the node appears).
const LAZY_TIMEOUT = { timeout: 5000 };
const ready = 'Preview ready. Review the exported file before sending.';

function panelFor(pdfUrl: string, documentId: string, isCompiling = false) {
  return <TooltipProvider>
    <PreviewPanel pdfUrl={pdfUrl} documentId={documentId} isCompiling={isCompiling} error={null} onDownloadPdf={() => {}} />
  </TooltipProvider>;
}

it('announces the new preview only after its paint is promoted to the active layer', async () => {
  const first = 'blob:manual-paint-first';
  const second = 'blob:manual-paint-second';
  const { container, rerender } = render(panelFor(first, 'draft'));
  const active = () => container.querySelector('[data-pdf-layer="active"]');
  await waitFor(() => expect(pendingPaints.has(first)).toBe(true), LAZY_TIMEOUT);
  expect(screen.queryByText(ready)).not.toBeInTheDocument();
  act(() => pendingPaints.get(first)!());
  expect(await screen.findByText(ready)).toBeInTheDocument();
  expect(active()).toHaveAttribute('data-preview-blob', first);

  rerender(panelFor(first, 'draft', true));
  expect(screen.getByText('Updating preview…')).toBeInTheDocument();
  rerender(panelFor(second, 'draft'));
  await waitFor(() => expect(pendingPaints.has(second)).toBe(true), LAZY_TIMEOUT);
  expect(active()).toHaveAttribute('data-preview-blob', first);
  expect(screen.queryByText(ready)).not.toBeInTheDocument();
  const canvas = screen.getByTestId(`doc:${second}`).querySelector('canvas')!;
  canvas.style.visibility = 'hidden';
  const getWidth = vi.spyOn(HTMLCanvasElement.prototype, 'width', 'get');
  try {
    act(() => pendingPaints.get(second)!());
    expect(active()).toHaveAttribute('data-preview-blob', second);
    await waitFor(() => expect(getWidth.mock.contexts).toContain(canvas));
    expect(screen.queryByText(ready)).not.toBeInTheDocument();
    // The promoted canvas can become visible without another PDF.js callback.
    canvas.style.visibility = '';
    expect(await screen.findByText(ready)).toBeInTheDocument();
  } finally {
    getWidth.mockRestore();
  }
  expect(active()).toHaveAttribute('data-preview-blob', second);
  expect(screen.queryByTestId(`doc:${first}`)).not.toBeInTheDocument();
});

it('recognizes a visible canvas at the current layout without another render callback', async () => {
  const url = 'blob:manual-paint-layout';
  render(panelFor(url, 'draft'));
  await waitFor(() => expect(pendingPaints.has(url)).toBe(true), LAZY_TIMEOUT);
  const canvas = screen.getByTestId(`doc:${url}`).querySelector('canvas')!;
  const width = parseFloat(canvas.parentElement!.style.width);
  expect(width).toBeGreaterThan(0);
  canvas.style.width = `${Math.floor(width / 2)}px`;
  await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
  expect(screen.queryByText(ready)).not.toBeInTheDocument();
  canvas.style.visibility = 'hidden';
  canvas.style.width = `${Math.floor(width)}px`;
  await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
  expect(screen.queryByText(ready)).not.toBeInTheDocument();

  // A panel transition can hide an ancestor after the canvas has finished drawing.
  canvas.closest('[data-pdf-layer="active"]')!.parentElement!.style.visibility = 'hidden';
  canvas.style.visibility = '';
  expect(await screen.findByText(ready)).toBeInTheDocument();
});

it('waits for a page paint after a timeout promotion and after changing documents', async () => {
  const second = 'blob:manual-paint-timeout';
  const third = 'blob:manual-paint-different-draft';
  const { container, rerender } = render(panelFor('blob:first', 'draft'));
  await screen.findByText(ready, undefined, LAZY_TIMEOUT);
  rerender(panelFor(second, 'draft'));
  const active = () => container.querySelector('[data-pdf-layer="active"]');
  await waitFor(() => expect(active()).toHaveAttribute('data-preview-blob', second), LAZY_TIMEOUT);
  expect(screen.queryByText(ready)).not.toBeInTheDocument();
  act(() => pendingPaints.get(second)!());
  expect(await screen.findByText(ready)).toBeInTheDocument();

  rerender(panelFor(third, 'another-draft'));
  await waitFor(() => expect(pendingPaints.has(third)).toBe(true), LAZY_TIMEOUT);
  expect(screen.queryByText(ready)).not.toBeInTheDocument();
  act(() => pendingPaints.get(third)!());
  expect(await screen.findByText(ready)).toBeInTheDocument();
  expect(active()).toHaveAttribute('data-preview-blob', third);
});

it('reports a failed replacement without claiming that the retained preview is current', async () => {
  const first = 'blob:shown';
  const { container, rerender } = render(panelFor(first, 'draft'));
  await screen.findByText(ready, undefined, LAZY_TIMEOUT);
  rerender(panelFor('blob:failed', 'draft'));
  expect(await screen.findByText('Preview could not be displayed.')).toBeInTheDocument();
  expect(container.querySelector('[data-pdf-layer="active"]')).toHaveAttribute('data-preview-blob', first);
  rerender(panelFor('blob:recovered', 'draft'));
  expect(await screen.findByText(ready)).toBeInTheDocument();
  expect(container.querySelector('[data-pdf-layer="active"]')).toHaveAttribute('data-preview-blob', 'blob:recovered');
});

it('does not let a failed older generation hide the replacement after its retry', async () => {
  const failed = 'blob:retry-source';
  const recovered = 'blob:manual-paint-recovered';
  const { container, rerender } = render(panelFor(failed, 'draft'));
  await screen.findByText('Preview could not be displayed.', undefined, LAZY_TIMEOUT);
  rerender(panelFor(recovered, 'draft'));
  await waitFor(() => expect(pendingPaints.has(recovered) && pendingFailures.has(failed)).toBe(true), LAZY_TIMEOUT);
  act(() => pendingFailures.get(failed)!());
  expect(screen.getByText('Updating preview…')).toBeInTheDocument();
  act(() => pendingPaints.get(recovered)!());
  expect(await screen.findByText(ready)).toBeInTheDocument();
  expect(container.querySelector('[data-pdf-layer="active"]')).toHaveAttribute('data-preview-blob', recovered);
});

describe('PreviewPanel — compile-error reporting', () => {
  it('does not announce a retained PDF as ready during engine recovery', () => {
    const { container } = renderPanel({ pdfUrl: 'blob:previous', error: 'ENGINE_RESET_NEEDED' });
    expect(container.querySelector('.workspace-preview')).toHaveAttribute('data-preview-state', 'loading');
    expect(screen.queryByText('Preview ready. Review the exported file before sending.')).toBeNull();
    expect(screen.getByText('Loading the typesetter…')).toBeInTheDocument();
  });
  it('announces an idle preview honestly and explains repeat loading', () => {
    const { rerender } = renderPanel({ pdfUrl: null });
    expect(screen.queryByText('Compilation complete')).not.toBeInTheDocument();
    expect(screen.getByText('Waiting for document content.')).toBeInTheDocument();
    rerender(<PreviewPanel pdfUrl={null} isCompiling isWarmingUp error={null} onDownloadPdf={() => {}} />);
    expect(screen.getByText(/Loading time depends on cached resources/)).toBeInTheDocument();
  });
  it('preserves the rendered viewer across desktop preview toggles', async () => {
    renderPanel({ pdfUrl: 'blob:test/retained' });
    const document = await screen.findByTestId('doc:blob:test/retained', undefined, LAZY_TIMEOUT);
    act(() => useUIStore.getState().togglePreview());
    expect(document).toBeInTheDocument();
    act(() => useUIStore.getState().togglePreview());
    expect(screen.getByTestId('doc:blob:test/retained')).toBe(document);
  });

  it('a failure AFTER a successful compile banners over the stale document', async () => {
    renderPanel({ pdfUrl: 'blob:test/ok', error: 'Undefined control sequence \\badmacro' });

    // The banner announces the failure (role=alert reaches screen readers)…
    const alert = await screen.findByRole('alert', undefined, LAZY_TIMEOUT);
    expect(alert.textContent).toContain('Compile failed — preview is out of date');
    expect(alert.textContent).toContain('Undefined control sequence');

    // …while the last good document stays visible underneath, not blanked.
    await waitFor(() => expect(screen.getByTestId('doc:blob:test/ok')).toBeTruthy(), LAZY_TIMEOUT);
  });

  it('a failure with NO document yet shows the centered error state', () => {
    renderPanel({ pdfUrl: null, error: 'Emergency stop: LaTeX exited abnormally' });
    expect(screen.getByText('Emergency stop: LaTeX exited abnormally')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull(); // no stale doc → no overlay banner
  });

  it('the internal ENGINE_RESET_NEEDED signal is never shown to the user', () => {
    renderPanel({ pdfUrl: null, error: 'ENGINE_RESET_NEEDED' });
    expect(screen.queryByText(/ENGINE_RESET_NEEDED/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('no error, no banner — the viewer renders clean', async () => {
    renderPanel({ pdfUrl: 'blob:test/clean' });
    await waitFor(() => expect(screen.getByTestId('doc:blob:test/clean')).toBeTruthy(), LAZY_TIMEOUT);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

it('explains the large-document navigation limit while preserving the PDF toolbar', async () => {
  useDocumentStore.setState({ docType: 'naval_letter', documentCategory: 'correspondence', enclosures: [],
    paragraphs: Array.from({ length: 513 }, (_, index) => ({ id: `large-${index}`, level: 0, text: `Unique source paragraph ${index}.` })) });
  renderPanel({ pdfUrl: 'blob:large' });
  const edit = await screen.findByRole('button', { name: 'Edit in draft' });
  fireEvent.keyDown(edit, { key: 'Enter' });
  expect(await screen.findByText('Source navigation is unavailable for this large document.')).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Follow$/ })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Download PDF$/ })).toBeEnabled();
});

it('labels the displayed example page until the replacement paints and keeps the toggle reachable', async () => {
  const onChange = vi.fn();
  const options = (pdfUrl: string, hasHints: boolean, checked: boolean) => <TooltipProvider>
    <PreviewPanel pdfUrl={pdfUrl} documentId="draft" hasHints={hasHints}
      starterExamples={{ checked, hiddenSections: [], onChange }} isCompiling={false} error={null} onDownloadPdf={() => {}} />
  </TooltipProvider>;
  const label = 'Preview contains sample text';
  const { rerender } = render(options('blob:initial-examples', true, true));
  expect(await screen.findByText(label, undefined, LAZY_TIMEOUT)).toBeVisible();
  const toggle = screen.getByRole('button', { name: 'Show starter examples', pressed: true });
  fireEvent.click(toggle);
  expect(onChange).toHaveBeenCalledExactlyOnceWith(false);

  const next = 'blob:manual-paint-no-examples';
  rerender(options(next, false, false));
  await waitFor(() => expect(pendingPaints.has(next)).toBe(true), LAZY_TIMEOUT);
  expect(screen.getByText(label)).toBeVisible();
  act(() => pendingPaints.get(next)!());
  await waitFor(() => expect(screen.queryByText(label)).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Show starter examples', pressed: false }));
  expect(onChange).toHaveBeenLastCalledWith(true);
});
