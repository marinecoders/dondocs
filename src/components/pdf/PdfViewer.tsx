import type { PreviewSource } from '@/lib/previewSources';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useDeviceInfo } from '@/utils/device';
import { useUIStore } from '@/stores/uiStore';
import { cn } from '@/lib/utils';
// Side effect: sets the single pdf.js workerSrc for the whole app.
import { getDprCap } from './pdfConfig';
import { usePdfDocumentSwap, type DocSlot } from './usePdfDocumentSwap';
import type { PdfFieldRegion, PdfScrollAnchor } from './pdfMath';
import { usePdfZoom } from './usePdfZoom';
import { useFullscreen } from './useFullscreen';
import { PdfPageLayer, type PdfPageLayerHandle, type PdfSourceMatches } from './PdfPageLayer';
import { PdfViewerToolbar, type PreviewFollow } from './PdfViewerToolbar';
import type { StarterExamplesControl } from '@/lib/previewHints';

export interface PdfViewerProps {
  fieldRegions?: readonly PdfFieldRegion[];
  follow?: PreviewFollow;
  starterExamples?: StarterExamplesControl;
  hasStarterExamples?: boolean;
  sourceNavigationMessage?: string;
  sourceToReveal?: PreviewSource;
  onManualNavigation?: () => void;
  onSourcesInView?: (sources: PreviewSource[]) => void;
  sources?: readonly PreviewSource[];
  sourceSubject?: string;
  onNavigateSource?: (source: PreviewSource) => void;
  pdfUrl: string;
  className?: string;
  /** Hide the fullscreen control (the mobile modal is already fullscreen). */
  showFullscreen?: boolean;
  documentId?: string;
  /** Captured review exports keep delivery behind their final authority/policy gate. */
  allowOpenInTab?: boolean;
  entryEdge?: 'first' | 'last';
  documentBoundary?: { previous?(): void; next?(): void };
  pageRequest?: { page: number };
  onPagePaint?: (success: boolean) => void;
  onPageDisplay?: (url: string, success: boolean) => void;
  onDownloadPdf?: () => void;
  /** Optional workspace title/status, sharing the viewer's existing toolbar. */
  toolbarLabel?: React.ReactNode;
}

/**
 * The unified in-app PDF viewer — one component for the desktop preview panel
 * and the mobile preview modal. Pages render as paper floating on the app's
 * mat with a slim design-language toolbar, and recompiled documents swap in
 * place: the outgoing document stays visible while the incoming one
 * pre-renders in a hidden layer at its resolved geometry, then the old layer
 * crossfades away on top of the new one. No white flash, no scroll jump.
 *
 * Layer lifecycle on a recompile (URL change):
 *   1. active layer (gen N) keeps rendering; a hidden layer (gen N+1) mounts,
 *      loads the new blob, and paints the pages around the current page.
 *   2. on ready (or a 1.2s safety timeout) the page position is restored in
 *      the incoming geometry, the swap machine promotes gen N+1, and — because both
 *      layers are keyed by generation — React preserves the freshly painted
 *      instance as the new active layer.
 *   3. the old gen N layer sticks around ~180ms with a fade-out class (skipped
 *      under prefers-reduced-motion), then unmounts.
 */
export default function PdfViewer({ fieldRegions, follow, starterExamples, hasStarterExamples, sourceNavigationMessage, sourceToReveal, onManualNavigation, onSourcesInView, sources, sourceSubject, onNavigateSource, pdfUrl, className, showFullscreen = true, documentId, onDownloadPdf, onPagePaint, onPageDisplay, pageRequest, entryEdge, documentBoundary, toolbarLabel, allowOpenInTab = true }: PdfViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [menuContainer, setMenuContainer] = useState<HTMLDivElement | null>(null);
  const setRoot = useCallback((node: HTMLDivElement | null) => {
    rootRef.current = node;
    setMenuContainer(node);
  }, []);
  // The column the pages actually live in — this is what fit modes must track
  // (it shrinks when the thumbnail rail opens; the root does not).
  const contentRef = useRef<HTMLDivElement>(null);
  const activeLayerRef = useRef<PdfPageLayerHandle>(null);
  const incomingLayerRef = useRef<PdfPageLayerHandle>(null);
  const reducedMotion = useReducedMotion();
  const deviceInfo = useDeviceInfo();
  const dprCap = getDprCap(deviceInfo.isIOS);

  const { state, onDocMeta, onIncomingLoaded, onIncomingReady, onIncomingFailed } = usePdfDocumentSwap(pdfUrl, hasStarterExamples);

  const docMeta = state.active?.meta;
  const [entry] = useState(entryEdge);
  const [initialPosition] = useState(() => documentId ? useUIStore.getState().documentPositions[documentId] : undefined);
  useEffect(() => {
    const reader = contentRef.current, focused = document.activeElement;
    if (entry && reader && (focused === document.body || focused === reader.closest('[data-selected]'))) reader.focus({ preventScroll: true });
  }, [entry]);
  const initialPage = entry === 'last' ? Number.MAX_SAFE_INTEGER : entry === 'first' ? 1 : initialPosition?.previewPage ?? 1;
  const [pageInView, setPageInView] = useState(entry === 'last' ? 1 : initialPage);
  const [sourceMatches, setSourceMatches] = useState<PdfSourceMatches>();
  const [failedGeneration, setFailedGeneration] = useState<number>();
  const loadFailed = failedGeneration !== undefined && failedGeneration === state.active?.gen && !state.incoming;
  // The active layer's scroll position at the moment an incoming document was
  // staged — the hidden layer pre-renders around it. Captured in an effect
  // (refs are off-limits during render).
  const [stagedScrollTop, setStagedScrollTop] = useState(0);
  const [stagedAnchor, setStagedAnchor] = useState<PdfScrollAnchor | null>(null);
  // Thumbnail rail: preference persists; the toggle only exists on 2+ page
  // documents, so a single-page letter never shows (or pays for) the rail.
  const thumbsOpen = useUIStore((s) => s.pdfThumbnailsOpen);
  const setThumbsOpen = useUIStore((s) => s.setPdfThumbnailsOpen);
  // Callback-ref state so the portal target re-renders the layer when it mounts.
  const [thumbTarget, setThumbTarget] = useState<HTMLDivElement | null>(null);
  // The just-replaced layer, kept mounted briefly (same key → same instance)
  // so it can fade out over the promoted one.
  const [fadingSlot, setFadingSlot] = useState<DocSlot | null>(null);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { mode, pageWidth, effectiveScale, zoomStep, zoomFitWidth, zoomFitPage } = usePdfZoom(
    contentRef,
    docMeta?.baseWidth ?? null,
    docMeta?.baseAspect ?? null
  );
  const fullscreen = useFullscreen(rootRef);

  // Restore the same page and fractional position in the incoming geometry,
  // then promote. Pixel offsets do not survive paper-size changes.
  const handleIncomingReady = useCallback(
    (gen: number) => {
      if (state.incoming?.gen !== gen) return;
      const position = activeLayerRef.current?.getScrollAnchor();
      if (position) {
        setStagedAnchor(position);
        incomingLayerRef.current?.restoreScrollAnchor(position);
      }
      if (!reducedMotion && state.active) {
        setFadingSlot(state.active);
        if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = setTimeout(() => setFadingSlot(null), 180);
      }
      onIncomingReady(gen);
    },
    [onIncomingReady, reducedMotion, state.active, state.incoming?.gen]
  );

  useEffect(
    () => () => {
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    },
    []
  );

  const incomingGen = state.incoming?.gen ?? null;
  useEffect(() => {
    if (incomingGen !== null) {
      setStagedScrollTop(activeLayerRef.current?.getScrollTop() ?? 0);
      setStagedAnchor(activeLayerRef.current?.getScrollAnchor() ?? null);
    }
  }, [incomingGen]);

  const handleActiveFailed = (gen: number) => {
    if (state.active?.gen !== gen) return;
    setFailedGeneration(gen);
    if (state.active.url === pdfUrl) {
      onPagePaint?.(false);
      onPageDisplay?.(pdfUrl, false);
    }
  };
  const handleIncomingFailed = (gen: number) => {
    onIncomingFailed(gen);
    if (state.incoming?.gen === gen && state.incoming.url === pdfUrl) onPageDisplay?.(pdfUrl, false);
  };
  const rememberPage = useCallback((page: number) => {
    // Ignore the first empty layer's provisional page-one notification.
    if (!docMeta) return;
    setPageInView(page);
    if (documentId) {
      const anchor = activeLayerRef.current?.getScrollAnchor();
      useUIStore.getState().rememberPreviewPage(documentId, page, anchor?.page === page ? anchor.fraction : undefined);
    }
  }, [documentId, docMeta]);

  const openInTab = useCallback(() => {
    window.open(pdfUrl, '_blank', 'noopener');
  }, [pdfUrl]);

  const goToPage = useCallback(
    (delta: 1 | -1) => {
      if (docMeta && (delta < 0 ? pageInView === 1 : pageInView === docMeta.numPages)) {
        if (delta < 0) documentBoundary?.previous?.();
        else documentBoundary?.next?.();
        return;
      }
      activeLayerRef.current?.scrollToPage(pageInView - 1 + delta, !reducedMotion);
    },
    [docMeta, documentBoundary, pageInView, reducedMotion]
  );

  // Direct entry from the toolbar's page input (1-based, pre-clamped there).
  const goToPageNumber = useCallback(
    (n: number) => {
      activeLayerRef.current?.scrollToPage(n - 1, !reducedMotion);
    },
    [reducedMotion]
  );

  useEffect(() => {
    if (pageRequest && docMeta?.numPages) activeLayerRef.current?.scrollToPage(Math.min(pageRequest.page, docMeta.numPages) - 1, false);
  }, [pageRequest, docMeta?.numPages]);

  // ── Keyboard access ───────────────────────────────────────────────────────
  // The scrollable element lives inside a per-generation layer that is
  // REPLACED on every recompile, so focus can't live there — the stable
  // content wrapper is the keyboard surface instead, routing keys to the
  // active layer. Without this a keyboard-only user could reach the toolbar
  // but never scroll or navigate the document at all.
  const handleContentKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return; // browser shortcuts pass through
      const layer = activeLayerRef.current;
      const pageCount = docMeta?.numPages ?? 0;
      const scrollBy = (delta: number) => {
        if (layer) layer.setScrollTop(layer.getScrollTop() + delta);
      };
      switch (e.key) {
        case 'ArrowDown':
          scrollBy(80);
          break;
        case 'ArrowUp':
          scrollBy(-80);
          break;
        case ' ': {
          // Space / Shift+Space: near-viewport scroll, the universal PDF-reader
          // binding. The wrapper's height ≈ the layer's (layers are inset-0).
          const viewport = contentRef.current?.clientHeight ?? 400;
          scrollBy(e.shiftKey ? -viewport * 0.9 : viewport * 0.9);
          break;
        }
        case 'PageDown':
          goToPage(1);
          break;
        case 'PageUp':
          goToPage(-1);
          break;
        case 'Home':
          layer?.scrollToPage(0, !reducedMotion);
          break;
        case 'End':
          if (pageCount > 0) layer?.scrollToPage(pageCount - 1, !reducedMotion);
          break;
        case '+':
        case '=':
          zoomStep(1);
          break;
        case '-':
          zoomStep(-1);
          break;
        case '0':
          zoomFitWidth();
          break;
        default:
          return; // unhandled: let it propagate (Tab, Escape, …)
      }
      e.preventDefault();
      e.stopPropagation();
    },
    [docMeta?.numPages, goToPage, reducedMotion, zoomStep, zoomFitWidth]
  );

  // Ctrl/⌘ + wheel (and trackpad pinch, which browsers report as ctrl+wheel)
  // zooms the document instead of the page. Must be a native non-passive
  // listener — React's synthetic wheel handlers are passive, so preventDefault
  // there can't stop the browser's own page zoom.
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomStep(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // loadFailed in the deps: the error branch renders WITHOUT the content
    // wrapper, so if the viewer ever recovers, the effect must re-run to
    // attach onto the freshly-mounted element.
  }, [zoomStep, loadFailed]);

  if (loadFailed) {
    return (
      <div className={cn('flex h-full flex-col items-center justify-center gap-3 p-6', className)}>
        <AlertCircle className="h-8 w-8 text-muted-foreground" />
        <p className="max-w-[22rem] text-center text-sm text-muted-foreground">
          The preview couldn&apos;t be rendered here.
        </p>
        {allowOpenInTab && <Button type="button" variant="outline" size="sm" onClick={openInTab}>
          <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Open in browser tab
        </Button>}
      </div>
    );
  }

  const showFading = fadingSlot && fadingSlot.gen !== (state.active?.gen ?? -1);
  const currentPdf = state.active?.url === pdfUrl;
  const canNavigateSource = currentPdf && !!onNavigateSource;
  const pageSources = canNavigateSource && sourceMatches
    && sourceMatches.generation === state.active?.gen && sourceMatches.inventory === sources
    ? sourceMatches.byPage.get(pageInView - 1) ?? [] : [];

  function editSource(source: PreviewSource) {
    if (fullscreen.isFullscreen) {
      void document.exitFullscreen().then(() => onNavigateSource?.(source)).catch(() => {});
    } else {
      onNavigateSource?.(source);
    }
  }

  return (
    <div
      ref={setRoot}
      onPointerDownCapture={onManualNavigation}
      onWheelCapture={onManualNavigation}
      onKeyDownCapture={onManualNavigation}
      className={cn(
        'pdf-viewer flex h-full flex-col bg-[color-mix(in_oklab,var(--muted)_60%,var(--background))]',
        className
      )}
    >
      <PdfViewerToolbar
        label={toolbarLabel}
        page={pageInView}
        pageCount={docMeta?.numPages ?? 0}
        zoomPercent={Math.round(effectiveScale * 100)}
        fitMode={mode.kind === 'fit-width' ? 'width' : mode.kind === 'fit-page' ? 'page' : null}
        thumbnails={
          (docMeta?.numPages ?? 0) >= 2
            ? { open: thumbsOpen, toggle: () => setThumbsOpen(!thumbsOpen) }
            : null
        }
        onGoToPage={goToPageNumber}
        previousDocument={!!documentBoundary?.previous}
        nextDocument={!!documentBoundary?.next}
        onPrevPage={() => goToPage(-1)}
        onNextPage={() => goToPage(1)}
        onZoomIn={() => zoomStep(1)}
        onZoomOut={() => zoomStep(-1)}
        onZoomFitWidth={zoomFitWidth}
        onZoomFitPage={zoomFitPage}
        onOpenInTab={allowOpenInTab ? openInTab : undefined}
        onDownload={onDownloadPdf}
        downloadLabel="Download PDF"
        fullscreen={showFullscreen && fullscreen.available ? fullscreen : null}
        menuContainer={menuContainer}
        follow={follow}
        starterExamples={starterExamples}
        sourceNavigation={sources?.length || sourceNavigationMessage ? {
          sources: pageSources,
          message: sourceNavigationMessage ?? (!canNavigateSource ? 'Source links are available when the preview is current.' : undefined),
          onEdit: editSource,
        } : undefined}
      />
      {starterExamples && <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-border bg-background px-3 py-0.5 text-xs">
        <span aria-live="polite" className="font-medium">
          {(state.active?.hasStarterExamples || (showFading && fadingSlot.hasStarterExamples)) && 'Preview contains sample text'}
        </span>
        <Button type="button" variant="ghost" size="sm" className="ml-auto h-8 px-2 text-xs"
          aria-pressed={starterExamples.checked}
          title="Changes optional examples. Missing fields can still show sample text." onClick={() => starterExamples.onChange(!starterExamples.checked)}>
          Show starter examples
        </Button>
      </div>}
      <div className="flex min-h-0 flex-1">
        {thumbsOpen && (docMeta?.numPages ?? 0) >= 2 && (
          <div
            ref={setThumbTarget}
            className="w-[104px] shrink-0 overflow-y-auto border-r border-border bg-card/50"
            aria-label="Page thumbnails"
          />
        )}
        <div
          ref={contentRef}
          tabIndex={0}
          role="region"
          aria-label="PDF document. Arrow keys and Space scroll, Page Up and Page Down change pages, Home and End jump to the first and last page, plus and minus zoom, 0 fits the width."
          onKeyDown={handleContentKeyDown}
          // ring-inset: the ring must draw inside the scroll area's edges — an
          // outset ring would be clipped by the flex parent and invisible.
          className="relative min-h-0 flex-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
        {/* ONE keyed array on purpose: React only reconciles keys across a
            single children array, not across separate JSX expression slots.
            On promotion the incoming element becomes the active one and the
            old active becomes the fading one — as array siblings their
            instances (and painted canvases) are preserved; as positional
            slots they would remount, refetching a revoked blob URL. The
            fading layer is last so it paints on top while it dissolves. */}
        {[
          state.active && (
            <PdfPageLayer
              key={state.active.gen}
              fieldRegions={state.active.url === pdfUrl ? fieldRegions : undefined}
              sourceToReveal={state.active.url === pdfUrl ? sourceToReveal : undefined}
              onSourcesInView={state.active.url === pdfUrl ? onSourcesInView : undefined}
              sources={sources}
              sourceSubject={sourceSubject}
              onSourceMatches={canNavigateSource ? setSourceMatches : undefined}
              onNavigateHint={canNavigateSource ? editSource : undefined}
              ref={activeLayerRef}
              url={state.active.url}
              gen={state.active.gen}
              pageWidth={pageWidth}
              dprCap={dprCap}
              visible
              initialPage={state.active.gen === 1 ? initialPage : 1}
              initialAnchor={state.active.gen !== 1 ? stagedAnchor : entry || initialPosition?.previewFraction === undefined ? null : { page: initialPage, fraction: initialPosition.previewFraction }}
              thumbPortalTarget={thumbTarget}
              currentPage={pageInView}
              onDocMeta={onDocMeta}
              onPageInView={rememberPage}
              onPaint={onPagePaint}
              onPageDisplay={currentPdf ? onPageDisplay : undefined}
              displayTransition={!!showFading}
              onFailed={handleActiveFailed}
            />
          ),
          state.incoming && (
            <PdfPageLayer
              key={state.incoming.gen}
              ref={incomingLayerRef}
              url={state.incoming.url}
              gen={state.incoming.gen}
              pageWidth={pageWidth}
              dprCap={dprCap}
              visible={false}
              initialScrollTop={stagedScrollTop}
              initialAnchor={stagedAnchor}
              onDocMeta={onDocMeta}
              onLoaded={onIncomingLoaded}
              onReady={handleIncomingReady}
              onFailed={handleIncomingFailed}
              onPageDisplay={state.incoming.url === pdfUrl ? onPageDisplay : undefined}
            />
          ),
          showFading && (
            <PdfPageLayer
              key={fadingSlot.gen}
              url={fadingSlot.url}
              gen={fadingSlot.gen}
              pageWidth={pageWidth}
              dprCap={dprCap}
              visible={false}
              fadingOut
            />
          ),
        ].filter(Boolean)}
        </div>
      </div>
    </div>
  );
}
