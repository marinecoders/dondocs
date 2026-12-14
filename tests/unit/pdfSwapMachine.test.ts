import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { swapReducer, initialSwapState, READY_TIMEOUT_MS, usePdfDocumentSwap, type SwapState } from '@/components/pdf/usePdfDocumentSwap';

const url = (n: number) => `blob:test/${n}`;

function run(events: Parameters<typeof swapReducer>[1][], from: SwapState = initialSwapState): SwapState {
  return events.reduce(swapReducer, from);
}

describe('pdf document swap machine', () => {
  it('first URL activates directly — nothing to double-buffer', () => {
    const s = run([{ type: 'URL_CHANGED', url: url(1) }]);
    expect(s.active?.url).toBe(url(1));
    expect(s.incoming).toBeNull();
  });

  it('a recompile stages the new document as incoming, keeping the active one', () => {
    const s = run([
      { type: 'URL_CHANGED', url: url(1) },
      { type: 'URL_CHANGED', url: url(2) },
    ]);
    expect(s.active?.url).toBe(url(1)); // still showing the old doc
    expect(s.incoming?.url).toBe(url(2));
  });

  it('newest wins: rapid recompiles replace the in-flight incoming', () => {
    const s = run([
      { type: 'URL_CHANGED', url: url(1) },
      { type: 'URL_CHANGED', url: url(2) },
      { type: 'URL_CHANGED', url: url(3) },
    ]);
    expect(s.active?.url).toBe(url(1));
    expect(s.incoming?.url).toBe(url(3)); // url(2) was coalesced away
  });

  it('READY promotes the incoming document', () => {
    let s = run([
      { type: 'URL_CHANGED', url: url(1) },
      { type: 'URL_CHANGED', url: url(2) },
    ]);
    s = swapReducer(s, { type: 'INCOMING_READY', gen: s.incoming!.gen });
    expect(s.active?.url).toBe(url(2));
    expect(s.incoming).toBeNull();
  });

  it('the safety timeout promotes exactly like READY', () => {
    let s = run([
      { type: 'URL_CHANGED', url: url(1) },
      { type: 'URL_CHANGED', url: url(2) },
    ]);
    s = swapReducer(s, { type: 'READY_TIMEOUT', gen: s.incoming!.gen });
    expect(s.active?.url).toBe(url(2));
  });

  it('stale-generation events are ignored (a coalesced doc cannot promote)', () => {
    let s = run([
      { type: 'URL_CHANGED', url: url(1) },
      { type: 'URL_CHANGED', url: url(2) },
    ]);
    const staleGen = s.incoming!.gen;
    s = swapReducer(s, { type: 'URL_CHANGED', url: url(3) }); // supersedes url(2)
    s = swapReducer(s, { type: 'INCOMING_READY', gen: staleGen });
    expect(s.active?.url).toBe(url(1)); // stale ready did nothing
    expect(s.incoming?.url).toBe(url(3));
    s = swapReducer(s, { type: 'INCOMING_READY', gen: s.incoming!.gen });
    expect(s.active?.url).toBe(url(3));
  });

  it('a failed incoming load keeps the active document (revoked-blob race)', () => {
    let s = run([
      { type: 'URL_CHANGED', url: url(1) },
      { type: 'URL_CHANGED', url: url(2) },
    ]);
    s = swapReducer(s, { type: 'INCOMING_FAILED', gen: s.incoming!.gen });
    expect(s.active?.url).toBe(url(1));
    expect(s.incoming).toBeNull();
  });

  it('re-emitting the active URL with no incoming is a no-op', () => {
    const s1 = run([{ type: 'URL_CHANGED', url: url(1) }]);
    const s2 = swapReducer(s1, { type: 'URL_CHANGED', url: url(1) });
    expect(s2).toBe(s1);
  });
});

it('updates sample metadata without remounting a page and cancels an incoming URL when the active URL returns', () => {
  const state = run([
    { type: 'URL_CHANGED', url: url(1) },
    { type: 'URL_CHANGED', url: url(2), hasStarterExamples: true },
  ]);
  const reverted = swapReducer(state, { type: 'URL_CHANGED', url: url(1), hasStarterExamples: true });
  expect(reverted.active).toMatchObject({ gen: state.active?.gen, hasStarterExamples: true });
  expect(reverted.incoming).toBeNull();
  expect(swapReducer(reverted, { type: 'INCOMING_READY', gen: state.incoming!.gen })).toBe(reverted);
});

it('keeps the newest loaded page timeout when a superseded page reports failure or paint', () => {
  vi.useFakeTimers();
  try {
    const { result, rerender, unmount } = renderHook(({ n }) => usePdfDocumentSwap(url(n)), { initialProps: { n: 1 } });
    rerender({ n: 2 });
    const stale = result.current.state.incoming!.gen;
    rerender({ n: 3 });
    const current = result.current.state.incoming!.gen;
    act(() => result.current.onIncomingLoaded(current));
    act(() => {
      result.current.onIncomingFailed(stale);
      result.current.onIncomingReady(stale);
      result.current.onIncomingLoaded(stale);
    });
    act(() => vi.advanceTimersByTime(READY_TIMEOUT_MS));
    expect(result.current.state.active?.url).toBe(url(3));
    unmount();
  } finally { vi.useRealTimers(); }
});

it('keeps the active toolbar geometry while staged previews load, fail, and are replaced', () => {
  const original = { numPages: 3, baseWidth: 612, baseAspect: 0.77 };
  const next = { numPages: 1, baseWidth: 792, baseAspect: 1.29 };
  const staged = run([
    { type: 'URL_CHANGED', url: url(1) },
    { type: 'DOC_META', gen: 1, meta: original },
    { type: 'URL_CHANGED', url: url(2), hasStarterExamples: true },
    { type: 'DOC_META', gen: 2, meta: next },
  ]);
  expect(staged.active?.meta).toEqual(original);
  expect(staged.incoming?.meta).toEqual(next);
  const failed = swapReducer(staged, { type: 'INCOMING_FAILED', gen: 2 });
  expect(failed.active?.meta).toEqual(original);
  const latest = run([{ type: 'URL_CHANGED', url: url(3) }, { type: 'DOC_META', gen: 3, meta: next }], failed);
  expect(swapReducer(latest, { type: 'DOC_META', gen: 2, meta: original })).toBe(latest);
  const promoted = swapReducer(latest, { type: 'INCOMING_READY', gen: 3 });
  expect(promoted.active).toMatchObject({ url: url(3), meta: next });
  expect(swapReducer(promoted, { type: 'DOC_META', gen: 1, meta: original })).toBe(promoted);
});
