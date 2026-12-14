import { createPortal } from 'react-dom';
import { convertLatexToDocx } from '@/services/docx/pandoc-converter';
import { captureCurrentDocumentRevision } from '@/stores/captureDocument';
import { copyCapturedDocument } from '@/lib/capturedDocument';
import { projectRenderedDocument } from '@/lib/renderedDocument';
import { finishCorrespondencePdf } from '@/services/pdf/finishCorrespondencePdf';
import { documentCapabilities, capabilityAvailable } from '@/lib/documentCapabilities';
import { useOutputCapabilities } from '@/hooks/useOutputCapabilities';
import { useStarterExamples } from '@/hooks/useStarterExamples';
import type { DocumentSnapshot } from '@/stores/historyStore';
import { saveCheckpoint } from '@/lib/saveCheckpoint';
import { usePageScrollLayout } from '@/hooks/usePageScrollLayout';
import { applyTheme, THEMES } from '@/lib/appearance';
import { loadFigureFiles } from '@/services/latex/figureAssets';
import { publicationMarking } from '@/lib/publicationMarking';
import { useEffect, useCallback, useMemo, useState, useRef, lazy, Suspense, type CSSProperties } from 'react';
import { PANEL_TRANSITION_MS } from '@/lib/panelMotion';
import { Header } from '@/components/layout/Header';
import { BetaBanner } from '@/components/BetaBanner';
import { ReadinessMeter } from '@/components/layout/ReadinessMeter';
import { ProofreadButton } from '@/components/ProofreadButton';
import { ProofreadModal } from '@/components/modals/ProofreadModal';
import { FormPanel } from '@/components/layout/FormPanel';
import { renderCorrespondencePdf } from '@/services/exports/correspondence';
import { pageStartNumber } from '@/lib/endorsement';
import { EditorSidebar } from '@/components/layout/EditorSidebar';
import { UpdateAvailableButton } from '@/components/layout/UpdateAvailableButton';
import { registerUpdateGuard, restoreUpdateCheckpoint, finishUpdateRestore } from '@/lib/updateCheckpoint';
import { MobileRecents } from '@/components/layout/MobileRecents';
import { SettingsModal } from '@/components/modals/SettingsModal';
import { HelpModal } from '@/components/modals/HelpModal';
import { TrashModal } from '@/components/modals/TrashModal';
import { VersionHistoryModal } from '@/components/modals/VersionHistoryModal';
import { PreviewPanel } from '@/components/layout/PreviewPanel';
import { ResizableDivider } from '@/components/layout/ResizableDivider';
import { ProfileManager } from '@/components/modals/ProfileManager';
import { ProfileModal } from '@/components/modals/ProfileModal';
import { ReferenceLibraryModal } from '@/components/modals/ReferenceLibraryModal';
import { toggleWorkspacePreview, useCorrespondenceManualStore } from '@/stores/correspondenceManualStore';
const ReferenceDock = lazy(() => import('@/components/manual/ReferenceDock'));
// MobilePreviewModal renders the shared in-app PdfViewer (react-pdf + pdf.js),
// which Rollup emits as its own chunk because the desktop panel dynamically
// imports the same component — one pdf.js copy for both surfaces. The modal
// stays lazy too; the mobilePreviewOpen gate below holds the fetch until the
// user taps "Preview PDF".
const MobilePreviewModal = lazy(() =>
  import('@/components/modals/MobilePreviewModal').then((m) => ({
    default: m.MobilePreviewModal,
  }))
);
import { AboutModal } from '@/components/modals/AboutModal';
import { ImportLetterModal } from '@/components/modals/ImportLetterModal';
import { NISTComplianceModal } from '@/components/modals/NISTComplianceModal';
import { BatchModal } from '@/components/modals/BatchModal';
import { FindReplaceModal } from '@/components/modals/FindReplaceModal';
import { TemplateLoaderModal } from '@/components/modals/TemplateLoaderModal';
import { DocumentGuideModal } from '@/components/modals/DocumentGuideModal';
import { WelcomeModal, showWelcomeOnFirstVisit } from '@/components/modals/WelcomeModal';
import { TourOverlay } from '@/components/tour/TourOverlay';
import { ActivationChecklist } from '@/components/onboarding/ActivationChecklist';
import { PIIWarningModal } from '@/components/modals/PIIWarningModal';
import { ActionPackageWorkspace } from '@/components/ActionPackageWorkspace';
import { PackageWorkingCopyReturn } from '@/components/PackageWorkingCopyReturn';
import { usePreparedExports } from '@/hooks/usePreparedExports';
import { usePrintCurrentDocument } from '@/hooks/usePrintCurrentDocument';
import { createExportGate } from '@/lib/exportController';
import { ExportMarkingReviewModal } from '@/components/modals/ExportMarkingReviewModal';
import { ParagraphStructureModal } from '@/components/modals/ParagraphStructureModal';
import { LogViewerModal } from '@/components/modals/LogViewerModal';
import { ShareModal } from '@/components/modals/ShareModal';
import { UpdatePromptModal } from '@/components/modals/UpdatePromptModal';
import { InstallAppModal } from '@/components/modals/InstallAppModal';
import { DownloadProgressModal } from '@/components/modals/DownloadProgressModal';
import { CompileErrorModal } from '@/components/modals/CompileErrorModal';
import { type DownloadProgressPhase } from '@/components/modals/downloadProgressTypes';
import { parseShareUrl } from '@/lib/shareCrypto';
import { decodeHandoff, parseHandoffUrl } from '@/lib/localHandoff';
import { showAppAlert } from '@/stores/alertStore';
import { BrowserCompatibilityNotice } from '@/components/BrowserCompatibilityNotice';
import { AppAlertDialog } from '@/components/AppAlertDialog';
import { StorageNotice } from '@/components/StorageNotice';
import { ConnectivityModal } from '@/components/modals/ConnectivityModal';
import { BackupNotice } from '@/components/BackupNotice';
import { InstallNotice } from '@/components/InstallNotice';
import { probeStorageHealth, requestPersistentStorage } from '@/lib/documentsDb';
import { useUIStore } from '@/stores/uiStore';
import { useDocumentStore, type SerializedSession } from '@/stores/documentStore';
import { useFormStore } from '@/stores/formStore';
import { useBatchStore } from '@/stores/batchStore';
import { useFormCatalog } from '@/services/formCatalog';
import { diagnosticText } from '@/services/forms/model';
import { renderForm } from '@/services/forms/render';
import { useDocumentsStore, captureDocumentTarget, isCurrentDocumentTarget, openSessionAsNew, changeDocumentHistory, captureDocumentScope, isCurrentDocumentScope, hydrateDocumentAssets, newCorrespondenceDocument, type DocumentTarget } from '@/stores/documentsStore';
import { useBackupStore } from '@/stores/backupStore';
import { useEditorOutlineStore } from '@/stores/editorOutlineStore';
import { useEditorSections } from '@/components/layout/editorSections';
import { CommandPalette, type CommandGroup } from '@/components/modals/CommandPalette';
import { TooltipProvider } from '@/components/ui/tooltip';
import { sessionSearchFields, findSearchMatch } from '@/lib/workspaceSearch';
import { useUserTemplatesStore } from '@/stores/userTemplatesStore';
import { LETTER_TEMPLATES } from '@/data/templates';
import { formatShortcut } from '@/lib/platform';
import {
  CornerDownRight,
  Plus,
  FileText,
  Download,
  Save,
  Layers,
  Compass,
  BookOpen,
  Hash,
  Paperclip,
  Braces,
  FileDown,
  Link2,
  Search,
  History,
  Copy,
  Users,
  MoonStar,
  PanelRight,
  MonitorDown,
  Settings,
  Trash2,
  CircleHelp,
} from 'lucide-react';
import { useLogStore } from '@/stores/logStore';
import { useLatexEngine, useServiceWorker, useInstallPrompt, promptInstall } from '@/hooks';
import { useInstallStore } from '@/stores/installStore';
import { generateAllLatexFiles, type GeneratedFiles } from '@/services/latex/generator';
import { loadAttachment } from '@/lib/attachments';
import { loadOfficialPdfSource, officialPdfProfile } from '@/services/forms/officialPdfProfiles';
import { generateNavmc10274Pdf, loadNavmc10274Templates } from '@/services/pdf/navmc10274Generator';
import { generateNavmc11811Pdf, loadNavmc11811Template } from '@/services/pdf/navmc11811Generator';
import { applyPlaceholdersToNavmc11811, buildNavmc11811DefaultValues } from '@/lib/placeholders';
import { shouldAssembleBasicLetter } from '@/services/pdf/assembleEndorsement';
import { DOC_TYPE_LABELS, formTypeLabel } from '@/types/document';
import { prefersMobileLayout, readLayoutEnvironment } from '@/utils/device/layout';

// Latest download triggers, published by App in an effect. Held at module scope
// (like editorOutlineStore's jump handler) so the command-palette groups — built
// during render — can dispatch a download without referencing a ref-reading
// callback during render, which the React rules forbid.
const commandDownloadTriggers: { pdf: () => void; docx: () => void } = {
  pdf: () => {},
  docx: () => {},
};

// Resolve every figure before compiling so a previous render cannot supply its bytes.
async function addFigureFiles(files: Record<string, string | Uint8Array>, figures: GeneratedFiles['figures']): Promise<void> {
  await loadFigureFiles(files, figures, loadAttachment);
}

function App() {
  const pageScroll = usePageScrollLayout();
  const formCatalog = useFormCatalog();

  // Individual selectors so Zustand only re-renders App on the specific field's
  // change, not on every store update. Setters are stable, so selecting them is free.
  const theme = useUIStore((s) => s.theme);
  const density = useUIStore((s) => s.density);
  const [packageEditorHost, setPackageEditorHost] = useState<HTMLDivElement | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const isMobile = useUIStore((s) => s.isMobile);
  const setIsMobile = useUIStore((s) => s.setIsMobile);
  // Gate the lazy MobilePreviewModal; chunk fetches on first open only.
  const mobilePreviewOpen = useUIStore((s) => s.mobilePreviewOpen);
  const previewVisible = useUIStore((s) => s.previewVisible);
  const referenceDock = useCorrespondenceManualStore((state) => !!state.dock);
  const previewWidth = useUIStore((s) => s.previewWidth);
  const setPreviewVisible = useUIStore((s) => s.setPreviewVisible);
  const setPreviewWidth = useUIStore((s) => s.setPreviewWidth);
  const setFindReplaceOpen = useUIStore((s) => s.setFindReplaceOpen);
  const piiWarningOpen = useUIStore((s) => s.piiWarningOpen);
  const setTemplateLoaderOpen = useUIStore((s) => s.setTemplateLoaderOpen);
  const setReferenceLibraryOpen = useUIStore((s) => s.setReferenceLibraryOpen);
  const setShareModal = useUIStore((s) => s.setShareModal);
  const shareModal = useUIStore((s) => s.shareModal);
  const closeAllModals = useUIStore((s) => s.closeAllModals);
  const fullQualityPreview = useUIStore((s) => s.fullQualityPreview);
  const commandPaletteOpen = useUIStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useUIStore((s) => s.setCommandPaletteOpen);
  // The current document's section outline drives the palette's "Jump to section" group.
  const { sections: outlineSections } = useEditorSections();
  const mainContainerRef = useRef<HTMLElement>(null);
  // Individual selectors, not a full useDocumentStore() subscription. These are
  // the slices that should invalidate the debounced compile; other setter calls
  // no longer wake App. compilePdf reads the full store via getState() at call time.
  const docType = useDocumentStore((s) => s.docType);
  const documentMode = useDocumentStore((s) => s.documentMode);
  const currentDocId = useDocumentsStore((s) => s.currentId);
  const activationEpoch = useDocumentsStore((s) => s.activationEpoch);
  const formData = useDocumentStore((s) => s.formData);
  const references = useDocumentStore((s) => s.references);
  const enclosures = useDocumentStore((s) => s.enclosures);
  const paragraphs = useDocumentStore((s) => s.paragraphs);
  const copyTos = useDocumentStore((s) => s.copyTos);
  const starterExamples = useStarterExamples(workspaceReady, docType, formData, copyTos);
  const hiddenStarterSections = starterExamples.hiddenSections;
  const distributions = useDocumentStore((s) => s.distributions);
  const endItems = useDocumentStore((s) => s.endItems);
  const publicationTables = useDocumentStore((s) => s.publicationTables);
  const documentCategory = useDocumentStore((s) => s.documentCategory);
  const formType = useDocumentStore((s) => s.formType);
  // Individual selectors so App re-renders only when one of these slices changes.
  const navmc10274 = useFormStore((s) => s.navmc10274);
  const navmc11811 = useFormStore((s) => s.navmc11811);
  const officialPdfEdition = useFormStore((s) => s.officialPdfEdition);
  const includeCoverPage = useFormStore((s) => s.includeCoverPage);
  const genericForm = useDocumentStore(s => s.genericForm);
  // Individual selectors across the remaining stores too.
  const addLogDirect = useLogStore((s) => s.addLogDirect);
  const { isReady, compile, waitForReady, error: engineError } = useLatexEngine();
  const countBasicLetterPages = useCallback(async (session: SerializedSession) => {
    if (!await waitForReady()) throw new Error('The PDF engine is unavailable.');
    const draft = structuredClone(session);
    // Count the correspondence itself. Retain the rows in the enclosure list,
    // but exclude attached enclosure pages and any original already prepended.
    draft.enclosures = draft.enclosures.map(enclosure => ({ ...enclosure, fileRef: undefined, hasFile: false }));
    draft.formData.basicLetterFile = undefined;
    draft.formData.basicLetterFileRef = undefined;
    const [{ PDFDocument }, { pdfBytes }] = await Promise.all([
      import('pdf-lib'),
      renderCorrespondencePdf({ ...draft, endItems: draft.endItems ?? [], publicationTables: draft.publicationTables ?? {} },
        { referenceDate: new Date(session.timestamp) }, { compile }, new AbortController().signal),
    ]);
    const pdf = await PDFDocument.load(pdfBytes);
    return pageStartNumber(session.docType, session.formData.startingPageNumber) + pdf.getPageCount();
  }, [compile, waitForReady]);
  const { updateAvailable, promptUpdate, showUpdatePrompt, confirmUpdate, dismissUpdatePrompt, updating } = useServiceWorker();
  // Capture beforeinstallprompt / appinstalled + seed standalone detection.
  useInstallPrompt();
  const isInstalled = useInstallStore((s) => s.isInstalled);

  const [pdfPreview, setPdfPreview] = useState<{ url: string; hasHints: boolean } | null>(null);
  const pdfUrl = pdfPreview?.url;
  const [formPdfUrl, setFormPdfUrl] = useState<string | null>(null);
  const [pdfDocumentId, setPdfDocumentId] = useState<string | null>(null);
  const [formPdfDocumentId, setFormPdfDocumentId] = useState<string | null>(null);
  const [renderedCorrespondence, setRenderedCorrespondence] = useState<DocumentTarget | null>(null);
  const [isCompiling, setIsCompiling] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  // Full compile-failure log from SwiftLaTeX. Drives the compile-error modal,
  // kept separate from the logStore feed as a clean one-shot value.
  const [compileLog, setCompileLog] = useState<string | null>(null);
  // Live-preview compile errors pop a modal the first time a new error appears.
  // lastShownCompileErrorRef holds the text already shown so repeated debounce
  // cycles with the same error don't re-pop; reset to null on success.
  const [compileErrorModalOpen, setCompileErrorModalOpen] = useState(false);
  const lastShownCompileErrorRef = useRef<string | null>(null);
  useEffect(() => { lastShownCompileErrorRef.current = null; }, [currentDocId, activationEpoch]);
  // Download progress (PDF + DOCX). Non-null means a download is in flight or
  // failed; drives the modal and the Header's "Generating…" menu state.
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressPhase | null>(null);
  const [exportGate] = useState(createExportGate);
  const preparedExports = usePreparedExports({ isReady, gate: exportGate, compile, waitForReady, setProgress: setDownloadProgress });
  const { request: requestExport, retry: retryExport } = preparedExports;
  const printCurrentDocument = usePrintCurrentDocument({ compile, waitForReady });
  const compileTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const formCompileTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isResettingRef = useRef(false);
  // Idle-time full-quality preview upgrade. When fullQualityPreview is off
  // (default, for responsiveness), the resting preview gets its enclosures and
  // signature fields once the user goes idle. previewGenRef stamps each compile
  // so an earlier pass cannot replace the current PDF. A new compile cancels
  // the existing idle handle.
  const [previewEnhanced, setPreviewEnhanced] = useState(false);
  const previewGenRef = useRef(0);
  const idleEnhanceRef = useRef<number | null>(null);
  const cancelIdleEnhance = useCallback(() => {
    if (idleEnhanceRef.current == null) return;
    if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleEnhanceRef.current);
    else clearTimeout(idleEnhanceRef.current);
    idleEnhanceRef.current = null;
  }, []);

  // Share link payload from the URL hash (#s=...), parsed once at mount via a
  // lazy initializer to avoid a flash of the empty editor before the import modal.
  const [sharePayloadFromHash, setSharePayloadFromHash] = useState<string | null>(() =>
    parseShareUrl(window.location.href)
  );

  // Someone who followed a share or companion link came for that document, not
  // a welcome. Captured at mount: both hashes are cleared from the address bar,
  // the share hash possibly before the registry finishes hydrating.
  const arrivedByLinkRef = useRef(sharePayloadFromHash !== null);

  // If the URL had a share hash, open the import modal once on mount, after
  // render rather than during state init.
  useEffect(() => {
    if (sharePayloadFromHash) {
      setShareModal('import');
    }
  }, [sharePayloadFromHash, setShareModal]);

  // A letter handed over by the local companion (#d=) needs no password:
  // the fragment never left the machine. Read it and clear the address bar
  // at once, so the letter is not left sitting in the browser's history;
  // applying it waits for hydration below, which would otherwise resume the
  // last document over the top of it.
  const pendingHandoff = useRef<SerializedSession | null>(null);
  useEffect(() => {
    const payload = parseHandoffUrl(window.location.href);
    if (!payload) { return; }
    arrivedByLinkRef.current = true;
    const u = window.location;
    window.history.replaceState(null, '', u.pathname + u.search);
    const session = decodeHandoff(payload);
    if (session) { pendingHandoff.current = session; return; }
    showAppAlert({
      title: 'That link could not be opened',
      message: 'The letter in the link is incomplete or was altered on the way. Render it again and use the new link.',
    });
  }, []);

  useEffect(() => applyTheme(theme), [theme]);

  // Apply density to document
  useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);

  // Track if initial setup has been done
  const initialSetupDoneRef = useRef(false);

  // Detect mobile/tablet devices. iPads and tablets use the mobile UI because
  // embedded PDF preview doesn't work well there.
  useEffect(() => {
    const checkMobile = () => {
      const environment = readLayoutEnvironment();
      const { width } = environment;
      const isMobileOrTablet = prefersMobileLayout(environment);
      setIsMobile(isMobileOrTablet);

      // Only set preview visibility on initial setup, not on every resize
      if (!initialSetupDoneRef.current) {
        initialSetupDoneRef.current = true;
        // Check if user has a persisted preference. Reading localStorage can throw
        // (blocked site data) or the value can be corrupt; treat either as "no
        // preference" so this never aborts the resize listener registration below.
        let hasPersistedPreference = false;
        try {
          const stored = localStorage.getItem('dondocs_ui');
          hasPersistedPreference = !!stored && JSON.parse(stored)?.state?.previewVisible !== undefined;
        } catch {
          // blocked or corrupt storage: keep the default (no preference)
        }

        if (!hasPersistedPreference) {
          // First-time user: show preview on desktop, hide on mobile
          setPreviewVisible(!isMobileOrTablet && width >= 1024);
        }
      }
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, [setIsMobile, setPreviewVisible]);

  // Bootstrap the document registry on initial load.
  useEffect(() => {
    // The owner prepares a resumed or profile-seeded document before readiness.
    let cancelled = false;
    // A letter handed over in the URL outranks both a resumed document and a
    // freshly seeded one: the person followed a link to this exact letter.
    // It goes last, once hydration has stopped writing to the store.
    const applyHandoff = () => {
      const session = pendingHandoff.current;
      if (cancelled || !session) return false;
      pendingHandoff.current = null;
      openSessionAsNew(session);
      return true;
    };
    void useDocumentsStore
      .getState()
      .init()
      .then((resumed) => {
        if (__RELEASE_ID__) {
          try { if (restoreUpdateCheckpoint()) return; }
          catch (error) {
            useDocumentsStore.getState().newDocument();
            showAppAlert({ title: 'Document could not be reopened', message: error instanceof Error ? error.message : String(error) });
            return;
          }
        }
        if (applyHandoff()) return;
        if (resumed) return;
        if (!cancelled && !arrivedByLinkRef.current) showWelcomeOnFirstVisit();
      })
      // Hydration shouldn't reject (storage failures are caught internally), but
      // if it ever does, degrade to a usable seeded document instead of an
      // unhandled rejection that leaves the editor unseeded.
      .catch(() => {
        if (applyHandoff()) return;
        if (!cancelled) useDocumentsStore.getState().newDocument();
      })
      // Probe how durable storage is only AFTER hydration/migration settles, so a
      // returning user's just-migrated docs are already in IndexedDB and the
      // StorageNotice can't be suppressed by reading an empty store mid-migration.
      // Request persistence first so the probe reports the post-grant state —
      // for most Chromium users this quietly flips 'evictable' to 'ok' and, more
      // importantly, stops the browser evicting the service worker's precache
      // (the root of the recurring unstyled-shell loop).
      .finally(() => {
        if (!cancelled) setWorkspaceReady(true);
        void requestPersistentStorage()
          .catch(() => false)
          .then(() => probeStorageHealth())
          .then((health) => {
            if (!cancelled) useUIStore.getState().setStorageHealth(health);
          })
          .catch(() => {
            /* probe is best-effort; leave storageHealth at its default */
          });
        // Reclaim enclosure blobs orphaned by past deletes/edits, once the
        // registry has fully hydrated so the mark set is complete. Deferred to
        // idle so it never competes with first paint; self-guarded and lazily
        // imported (keeps the collector out of the initial bundle).
        const reclaim = () =>
          void import('@/lib/attachmentGc').then((m) => void m.sweepOrphanedAttachments());
        if ('requestIdleCallback' in window) {
          (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(reclaim);
        } else {
          setTimeout(reclaim, 3000);
        }
      });
    // Reconnect a previously-chosen synced-backup file (no-op if none / unsupported).
    void useBackupStore.getState().init();
    return () => {
      cancelled = true;
    };
    // Only run on initial mount
  }, []);

  // Compile PDF
  // Upgrade a base preview PDF to full quality — merge enclosures + hyperlink
  // annotations, then add signature fields using the same finishing steps as
  // export. Both preview passes keep the hints from the captured compile.
  const enhancePreviewPdf = useCallback(
    async (pdfBytes: Uint8Array, currentStore: DocumentSnapshot, referenceDate: Date, generated: GeneratedFiles): Promise<Uint8Array> => {
      const finished = await finishCorrespondencePdf(pdfBytes, currentStore.docType, currentStore.formData, generated, currentStore.paragraphs, { marking: publicationMarking(currentStore.formData, currentStore.paragraphs), referenceDate });
      if (finished.errors.length) throw new Error(finished.errors.map(issue => `${issue.title}: ${issue.error}`).join('; '));
      return finished.pdfBytes;
    },
    []
  );

  const batchRunning = useBatchStore((s) => s.status === 'running');
  const compilePdf = useCallback(async () => {
    if (useBatchStore.getState().status === 'running') return;
    if (!isReady) return;
    if (useDocumentStore.getState().documentCategory === 'forms') return;
    const target = captureDocumentTarget();
    if (!target) return;
    const previewDocumentId = target.scope.documentId;
    // Invalidate any pending idle upgrade and stamp this compile so a late idle
    // pass from a previous edit can't swap in a stale PDF.
    cancelIdleEnhance();
    const gen = ++previewGenRef.current;

    // Don't show new compiling state if we're recovering from a reset
    if (!isResettingRef.current) {
      setIsCompiling(true);
    }
    setCompileError(null);
    setCompileLog(null);

    try {
      // If the document was just restored, its enclosure bytes may still be
      // streaming back from the attachments store; make sure they're present
      // before the pipeline reads file.data (no-op once already hydrated).
      await hydrateDocumentAssets(target.scope);
      if (!isCurrentDocumentTarget(target) || gen !== previewGenRef.current) return;
      // Read the full store via getState() at compile time; the debounce dep
      // array already handles when to re-compile, so the state here is current.
      const captured = projectRenderedDocument(captureCurrentDocumentRevision());
      const currentStore = copyCapturedDocument(captured).document;
      const referenceDate = new Date(captured.source.capturedAt);
      const generated = generateAllLatexFiles(currentStore, currentStore.formData.classLevel, referenceDate, undefined, { previewHints: true, hiddenStarterSections });
      const { texFiles, enclosures: generatedEnclosures, includeHyperlinks, signatureImage, referenceUrls, figures } = generated;

      // Build files object including signature image if present
      const files: Record<string, string | Uint8Array> = { ...texFiles };
      if (signatureImage) {
        files['attachments/signature.png'] = signatureImage;
      }
      await addFigureFiles(files, figures);

      let pdfBytes = await compile(files);

      if (pdfBytes) {
        // Is there anything beyond the base letter to show (enclosures, hyperlink
        // annotations, or a digital-signature field)?
        const hasEnhancements =
          generatedEnclosures.length > 0 ||
          (includeHyperlinks && referenceUrls.length > 0) ||
          currentStore.formData.signatureType === 'digital' ||
          // A basic-letter PDF assembles ahead of the endorsement in
          // enhancePreviewPdf (new-page only), so the preview must run that pass.
          shouldAssembleBasicLetter(currentStore.docType, currentStore.formData);
        const basePdfBytes = pdfBytes;

        // fullQualityPreview runs the full pipeline inline. When off (default),
        // the base letter is shown now (fast) and upgraded to full quality once
        // the user is idle (see below), so per-keystroke previews stay cheap.
        if (fullQualityPreview && hasEnhancements) {
          pdfBytes = await enhancePreviewPdf(pdfBytes, currentStore, referenceDate, generated);
        }
        if (!isCurrentDocumentTarget(target) || gen !== previewGenRef.current) return;

        // Revoke the old URL on a delay: the viewer double-buffers document
        // swaps, so an in-flight load of the outgoing URL may still be reading
        // it (the idle-enhance pass replaces the resting compile within the
        // same second). Immediate revocation aborts that read — harmless (the
        // swap machine abandons quietly) but it litters the console with
        // pdf.js fetch warnings. A few seconds keeps every in-flight load
        // alive; blobs are ~100 KB, so the deferred memory cost is trivial.
        if (pdfUrl) {
          const stale = pdfUrl;
          setTimeout(() => URL.revokeObjectURL(stale), 5000);
        }

        const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        setPdfPreview({ url, hasHints: !!generated.hasPreviewHints });
        setPdfDocumentId(previewDocumentId);
        setRenderedCorrespondence(target);
        setPreviewEnhanced(fullQualityPreview && hasEnhancements);
        // Success: clear any held-over log and reset the modal dedup guard so a
        // future failure (including a re-break of the same error) pops again.
        setCompileLog(null);
        setCompileErrorModalOpen(false);
        lastShownCompileErrorRef.current = null;

        // Not full-quality but there's more to show: upgrade the resting preview
        // with export-quality finishing once the browser is idle. The compile
        // generation keeps an earlier edit from replacing the current preview.
        if (!fullQualityPreview && hasEnhancements) {
          const runIdleEnhance = () => {
            idleEnhanceRef.current = null;
            if (!isCurrentDocumentTarget(target) || gen !== previewGenRef.current) return; // a newer compile superseded us
            void enhancePreviewPdf(basePdfBytes, currentStore, referenceDate, generated)
              .then((enhanced) => {
                if (!isCurrentDocumentTarget(target) || gen !== previewGenRef.current) return; // went stale during the async work
                const enhancedUrl = URL.createObjectURL(
                  new Blob([new Uint8Array(enhanced)], { type: 'application/pdf' })
                );
                setPdfPreview((prev) => {
                  // Deferred like the resting-compile revocation above: the
                  // viewer may be mid-load on `prev` when the enhanced swap
                  // lands.
                  if (prev) setTimeout(() => URL.revokeObjectURL(prev.url), 5000);
                  return { url: enhancedUrl, hasHints: !!generated.hasPreviewHints };
                });
                setPreviewEnhanced(true);
              })
              .catch((err) => addLogDirect('info', `Idle preview upgrade skipped: ${err instanceof Error ? err.message : 'error'}`));
          };
          if (typeof window.requestIdleCallback === 'function') {
            idleEnhanceRef.current = window.requestIdleCallback(runIdleEnhance, { timeout: 2500 });
          } else {
            idleEnhanceRef.current = window.setTimeout(runIdleEnhance, 500) as unknown as number;
          }
        }
      }
      // Clear reset flag on success
      isResettingRef.current = false;
    } catch (err) {
      if (!isCurrentDocumentTarget(target) || gen !== previewGenRef.current) return;
      console.error('Compilation error:', err);
      const errorMessage = err instanceof Error ? err.message : 'Compilation failed';
      // Get compile log directly from error if available (for immediate access)
      const errCompileLog = (err as Error & { compileLog?: string })?.compileLog;

      // If engine reset is needed, mark that we're resetting so next compile doesn't flash
      if (errorMessage === 'ENGINE_RESET_NEEDED') {
        isResettingRef.current = true;
      } else {
        setCompileError(errorMessage);
        setCompileLog(errCompileLog ?? null);
        // Add error and full log to log store directly so it's available when user opens log viewer
        addLogDirect('error', `Compilation failed: ${errorMessage}`);
        if (errCompileLog) {
          addLogDirect('error', errCompileLog);
        }
      }
    } finally {
      if (gen === previewGenRef.current) setIsCompiling(false);
    }
    // documentStore is read via getState() inside, so it's not a dep; only the
    // values closed over are. pdfUrl is captured for revocation.
  }, [isReady, compile, pdfUrl, addLogDirect, fullQualityPreview, enhancePreviewPdf, cancelIdleEnhance, hiddenStarterSections]);

  // Auto-open the compile-error modal when a new error (different message than
  // the last one shown) appears, so a persistent error doesn't re-pop every
  // debounce cycle.
  //
  // Hidden/background previews cannot take over an authoring or shared-import
  // dialog. Retain their error and show it when that preview is requested.
  const compileErrorCanOpen = (isMobile ? mobilePreviewOpen : previewVisible) && shareModal === null;
  useEffect(() => {
    if (!compileErrorCanOpen) return;
    if (!compileError) return;
    if (compileError === lastShownCompileErrorRef.current) return;
    if (downloadProgress !== null) return;
    if (piiWarningOpen) return;
    lastShownCompileErrorRef.current = compileError;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCompileErrorModalOpen(true);
  }, [compileError, downloadProgress, piiWarningOpen, compileErrorCanOpen]);

  // Debounced compilation on document changes
  useEffect(() => {
    if (!workspaceReady || !isReady || batchRunning || updating || documentCategory === 'forms') return;

    if (compileTimeoutRef.current) {
      clearTimeout(compileTimeoutRef.current);
    }

    compileTimeoutRef.current = setTimeout(() => {
      compilePdf();
    }, 1500);

    return () => {
      if (compileTimeoutRef.current) {
        clearTimeout(compileTimeoutRef.current);
      }
      // A pending edit supersedes any queued idle upgrade from the last compile.
      cancelIdleEnhance();
      // This is a generation counter, intentionally invalidated at cleanup.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      ++previewGenRef.current;
    };
    // Deps are the slices that should invalidate a re-compile. compilePdf is not
    // a dep: it reads documentStore via getState(), and a new compilePdf identity
    // (e.g. from pdfUrl changing) shouldn't kick off a debounce cycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isReady,
    workspaceReady,
    currentDocId,
    activationEpoch,
    documentCategory,
    batchRunning,
    updating,
    docType,
    documentMode,
    formData,
    references,
    enclosures,
    paragraphs,
    copyTos,
    distributions,
    endItems,
    publicationTables,
    fullQualityPreview,
    hiddenStarterSections,
  ]);

  // Form PDF preview state. Templates load async, so cache them.
  const [navmc10274Templates, setNavmc10274Templates] = useState<{
    page1: ArrayBuffer;
    page2: ArrayBuffer;
    page3: ArrayBuffer;
  } | null>(null);
  const [administrativeSource, setAdministrativeSource] = useState<{ edition: string; bytes: ArrayBuffer }>();
  const [navmc11811Template, setNavmc11811Template] = useState<ArrayBuffer | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [errorDocumentId, setErrorDocumentId] = useState(currentDocId);
  const [errorActivationEpoch, setErrorActivationEpoch] = useState(activationEpoch);
  // A previous draft's failure must not appear on the newly selected draft.
  if (errorDocumentId !== currentDocId || errorActivationEpoch !== activationEpoch) {
    setErrorDocumentId(currentDocId);
    setErrorActivationEpoch(activationEpoch);
    setCompileError(null);
    setCompileLog(null);
    setCompileErrorModalOpen(false);
    setFormError(null);
  }
  const [formRefresh, setFormRefresh] = useState(0);
  const [renderedForm, setRenderedForm] = useState<DocumentTarget | null>(null);
  const formIsCompiling = !formError && !isCurrentDocumentTarget(renderedForm);
  useEffect(() => registerUpdateGuard(() => {
    if (!workspaceReady || isCompiling || documentCategory === 'forms' && formIsCompiling
      || downloadProgress && !['success', 'error'].includes(downloadProgress.kind)) {
      throw new Error('Finish document generation or download before updating.');
    }
  }), [workspaceReady, isCompiling, documentCategory, formIsCompiling, downloadProgress]);
  useEffect(() => { if (workspaceReady && __RELEASE_ID__) finishUpdateRestore(); }, [workspaceReady]);

  // Template results belong to the document activation that requested them.
  useEffect(() => {
    if (!workspaceReady || documentCategory !== 'forms') return;
    const scope = captureDocumentScope();
    if (!scope || scope.documentId !== currentDocId || scope.epoch !== activationEpoch) return;
    let cancelled = false;
    const owns = () => !cancelled && isCurrentDocumentScope(scope)
      && useDocumentStore.getState().documentCategory === 'forms'
      && useDocumentStore.getState().formType === formType;
    if (formType === 'navmc_10274' && !officialPdfEdition && !navmc10274Templates) {
      void loadNavmc10274Templates()
        .then(templates => { if (owns()) setNavmc10274Templates(templates); })
        .catch(() => { if (owns()) setFormError('Could not load the NAVMC 10274 template. Check your connection, then refresh the preview.'); });
    }
    if (formType === 'navmc_10274' && officialPdfEdition && officialPdfEdition !== administrativeSource?.edition) {
      void Promise.resolve().then(() => loadOfficialPdfSource(officialPdfProfile(formType, officialPdfEdition)!))
        .then(bytes => { if (owns()) setAdministrativeSource({ edition: officialPdfEdition, bytes }); })
        .catch(() => { if (owns()) setFormError('Could not load the NAVMC 10274 template. Check your connection, then refresh the preview.'); });
    }
    if (formType === 'navmc_118_11' && !navmc11811Template) {
      void loadNavmc11811Template(!!officialPdfEdition)
        .then(template => { if (owns()) setNavmc11811Template(template); })
        .catch(() => { if (owns()) setFormError('Could not load the NAVMC 118 (11) template. Check your connection, then refresh the preview.'); });
    }
    return () => { cancelled = true; };
  }, [workspaceReady, currentDocId, activationEpoch, documentCategory, formType, administrativeSource, navmc10274Templates, navmc11811Template, officialPdfEdition, formRefresh]);

  // Generate form preview based on selected form type
  useEffect(() => {
    if (documentCategory !== 'forms') return;
    let cancelled = false;
    const target = captureDocumentTarget();
    if (!target || target.scope.documentId !== currentDocId) return;

    if (formCompileTimeoutRef.current) {
      clearTimeout(formCompileTimeoutRef.current);
    }

    // A pending or failed template load cannot start a preview. Keep its error
    // until another owned load or a real generation attempt can replace it.
    if (formType === 'navmc_10274' && (officialPdfEdition ? administrativeSource?.edition !== officialPdfEdition : !navmc10274Templates)
      || formType === 'navmc_118_11' && !navmc11811Template) return;

    formCompileTimeoutRef.current = setTimeout(async () => {
      if (cancelled || !isCurrentDocumentTarget(target)) return;
      setRenderedForm(null);
      try {
        const content = copyCapturedDocument(projectRenderedDocument(captureCurrentDocumentRevision()));
        const owned = content.document;
        setFormError(null);
        let pdfBytes: Uint8Array | null = null;
        let previewIssue: string | null = null;

        if (formType === 'navmc_10274' && owned.forms?.officialPdfEdition && administrativeSource?.edition === owned.forms.officialPdfEdition) {
          const { fillAdministrativeAction } = await import('@/services/pdf/navmc10274Native');
          pdfBytes = await fillAdministrativeAction(owned.forms.navmc10274!, administrativeSource.bytes, { includeCoverPage: owned.forms.includeCoverPage });
        } else if (formType === 'navmc_10274' && navmc10274Templates) {
          pdfBytes = await generateNavmc10274Pdf(
            owned.forms!.navmc10274!,
            navmc10274Templates.page1.slice(0),
            navmc10274Templates.page2.slice(0),
            navmc10274Templates.page3.slice(0),
            { includeCoverPage: owned.forms!.includeCoverPage }
          );
        } else if (formType === 'navmc_118_11' && navmc11811Template) {
          // Resolve cross-field placeholders ({{NAME}}, {{DATE}}, etc.) from the
          // form's own values, so {{NAME}} in the remarks field renders the joined
          // name in the PDF instead of the literal token.
          const values = buildNavmc11811DefaultValues(owned.forms!.navmc11811!);
          const resolved = applyPlaceholdersToNavmc11811(owned.forms!.navmc11811!, values);
          pdfBytes = await generateNavmc11811Pdf(
            resolved,
            navmc11811Template.slice(0),
          );
        } else {
          // Config-driven forms (form.json): the registry resolves the type,
          // the generic renderer draws it. Null for unknown types.
          if (genericForm?.definition.formId === formType) {
            const result = await renderForm(owned.genericForm!, 'preview');
            pdfBytes = result.bytes;
            previewIssue = result.diagnostics.map(i => diagnosticText(owned.genericForm!.definition, i)).join('\n') || null;
          }
        }

        if (cancelled || !isCurrentDocumentTarget(target)) return;
        if (pdfBytes) {
          setFormError(previewIssue);
          setRenderedForm(target);
          setFormPdfDocumentId(currentDocId);
          const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
          const url = URL.createObjectURL(blob);

          // Revoke old URL after creating new one (deferred — see the
          // correspondence revocations above for why).
          setFormPdfUrl((prevUrl) => {
            if (prevUrl) {
              setTimeout(() => URL.revokeObjectURL(prevUrl), 5000);
            }
            return url;
          });
        }
      } catch (err) {
        if (!cancelled && isCurrentDocumentTarget(target)) setFormError(err instanceof Error ? err.message : 'Form preview failed. Refresh the preview to try again.');
      }
    }, 500); // Faster debounce for forms since no LaTeX compilation

    return () => {
      cancelled = true;
      if (formCompileTimeoutRef.current) {
        clearTimeout(formCompileTimeoutRef.current);
      }
    };
  }, [currentDocId, activationEpoch, documentCategory, formType, administrativeSource, navmc10274, navmc11811, officialPdfEdition, genericForm, navmc10274Templates, navmc11811Template, includeCoverPage, formRefresh]);

  const handleDownloadPdf = useCallback(() => {
    useUIStore.getState().setValidationVisible(true);
    requestExport('pdf');
  }, [requestExport]);
  const handleDownloadTaggedPdf = useCallback(() => {
    useUIStore.getState().setValidationVisible(true);
    requestExport('pdf', undefined, 'tagged');
  }, [requestExport]);
  const handleDownloadTex = useCallback(() => { requestExport('tex', 'configuration'); }, [requestExport]);
  const handleDownloadFlatTex = useCallback(() => { requestExport('tex', 'flat'); }, [requestExport]);
  const handleDownloadDocx = useCallback(() => {
    const active = useDocumentStore.getState();
    if (!capabilityAvailable(documentCapabilities(active, { operation: 'export', target: 'docx' }))) return;
    useUIStore.getState().setValidationVisible(true);
    requestExport('docx');
  }, [requestExport]);
  const handleDownloadDocxEnclosures = useCallback(() => {
    const active = useDocumentStore.getState();
    if (!capabilityAvailable(documentCapabilities(active, { operation: 'export', target: 'docx' }))) return;
    useUIStore.getState().setValidationVisible(true);
    requestExport('docx', undefined, 'word-enclosures');
  }, [requestExport]);
  const handleDownloadDocxProofread = useCallback(() => {
    useUIStore.getState().setValidationVisible(true);
    requestExport('docx', undefined, 'word-proofread');
  }, [requestExport]);
  const handleRetryDownload = useCallback(() => { retryExport(); }, [retryExport]);

  const currentPreviewUrl = documentCategory === 'forms'
    ? (formPdfDocumentId === currentDocId ? formPdfUrl : null)
    : (pdfDocumentId === currentDocId ? pdfUrl ?? null : null);
  const previewHasHints = documentCategory !== 'forms' && !!pdfPreview?.hasHints;

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!workspaceReady) return;
      const isMod = e.ctrlKey || e.metaKey;
      if (updating) { if (isMod) e.preventDefault(); return; }
      const target = e.target as HTMLElement;
      const isInInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';

      // Dialogs and menus own Escape, including unsaved-change and busy guards.
      // The global fallback must not bypass their close handlers.
      if (e.key === 'Escape') {
        if (e.defaultPrevented || target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
        closeAllModals();
        return;
      }

      // Ctrl/Cmd + K - toggle the command palette. Handled first so it always
      // works (including to close the palette).
      if (isMod && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        const ui = useUIStore.getState();
        ui.setCommandPaletteOpen(!ui.commandPaletteOpen);
        return;
      }

      // While the command palette is open, swallow every other global
      // mod-shortcut (save / download / print / find / preview) so they can't
      // fire behind it — e.g. ⌘D over the open palette must not export a PDF.
      if (useUIStore.getState().commandPaletteOpen) {
        return;
      }

      // Ctrl/Cmd + D - Download PDF
      if (isMod && e.key === 'd') {
        e.preventDefault();
        handleDownloadPdf();
        return;
      }

      // Ctrl/Cmd + P - Print the revision captured by this gesture.
      if (isMod && e.key === 'p') {
        e.preventDefault();
        if (!e.repeat) printCurrentDocument();
        return;
      }

      // Ctrl/Cmd + S shares the same manual checkpoint as Document actions.
      if (isMod && e.key === 's') {
        e.preventDefault();
        void saveCheckpoint();
        return;
      }

      // Ctrl/Cmd + Shift + T - Open Templates
      if (isMod && e.shiftKey && (e.key === 't' || e.key === 'T')) {
        e.preventDefault();
        setTemplateLoaderOpen(true);
        return;
      }

      // Ctrl/Cmd + H - Find and replace
      if (isMod && e.key === 'h') {
        e.preventDefault();
        setFindReplaceOpen(true);
        return;
      }

      // Ctrl/Cmd + E - Toggle Preview
      if (isMod && e.key === 'e') {
        e.preventDefault();
        toggleWorkspacePreview();
        return;
      }

      // Ctrl/Cmd + Z - Undo (only when not in input fields)
      if (isMod && e.key === 'z' && !e.shiftKey && !isInInput) {
        e.preventDefault();
        changeDocumentHistory('undo', captureDocumentScope());
        return;
      }

      // Ctrl/Cmd + Y or Ctrl/Cmd + Shift + Z - Redo (only when not in input fields)
      if (isMod && (e.key === 'y' || (e.key === 'z' && e.shiftKey)) && !isInInput) {
        e.preventDefault();
        changeDocumentHistory('redo', captureDocumentScope());
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    closeAllModals,
    workspaceReady,
    updating,
    handleDownloadPdf,
    printCurrentDocument,
    setTemplateLoaderOpen,
    setReferenceLibraryOpen,
    setFindReplaceOpen,
  ]);

  // Keep the latest download triggers in the module-level holder so the
  // command-palette groups, built during render, can dispatch a download without
  // referencing a ref-reading callback at render time (the React rules forbid
  // touching refs during render). onRun reads the holder at click time.
  useEffect(() => {
    commandDownloadTriggers.pdf = handleDownloadPdf;
    commandDownloadTriggers.docx = () => {
      void handleDownloadDocx();
    };
  }, [handleDownloadPdf, handleDownloadDocx]);

  // Command palette (⌘K) groups, wired to the real Zustand actions. getState() is
  // read inside each onRun so the actions are always current; the only render-time
  // dependency is the section outline (the "Jump to section" group).
  useEffect(() => {
    if (commandPaletteOpen) useDocumentsStore.getState().syncCurrent();
  }, [commandPaletteOpen]);
  // A template, import, or sidebar action can open a draft while Search is
  // displayed. Return to its editor instead of leaving the new draft hidden.
  useEffect(() => {
    useUIStore.getState().setCommandPaletteOpen(false);
  }, [currentDocId]);
  const allDocs = useDocumentsStore((s) => s.docs);
  const userTemplates = useUserTemplatesStore((s) => s.templates);
  const outputCapabilities = useOutputCapabilities();

  const commandGroups = useMemo<CommandGroup[]>(() => {
    const groups: CommandGroup[] = [];

    if (outlineSections.length > 0) {
      groups.push({
        label: 'Jump to section',
        scope: 'Sections',
        items: outlineSections.map((s) => ({
          id: `jump-${s.id}`,
          label: s.label,
          icon: CornerDownRight,
          onRun: () => { if (currentDocId) useEditorOutlineStore.getState().requestJump(currentDocId, s.id); },
        })),
      });
    }

    const documents = Object.values(allDocs).sort((a, b) => b.meta.updatedAt - a.meta.updatedAt);
    for (const forms of [false, true]) groups.push({
      label: forms ? 'Forms' : 'Documents', scope: forms ? 'Forms' : 'Documents',
      items: documents.filter(({ session }) => (session.documentCategory === 'forms') === forms).map(({ meta, session }) => {
        const searchFields = sessionSearchFields(session);
        return {
          id: `switch-${meta.id}`, label: meta.title, icon: FileText, searchFields,
          hint: session.documentCategory === 'forms' ? formTypeLabel(session.formType, session.genericForm?.definition.label) : DOC_TYPE_LABELS[session.docType],
          onRun: (query: string) => {
            useDocumentsStore.getState().switchTo(meta.id);
            const match = findSearchMatch(searchFields, query);
            if (match) useEditorOutlineStore.getState().requestJump(meta.id, match.field.sectionId);
          },
        };
      }),
    });
    const openTemplate = (name: string) => {
      useUIStore.getState().setTemplateSearch(name);
      useUIStore.getState().setTemplateLoaderOpen(true);
    };
    groups.push({
      label: 'Templates', scope: 'Templates',
      items: [
        ...Object.values(userTemplates).map((t) => ({
          id: `template-user-${t.id}`, label: t.name, icon: FileDown, hint: 'Your template',
          searchFields: sessionSearchFields(t.session), onRun: () => openTemplate(t.name),
        })),
        ...LETTER_TEMPLATES.map((t) => ({
          id: `template-${t.id}`, label: t.name, icon: FileDown, hint: t.category,
          searchFields: [{ text: [t.description, t.subject, t.ssic, ...t.paragraphs.map((p) => p.text)].join(' '), sectionId: 'body', label: 'Template' }],
          onRun: () => openTemplate(t.name),
        })),
      ],
    });

    groups.push({
      label: 'Create',
      items: [
        ...formCatalog.map(({ formType: kind, name: label }) => ({
          id: `new-${kind}`, label: `New ${label}`, icon: FileText,
          onRun: () => useDocumentsStore.getState().newDocument(kind),
        })),
        {
          id: 'new-document',
          label: 'New document',
          icon: Plus,
          onRun: () => useDocumentsStore.getState().newDocument(),
        },
        {
          id: 'new-naval-letter',
          label: 'New Naval Letter',
          icon: FileText,
          onRun: () => newCorrespondenceDocument('naval_letter'),
        },
        {
          id: 'new-mfr',
          label: 'New Memorandum for the Record',
          icon: FileText,
          onRun: () => newCorrespondenceDocument('mfr'),
        },
        {
          id: 'new-moa',
          label: 'New Memorandum of Agreement',
          icon: FileText,
          onRun: () => newCorrespondenceDocument('moa'),
        },
      ],
    });

    groups.push({
      label: 'Actions',
      items: [
        ...(capabilityAvailable(outputCapabilities.pdf) ? [{
          id: 'download-pdf',
          label: 'Download PDF',
          icon: Download,
          kbd: formatShortcut('mod D'),
          onRun: () => commandDownloadTriggers.pdf(),
        }] : []),
        ...(!capabilityAvailable(outputCapabilities.word) ? [] : [{
          id: 'download-docx',
          label: 'Download Word (.docx)',
          hint: outputCapabilities.word.status === 'partial' ? outputCapabilities.word.message : undefined,
          icon: Download,
          onRun: () => commandDownloadTriggers.docx(),
        }]),
        {
          id: 'save-draft',
          label: 'Save checkpoint',
          icon: Save,
          kbd: formatShortcut('mod S'),
          onRun: () => { void saveCheckpoint(); },
        },
        ...(capabilityAvailable(outputCapabilities.batch) ? [{
          id: 'batch-generate',
          label: 'Batch generate…',
          icon: Layers,
          onRun: () => useUIStore.getState().setBatchModalOpen(true),
        }] : []),
        {
          id: 'proofread',
          label: 'Proofread current draft',
          icon: FileText,
          onRun: () => useUIStore.getState().setProofreadOpen(true),
        },
        {
          id: 'document-guide',
          label: 'Document type guide',
          icon: Compass,
          onRun: () => useUIStore.getState().setDocumentGuideOpen(true),
        },
        {
          id: 'browse-templates',
          label: 'Browse templates…',
          icon: FileDown,
          onRun: () => useUIStore.getState().setTemplateLoaderOpen(true),
        },
        {
          id: 'find-replace',
          label: 'Find and replace…',
          icon: Search,
          kbd: formatShortcut('mod H'),
          onRun: () => useUIStore.getState().setFindReplaceOpen(true),
        },
        ...(capabilityAvailable(outputCapabilities.share) ? [{
          id: 'share-link',
          label: 'Create share link…',
          icon: Link2,
          onRun: () => useUIStore.getState().setShareModal('share'),
        }] : []),
        {
          id: 'import-link',
          label: 'Open a share link…',
          icon: Link2,
          onRun: () => useUIStore.getState().setShareModal('import'),
        },
        // Hidden once running as an installed app.
        ...(!isInstalled
          ? [
              {
                id: 'install-app',
                label: 'Install app…',
                icon: MonitorDown,
                onRun: () => void promptInstall(),
              },
            ]
          : []),
      ],
    });

    // Commands scoped to the open document (only when it's actually in Recents).
    if (currentDocId && allDocs[currentDocId]) {
      groups.push({
        label: 'This document',
        items: [
          {
            id: 'version-history',
            label: 'Version history…',
            icon: History,
            onRun: () => useUIStore.getState().setHistoryDocId(currentDocId),
          },
          {
            id: 'duplicate-document',
            label: 'Duplicate document',
            icon: Copy,
            onRun: () => useDocumentsStore.getState().duplicateDocument(currentDocId),
          },
        ],
      });
    }

    groups.push({
      label: 'Settings', scope: 'Settings',
      items: [
        { id: 'settings', label: 'Settings — appearance and density', hint: 'Theme, text spacing and reduced motion', icon: Settings, onRun: () => useUIStore.getState().setSettingsOpen(true) },
        { id: 'backup-settings', label: 'Backup and restore settings', hint: 'Auto-backup, reconnect, download and restore a backup', icon: Settings, onRun: () => useUIStore.getState().setSettingsOpen(true, 'backup') },
        { id: 'preview-settings', label: 'Preview quality settings', hint: 'Full-quality preview, attachments and signatures', icon: Settings, onRun: () => useUIStore.getState().setSettingsOpen(true, 'preview') },
        ...THEMES.map(({ value, label, description }) => ({
          id: `theme-${value}`,
          label: `Use ${label.toLowerCase()} appearance`,
          hint: description,
          icon: MoonStar,
          onRun: () => useUIStore.getState().setTheme(value),
        })),
        {
          id: 'toggle-preview',
          label: `${(isMobile ? mobilePreviewOpen : previewVisible && !referenceDock) ? 'Hide' : 'Show'} preview`,
          icon: PanelRight,
          onRun: toggleWorkspacePreview,
        },
        {
          id: 'manage-profiles',
          label: 'Manage profiles…',
          icon: Users,
          onRun: () => useUIStore.getState().setProfileManagerOpen(true),
        },
      ],
    });

    groups.push({ label: 'Help and recovery', scope: 'Actions', items: [
      { id: 'trash', label: 'Trash — recover deleted drafts', icon: Trash2, onRun: () => useUIStore.getState().setTrashOpen(true) },
      { id: 'help', label: 'Help and keyboard shortcuts', icon: CircleHelp, onRun: () => useUIStore.getState().setHelpOpen(true) },
    ] });

    const insertItems: CommandGroup['items'] = documentCategory === 'forms' ? [] : [
      {
        id: 'insert-reference',
        label: 'Insert reference…',
        icon: BookOpen,
        onRun: () => useUIStore.getState().setReferenceLibraryOpen(true),
      },
    ];
    // The SSIC field lives in the addressing section; only offer the jump when
    // that section exists for the current doc type (it's absent for MOAs, joint
    // letters, and the NAVMC forms), so the command never fires a dead jump that
    // would briefly hide the section-rail indicator.
    if (documentCategory !== 'forms' && outlineSections.some((s) => s.id === 'addressing')) {
      insertItems.push({
        id: 'lookup-ssic',
        label: 'Look up SSIC code…',
        icon: Hash,
        onRun: () => { if (currentDocId) useEditorOutlineStore.getState().requestJump(currentDocId, 'addressing'); },
      });
    }
    if (outlineSections.some((s) => s.id === 'enclosures')) {
      insertItems.push({
        id: 'attach-enclosure',
        label: 'Attach enclosure…',
        icon: Paperclip,
        onRun: () => { if (currentDocId) useEditorOutlineStore.getState().requestJump(currentDocId, 'enclosures'); },
      });
    }
    if (!(documentCategory === 'forms' && genericForm) && capabilityAvailable(outputCapabilities.batch)) insertItems.push({
      id: 'insert-batch-variable',
      label: 'Insert batch variable…',
      icon: Braces,
      onRun: () => useUIStore.getState().setBatchModalOpen(true),
    });
    groups.push({ label: 'Insert', items: insertItems });

    return groups;
  }, [outputCapabilities, outlineSections, allDocs, currentDocId, isInstalled, userTemplates, documentCategory, genericForm, isMobile, mobilePreviewOpen, previewVisible, referenceDock, formCatalog]);

  if (!workspaceReady) {
    return <main className="flex h-screen-dvh flex-col items-center justify-center gap-3 bg-background text-foreground">
      <img src={`${import.meta.env.BASE_URL}attachments/marine-coders-logo.svg`} alt="Marine Coders" className="h-10 w-10 brightness-0 dark:invert" />
      <p role="status" className="text-sm text-muted-foreground">Opening workspace…</p>
    </main>;
  }

  const correspondenceChanged = !isCurrentDocumentTarget(renderedCorrespondence) || pdfDocumentId !== currentDocId;
  const previewBusy = documentCategory === 'forms' ? formIsCompiling : isCompiling || !isReady || (!compileError && correspondenceChanged);


  return (
    <TooltipProvider>
    {/* h-screen-dvh (index.css): the shell sizes to the VISIBLE viewport on
        mobile — 100vh is ~50-100px taller than what's on screen under iOS
        Safari / Chrome Android browser chrome, which pushed the bottom FABs
        and preview toolbar under it — with a 100vh fallback for pre-dvh
        engines. */}
    {updating && <p role="status" className="fixed left-1/2 top-4 z-[200] -translate-x-1/2 rounded-md border border-border bg-background px-4 py-2 text-sm shadow">Preparing update…</p>}
    <div inert={updating || undefined} aria-busy={updating || undefined} data-page-scroll={pageScroll || undefined} className="workspace-shell flex flex-col h-screen-dvh bg-background relative overflow-hidden" style={{ '--workspace-panel-duration': `${PANEL_TRANSITION_MS}ms` } as CSSProperties}>
      {/* Skip link for keyboard navigation - WCAG 2.4.1 */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[100] focus:px-4 focus:py-2 focus:bg-primary focus:text-primary-foreground focus:rounded-md focus:outline-none focus:ring-[3px] focus:ring-ring/50"
      >
        Skip to main content
      </a>

      <BetaBanner />
      <div className="workspace-body flex flex-1 min-h-0 overflow-hidden">
        <EditorSidebar updateAction={updateAvailable ? <UpdateAvailableButton onClick={promptUpdate} /> : undefined} />
        <div className="workspace-column flex flex-1 min-w-0 flex-col overflow-hidden">
          <StorageNotice placement="header" />
          <ConnectivityModal />
          <BackupNotice />
          <InstallNotice />
          {commandPaletteOpen && <CommandPalette open presentation="workspace" onClose={() => setCommandPaletteOpen(false)} groups={commandGroups} />}
          <div className="workspace-document flex flex-1 min-h-0 flex-col overflow-hidden" style={{ display: commandPaletteOpen ? 'none' : undefined }}>
            <Header
              onDownloadTaggedPdf={handleDownloadTaggedPdf}
              wordReviewExport={{ gate: exportGate, renderer: { compile, convertDocx: convertLatexToDocx } }}
              onPrepareSigning={() => { useUIStore.getState().setValidationVisible(true);requestExport('pdf', undefined, 'signing'); }}
              onDownloadPdf={handleDownloadPdf}
              onDownloadTex={handleDownloadTex}
              onDownloadDocx={handleDownloadDocx}
              onDownloadDocxEnclosures={handleDownloadDocxEnclosures}
              onDownloadDocxProofread={handleDownloadDocxProofread}
              onDownloadFlatTex={handleDownloadFlatTex}
              onRefreshPreview={documentCategory === 'forms' ? () => { setFormError(null); setRenderedForm(null); setFormRefresh((n) => n + 1); } : compilePdf}
              isCompiling={previewBusy}
              isDocxGenerating={downloadProgress !== null && downloadProgress.kind.startsWith('docx-')}
              isPdfGenerating={downloadProgress !== null && downloadProgress.kind.startsWith('pdf-')}
              isFormsMode={documentCategory === 'forms'}
              updateAvailable={updateAvailable}
            />

            <PackageWorkingCopyReturn />
            <MobileRecents onUpdate={updateAvailable ? promptUpdate : undefined} />
            <VersionHistoryModal />
            <TrashModal />
            <SettingsModal />
            <HelpModal />

            <main id={commandPaletteOpen ? undefined : 'main-content'} ref={mainContainerRef} tabIndex={-1} className="workspace-main flex flex-1 min-w-0 overflow-hidden">
              {/* Form Panel - takes remaining space when preview is visible */}
              <div className="workspace-form-panel min-w-0 flex-1 overflow-hidden" onInput={event => {
                // Buffered and shared fields need the editor's input event to identify the edit.
                if (!(event.target instanceof HTMLInputElement)) return;
                const section = event.target.closest<HTMLElement>('[data-preview-input-category]')?.dataset.previewInputCategory;
                if (section === 'letterhead' || section === 'senderSymbols' || section === 'addressing' || section === 'signature') {
                  starterExamples.onCategoryInput(section);
                }
              }}>
                {packageEditorHost ? createPortal(<FormPanel inPackage countBasicLetterPages={countBasicLetterPages} />, packageEditorHost) : <FormPanel countBasicLetterPages={countBasicLetterPages} />}
              </div>

              {/* The outer slot closes; its full-width contents stay mounted and
                  slide out without squeezing the PDF or resetting its position. */}
              <div
                className={`workspace-preview-panel flex min-w-0 shrink-0 overflow-hidden${referenceDock ? ' lg:!hidden' : ''}`}
                data-open={previewVisible && !isMobile}
                aria-hidden={!previewVisible || isMobile}
                inert={!previewVisible || isMobile}
                style={{
                  flexBasis: previewVisible && !isMobile ? `${previewWidth}%` : '0%',
                  display: isMobile ? 'none' : undefined,
                }}
              >
                <ResizableDivider
                  onResize={setPreviewWidth}
                  containerRef={mainContainerRef}
                  currentWidth={previewWidth}
                />
                <div className="workspace-preview-content shrink-0" style={{ width: `calc(${previewWidth}cqw - 1px)` }}>
                  <PreviewPanel
                    documentId={currentDocId ?? undefined}
                    onDownloadPdf={handleDownloadPdf}
                    pdfUrl={currentPreviewUrl}
                    hasHints={previewHasHints}
                    starterExamples={documentCategory === 'forms' ? undefined : starterExamples}
                    isCompiling={previewBusy}
                    isWarmingUp={documentCategory === 'forms' ? false : !isReady}
                    previewEnhanced={documentCategory === 'forms' ? true : previewEnhanced}
                    error={documentCategory === 'forms' ? formError : (compileError || engineError)}
                  />
                </div>
              </div>
              {referenceDock && <Suspense fallback={<p role="status" className="hidden border-l p-4 text-sm lg:block">Opening reference…</p>}>
                <ReferenceDock />
              </Suspense>}
            </main>
            <div role="region" aria-label="Document readiness" className="workspace-reviewbar flex shrink-0 flex-wrap items-center justify-start gap-2 border-t border-border pl-4 pr-20 sm:pl-6 sm:pr-44 py-1.5 text-xs text-muted-foreground">
              <ReadinessMeter />
              <ProofreadButton />
            </div>
          </div>
          <StorageNotice placement="footer" />
        </div>
      </div>

      {/* Modals */}
      <ActionPackageWorkspace editorSurface={{ setEditorHost: setPackageEditorHost, preview: { documentId: documentCategory === 'forms' ? formPdfDocumentId : pdfDocumentId, url: currentPreviewUrl, busy: previewBusy, error: documentCategory === 'forms' ? formError : (compileError || engineError) } }} exportGate={exportGate} ports={{ compile, convertDocx: convertLatexToDocx, waitForReady }} />
      <ProfileManager />
      <ProfileModal />
      <ReferenceLibraryModal />
      {/* Lazy-mounted only while open; first open fetches the chunk, then it's
          cached for the session. Suspense fallback is null since a brief blank
          reads as normal dialog-open latency. */}
      {mobilePreviewOpen && (
        <Suspense fallback={null}>
          <MobilePreviewModal
            documentId={currentDocId ?? undefined}
            pdfUrl={currentPreviewUrl}
            hasHints={previewHasHints}
            starterExamples={documentCategory === 'forms' ? undefined : starterExamples}
            isCompiling={previewBusy}
            error={documentCategory === 'forms' ? formError : (compileError || engineError)}
            onDownloadPdf={handleDownloadPdf}
          />
        </Suspense>
      )}
      <AboutModal />
      <NISTComplianceModal />
      <ImportLetterModal />
      <BatchModal compile={compile} isEngineReady={isReady} waitForReady={waitForReady} />
      <FindReplaceModal />
      <TemplateLoaderModal />
      <DocumentGuideModal />
      <ProofreadModal />
      <WelcomeModal onStartWriting={() => {
        const workspace = mainContainerRef.current;
        if (!workspace) return false;
        const subject = isMobile ? null : workspace.querySelector<HTMLInputElement>('#body-subject');
        const target = subject?.getClientRects().length && !subject.disabled ? subject : workspace;
        target.focus();
        return document.activeElement === target;
      }} />
      <TourOverlay />
      <ActivationChecklist />
      <PIIWarningModal
        exportName={preparedExports.state.phase === 'review' ? preparedExports.state.job.filename : undefined}
        detectionResult={preparedExports.state.phase === 'review' && preparedExports.state.stage === 'privacy' ? preparedExports.review?.privacy ?? null : null}
        onProceed={preparedExports.confirm}
        onCancel={preparedExports.cancelReview}
      />
      <ParagraphStructureModal
        exportName={preparedExports.state.phase === 'review' ? preparedExports.state.job.filename : undefined}
        findings={preparedExports.state.phase === 'review' && preparedExports.state.stage === 'structure' ? preparedExports.review?.structure ?? null : null}
        onProceed={preparedExports.confirm}
        onCancel={preparedExports.cancelReview}
      />
      <ExportMarkingReviewModal
        open={preparedExports.state.phase === 'review' && preparedExports.state.stage === 'marking'}
        filename={preparedExports.state.phase === 'review' ? preparedExports.state.job.filename : ''}
        notices={preparedExports.review?.notices ?? []}
        layoutReview={preparedExports.review?.layoutReview}
        onProceed={preparedExports.confirm}
        onCancel={preparedExports.cancelReview}
      />
      <LogViewerModal />
      {/* RestoreSessionModal retired: the registry auto-resumes the last open
          document, and Recents replaces the old "restore?" prompt. */}
      {shareModal !== null && <ShareModal
        open={shareModal !== null}
        onOpenChange={(open) => {
          if (!open) {
            setShareModal(null);
            setSharePayloadFromHash(null);
            if (parseShareUrl(window.location.href) !== null) {
              const u = window.location;
              window.history.replaceState(null, '', u.pathname + u.search);
            }
          }
        }}
        mode={shareModal ?? 'share'}
        initialPayload={shareModal === 'import' ? sharePayloadFromHash : undefined}
        onImportComplete={() => {
          setSharePayloadFromHash(null);
          const u = window.location;
          window.history.replaceState(null, '', u.pathname + u.search);
        }}
      />}
      <UpdatePromptModal
        open={showUpdatePrompt}
        onConfirm={confirmUpdate}
        onDismiss={dismissUpdatePrompt}
      />
      <InstallAppModal />
      <AppAlertDialog />
      <DownloadProgressModal
        phase={downloadProgress}
        onClose={() => setDownloadProgress(null)}
        onRetry={handleRetryDownload}
        onCancel={preparedExports.canCancel ? () => { preparedExports.cancel(); } : undefined}
      />
      <CompileErrorModal
        open={compileErrorModalOpen && compileErrorCanOpen}
        error={compileError}
        compileLog={compileLog}
        onClose={() => setCompileErrorModalOpen(false)}
      />
      <BrowserCompatibilityNotice />
    </div>
    </TooltipProvider>
  );
}

export default App;
