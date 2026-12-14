import { useCallback, useEffect, useReducer } from 'react';

/**
 * Double-buffered document swap — the machinery behind the flicker-free
 * recompile. The active document stays fully rendered while the incoming one
 * loads and pre-renders in a hidden layer; only once the pages the user is
 * looking at have actually painted does the new layer get promoted (a short
 * crossfade in the component). The compile loop re-emits a new blob URL every
 * ~1.5s while the user types, so the machine coalesces: a newer URL simply
 * replaces the in-flight incoming document (newest wins), and a load failure
 * abandons the incoming quietly — App revokes old blob URLs eagerly, so a
 * mid-flight revocation is expected and a fresher URL always follows.
 *
 * The reducer is pure and exported for unit tests
 * (tests/unit/pdfSwapMachine.test.ts).
 */

export interface PdfDocumentMeta { numPages: number; baseWidth: number; baseAspect: number }

export interface DocSlot {
  url: string;
  hasStarterExamples?: boolean;
  loaded?: boolean;
  meta?: PdfDocumentMeta;
  /** Monotonic generation — stale async events (loads/renders/timeouts from a
   *  superseded document) are ignored by comparing generations. */
  gen: number;
}

export interface SwapState {
  active: DocSlot | null;
  incoming: DocSlot | null;
  /** Generation counter (last issued). */
  gen: number;
}

export type SwapEvent =
  | { type: 'URL_CHANGED'; url: string; hasStarterExamples?: boolean }
  | { type: 'DOC_META'; gen: number; meta: PdfDocumentMeta }
  | { type: 'INCOMING_LOADED'; gen: number }
  | { type: 'INCOMING_READY'; gen: number }
  | { type: 'READY_TIMEOUT'; gen: number }
  | { type: 'INCOMING_FAILED'; gen: number };

export const initialSwapState: SwapState = { active: null, incoming: null, gen: 0 };

export function swapReducer(state: SwapState, event: SwapEvent): SwapState {
  switch (event.type) {
    case 'URL_CHANGED': {
      const hasStarterExamples = event.hasStarterExamples || undefined;
      if (state.active?.url === event.url) {
        const active = state.active.hasStarterExamples === hasStarterExamples
          ? state.active : { ...state.active, hasStarterExamples };
        return active === state.active && !state.incoming ? state : { ...state, active, incoming: null };
      }
      if (state.incoming?.url === event.url) {
        return state.incoming.hasStarterExamples === hasStarterExamples
          ? state : { ...state, incoming: { ...state.incoming, hasStarterExamples } };
      }
      const gen = state.gen + 1;
      const slot = { url: event.url, gen, hasStarterExamples };
      // First document activates directly. Later URLs stage the new page.
      return state.active ? { ...state, incoming: slot, gen } : { active: slot, incoming: null, gen };
    }
    case 'INCOMING_READY':
    case 'READY_TIMEOUT': {
      // Promote the incoming document once its restore-window pages have
      // painted (or the safety timeout fires so a slow render can't wedge the
      // preview on stale content forever).
      if (!state.incoming || state.incoming.gen !== event.gen) return state;
      return { active: state.incoming, incoming: null, gen: state.gen };
    }
    case 'INCOMING_FAILED': {
      // Blob revoked mid-load or parse failure: keep showing the active
      // document. The next compile emits a fresh URL within the debounce.
      if (!state.incoming || state.incoming.gen !== event.gen) return state;
      return { ...state, incoming: null };
    }
    case 'DOC_META':
      if (state.active?.gen === event.gen) return { ...state, active: { ...state.active, meta: event.meta } };
      if (state.incoming?.gen === event.gen) return { ...state, incoming: { ...state.incoming, meta: event.meta } };
      return state;
    case 'INCOMING_LOADED':
      if (state.incoming?.gen !== event.gen || state.incoming.loaded) return state;
      return { ...state, incoming: { ...state.incoming, loaded: true } };
    default:
      return state;
  }
}

/** How long after load we wait for the restore-window pages to paint before
 *  promoting anyway — keeps a pathological render from pinning stale content. */
export const READY_TIMEOUT_MS = 1200;

export function usePdfDocumentSwap(pdfUrl: string, hasStarterExamples = false) {
  const [state, dispatch] = useReducer(swapReducer, initialSwapState);

  useEffect(() => {
    dispatch({ type: 'URL_CHANGED', url: pdfUrl, hasStarterExamples });
  }, [pdfUrl, hasStarterExamples]);

  // Only the current incoming generation owns a timeout. A callback from a
  // superseded layer cannot disarm or restart it.
  const loadedGeneration = state.incoming?.loaded ? state.incoming.gen : undefined;
  useEffect(() => {
    if (loadedGeneration === undefined) return;
    const timeout = setTimeout(() => dispatch({ type: 'READY_TIMEOUT', gen: loadedGeneration }), READY_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [loadedGeneration]);

  const onDocMeta = useCallback((gen: number, meta: PdfDocumentMeta) => dispatch({ type: 'DOC_META', gen, meta }), []);
  const onIncomingLoaded = useCallback((gen: number) => dispatch({ type: 'INCOMING_LOADED', gen }), []);
  const onIncomingReady = useCallback((gen: number) => dispatch({ type: 'INCOMING_READY', gen }), []);
  const onIncomingFailed = useCallback((gen: number) => dispatch({ type: 'INCOMING_FAILED', gen }), []);

  return { state, onDocMeta, onIncomingLoaded, onIncomingReady, onIncomingFailed };
}
