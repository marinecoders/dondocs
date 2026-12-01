import { useRef, type Ref } from 'react';
import type { ManualSignature } from '@/lib/manualSignatureFields';

type Bounds = Pick<ManualSignature, 'x' | 'y' | 'width' | 'height'>;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function adjust(box: Bounds, dx: number, dy: number, resize: boolean): Bounds {
  return resize
    ? { ...box, width: clamp(box.width + dx, .01, 1 - box.x), height: clamp(box.height + dy, .01, 1 - box.y) }
    : { ...box, x: clamp(box.x + dx, 0, 1 - box.width), y: clamp(box.y + dy, 0, 1 - box.height) };
}

export function ManualSignatureBox({ field, active, disabled, buttonRef, onSelect, onMove }: {
  field: ManualSignature; active: boolean; disabled: boolean; buttonRef?: Ref<HTMLButtonElement>;
  onSelect(): void; onMove(bounds: Bounds): void;
}) {
  const gesture = useRef<{ id: number; startX: number; startY: number; box: Bounds; page: DOMRect; resize: boolean } | null>(null);
  const { x, y, width, height } = field;
  return <button ref={buttonRef} type="button" disabled={disabled} aria-pressed={active}
    aria-label={`Select signature box for ${field.signer}`} onClick={onSelect}
    className={`absolute touch-none select-none overflow-hidden border-2 px-1 text-left text-xs ${active ? 'border-blue-700 bg-blue-100/80 text-blue-950' : 'border-slate-700 bg-white/80 text-slate-950'}`}
    style={{ left: x * 100 + '%', top: y * 100 + '%', width: width * 100 + '%', height: height * 100 + '%' }}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      const page = event.currentTarget.parentElement?.getBoundingClientRect();
      if (!page?.width || !page.height) return;
      onSelect();
      event.currentTarget.setPointerCapture(event.pointerId);
      gesture.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, box: {x,y,width,height}, page,
        resize: event.target instanceof Element && !!event.target.closest('[data-resize]') };
    }}
    onPointerMove={event => {
      const drag = gesture.current;
      if (drag?.id !== event.pointerId) return;
      onMove(adjust(drag.box, (event.clientX - drag.startX) / drag.page.width, (event.clientY - drag.startY) / drag.page.height, drag.resize));
    }}
    onLostPointerCapture={() => { gesture.current = null; }}
    onPointerCancel={event => {
      if (gesture.current?.id === event.pointerId) onMove(gesture.current.box);
      gesture.current = null;
    }}
    onKeyDown={event => {
      const delta = { ArrowLeft: [-.005, 0], ArrowRight: [.005, 0], ArrowUp: [0, -.005], ArrowDown: [0, .005] }[event.key];
      if (!delta) return;
      event.preventDefault(); onSelect();
      onMove(adjust({x,y,width,height}, delta[0], delta[1], event.shiftKey));
    }}>
    {field.signer}
    {active && <span data-resize aria-hidden="true" className="absolute bottom-0 right-0 h-4 w-4 cursor-nwse-resize border-b-4 border-r-4 border-blue-700" />}
  </button>;
}
