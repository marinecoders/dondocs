import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { PackageRevision } from '@/lib/actionPackages';
import { readFormLocation, rememberFormLocation } from '@/lib/packageFormLocation';
import { Button } from './ui/button';

interface Props {
  revision: PackageRevision;
  names: ReadonlyMap<string, string>;
  memberId: string;
  disabled: boolean;
  onSelect(memberId: string): void;
}

export function PackageDocumentSwitcher({ revision, names, memberId, disabled, onSelect }: Props) {
  return <div className="relative flex max-w-full items-center gap-1 rounded-sm focus-within:ring-2 focus-within:ring-ring">
    <span aria-hidden="true" className="min-w-0 font-semibold [overflow-wrap:anywhere]">{names.get(memberId)}</span>
    <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    <select aria-label="Package document" className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
    value={memberId} disabled={disabled} onChange={event => onSelect(event.target.value)}>
    {revision.members.map((member, index) =>
      <option key={member.id} value={member.id}>{index + 1}. {names.get(member.id)}</option>)}
    </select>
  </div>;
}

export function PackageEditorOutline({ revision, names, memberId, disabled, onSelect }: Props) {
  const listId = useId();
  const [open, setOpen] = useState(() => readFormLocation('editor-outline') !== 'collapsed');
  const list = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = list.current;
    const selected = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!open || !nav?.clientHeight || !selected) return;
    const bounds = nav.getBoundingClientRect();
    const row = selected.getBoundingClientRect();
    if (row.top < bounds.top) nav.scrollTop += row.top - bounds.top;
    else if (row.bottom > bounds.bottom) nav.scrollTop += row.bottom - bounds.bottom;
  }, [open, memberId]);
  const label = open ? 'Hide package outline' : 'Show package outline';
  return <aside className={`hidden min-h-0 shrink-0 flex-col border-r lg:flex ${open ? 'w-48 xl:w-56' : 'w-11'}`}>
    <div className="flex items-center justify-between gap-1 px-1 py-2">
      {open && <h2 className="pl-2 text-sm font-medium">Package outline</h2>}
      <Button size="icon" variant="ghost" aria-label={label} title={label} aria-expanded={open} aria-controls={listId}
        onClick={() => { setOpen(!open); rememberFormLocation('editor-outline', open ? 'collapsed' : ''); }}>
        {open ? <PanelLeftClose /> : <PanelLeftOpen />}
      </Button>
    </div>
    <nav ref={list} aria-label="Package outline" id={listId} hidden={!open} className="min-h-0 overflow-y-auto px-1 pb-2">
      <ol>{revision.members.map((item, index) => <li key={item.id}>
        <button type="button" disabled={disabled} aria-current={item.id === memberId ? 'page' : undefined}
          className="flex w-full items-baseline gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:font-semibold"
          onClick={() => { if (item.id !== memberId) onSelect(item.id); }}>
          <span aria-hidden="true" className="shrink-0 text-xs tabular-nums text-muted-foreground">{index + 1}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{names.get(item.id)}</span>
        </button>
      </li>)}</ol>
    </nav>
  </aside>;
}
