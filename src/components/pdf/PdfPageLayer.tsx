import type { PdfFieldRegion } from './pdfMath';
import { previewHintKey } from '@/lib/previewHints';
import type { PDFPageProxy } from 'pdfjs-dist';
import { PREVIEW_SOURCE_LIMITS, previewPageText, sourcesAcrossPages, type PreviewSource } from '@/lib/previewSources';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Document, Page } from 'react-pdf';
import { cn } from '@/lib/utils';
import { HARDENED_PDF_OPTIONS } from './pdfConfig';
import {
  computeDocumentLayout,
  pageScrollAnchor,
  scrollTopForPageAnchor,
  type PdfPageSize,
  type PdfScrollAnchor,
  contentHeight,
  visibleRange,
  currentPage as currentPageAt,
  clampScrollTop,
  DEFAULT_PAGE_ASPECT,
  type PageLayout,
} from './pdfMath';

/** Vertical gap between pages and mat padding, in CSS px. */
export const PAGE_GAP = 16;
export const LAYER_PAD = 24;

export interface PdfPageLayerHandle {
  getScrollTop: () => number;
  setScrollTop: (v: number) => void;
  scrollToPage: (index: number, smooth: boolean) => void;
  getScrollAnchor: () => PdfScrollAnchor;
  restoreScrollAnchor: (anchor: PdfScrollAnchor) => void;
}

export interface PdfSourceMatches {
  generation: number;
  inventory: readonly PreviewSource[];
  byPage: ReadonlyMap<number, readonly PreviewSource[]>;
}

const EMPTY_SOURCES: readonly PreviewSource[] = [];

interface HintHit {
  key: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

async function readHintHits(page: PDFPageProxy): Promise<HintHit[]> {
  const viewport = page.getViewport({ scale: 1 });
  const annotations: { url?: string; rect?: number[] }[] = await page.getAnnotations();
  return annotations.flatMap(({ url, rect }) => {
    const key = previewHintKey(url);
    if (!key || rect?.length !== 4 || !rect.every(Number.isFinite)) return [];
    const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(rect);
    return [{
      key,
      left: 100 * Math.min(x1, x2) / viewport.width, top: 100 * Math.min(y1, y2) / viewport.height,
      width: 100 * Math.abs(x1 - x2) / viewport.width, height: 100 * Math.abs(y1 - y2) / viewport.height,
    }];
  });
}

interface PdfPageLayerProps {
  fieldRegions?: readonly PdfFieldRegion[];
  sourceToReveal?: PreviewSource;
  onSourcesInView?: (sources: PreviewSource[]) => void;
  sources?: readonly PreviewSource[];
  sourceSubject?: string;
  onSourceMatches?: (matches: PdfSourceMatches) => void;
  onNavigateHint?: (source: PreviewSource) => void;
  url: string;
  gen: number;
  pageWidth: number;
  dprCap: number;
  /** Visible (active) layer: owns scrolling and reports page metadata.
   *  Hidden (incoming) layer: pre-renders the restore window only. */
  visible: boolean;
  /** For the hidden layer: the active layer's scrollTop, so the pages the user
   *  is looking at are the ones pre-rendered before promotion. */
  initialScrollTop?: number;
  initialPage?: number;
  initialAnchor?: PdfScrollAnchor | null;
  /** Fade the layer out (promotion crossfade). */
  fadingOut?: boolean;
  /** Where the thumbnail rail lives (a sibling column). Thumbnails portal out
   *  of this layer's <Document> so they share the parsed document — no second
   *  parse, and they follow document swaps for free. Active layer only. */
  thumbPortalTarget?: HTMLElement | null;
  /** 1-based page highlighted in the rail. */
  currentPage?: number;
  onDocMeta?: (gen: number, meta: { numPages: number; baseWidth: number; baseAspect: number }) => void;
  onPageInView?: (page: number) => void;
  /** Hidden layer only: document parsed (numPages known). */
  onLoaded?: (gen: number) => void;
  onPaint?: (success: boolean) => void;
  /** Report the first displayed page of this URL after the layer is active. */
  onPageDisplay?: (url: string, success: boolean) => void;
  /** The outgoing page still overlays this active layer during the swap. */
  displayTransition?: boolean;
  /** Hidden layer only: restore-window pages painted. */
  onReady?: (gen: number) => void;
  onFailed?: (gen: number) => void;
}

/**
 * One pdf.js document with a virtualized page stack in its own scroll
 * container. Pages outside the render window are fixed-size placeholders —
 * their canvases unmount and free their backing stores, which is what keeps
 * the viewer inside iOS's canvas memory budget.
 */
export const PdfPageLayer = forwardRef<PdfPageLayerHandle, PdfPageLayerProps>(function PdfPageLayer(
  { fieldRegions, sourceToReveal, sources = EMPTY_SOURCES, sourceSubject = '', onSourceMatches, onSourcesInView, onNavigateHint, url, gen, pageWidth, dprCap, visible, initialScrollTop = 0, initialPage = 1, initialAnchor, fadingOut = false, thumbPortalTarget, currentPage, onDocMeta, onPageInView, onLoaded, onReady, onFailed, onPaint, onPageDisplay, displayTransition },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pageTexts, setPageTexts] = useState<Record<number, string>>({});
  const [hintHits, setHintHits] = useState<Record<number, HintHit[]>>({});
  const hintReader = useRef<((index: number) => Promise<HintHit[]>) | null>(null);
  const hintSources = useMemo(() => new Map(sources.flatMap(source => source.hintKey ? [[source.hintKey, source] as const] : [])), [sources]);
  const pageSources = useMemo(() => {
    const matches = sourcesAcrossPages(pageTexts, sources, sourceSubject);
    for (const [index, hits] of Object.entries(hintHits)) {
      const page = Number(index);
      const hints = hits.flatMap(hit => hintSources.get(hit.key) ?? []);
      if (hints.length) matches.set(page, [...new Set([...(matches.get(page) ?? []), ...hints])]);
    }
    return matches;
  }, [pageTexts, sources, sourceSubject, hintHits, hintSources]);
  const [numPages, setNumPages] = useState(0);
  useEffect(() => {
    if (visible) onSourceMatches?.({ generation: gen, inventory: sources, byPage: pageSources });
  }, [visible, gen, sources, pageSources, onSourceMatches]);
  useEffect(() => {
    if (visible && currentPage && onSourcesInView) onSourcesInView(pageSources.get(currentPage - 1) ?? []);
  }, [visible, currentPage, pageSources, onSourcesInView]);
  const [sizes, setSizes] = useState<PdfPageSize[]>([]);
  const aspects = sizes.map((size) => size.width / size.height);
  const loadSequence = useRef(0);
  const textReader = useRef<((page: number) => Promise<string>) | null>(null);
  const requestedTextPages = useRef(new Set<number>());
  useEffect(
    () => () => {
      loadSequence.current++;
    },
    [],
  );

  const [scrollTop, setScrollTop] = useState(initialScrollTop);
  const rafRef = useRef<number | null>(null);
  const restoredPage = useRef(false);
  // Restore-window pages that still need to paint before this (hidden) layer
  // reports ready. Mutated as onRenderSuccess fires; null = not tracking.
  const pendingRenderRef = useRef<Set<number> | null>(null);
  const [pagePaints, setPagePaints] = useState<Record<number, { width: number; success: boolean }>>({});
  const reportedPaint = useRef<boolean | undefined>(undefined);
  const recordPaint = (index: number, width: number, success: boolean) => {
    if (!onPageDisplay || reportedPaint.current === true) return;
    setPagePaints(previous => ({ ...previous, [index]: { width, success } }));
  };

  const layout = useMemo(
    () => computeDocumentLayout(sizes, pageWidth, PAGE_GAP, LAYER_PAD),
    [sizes, pageWidth],
  );

  // Viewport height is measured state (refs must not be read during render);
  // 800 is a safe pre-measure default — it only widens the first window.
  const [viewportHeight, setViewportHeight] = useState(800);
  const [viewportWidth, setViewportWidth] = useState(Infinity);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      setViewportHeight(el.clientHeight);
      setViewportWidth(el.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Render window: the visible layer follows its own scroll; the hidden layer
  // pre-renders around the scroll position it will be promoted at.
  const anchor = visible
    ? scrollTop
    : initialAnchor
      ? scrollTopForPageAnchor(initialAnchor, viewportHeight, layout)
      : initialScrollTop;
  const [first, last] = useMemo(
    () => visibleRange(anchor, viewportHeight, layout, visible ? viewportHeight : 0),
    [anchor, viewportHeight, layout, visible]
  );

  // Hidden-layer readiness bookkeeping: once the layout exists, record which
  // restore-window pages must paint before this layer reports ready. Runs in
  // an effect (never during render) and at most once per layer instance —
  // onRenderSuccess drains the set as pages paint.
  useEffect(() => {
    if (visible || !onReady || layout.length === 0 || pendingRenderRef.current !== null) return;
    const pending = new Set<number>();
    for (let i = first; i <= last; i++) pending.add(i);
    if (pending.size === 0) {
      onReady(gen);
      return;
    }
    pendingRenderRef.current = pending;
    // The window is captured at first-layout on purpose; later window shifts
    // belong to the promoted (visible) phase.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, layout.length]);

  const scrollToPage = useCallback(
    (index: number, smooth: boolean) => {
      const el = containerRef.current;
      const target = layout[index];
      if (!el || !target) return;
      el.scrollTo({ top: Math.max(0, target.top - PAGE_GAP), behavior: smooth ? 'smooth' : 'auto' });
    },
    [layout]
  );

  useEffect(() => {
    if (!visible || !layout.length || restoredPage.current) return;
    restoredPage.current = true;
    if (initialAnchor) {
      const top = scrollTopForPageAnchor(
        initialAnchor,
        viewportHeight,
        layout,
      );
      const el = containerRef.current;
      if (el) {
        el.scrollTop = top;
        setScrollTop(el.scrollTop);
      }
      onPageInView?.(currentPageAt(top, viewportHeight, layout));
    } else if (initialPage > 1) {
      const page = Math.min(initialPage, layout.length);
      scrollToPage(page - 1, false);
      onPageInView?.(page);
    }
  }, [
    visible,
    layout,
    initialPage,
    initialAnchor,
    viewportHeight,
    scrollToPage,
    onPageInView,
  ]);

  const region = fieldRegions?.[0];
  useEffect(() => {
    const el = containerRef.current;
    const page = region && layout[region.page - 1];
    if (!visible || !region || !page || !el || !el.clientHeight || !el.clientWidth) return;
    const top = page.top + region.top * page.height;
    const left = (el.scrollWidth - page.width) / 2 + region.left * page.width;
    // Only pan the PDF. Moving browser focus here would interrupt typing.
    if (top < el.scrollTop || top + Math.min(region.height * page.height, el.clientHeight / 2) > el.scrollTop + el.clientHeight)
      el.scrollTop = Math.max(0, top - el.clientHeight / 4);
    if (left < el.scrollLeft || left + Math.min(region.width * page.width, el.clientWidth / 2) > el.scrollLeft + el.clientWidth)
      el.scrollLeft = Math.max(0, left - el.clientWidth / 4);
  }, [region, layout, visible, viewportWidth, viewportHeight]);

  // Only an explicit editor selection starts this bounded text-only search.
  // No canvas work, editor focus or response to keystrokes is involved.
  useEffect(() => {
    const read = textReader.current;
    if (!visible || !sourceToReveal || !read || !numPages || !layout.length) return;
    let cancelled = false;
    const sequence = loadSequence.current;
    void (async () => {
      const measured: Record<number, string> = {};
      for (let index = 0; index < Math.min(numPages, PREVIEW_SOURCE_LIMITS.pages); index++) {
        if (cancelled || sequence !== loadSequence.current) return;
        measured[index] = await read(index);
        if (cancelled || sequence !== loadSequence.current) return;
        const matches = sourcesAcrossPages(measured, sources, sourceSubject);
        const destination = [...matches].find(([, found]) => found.includes(sourceToReveal));
        if (destination) {
          scrollToPage(destination[0], false);
          return;
        }
        // Cached text promises can resolve in one microtask chain. Yield so
        // manual navigation and the effect's cancellation can run between batches.
        if ((index + 1) % 8 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
    })().catch(() => { /* Unreadable text leaves the user's PDF position alone. */ });
    return () => { cancelled = true; };
  }, [visible, sourceToReveal, numPages, layout.length, sources, sourceSubject, scrollToPage]);

  useImperativeHandle(
    ref,
    () => ({
      getScrollTop: () => containerRef.current?.scrollTop ?? 0,
      setScrollTop: (v: number) => {
        const el = containerRef.current;
        if (!el) return;
        el.scrollTop = clampScrollTop(v, el.scrollHeight, el.clientHeight);
      },
      scrollToPage,
      getScrollAnchor: () =>
        pageScrollAnchor(
          containerRef.current?.scrollTop ?? 0,
          containerRef.current?.clientHeight ?? viewportHeight,
          layout,
        ),
      restoreScrollAnchor: (position: PdfScrollAnchor) => {
        const el = containerRef.current;
        if (!el) return;
        el.scrollTop = scrollTopForPageAnchor(
          position,
          el.clientHeight,
          layout,
        );
        setScrollTop(el.scrollTop);
      },
    }),
    [scrollToPage, layout, viewportHeight],
  );

  const previousLayout = useRef<readonly PageLayout[]>([]);
  useLayoutEffect(() => {
    const previous = previousLayout.current;
    previousLayout.current = layout;
    const el = containerRef.current;
    if (
      !visible ||
      !el ||
      !previous.length ||
      !layout.length ||
      previous === layout
    )
      return;
    const position = pageScrollAnchor(
      // A shorter stack can clamp the DOM scrollTop during the commit, before
      // this layout effect runs. Use the last reported pre-resize position.
      scrollTop,
      el.clientHeight,
      previous,
    );
    // Once the whole sheet fits, show it all rather than retaining a fractional
    // anchor that leaves the preceding page visible and clips this one's foot.
    if (layout[Math.min(position.page - 1, layout.length - 1)].height + 2 * LAYER_PAD <= el.clientHeight)
      position.fraction = 0.5;
    el.scrollTop = scrollTopForPageAnchor(position, el.clientHeight, layout);
    setScrollTop(el.scrollTop);
  }, [layout, visible, scrollTop]);

  const canReadHints = visible && !!onNavigateHint && hintSources.size > 0;
  useEffect(() => {
    const read = hintReader.current;
    if (!canReadHints || !numPages || !read) return;
    let current = true;
    const indexes = Array.from({ length: Math.max(0, Math.min(last, numPages - 1) - first + 1) }, (_, offset) => first + offset);
    void Promise.all(indexes.map(async index => [index, await read(index).catch(() => [])] as const)).then(entries => {
      if (current) setHintHits(Object.fromEntries(entries));
    });
    return () => { current = false; };
  }, [canReadHints, numPages, first, last]);

  const handleScroll = useCallback(() => {
    if (!visible) return;
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const el = containerRef.current;
      if (!el) return;
      setScrollTop(el.scrollTop);
      onPageInView?.(currentPageAt(el.scrollTop, el.clientHeight, layout));
    });
  }, [visible, layout, onPageInView]);

  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    },
    []
  );

  // Promotion: this layer was pre-rendering hidden and just became the active
  // one. Its DOM scrollTop was set imperatively during the hand-off — sync the
  // internal state so the render window and page indicator anchor correctly
  // before the first real scroll event.
  useEffect(() => {
    if (!visible) return;
    const el = containerRef.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
    onPageInView?.(currentPageAt(el.scrollTop, el.clientHeight, layout));
    // Only on the visibility flip — layout/callback identity churn must not re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    const el = containerRef.current;
    if (!onPageDisplay || !visible || displayTransition || !el || reportedPaint.current === true) return;
    const index = currentPageAt(el.scrollTop, el.clientHeight, layout) - 1;
    const width = layout[index]?.width;
    if (!width || index < first || index > last) return;
    const paint = pagePaints[index];
    const reportVisiblePaint = () => {
      if (currentPageAt(el.scrollTop, el.clientHeight, layout) - 1 !== index) return;
      const canvas = el.querySelector<HTMLCanvasElement>(`[data-pdf-page="${index}"] canvas`);
      // React-PDF hides its canvas inline while drawing. Inherited visibility
      // can change during a panel transition without changing the canvas.
      const paintedAtWidth = paint?.success && paint.width === width;
      const canvasAtWidth = canvas && Math.abs(parseFloat(canvas.style.width) - width) <= 1;
      const success = !!(canvas?.width && canvas.height
        && (paintedAtWidth || canvasAtWidth) && canvas.style.visibility !== 'hidden');
      if (!success && (paint?.success !== false || paint.width !== width)) return;
      if (reportedPaint.current === success) return;
      observer.disconnect();
      reportedPaint.current = success;
      onPageDisplay(url, success);
    };
    // Promotion and resize can leave the canvas hidden temporarily. Its DOM
    // state can settle without another callback for the current layout.
    const observer = new MutationObserver(reportVisiblePaint);
    observer.observe(el, { subtree: true, childList: true, attributeFilter: ['style', 'width', 'height'] });
    reportVisiblePaint();
    return () => observer.disconnect();
  }, [displayTransition, first, last, layout, onPageDisplay, pagePaints, scrollTop, url, viewportHeight, visible]);

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      aria-hidden={!visible || undefined}
      inert={!visible}
      tabIndex={visible ? 0 : -1}
      className={cn(
        'absolute inset-0 overflow-auto overscroll-contain outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset',
        // Hidden pre-render layer: invisible, inert. Fading layer: same, but
        // with a transition so it dissolves over the promoted one (the global
        // prefers-reduced-motion rule collapses the duration; the fade is also
        // skipped entirely at the call site under reduced motion).
        !visible && 'pointer-events-none opacity-0',
        fadingOut && 'transition-opacity duration-150'
      )}
      data-pdf-layer={visible ? 'active' : 'incoming'}
      data-preview-blob={visible && url.startsWith('blob:') ? url : undefined}
    >
      <Document
        file={url}
        options={HARDENED_PDF_OPTIONS}
        loading={null}
        error={null}
        onLoadSuccess={(doc) => {
          const textCache = new Map<number, Promise<string>>();
          const hintCache = new Map<number, Promise<HintHit[]>>();
          hintReader.current = index => {
            let pending = hintCache.get(index);
            if (!pending) {
              pending = doc.getPage(index + 1).then(readHintHits);
              hintCache.set(index, pending);
            }
            return pending;
          };
          textReader.current = index => {
            let pending = textCache.get(index);
            if (!pending) {
              pending = doc.getPage(index + 1).then(page => page.getTextContent()).then(content => previewPageText(content.items));
              textCache.set(index, pending);
            }
            return pending;
          };
          const sequence = ++loadSequence.current;
          // Resolve dimensions before rendering/restoring: a temporary Letter
          // stack otherwise paints the wrong window for wide inventory pages.
          void Promise.all(
            Array.from({ length: doc.numPages }, (_, i) =>
              doc
                .getPage(i + 1)
                .then((page) => {
                  const viewport = page.getViewport({ scale: 1 });
                  return { width: viewport.width, height: viewport.height };
                })
                .catch(() => ({ width: 612, height: 792 })),
            ),
          ).then((resolved) => {
            if (sequence !== loadSequence.current) return;
            setSizes(resolved);
            setNumPages(doc.numPages);
            const baseWidth = Math.max(
              1,
              ...resolved.map((size) => size.width),
            );
            const baseHeight = Math.max(
              1,
              ...resolved.map((size) => size.height),
            );
            onDocMeta?.(gen, {
              numPages: doc.numPages,
              baseWidth,
              baseAspect: baseWidth / baseHeight,
            });
            onLoaded?.(gen);
          });
        }}
        onLoadError={() => onFailed?.(gen)}
        onSourceError={() => onFailed?.(gen)}
      >
        <div data-pdf-stack className="relative" style={{ height: contentHeight(layout, LAYER_PAD), minWidth: pageWidth + (pageWidth > viewportWidth ? LAYER_PAD * 2 : 0) }}>
          {layout.map((p, i) => {
            const inWindow = i >= first && i <= last;
            return (
              <div
                key={i}
                data-pdf-page={i}
                className="absolute inset-x-0 flex justify-center"
                style={{ top: p.top }}
              >
                <div
                  className="relative bg-white shadow-md ring-1 ring-black/5 dark:ring-white/10"
                  style={{ width: p.width, height: p.height }}
                >
                  {inWindow && (
                    <Page
                      onLoadSuccess={() => {
                        const sequence = loadSequence.current;
                        const read = textReader.current;
                        if (!sources.length || !read) return;
                        // Read neighboring text without painting extra canvases. A
                        // complete four-page paragraph can then resolve while its
                        // first page is visible, within a bounded virtual window.
                        for (let index = Math.max(0, i - 3); index <= Math.min(numPages - 1, i + 3); index++) {
                          if (requestedTextPages.current.has(index)) continue;
                          requestedTextPages.current.add(index);
                          void read(index).then(text => {
                            if (sequence === loadSequence.current) setPageTexts(previous => ({ ...previous, [index]: text }));
                          }).catch(() => { /* Unreadable pages keep ordinary PDF navigation. */ });
                        }
                      }}
                      pageNumber={i + 1}
                      width={p.width}
                      devicePixelRatio={dprCap}
                      canvasBackground="#ffffff"
                      renderTextLayer={false}
                      renderAnnotationLayer={false}
                      // Skeleton until the canvas paints — react-pdf swaps this
                      // out on render, so a slow page shows a shimmer instead of
                      // a blank white rectangle. Pulse stills under reduced-motion.
                      loading={
                        <div
                          aria-hidden
                          className="h-full w-full animate-pulse bg-muted/40"
                        />
                      }
                      error={null}
                      onLoadError={onPageDisplay ? () => recordPaint(i, p.width, false) : undefined}
                      onRenderError={onPaint || onPageDisplay ? () => {
                        onPaint?.(false);
                        recordPaint(i, p.width, false);
                      } : undefined}
                      onRenderSuccess={() => {
                        onPaint?.(true);
                        recordPaint(i, p.width, true);
                        const pending = pendingRenderRef.current;
                        if (!pending) return;
                        pending.delete(i);
                        if (pending.size === 0) {
                          pendingRenderRef.current = null;
                          onReady?.(gen);
                        }
                      }}
                    />
                  )}
                  {visible && inWindow && fieldRegions?.filter(box => box.page === i + 1).map((box, index) =>
                    <div key={index} aria-hidden="true" data-active-form-field
                      className="pointer-events-none absolute z-10 border-2 border-blue-700 bg-blue-400/20 print:hidden"
                      style={{ left: box.left * 100 + '%', top: box.top * 100 + '%', width: box.width * 100 + '%', height: box.height * 100 + '%' }} />
                  )}
                  {visible && inWindow && onNavigateHint && (hintHits[i] ?? []).map((hit, index) => {
                    const source = hintSources.get(hit.key);
                    return source && <button key={index} type="button"
                      aria-label={`Edit ${source.label}`} title={`Edit ${source.label}`}
                      className="absolute z-10 cursor-pointer rounded-sm hover:ring-1 hover:ring-primary/50 focus-visible:outline-2 focus-visible:outline-primary"
                      style={{ left: `${hit.left}%`, top: `${hit.top}%`, width: `${hit.width}%`, height: `${hit.height}%` }}
                      onClick={() => onNavigateHint(source)} />;
                  })}
                </div>
              </div>
            );
          })}
        </div>
        {/* Thumbnail rail: portaled to the sibling column but rendered INSIDE
            this <Document>, so the thumbs draw from the same parsed document
            (react-pdf's context crosses the portal). Tiny canvases at dpr 1 —
            even a 50-page merged doc costs single-digit MB. */}
        {visible &&
          thumbPortalTarget &&
          numPages > 0 &&
          createPortal(
            // Mirrors the retired plugin's thumbnail anatomy: items centered in
            // the rail, the selection ring drawn TIGHT on the page image (a
            // stretched frame reads as broken page margins), and the page
            // number below the frame rather than inside it.
            <div className="flex flex-col items-center gap-3 p-2">
              {Array.from({ length: numPages }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => scrollToPage(i, true)}
                  aria-label={`Go to page ${i + 1}`}
                  aria-current={currentPage === i + 1 ? 'page' : undefined}
                  className="group flex w-fit shrink-0 flex-col items-center gap-1 outline-none"
                >
                  <div
                    className={cn(
                      'overflow-hidden rounded-sm bg-white transition-shadow',
                      currentPage === i + 1
                        ? 'ring-2 ring-primary'
                        : 'ring-1 ring-black/10 group-hover:ring-ring/60 group-focus-visible:ring-[3px] group-focus-visible:ring-ring/50 dark:ring-white/10'
                    )}
                  >
                    <Page
                      pageNumber={i + 1}
                      width={72}
                      devicePixelRatio={dprCap}
                      canvasBackground="#ffffff"
                      renderTextLayer={false}
                      renderAnnotationLayer={false}
                      loading={
                        <div
                          className="bg-white/70"
                          style={{ width: 72, height: 72 / (aspects[i] ?? DEFAULT_PAGE_ASPECT) }}
                        />
                      }
                      error={null}
                    />
                  </div>
                  <span
                    className={cn(
                      'tnum text-2xs',
                      currentPage === i + 1 ? 'font-medium text-foreground' : 'text-muted-foreground'
                    )}
                  >
                    {i + 1}
                  </span>
                </button>
              ))}
            </div>,
            thumbPortalTarget
          )}
      </Document>
    </div>
  );
});

export default PdfPageLayer;
