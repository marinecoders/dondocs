import 'fake-indexeddb/auto';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import PackageNativeDocumentEditor from '@/components/PackageNativeDocumentEditor';
import { capturePackageMember } from '@/lib/actionPackageAssets';
import { createActionPackage, reviseActionPackage } from '@/lib/actionPackages';
import { captureDocumentRevision } from '@/lib/capturedDocument';
import { createBlankSession } from '@/stores/documentStore';

vi.mock('@/components/pdf/PdfViewer', () => ({ default: () => <><button>Zoom in</button><div>Rendered PDF</div></> }));
afterEach(cleanup);

it('overlays the update status without replacing the previous PDF or its focused toolbar', async () => {
  const documentId = 'preview-test';
  const member = await capturePackageMember(captureDocumentRevision({ documentId, epoch: 0, editSequence: 0, capturedAt: 1 },
    { ...createBlankSession(), endItems: [], publicationTables: {} }), 'Test letter', 'basic-letter');
  const record = await reviseActionPackage(await createActionPackage('Preview test'), [member]);
  const props = { record, member, documentId, setEditorHost: vi.fn(), navigationError: '', onSave: vi.fn(), onNavigate: vi.fn(), disabled: false };
  const preview = { documentId, url: 'blob:previous-output', busy: false };
  const editor = render(<PackageNativeDocumentEditor {...props} preview={preview} />);
  const pdf = await screen.findByText('Rendered PDF');
  const zoom = screen.getByRole('button', { name: 'Zoom in' });
  zoom.focus();
  editor.rerender(<PackageNativeDocumentEditor {...props} preview={{ ...preview, busy: true }} />);
  const status = screen.getByText('Updating preview…').closest('[role="status"]');
  expect(status?.parentElement).toHaveClass('absolute', 'pointer-events-none');
  expect(screen.getByText('Rendered PDF')).toBe(pdf);
  expect(zoom).toHaveFocus();
  editor.rerender(<PackageNativeDocumentEditor {...props} preview={{ documentId, url: 'blob:next-output' }} />);
  expect(screen.queryByText('Updating preview…')).toBeNull();
  expect(screen.getByText('Rendered PDF')).toBe(pdf);
  expect(zoom).toHaveFocus();
  editor.rerender(<PackageNativeDocumentEditor {...props} preview={{ ...preview, busy: false, error: 'Preview failed' }} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Preview is out of date. Preview failed');
  expect(screen.getByText('Rendered PDF')).toBe(pdf);
  expect(zoom).toHaveFocus();
  editor.rerender(<PackageNativeDocumentEditor {...props} preview={{ documentId: 'another-document', url: preview.url, error: 'Preview failed' }} />);
  expect(screen.queryByText('Rendered PDF')).toBeNull();
});
