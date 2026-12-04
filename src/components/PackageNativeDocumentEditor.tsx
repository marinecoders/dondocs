import { handlePackageSaveShortcut, usePackageEditorNavigation } from './usePackageEditorNavigation';
import { PackageEditorSaveControls, type PackageEditorSavePhase } from './PackageEditorSaveControls';
import { packageNavigationNames } from '@/lib/packageNavigationNames';
import { PackageDocumentSwitcher, PackageEditorOutline } from './PackageDocumentSwitcher';
import { PackageLinkedFieldTools } from './PackageLinkedFieldTools';
import type { PackageDestination } from '@/lib/packageDestinations';
import { lazy, Suspense, useMemo, useLayoutEffect, useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { ActionPackage, NativePackageMember } from '@/lib/actionPackages';
import { getPackageRevision } from '@/lib/actionPackages';
import { savePackageWorkingCopy } from '@/lib/actionPackageWorkingCopy';
import { readFormLocation, rememberFormLocation } from '@/lib/packageFormLocation';
import { captureDocumentTarget, isCurrentDocumentScope, useDocumentsStore } from '@/stores/documentsStore';
import { useFormStore } from '@/stores/formStore';
import { useDocumentStore } from '@/stores/documentStore';
import { useEditorOutlineStore } from '@/stores/editorOutlineStore';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';

const PdfViewer = lazy(() => import('./pdf/PdfViewer'));

export interface PackageEditorSurface {
  setEditorHost(host: HTMLDivElement | null): void;
  preview: { documentId: string | null; url: string | null; busy?: boolean; error?: string | null };
}

interface Props extends PackageEditorSurface {
  record: ActionPackage;
  member: NativePackageMember;
  documentId: string;
  disabled: boolean;
  navigationError: string;
  onFieldReview?(target: PackageDestination): void;
  onSave(next: ActionPackage): void;
  reviewIssue?: boolean;
  onFinishFinding?(advance: boolean): Promise<void>;
  onNavigate(memberId?: string): void | Promise<void>;
}

export default function PackageNativeDocumentEditor({ record, member, onFieldReview, documentId, disabled, navigationError, setEditorHost, preview, onSave, onNavigate, reviewIssue, onFinishFinding }: Props) {
  const revision = useMemo(() => getPackageRevision(record), [record]);
  const names = useMemo(() => packageNavigationNames(revision, record.revisions), [revision, record.revisions]);
  const key = record.id + '/' + member.id;
  const latest = useRef({ record, member, onSave });
  useLayoutEffect(() => { latest.current.onSave = onSave; }, [onSave]);
  const [recovered] = useState(() => !!readFormLocation(key + '/unsaved'));
  const dirty = useRef(recovered);
  const [status, setStatus] = useState<PackageEditorSavePhase>(recovered ? 'pending' : 'saved');
  const [error, setError] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const running = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const liveId = useDocumentsStore(s => s.currentId);
  const owned = documentId === liveId;
  const lastTarget = useRef(captureDocumentTarget());

  function flush(): Promise<boolean> {
    clearTimeout(timer.current);
    if (running.current) return running.current;
    const controller = operation.current;
    if (!controller || controller.signal.aborted) return Promise.resolve(false);
    if (!dirty.current) return Promise.resolve(true);
    const { signal } = controller;
    async function save() {
      try {
        while (dirty.current) {
          const target = captureDocumentTarget();
          if (!target || target.scope.documentId !== documentId) throw new Error('Reopen the package working copy to save your edits.');
          const base = latest.current;
          setStatus('saving');
          let next: ActionPackage;
          try { next = await savePackageWorkingCopy(base.record, base.member, signal); }
          catch (cause) {
            if (!signal.aborted && isCurrentDocumentScope(target.scope) && target.editSequence !== captureDocumentTarget()?.editSequence) continue;
            throw cause;
          }
          signal.throwIfAborted();
          const saved = getPackageRevision(next).members.find(item => item.id === member.id);
          if (saved?.kind !== 'native') throw new Error('The saved package member is unavailable.');
          base.record = next;
          base.member = saved;
          base.onSave(next);
          if (isCurrentDocumentScope(target.scope) && target.editSequence === captureDocumentTarget()?.editSequence) {
            dirty.current = false;
            rememberFormLocation(key + '/unsaved', '');
          }
        }
        setStatus('saved'); setError('');
        return true;
      } catch (cause) {
        if (!signal.aborted) {
          setStatus('error');
          setError(cause instanceof Error ? cause.message : 'Could not save these package edits.');
        }
        return false;
      } finally { running.current = null; }
    }
    running.current = Promise.resolve().then(save);
    return running.current;
  }

  const saveLatest = useRef(flush);
  useLayoutEffect(() => { saveLatest.current = flush; });
  useEffect(() => {
    const controller = new AbortController();
    operation.current = controller;
    const schedule = () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void saveLatest.current(), 1500);
    };
    if (dirty.current) schedule();
    const onEdit = () => {
      const target = captureDocumentTarget();
      if (target?.scope.documentId !== documentId || target.editSequence === lastTarget.current?.editSequence) return;
      lastTarget.current = target;
      dirty.current = true;
      rememberFormLocation(key + '/unsaved', '1');
      setStatus('pending'); setError(''); schedule();
    };
    const unsubscribeDocument = useDocumentStore.subscribe(onEdit);
    const unsubscribeForm = useFormStore.subscribe(onEdit);
    const warn = (event: BeforeUnloadEvent) => { if (dirty.current) event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => { unsubscribeDocument(); unsubscribeForm(); clearTimeout(timer.current); controller.abort(); window.removeEventListener('beforeunload', warn); };
  }, [documentId, key]);

  function flushInput() {
    // Commit a buffered native input before comparing the active revision.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    return flush();
  }
  const { navigate: switchDocument, navigating, navigationError: switchError } = usePackageEditorNavigation(flushInput);
  function save() {
    if (disabled || navigating) return;
    const field = document.activeElement;
    void flushInput();
    // Blur commits buffered inputs. Keep the user's caret when saving from the keyboard.
    if (field instanceof HTMLElement && field.matches('input, textarea, [contenteditable="true"]') &&
        field.isConnected && document.activeElement === document.body) field.focus({ preventScroll: true });
  }

  function navigate(id?: string, finish?: boolean) {
    if (disabled) return;
    return switchDocument(async () => {
      const section = useEditorOutlineStore.getState().activeId;
      if (section) rememberFormLocation(key + '/section', section);
      if (finish !== undefined && onFinishFinding) await onFinishFinding(finish);
      else await onNavigate(id);
    });
  }
  const activePreview = preview.documentId === documentId && preview.url;
  const navigation = { revision, names, memberId: member.id, disabled: disabled || navigating,
    onSelect: (id: string) => void navigate(id) };
  return <Dialog open onOpenChange={open => { if (!open) void navigate(undefined, onFinishFinding ? false : undefined); }}>
    <DialogContent onKeyDown={event => handlePackageSaveShortcut(event, save)} fullscreen showCloseButton={false} className="flex min-w-0 flex-col gap-0">
      <header className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
        <Button variant="ghost" size="sm" disabled={disabled || navigating} onClick={() => void navigate(undefined, onFinishFinding ? false : undefined)}><ArrowLeft />{onFinishFinding ? (reviewIssue ? 'Back to Review' : 'Back to Delivery') : 'Back to package'}</Button>
        <div className="min-w-0 max-w-full">
          <DialogTitle className="truncate text-xs font-normal text-muted-foreground">{record.name}</DialogTitle>
          <DialogDescription className="sr-only">Package document editor</DialogDescription>
          <PackageDocumentSwitcher {...navigation} />
        </div>
        {onFinishFinding && <Button size="sm" disabled={disabled || navigating} onClick={() => void navigate(undefined, true)}>{reviewIssue ? 'Next issue' : 'Next item'}</Button>}
        <PackageEditorSaveControls phase={status} disabled={disabled || navigating} onSave={save} />
        <Button size="sm" variant="outline" className="lg:hidden" onClick={() => setShowPreview(!showPreview)}>{showPreview ? 'Show fields' : 'Show preview'}</Button>
      </header>
      {onFieldReview && <PackageLinkedFieldTools record={record} onSave={next => { latest.current.record = next; onSave(next); }} member={member} revision={revision} disabled={disabled || navigating || status !== 'saved'} onReview={target => { if (!dirty.current) onFieldReview(target); }} />}
      {(error || switchError || navigationError) && <p role="alert" className="border-b px-4 py-2 text-sm text-destructive">{error || switchError || navigationError}</p>}
      <div className="flex min-h-0 min-w-0 flex-1">
        <PackageEditorOutline {...navigation} />
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 lg:grid-cols-2">
          <div className={(showPreview ? 'hidden lg:block ' : '') + 'min-h-0 min-w-0'} inert={disabled || navigating || undefined} ref={owned ? setEditorHost : undefined} />
          <aside aria-label="Document preview" className={(showPreview ? '' : 'hidden lg:block ') + 'relative min-h-0 min-w-0 border-l'}>
            {activePreview ? <Suspense fallback={<p role="status">Opening preview…</p>}><PdfViewer documentId={'package-member:' + key} pdfUrl={activePreview} showFullscreen={false} /></Suspense>
              : <p role="status" className="p-4 text-sm">{preview.error || 'Preparing document preview…'}</p>}
            <div className="pointer-events-none absolute inset-x-4 bottom-3 z-10 flex flex-col items-end">
              <p role="status">
                {activePreview && preview.busy && !preview.error && <span className="block rounded-md border bg-background px-3 py-1 text-sm shadow-sm">Updating preview…</span>}
              </p>
              {activePreview && preview.error && <p role="alert" className="max-w-full break-words rounded-md border bg-background px-3 py-1 text-sm text-destructive shadow-sm">
                <span className="font-medium">Preview is out of date.</span> {preview.error}
              </p>}
            </div>
          </aside>
        </div>
      </div>
    </DialogContent>
  </Dialog>;
}
