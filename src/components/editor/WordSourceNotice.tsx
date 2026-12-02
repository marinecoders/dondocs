import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUIStore } from '@/stores/uiStore';
import { useDocumentStore } from '@/stores/documentStore';
import { loadAttachment } from '@/lib/attachments';
import { triggerDownload } from '@/lib/encoding';
import { getDeviceInfo } from '@/utils/device';
import { readRetainedWordSource, WORD_DOCUMENT_TYPE } from '@/services/docx/import/readWord';
import { assertRetainedTextPolicy } from '@/lib/retainedDocumentTextPolicy';
import { getExportDeploymentPolicy, getExportDeploymentPolicySync } from '@/config/classification';
import { beginDocumentTask, isCurrentDocumentTask, type DocumentTask } from '@/lib/documentTask';

export function WordSourceNotice() {
  const source = useDocumentStore(state => state.formData.wordSource);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [prepared, setPrepared] = useState<{ task: DocumentTask; file: Blob; owner: NonNullable<typeof source>; text: string }>();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  if (prepared && prepared.owner !== source) setPrepared(undefined);
  if (!source) return null;
  const checked = prepared && isCurrentDocumentTask(prepared.task) && prepared.owner === source ? prepared : undefined;
  const download = async () => {
    if (checked) {
      setPrepared(undefined);
      try {
        assertRetainedTextPolicy([source.name, checked.text], getExportDeploymentPolicySync());
        triggerDownload(checked.file, source.name);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'The original Word file could not be downloaded.');
      }
      return;
    }
    const task = beginDocumentTask(source);
    if (!task) {
      setError('Wait for the document to finish opening, then try again.');
      return;
    }
    setBusy(true); setError('');
    try {
      if (!source.fileRef) throw new Error('The original Word file is not included in this shared copy. Use a complete draft or library backup.');
      const data = await loadAttachment(source.fileRef.id);
      if (!data) throw new Error('The original Word file is unavailable. Restore its complete backup.');
      const original = await readRetainedWordSource(new Uint8Array(data), source.name);
      if (!mounted.current || !isCurrentDocumentTask(task)) return;
      if (original.sha256 !== source.sha256) throw new Error('The retained Word file does not match its saved identity.');
      assertRetainedTextPolicy([source.name, original.retainedText], await getExportDeploymentPolicy(undefined, true));
      if (!mounted.current || !isCurrentDocumentTask(task)) return;
      const file = new Blob([data], { type: WORD_DOCUMENT_TYPE });
      if (getDeviceInfo().isIOS || navigator.userActivation?.isActive === false) {
        setPrepared({ task, file, owner: source, text: original.retainedText });
        return;
      }
      triggerDownload(file, source.name);
    } catch (failure) {
      if (mounted.current && isCurrentDocumentTask(task)) setError(failure instanceof Error ? failure.message : 'The original Word file could not be downloaded.');
    } finally { if (mounted.current) setBusy(false); }
  };
  return <aside className="mb-3 min-w-0 space-y-2 rounded-md border border-border p-3 text-sm [overflow-wrap:anywhere]" aria-label="Retained Word source">
    <p>Imported from {source.name}. The retained original stays separate from your current edits.</p>
    {source.notices.length > 0 && <details><summary>Word import notices</summary><ul className="list-disc space-y-1 pl-5">{source.notices.map(notice => <li key={notice}>{notice}</li>)}</ul></details>}
    <div className="flex flex-wrap gap-2">
      {source.notices.some(notice => notice.startsWith('Imported Word tracked text:')) && <Button variant="outline" size="sm" className="h-auto min-h-8 max-w-full whitespace-normal text-left" onClick={() => useUIStore.getState().setReviewRoundsOpen(true)}>Review imported Word edits</Button>}
      <Button variant="outline" size="sm" className="h-auto min-h-8 max-w-full whitespace-normal text-left" disabled={busy} onClick={() => void download()}>{busy ? 'Checking original…' : checked ? 'Save original Word file' : 'Download original Word file'}</Button>
    </div>
    {error && <p role="alert">{error}</p>}
  </aside>;
}
