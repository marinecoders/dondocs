import { lazy, Suspense, useState } from 'react';
import type { preparePackagePdfOutput } from '@/lib/actionPackageAssembly';
import { Button } from './ui/button';

const PdfViewer = lazy(() => import('./pdf/PdfViewer'));
type Output = Awaited<ReturnType<typeof preparePackagePdfOutput>>;

export function PackagePreparedPdf({ output, draft, hasSignedOriginal, onSendOriginals }: { output: Output & { url: string }; draft: boolean; hasSignedOriginal: boolean; onSendOriginals(): void }) {
  const [request, setRequest] = useState<{ page: number }>();
  const title = draft ? 'Draft PDF' : 'Combined PDF';
  return <section aria-label="Prepared PDF contents" className="space-y-3">
    <h4 className="font-medium">{title} · {output.pages} {output.pages === 1 ? 'page' : 'pages'} · {output.entries.length} {output.entries.length === 1 ? 'document' : 'documents'}</h4>
    {output.atLimit && <p className="text-sm text-muted-foreground">This version has reached its retained PDF limit. You can still download this PDF.</p>}
    {hasSignedOriginal && <p className="text-sm">This combined PDF is unsigned. <Button size="sm" variant="link" className="h-auto p-0" onClick={onSendOriginals}>Send the signed originals unchanged</Button></p>}
    <ol className="divide-y">{output.entries.map(entry => <li key={entry.memberId}>
      <Button size="sm" variant="link" className="h-auto min-h-9 max-w-full whitespace-normal break-words text-left" onClick={() => setRequest({ page: entry.startPage })}>{entry.label} · {entry.pageCount === 1 ? 'Page ' + entry.startPage : 'Pages ' + entry.startPage + '–' + (entry.startPage + entry.pageCount - 1)}</Button>
      {output.placementReasons.has(entry.memberId) && <p className="break-words px-3 pb-2 text-xs text-muted-foreground">{output.placementReasons.get(entry.memberId)}</p>}
    </li>)}</ol>
    <div className="h-[55dvh] min-h-72">
      <Suspense fallback={<p role="status">Opening prepared PDF…</p>}><PdfViewer key={output.url} pdfUrl={output.url} pageRequest={request}
        allowOpenInTab={false} showFullscreen={false} toolbarLabel={title} /></Suspense>
    </div>
  </section>;
}
