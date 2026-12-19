import { PackageActivity } from './PackageActivity';
import { PackageHandoffHistory } from './PackageHandoffHistory';
import { ArrowRight, Folder, History, MoreHorizontal, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { ActionPackage, PackageRevision } from '@/lib/actionPackages';
import { packageSectionLabels, type PackageWorkspaceContext } from '@/lib/packageWorkspaceContext';
import { getPackageRevision, packageDocumentName } from '@/lib/actionPackages';
import { cn } from '@/lib/utils';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from './ui/alert-dialog';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu';

function PackageActions({ record, reference, disabled, onTrash }: {
  record: ActionPackage;
  reference: string;
  disabled: boolean;
  onTrash?(record: ActionPackage): void;
}) {
  const [panel, setPanel] = useState<'history' | 'activity' | 'trash' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = reference ? `${record.name} · ${reference}` : record.name;
  function restoreFocus(event: Event) {
    event.preventDefault();
    trigger.current?.focus({ preventScroll: true });
  }
  return <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="ghost" size="icon" className="size-11 text-muted-foreground"
          disabled={disabled} aria-label={`Actions for ${label}`}><MoreHorizontal /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="[&_[role=menuitem]]:min-h-11">
        <DropdownMenuItem onSelect={() => setPanel('history')}><History />Prepared file history</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setPanel('activity')}>Package activity</DropdownMenuItem>
        {onTrash && <><DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setPanel('trash')}><Trash2 />Move to Trash</DropdownMenuItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
    {(panel === 'history' || panel === 'activity') && <Dialog open onOpenChange={() => setPanel(null)}>
      <DialogContent onCloseAutoFocus={restoreFocus}>
        <DialogHeader><DialogTitle>{panel === 'history' ? 'Prepared file history' : 'Package activity'}</DialogTitle><DialogDescription className="break-words">{label}</DialogDescription></DialogHeader>
        {panel === 'history' ? <PackageHandoffHistory packageId={record.id} /> : <PackageActivity record={record} />}
      </DialogContent>
    </Dialog>}
    {panel === 'trash' && onTrash && <AlertDialog open onOpenChange={() => setPanel(null)}>
      <AlertDialogContent onCloseAutoFocus={restoreFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>Move “{label}” to Trash?</AlertDialogTitle>
          <AlertDialogDescription>The package, its revisions and signed files can be restored from Trash.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={disabled} onClick={() => onTrash(record)}>Move to Trash</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>}
  </>;
}

const packageStatuses = ['All packages', 'Needs action', 'PDF retained', 'Return recorded', 'Archived'] as const;
type PackageStatus = typeof packageStatuses[number];

function caseReference(revision: PackageRevision) {
  const fact = revision.information?.facts.find(item => !item.participantId && item.label.trim().toLowerCase() === 'case reference');
  const value = fact?.value ?? revision.templateState?.answers.values.caseReference;
  return typeof value === 'string' ? value.trim() : '';
}

export function PackageLibrary({ records, loaded, disabled, onOpen, onCreate, onImport, onResume, lastWorkspace, onContinue, onNextAction, onTrash }: {
  records: readonly ActionPackage[];
  loaded: boolean;
  disabled: boolean;
  onOpen(record: ActionPackage): void;
  onCreate(): void;
  onImport?(): void;
  onTrash?(record: ActionPackage): void;
  onNextAction?(record: ActionPackage, handoffId?: string): void;
  onResume?(): void;
  lastWorkspace?: PackageWorkspaceContext | null;
  onContinue?(record: ActionPackage, location: PackageWorkspaceContext): void;
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<PackageStatus>('All packages');
  const empty = loaded && records.length === 0;
  if (empty && (query || status !== 'All packages')) {
    setQuery('');
    setStatus('All packages');
  }
  const rows = useMemo(() => records.map(record => {
    const revision = getPackageRevision(record);
    const handoffs = revision.signing?.handoffs ?? [];
    const outstanding = !record.archived && handoffs.filter(item => !item.returns?.length)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    const nextTask = !record.archived && revision.work?.tasks.filter(task => task.status === 'pending')
      .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))[0];
    const statuses: PackageStatus[] = record.archived ? ['Archived'] : [];
    if (outstanding || nextTask || !record.archived && revision.templateState?.pending) statuses.push('Needs action');
    if (revision.outputs.length) statuses.push('PDF retained');
    if (handoffs.some(item => item.returns?.length)) statuses.push('Return recorded');
    return { record, revision, reference: caseReference(revision), outstanding, nextTask, statuses };
  }).sort((a, b) => b.revision.createdAt - a.revision.createdAt), [records]);
  const search = query.trim().toLocaleLowerCase();
  const filtered = rows.filter(({ record, reference, statuses }) => (status === 'All packages' || statuses.includes(status))
    && [record.name, reference].some(value => value.toLocaleLowerCase().includes(search)));
  const recent = lastWorkspace && rows.find(row => row.record.id === lastWorkspace.packageId && !row.record.archived);
  const lastRevision = (recent || undefined)?.record.revisions.find(revision => revision.id === lastWorkspace?.revisionId);
  const resumeReference = lastRevision ? caseReference(lastRevision) : recent?.reference;
  const lastMember = lastRevision?.members.find(member => member.id === lastWorkspace?.memberId);
  return <section aria-labelledby="package-library-title" className="space-y-7">
    <div className={cn('flex flex-wrap gap-4', empty ? 'flex-col items-start' : 'items-center justify-between')}>
      <h1 id="package-library-title" className="text-2xl font-semibold tracking-tight">Packages</h1>
      <div className={cn(empty && 'rounded-lg border border-border bg-card p-5')}>
        {empty && <p className="mb-4 text-sm text-muted-foreground">Keep the documents and supporting files for an action together in a package.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button data-new-package disabled={!loaded || disabled} onClick={onCreate}><Plus aria-hidden="true" />New package</Button>
          {onImport && <Button variant="outline" disabled={!loaded || disabled} onClick={onImport}>Import package</Button>}
        </div>
      </div>
    </div>
    {recent && lastWorkspace && onContinue && !search && status === 'All packages' && <div className="space-y-1">
      <Button variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal break-words text-left" disabled={!loaded || disabled} onClick={() => onContinue(recent.record, lastWorkspace)}>
        <span className="min-w-0 [overflow-wrap:anywhere]">Continue {recent.record.name}{resumeReference ? ' · ' + resumeReference : ''}</span>
      </Button>
      <p className="text-xs text-muted-foreground">{packageSectionLabels[lastWorkspace.section]}
        {lastWorkspace.section === 'documents' && lastRevision && lastMember && ' · ' + packageDocumentName(lastRevision, lastMember)}
        {lastRevision && lastRevision.id !== recent.revision.id && ' · Saved version ' + (recent.record.revisions.indexOf(lastRevision) + 1)}
        {!lastRevision && ' · Current version'}</p>
    </div>}
    {onResume && <Button variant="outline" disabled={!loaded || disabled} onClick={onResume}>Resume unfinished action</Button>}
    {!loaded ? <p role="status" className="text-sm text-muted-foreground">Loading packages…</p> : !empty && <>
        <label className="flex items-center gap-2 rounded-md border bg-background px-3 text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
          <Search className="size-4 shrink-0" aria-hidden="true" />
          <span className="sr-only">Search packages</span>
          <input ref={searchInput} type="search" placeholder="Search packages" className="min-w-0 flex-1 bg-transparent py-2 text-sm text-foreground outline-none"
            value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <label className="flex w-fit flex-wrap items-center gap-2 text-sm">
          Status
          <select className="rounded-md border bg-background px-2 py-1" value={status}
            onChange={event => setStatus(event.target.value as PackageStatus)}>
            {packageStatuses.map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        <ul className="divide-y" aria-label="Saved packages">
          {filtered.map(({ record, revision, reference, outstanding, nextTask, statuses }) => {
            return <li key={record.id} className="py-3">
              <div className="flex items-center gap-1">
                <button type="button" data-package-id={record.id} disabled={disabled} onClick={() => onOpen(record)}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-2 text-left transition-colors enabled:hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50">
                  <span className="hidden size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground sm:flex"><Folder className="size-4" aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1"><span className="block break-words text-sm font-medium">{record.name}</span>
                    <span className="mt-1 block break-words text-xs text-muted-foreground">{reference && <><span className="sr-only">Case reference </span>{reference} · </>}{revision.members.length} document{revision.members.length === 1 ? '' : 's'}{statuses.length ? ' · ' + statuses.join(' · ') : ''}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{new Date(revision.createdAt).toLocaleDateString()}</span>
                </button>
                <PackageActions record={record} reference={reference} disabled={disabled} onTrash={onTrash} />
              </div>
              {onNextAction && (outstanding || nextTask) && <Button variant="link" size="sm" className="ms-3 h-auto max-w-[calc(100%-0.75rem)] whitespace-normal px-0 text-left sm:ms-15 sm:max-w-[calc(100%-3.75rem)]"
                disabled={disabled} onClick={() => onNextAction(record, outstanding ? outstanding.id : undefined)}>
                <span className="min-w-0 break-words">{outstanding ? 'Review signing handoff' : nextTask && nextTask.title}</span><ArrowRight className="size-3" />
              </Button>}
            </li>;
          })}
        </ul>
        {filtered.length === 0 && <div className="flex flex-wrap items-center gap-2">
          <p role="status" className="text-sm text-muted-foreground">No matching packages.</p>
          <Button size="sm" variant="outline" onClick={() => {
            setQuery('');
            setStatus('All packages');
            searchInput.current?.focus();
          }}>Clear filters</Button>
        </div>}
      </>}
  </section>;
}
