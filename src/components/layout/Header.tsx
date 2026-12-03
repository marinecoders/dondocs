import { isOutputFieldActive } from '@/lib/documentFields';
import { supportsWordProofread } from '@/lib/correspondenceProofreadChecks';
import { saveCheckpoint } from '@/lib/saveCheckpoint';
import { runFileImport } from '@/lib/fileImports';
import { DraftIdentity } from './DraftIdentity';
import { DocumentNavigation } from './DocumentNavigation';
import { DocumentTypeSelector } from '@/components/editor/DocumentTypeSelector';
import { useState, useCallback, useRef, useEffect, lazy, Suspense, type ChangeEvent, type ReactNode } from 'react';
import { PanelLeft, MoreHorizontal, Copy, History, Wrench, Download, FileText, Braces, RefreshCw, Save, RotateCcw, Layers, Search, FileDown, FileUp, Undo2, Redo2, Eraser, Compass, PanelRight, Link2, FileInput, Loader2, FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatShortcut, isMac } from '@/lib/platform';

// Redo is Ctrl+Y on Windows/Linux but ⌘⇧Z on macOS; the handler accepts both,
// so display the native gesture per platform.
const REDO_SHORTCUT = isMac ? 'mod shift Z' : 'mod Y';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { showAppAlert } from '@/stores/alertStore';
import { useUIStore } from '@/stores/uiStore';
import { toggleWorkspacePreview, useCorrespondenceManualStore } from '@/stores/correspondenceManualStore';
import { useDocumentStore, getSerializedSession } from '@/stores/documentStore';
import { useFormStore } from '@/stores/formStore';
import { detectSessionPlaceholders } from '@/lib/placeholders';
import { useDocumentsStore, openRecoveredCopies, changeDocumentHistory, captureDocumentScope, captureDocumentTarget, openReviewedDocument, resetCurrentDocument } from '@/stores/documentsStore';
import { editForm } from '@/services/forms/documents';
import { useCanUndo, useCanRedo } from '@/stores/historyStore';
import { triggerDownload } from '@/lib/encoding';
import { buildDraftFile, parseDraftFile, parsePortableDraft, type ReviewedDraft } from '@/lib/draftFile';
import { SessionPreview } from '@/components/SessionPreview';
import { TaggedPdfExportDialog } from '@/components/modals/TaggedPdfExportDialog';
import type { WordReviewExportOptions } from '@/components/WordReviewControls';
import { ReviewRoundsModal } from '@/components/modals/ReviewRoundsModal';
import { DocumentComments } from '@/components/editor/DocumentComments';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { STORAGE_KEYS } from '@/lib/constants';
import { useTourStore } from '@/stores/tourStore';
import { capabilityAvailable, documentCapabilities } from '@/lib/documentCapabilities';
import { useOutputCapabilities } from '@/hooks/useOutputCapabilities';
import { subscribeSigningCapture } from '@/lib/signingCaptureEvents';

const SigningWorkspace = lazy(() => import('@/components/modals/SigningWorkspace'));
const AmhsMessageDialog = lazy(() => import('@/components/modals/AmhsMessageDialog'));
const FormalNavalEmailDialog = lazy(() => import('@/components/modals/FormalNavalEmailDialog'));

interface HeaderProps {
  wordReviewExport?: WordReviewExportOptions;
  onPrepareSigning?: () => void;
  onDownloadPdf?: () => void;
  onDownloadTaggedPdf?: () => void;
  onDownloadTex?: () => void;
  onDownloadDocx?: () => void;
  onDownloadDocxEnclosures?: () => void;
  onDownloadDocxProofread?: () => void;
  onDownloadFlatTex?: () => void;
  onRefreshPreview?: () => void;
  isCompiling?: boolean;
  /** True while a DOCX download is in flight; disables the menu item. */
  isDocxGenerating?: boolean;
  /** True while a PDF download is in flight; disables the menu item. */
  isPdfGenerating?: boolean;
  isFormsMode?: boolean;  // Forms mode hides LaTeX options
  updateAvailable?: boolean;
}

const STORAGE_KEY = STORAGE_KEYS.DOCUMENT;

/**
 * Wrap a header control in the styled (themeable, delayed) tooltip. The control
 * keeps its own aria-label for screen readers; the tooltip is the hover hint.
 */
function HeaderTip({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function Header({
  wordReviewExport,
  onPrepareSigning,
  onDownloadPdf,
  onDownloadTaggedPdf,
  onDownloadTex,
  onDownloadDocx,
  onDownloadDocxEnclosures,
  onDownloadDocxProofread,
  onDownloadFlatTex,
  onRefreshPreview,
  isCompiling,
  isDocxGenerating = false,
  isPdfGenerating = false,
  isFormsMode = false,
  updateAvailable = false,
}: HeaderProps) {
  const hasEnclosures = useDocumentStore(state => state.enclosures.length > 0 && isOutputFieldActive(state, ['enclosures', 0]));
  const officialEdition = useFormStore(state => state.officialPdfEdition);
  const configuredEdition = useDocumentStore(state => state.genericForm?.definition.nativePdfEdition);
  const formType = useDocumentStore(state => state.formType);
  const officialForm = isFormsMode && Boolean(formType === 'navmc_118_11' ? officialEdition : configuredEdition);
  const canExportWordProofread = useDocumentStore(supportsWordProofread);
  const [taggedPdfOpen, setTaggedPdfOpen] = useState(false);
  const [amhsOpen, setAmhsOpen] = useState<boolean>();
  const [formalEmailOpen, setFormalEmailOpen] = useState<boolean>();
  const toolsTrigger = useRef<HTMLButtonElement>(null);
  // One selector per field so Zustand only re-renders on that field's change,
  // not on every store update (this header is ~40 buttons + dropdowns). Setters
  // are stable, so selecting them is free. Same for the document + history stores.
  const setBatchModalOpen = useUIStore((s) => s.setBatchModalOpen);
  const setImportLetterModalOpen = useUIStore((s) => s.setImportLetterModalOpen);
  const setDocumentGuideOpen = useUIStore((s) => s.setDocumentGuideOpen);
  const setFindReplaceOpen = useUIStore((s) => s.setFindReplaceOpen);
  const setShareModal = useUIStore((s) => s.setShareModal);
  const reviewRoundsOpen = useUIStore(s => s.reviewRoundsOpen);
  const setReviewRoundsOpen = useUIStore(s => s.setReviewRoundsOpen);
  const isMobile = useUIStore((s) => s.isMobile);
  const previewVisible = useUIStore((s) => s.previewVisible);
  const mobilePreviewOpen = useUIStore((s) => s.mobilePreviewOpen);
  const referenceDock = useCorrespondenceManualStore((s) => !!s.dock);
  const previewOpen = isMobile ? mobilePreviewOpen : previewVisible && !referenceDock;
  // Actions only, no document-state subscription. The handlers below read the
  // full document via useDocumentStore.getState() at call time, so Header
  // doesn't re-render per keystroke.
  const clearFieldsExceptLetterhead = useDocumentStore((s) => s.clearFieldsExceptLetterhead);

  // Select the derived booleans, not the stable getter functions, so the
  // Undo/Redo enabled state updates when past/future change.
  const canUndo = useCanUndo();
  const canRedo = useCanRedo();
  const [reviewedDraft, setReviewedDraft] = useState<ReviewedDraft | null>(null);
  const draftImportRequest = useRef(0);
  const mounted = useRef(false);
  const [openingDraft, setOpeningDraft] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [showResetDialog, setShowResetDialog] = useState(false);
  const [showClearFieldsDialog, setShowClearFieldsDialog] = useState(false);
  const [formattingOpen, setFormattingOpen] = useState(false);
  const [signingOpen, setSigningOpen] = useState(false);
  const [capturedSigningId, setCapturedSigningId] = useState<string>();
  useEffect(() => subscribeSigningCapture(id => { setCapturedSigningId(id);setSigningOpen(true); }), []);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  // Pending "clear saveStatus" timeout, tracked so we can cancel it when a new
  // flash replaces an in-flight one and clear it on unmount.
  const saveStatusTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashSaveStatus = useCallback((message: string, durationMs = 2000) => {
    if (saveStatusTimeoutRef.current) {
      clearTimeout(saveStatusTimeoutRef.current);
    }
    setSaveStatus(message);
    saveStatusTimeoutRef.current = setTimeout(() => {
      setSaveStatus(null);
      saveStatusTimeoutRef.current = null;
    }, durationMs);
  }, []);
  useEffect(() => {
    mounted.current = true;
    const importRequest = draftImportRequest;
    return () => {
      mounted.current = false;
      importRequest.current++;
      if (saveStatusTimeoutRef.current) {
        clearTimeout(saveStatusTimeoutRef.current);
        saveStatusTimeoutRef.current = null;
      }
    };
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Synced-backup file (File System Access API).
  const recoveryCount = useDocumentsStore(s => s.recoveryCount);
  const isGenericForm = useDocumentStore(s => s.documentCategory === 'forms' && !!s.genericForm);
  const saveMenuOpen = useUIStore((s) => s.saveMenuOpen);
  const setSaveMenuOpen = useUIStore((s) => s.setSaveMenuOpen);
  // Does the document contain any {{VARIABLE}} placeholders? Reads via
  // getState() at click time, so the callback has no store dependencies.
  const hasVariables = useCallback(() => {
    const current = useDocumentStore.getState();
    return capabilityAvailable(documentCapabilities(current, { operation: 'batch', target: 'pdf' })) && detectSessionPlaceholders(getSerializedSession()).length > 0;
  }, []);

  // Handle download PDF - redirect to batch mode if variables detected
  const handleDownloadPdf = useCallback(() => {
    if (hasVariables()) {
      setBatchModalOpen(true);
    } else if (onDownloadPdf) {
      onDownloadPdf();
    }
  }, [hasVariables, setBatchModalOpen, onDownloadPdf]);

  const output = useOutputCapabilities();

  const handleSaveProgress = useCallback(async () => {
    if (await saveCheckpoint()) flashSaveStatus('Checkpoint saved in this browser');
  }, [flashSaveStatus]);

  const handleLoadProgress = useCallback(() => {
    draftImportRequest.current++;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        setReviewedDraft(parseDraftFile(JSON.parse(saved), true));
        setDraftError('');
      } else {
        showAppAlert({ title: 'No saved checkpoint', message: 'There is no manually saved checkpoint to open. Your current document has not changed. Choose a document from the sidebar or import a draft file.' });
      }
    } catch (err) {
      console.error('Failed to load progress:', err);
      showAppAlert({ title: 'Could not open saved checkpoint', message: 'The saved checkpoint could not be read. Your current document has not changed. Try another draft or restore a backup.' });
    }
  }, []);

  const handleReset = useCallback(() => {
    resetCurrentDocument();
    setShowResetDialog(false);
    setShowClearFieldsDialog(false);
  }, []);

  const handleClearFields = useCallback(() => {
    const { documentCategory, formType } = useDocumentStore.getState();
    if (documentCategory === 'forms' && useDocumentStore.getState().genericForm) {
      editForm(draft => { draft.answers = {}; draft.rows = {}; });
      setShowResetDialog(false);
      setShowClearFieldsDialog(false);
      return;
    }
    if (documentCategory === 'forms') {
      const forms = useFormStore.getState();
      if (formType === 'navmc_118_11') forms.clearNavmc11811();
      else forms.clearNavmc10274();
    } else clearFieldsExceptLetterhead();
    setShowClearFieldsDialog(false);
  }, [clearFieldsExceptLetterhead]);

  const handleUndo = useCallback(() => {
    changeDocumentHistory('undo', captureDocumentScope());
  }, []);

  const handleRedo = useCallback(() => {
    changeDocumentHistory('redo', captureDocumentScope());
  }, []);

  const handleExportDraft = useCallback(async () => {
    try {
      const data = await buildDraftFile();
      triggerDownload(new TextEncoder().encode(JSON.stringify(data, null, 2)), `dondocs-draft-${new Date().toISOString().split('T')[0]}.json`, 'application/json');
      flashSaveStatus('Exported!');
    } catch (err) {
      showAppAlert({ title: 'Could not export draft', message: err instanceof Error ? err.message : 'Export failed' });
    }
  }, [flashSaveStatus]);

  const handleImportDraft = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const request = ++draftImportRequest.current;
    const current = () => mounted.current && request === draftImportRequest.current;
    setReviewedDraft(null);setDraftError('');
    try {
      await runFileImport(async () => {
        const text = await file.text();
        if (!current()) return;
        const reviewed = await parsePortableDraft(JSON.parse(text));
        if (current()) setReviewedDraft(reviewed);
      });
    } catch {
      if (current()) showAppAlert({ title: 'Could not import draft', message: 'This file is not a valid DonDocs draft. Choose a JSON draft exported by DonDocs. Nothing was changed.' });
    }
  }, []);

  const openReviewedDraft = async () => {
    if (!reviewedDraft) return;
    setOpeningDraft(true);
    const target = captureDocumentTarget();
    try {
      const outcome = await openReviewedDocument(reviewedDraft, target);
      if (outcome === 'stale') {
        setDraftError('The document changed while this draft was opening. Review it and choose Open again.');
        return;
      }
      if (outcome !== 'applied') {
        setDraftError('Could not open this draft. Your current document has not changed.');
        return;
      }
      setReviewedDraft(null);
      flashSaveStatus('Imported!');
    } catch {
      setDraftError('Could not finish opening the draft. Check browser storage and try again.');
    } finally { setOpeningDraft(false); }
  };

  const currentId = useDocumentsStore((s) => s.currentId);
  const mobileDocsOpen = useUIStore((s) => s.mobileDocsOpen);
  const openHistory = () => {
    const ds = useDocumentsStore.getState();
    // Flush actual edits without creating a deliberate checkpoint just to view history.
    ds.syncCurrent();
    if (ds.currentId) useUIStore.getState().setHistoryDocId(ds.currentId);
  };

  function restoreToolsFocus(event: Event) {
    const trigger = toolsTrigger.current;
    if (trigger?.isConnected) {
      event.preventDefault();
      trigger.focus({ preventScroll: true });
    }
  }

  return (
    <header className="workspace-header shrink-0 border-b border-border bg-background">
      <input type="file" aria-label="Import draft file" ref={fileInputRef} onChange={handleImportDraft} accept=".json" className="hidden" />
      <div className="flex min-w-0 items-center gap-2 border-b border-border px-3 sm:px-5 py-2 sm:min-h-16">
        {isMobile ? <HeaderTip label={updateAvailable ? 'Open workspace · Update Available' : 'Open workspace'}>
          <Button variant="ghost" className="workspace-sidebar-toggle relative shrink-0 gap-0 overflow-hidden"
            data-tour="workspace-menu" aria-label="Open workspace" aria-expanded={mobileDocsOpen}
            aria-describedby={updateAvailable ? 'mobile-update-status' : undefined}
            aria-haspopup="dialog" onClick={(event) => {
              event.currentTarget.focus();
              useUIStore.getState().setMobileDocsOpen(true);
            }}
          >
            <PanelLeft aria-hidden="true" className="h-4 w-4 shrink-0" />
            {updateAvailable && (
              <>
                <span aria-hidden="true" className="pointer-events-none absolute right-1.5 top-1.5 size-1.5 rounded-full bg-info" />
                <span id="mobile-update-status" className="sr-only">Update Available in workspace menu</span>
              </>
            )}
          </Button>
        </HeaderTip> : null}
        <DraftIdentity />
        <Button variant="ghost" size="sm" className="hidden sm:inline-flex h-8 px-3.5" disabled={!capabilityAvailable(output.share)} title={output.share.status === 'supported' ? undefined : output.share.message} onClick={() => setShareModal('share')}>Share</Button>
        <Button variant="ghost" size="sm"
          className="h-10 sm:h-8 px-2 sm:px-3.5 sm:has-[>svg]:px-3.5 border border-transparent data-[active=true]:border-primary/20 data-[active=true]:bg-primary/10 data-[active=true]:text-primary data-[active=true]:hover:bg-primary/15"
          aria-label="Preview" aria-pressed={isMobile ? undefined : previewOpen}
          aria-haspopup={isMobile ? 'dialog' : undefined} aria-expanded={isMobile ? previewOpen : undefined}
          data-active={previewOpen}
          onClick={() => isMobile ? useUIStore.getState().setMobilePreviewOpen(true) : toggleWorkspacePreview()}
        ><PanelRight className="h-4 w-4 sm:hidden" /><span className="hidden sm:inline">Preview</span></Button>
          {/* Download dropdown - always visible but compact on smaller screens */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button data-tour="download" aria-label="Download" variant="default" size="sm" className="h-10 sm:h-8 px-3 sm:has-[>svg]:px-3.5">
                <Download className="h-4 w-4 sm:hidden" />
                <span className="hidden sm:inline">Download</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => { setCapturedSigningId(undefined);setSigningOpen(true); }}>Signing workspace</DropdownMenuItem>
              {onPrepareSigning && <DropdownMenuItem disabled={isPdfGenerating || !capabilityAvailable(output.pdf)} onClick={onPrepareSigning}>{officialForm ? 'Sign official form' : 'Prepare current draft for signing'}</DropdownMenuItem>}
              <DropdownMenuItem
                onClick={handleDownloadPdf}
                disabled={isPdfGenerating || !capabilityAvailable(output.pdf)}
                title={output.pdf.status === 'supported' ? undefined : output.pdf.message}
                // Block re-entry while the PDF pipeline runs; the modal doesn't
                // stop a second click on the dropdown item.
              >
                {isPdfGenerating ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <FileText className="h-4 w-4 mr-2" />
                )}
                {isPdfGenerating ? 'Generating PDF…' : 'Download PDF'}
                {!isPdfGenerating && (
                  <DropdownMenuShortcut>{formatShortcut('mod D')}</DropdownMenuShortcut>
                )}
              </DropdownMenuItem>
              {onDownloadTaggedPdf && !isFormsMode && <DropdownMenuItem disabled={isPdfGenerating} onClick={() => setTaggedPdfOpen(true)}>
                <FileText className="h-4 w-4 mr-2" />Tagged PDF (experimental)
              </DropdownMenuItem>}
              {capabilityAvailable(output.word) && (
                <>
                  <DropdownMenuItem
                    onClick={onDownloadDocx}
                    disabled={isDocxGenerating}
                    // Radix sets pointer-events:none on disabled items, so a
                    // second click can't fire while pandoc is running.
                  >
                    {isDocxGenerating ? (
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    ) : (
                      <FileText className="h-4 w-4 mr-2" />
                    )}
                    {isDocxGenerating ? 'Generating Word…' : 'Download Word (.docx)'}
                  </DropdownMenuItem>
                  {canExportWordProofread && onDownloadDocxProofread && (
                    <DropdownMenuItem onClick={onDownloadDocxProofread} disabled={isDocxGenerating}>
                      <FileText className="h-4 w-4 mr-2" />Word with Proofread comments
                    </DropdownMenuItem>
                  )}
                  {hasEnclosures && onDownloadDocxEnclosures && capabilityAvailable(output.wordWithEnclosures) && <>
                    <DropdownMenuItem onClick={onDownloadDocxEnclosures} disabled={isDocxGenerating}>
                      <FileText className="h-4 w-4 mr-2" />Word with enclosure page images
                    </DropdownMenuItem>
                    <div role="note" className="max-w-64 px-2 py-1 text-xs text-muted-foreground">Enclosure pages become images. Text, interactive fields and certificate signatures are not editable or verified in that copy. Originals remain unchanged.</div>
                  </>}
                  {output.word.status === 'partial' && <div role="note" className="max-w-64 px-2 py-1 text-xs text-muted-foreground">{output.word.message}</div>}
                </>
              )}
              {output.word.status === 'unsupported' && output.word.reason === 'fixed-layout-directive' && (
                <div role="note" className="max-w-64 px-2 py-1 text-xs text-muted-foreground">{output.word.message}</div>
              )}
              {capabilityAvailable(output.configuration) && <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onDownloadTex} className="text-muted-foreground">
                  <Braces className="h-4 w-4 mr-2" />Download LaTeX
                </DropdownMenuItem>
                {output.configuration.status === 'partial' && <div role="note" className="max-w-64 px-2 py-1 text-xs text-muted-foreground">{output.configuration.message}</div>}
              </>}
              {capabilityAvailable(output.flat) && <DropdownMenuItem onClick={onDownloadFlatTex} className="text-muted-foreground">
                <Braces className="h-4 w-4 mr-2" />Download Flat LaTeX (Pandoc)
              </DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu
            open={saveMenuOpen}
            onOpenChange={(open) => {
              if (!open && useTourStore.getState().active) return;
              setSaveMenuOpen(open);
            }}
          >
            <DropdownMenuTrigger asChild>
              <Button data-tour="save" aria-label="Document actions" variant="ghost" size="icon" className="h-10 w-10 sm:h-8 sm:w-8">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Draft (this browser)</DropdownMenuLabel>
              <p className="px-2 pb-2 text-xs text-muted-foreground">Drafts autosave. A checkpoint keeps a manual copy until you save another.</p>
              <DropdownMenuItem onClick={() => { const ds = useDocumentsStore.getState(); ds.saveCurrent(); if (ds.currentId) ds.duplicateDocument(ds.currentId); }}><Copy className="h-4 w-4 mr-2" />Duplicate draft</DropdownMenuItem>
              <DropdownMenuItem onClick={handleSaveProgress}>
                <Save className="h-4 w-4 mr-2" />
                Save checkpoint
                <DropdownMenuShortcut>{formatShortcut('mod S')}</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleLoadProgress}>
                <FolderOpen className="h-4 w-4 mr-2" />
                Open saved checkpoint
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Share</DropdownMenuLabel>
              <DropdownMenuItem className="sm:hidden" disabled={!capabilityAvailable(output.share)} title={output.share.status === 'supported' ? undefined : output.share.message} onClick={() => setShareModal('share')}>
                <Link2 className="h-4 w-4 mr-2" />
                Create share link…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setShareModal('import')}>
                <FileInput className="h-4 w-4 mr-2" />
                Open from share link
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setReviewRoundsOpen(true)}>Review rounds…</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs text-muted-foreground font-normal">Import & export drafts</DropdownMenuLabel>
              <DropdownMenuItem onClick={() => setImportLetterModalOpen(true)}><FileUp className="h-4 w-4 mr-2" />Import letter…</DropdownMenuItem>
              <DropdownMenuItem onClick={handleExportDraft}>
                <FileDown className="h-4 w-4 mr-2" />
                Export draft (.json)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
                <FileUp className="h-4 w-4 mr-2" />
                Import draft (.json)
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {recoveryCount > 0 && <DropdownMenuItem onClick={() => {
                void openRecoveredCopies().catch(error => showAppAlert({ title: 'Recovery failed', message: String(error) }));
              }}>Open recovered copies ({recoveryCount})</DropdownMenuItem>}
              <DropdownMenuItem onClick={() => setShowClearFieldsDialog(true)} variant="destructive">
                <Eraser className="h-4 w-4 mr-2" />
                {isFormsMode ? 'Clear form fields…' : 'Clear content (keep letterhead)…'}
              </DropdownMenuItem>
              {!isGenericForm && <DropdownMenuItem onClick={() => setShowResetDialog(true)} variant="destructive">
                <RotateCcw className="h-4 w-4 mr-2" />
                {isFormsMode ? 'Reset form to sample values…' : 'Reset to sample naval letter…'}
              </DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>


      </div>
      {/* Feedback must not move a menu or its trigger while a pointer is down. */}
      {saveStatus && <div role="status" aria-atomic="true" className="pointer-events-none fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md border border-border bg-background px-4 py-2 text-center text-xs text-foreground shadow-elevated">{saveStatus}</div>}
      <div className="flex min-w-0 flex-wrap items-center gap-1 px-4 sm:px-5 py-2 text-xs">
        <DocumentNavigation />
        <Button variant="ghost" size="sm" className="ml-auto h-11 sm:h-8 gap-0.5 sm:gap-1.5 px-2 has-[>svg]:px-0.5 sm:has-[>svg]:px-2.5" onClick={openHistory} disabled={!currentId}><History className="h-3.5 w-3.5" />History</Button>
        {!isFormsMode && <DocumentComments />}
        <Button disabled={!(capabilityAvailable(output.batch) || output.batch.status === 'unsupported' && output.batch.reason === 'configured-form-batch')} title={output.batch.status === 'supported' ? undefined : output.batch.message} data-tour="batch" variant="ghost" size="sm" className="h-11 sm:h-8 gap-0.5 sm:gap-1.5 px-2 has-[>svg]:px-0.5 sm:has-[>svg]:px-2.5" onClick={() => setBatchModalOpen(true)}><Layers className="h-3.5 w-3.5" />Batch</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={toolsTrigger} variant="ghost" size="sm" aria-label="Document tools" data-tour="tools" className="h-11 sm:h-8 gap-0.5 sm:gap-1.5 px-2 has-[>svg]:px-0.5 sm:has-[>svg]:px-2.5">
                <Wrench className="h-3.5 w-3.5" aria-hidden="true" />Tools
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {!isFormsMode && <DropdownMenuItem onClick={() => setFormattingOpen(true)}><FileText className="h-4 w-4" />Formatting…</DropdownMenuItem>}
              <DropdownMenuItem onClick={handleUndo} disabled={!canUndo}><Undo2 className="h-4 w-4" />Undo<DropdownMenuShortcut>{formatShortcut('mod Z')}</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem onClick={handleRedo} disabled={!canRedo}><Redo2 className="h-4 w-4" />Redo<DropdownMenuShortcut>{formatShortcut(REDO_SHORTCUT)}</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem onClick={() => setFindReplaceOpen(true)}><Search className="h-4 w-4" />Find and replace<DropdownMenuShortcut>{formatShortcut('mod H')}</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onRefreshPreview} disabled={isCompiling || !capabilityAvailable(output.preview)} title={output.preview.status === 'supported' ? undefined : output.preview.message}>
                <RefreshCw className={`h-4 w-4 ${isCompiling ? 'animate-spin' : ''}`} />Refresh preview
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => useUIStore.getState().setProofreadOpen(true)}><FileText className="h-4 w-4" />Proofread current draft</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setDocumentGuideOpen(true)}><Compass className="h-4 w-4" />Document type guide</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setAmhsOpen(true)}><FileText className="h-4 w-4" />Draft an AMHS message…</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setFormalEmailOpen(true)}><FileText className="h-4 w-4" />Draft a formal email…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
      </div>
      {signingOpen && <Suspense fallback={<p role="status">Opening signing workspace…</p>}><SigningWorkspace open initialRecordId={capturedSigningId} onOpenChange={setSigningOpen} /></Suspense>}
      {amhsOpen !== undefined && <Suspense fallback={<p role="status">Opening message draft…</p>}><AmhsMessageDialog open={amhsOpen} onOpenChange={setAmhsOpen} onCloseAutoFocus={restoreToolsFocus} /></Suspense>}
      {formalEmailOpen !== undefined && <Suspense fallback={<p role="status">Opening email draft…</p>}><FormalNavalEmailDialog open={formalEmailOpen} onOpenChange={setFormalEmailOpen} onCloseAutoFocus={restoreToolsFocus} /></Suspense>}
      <Dialog open={formattingOpen} onOpenChange={setFormattingOpen}>
        <DialogContent className="sm:max-w-md max-h-[85dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>Document formatting</DialogTitle><DialogDescription>Formatting for this correspondence. Changes are applied to the current draft.</DialogDescription></DialogHeader>
          <DocumentTypeSelector />
          <DialogFooter><Button onClick={() => setFormattingOpen(false)}>Done</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!reviewedDraft} onOpenChange={(open) => { if (!open && !openingDraft) setReviewedDraft(null); }}>
        <DialogContent className="sm:max-w-lg max-h-[85dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>Review draft</DialogTitle><DialogDescription>Open a separate editable copy. Your current document stays in Recents.</DialogDescription></DialogHeader>
          {reviewedDraft && <><SessionPreview session={reviewedDraft.session} /><p className="text-sm text-muted-foreground">{reviewedDraft.session.enclosures.filter((e, i) => e.fileRef || reviewedDraft.files[i]).length} enclosure files and {reviewedDraft.session.paragraphs.filter((p, i) => p.figure?.fileRef || reviewedDraft.figures[i]).length} illustrations{reviewedDraft.basicLetter || reviewedDraft.session.formData.basicLetterFileRef ? ' and a basic letter' : ''} included.</p></>}
          {draftError && <p role="alert" className="text-sm text-destructive">{draftError}</p>}
          <DialogFooter><Button variant="outline" disabled={openingDraft} onClick={() => setReviewedDraft(null)}>Cancel</Button><Button disabled={openingDraft} onClick={() => void openReviewedDraft()}>{openingDraft ? 'Opening…' : 'Open as new document'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      {onDownloadTaggedPdf && taggedPdfOpen && <TaggedPdfExportDialog open={taggedPdfOpen} onOpenChange={setTaggedPdfOpen} onExport={onDownloadTaggedPdf} disabled={isPdfGenerating} />}
      <ReviewRoundsModal wordExport={wordReviewExport} open={reviewRoundsOpen} onOpenChange={setReviewRoundsOpen} />
      {/* Reset confirmation dialog */}
      <AlertDialog open={showResetDialog} onOpenChange={setShowResetDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{isFormsMode ? 'Reset form to sample values?' : 'Reset to sample naval letter?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {isFormsMode
                ? 'This replaces the active form with its sample values. Other documents and saved backups are unchanged.'
                : 'This replaces the active correspondence with the sample naval letter, including its letterhead and content. Other documents and saved backups are unchanged.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleReset} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {isFormsMode ? 'Reset to sample values' : 'Reset to sample naval letter'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Document-wide clear confirmation */}
      <AlertDialog open={showClearFieldsDialog} onOpenChange={setShowClearFieldsDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{isFormsMode ? 'Clear form fields?' : 'Clear content (keep letterhead)?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {isFormsMode
                ? 'This clears all fields and signatures in the active form. Other documents are unchanged.'
                : 'This clears all document content including addressing, signature, paragraphs, references, enclosures, and copy-tos. Document settings return to the Naval Letter defaults.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleClearFields} className="bg-warning text-warning-foreground hover:bg-warning/90">
              {isFormsMode ? 'Clear form fields' : 'Clear content'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </header>
  );
}
