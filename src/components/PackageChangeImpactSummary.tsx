import { useState } from 'react';
import { Button } from './ui/button';
import type { PackageChangeImpact, PackageImpactDestination, PackageImpactItem } from '@/lib/packageChangeImpact';

interface Props {
  impact: PackageChangeImpact;
  disabled?: boolean;
  onNavigate?(destination: PackageImpactDestination): void;
  compact?: boolean;
  savedComparison?: boolean;
  proposed?: boolean;
}
const labels = { added: 'Added', removed: 'Removed', changed: 'Changed', moved: 'Moved', 'metadata-only': 'Context changed', renumbered: 'Renumbered', unchanged: 'Unchanged', unknown: 'Needs inspection', unavailable: 'Unavailable' };
const buttonClass = 'h-auto min-h-9 max-w-full whitespace-normal';
function destinationLabel(value: PackageImpactDestination): string {
  return value.signingId ? 'Inspect signing handoff' : value.bindingId ? 'Inspect linked field' : value.factId ? 'Inspect shared value' : value.requirementId ? 'Inspect requirement'
    : value.citationId ? 'Inspect citation' : value.outputId ? 'Inspect retained PDF' : value.reviewRoundId ? 'Inspect review' : 'Inspect document';
}
function ImpactItem({ item, disabled, proposed, onNavigate }: { item: PackageImpactItem; disabled: boolean; proposed: boolean; onNavigate?: Props['onNavigate'] }) {
  const affected = item.affectedMemberIds?.length ?? 0;
  const moved = item.movedMemberIds?.length ?? 0;
  const counts = [
    (!proposed || affected > 0) && `${affected} affected document input${affected === 1 ? '' : 's'}`,
    (!proposed || moved > 0) && `${moved} moved`,
  ].filter(Boolean).join(' · ');
  return <li className="min-w-0 space-y-1 rounded border p-2 sm:p-3">
    <p className="break-words font-medium">{item.label} · {labels[item.state]}</p>
    <p className="break-words">{item.message}</p>
    {item.beforePosition !== undefined && item.afterPosition !== undefined && item.beforePosition !== item.afterPosition && <p className="text-xs text-muted-foreground">Document {item.beforePosition} → {item.afterPosition}</p>}
    {(affected > 0 || moved > 0) && <p className="text-xs text-muted-foreground">{counts}</p>}
    {item.availability === 'not-checked' && <p className="text-xs text-muted-foreground">File bytes have not been opened by this comparison.</p>}
    {onNavigate && !!item.destinations.length && <div className="flex flex-wrap gap-2 pt-1">
      {item.destinations.slice(0, 5).map((destination, index) => <Button key={index} className={buttonClass} size="sm" variant="outline" disabled={disabled}
        aria-label={`${destinationLabel(destination)} · ${item.label} · location ${index + 1}`} onClick={() => onNavigate(destination)}>{destinationLabel(destination)}</Button>)}
      {item.destinations.length > 5 && <p className="text-xs text-muted-foreground">{item.destinations.length} related locations. Inspect the shared value to find its other field links.</p>}
    </div>}
  </li>;
}

/** Same captured report serves saved-history comparison and privately prepared update previews. */
export function PackageChangeImpactSummary({ impact, disabled = false, onNavigate, compact = false, savedComparison = false, proposed = false }: Props) {
  const scope = `${impact.beforeRevisionId}:${impact.afterRevisionId}`;
  const [showUnchanged, setShowUnchanged] = useState(false), [pagination, setPagination] = useState<{ scope: string; counts: Record<string, number> }>({ scope, counts: {} });
  const counts = pagination.scope === scope ? pagination.counts : {};
  const summary = impact.summary;
  if (compact && !proposed) return <section aria-label="Package impact details" className="space-y-3 text-sm">
    {(!savedComparison || summary.changedMembers > 0 || !summary.movedMembers) &&
      <p className="font-medium">{!savedComparison && 'Updates '}{summary.changedMembers} document{summary.changedMembers === 1 ? '' : 's'}{savedComparison && ' changed'}</p>}
    {savedComparison && summary.movedMembers > 0 && <p className="font-medium">{summary.movedMembers} document{summary.movedMembers === 1 ? '' : 's'} moved</p>}
    <ul className="space-y-1 text-muted-foreground">{impact.sections.filter(section => section.kind === 'member').flatMap(section => section.items.filter(item => item.state !== 'unchanged')).map(item => <li key={item.id}>{item.label} · {labels[item.state]}</li>)}</ul>
    {(summary.affectedOutputs > 0 || summary.affectedReviews > 0) && <p className="text-xs text-muted-foreground">{summary.affectedOutputs} earlier PDF{summary.affectedOutputs === 1 ? '' : 's'} and {summary.affectedReviews} review{summary.affectedReviews === 1 ? '' : 's'} stay tied to their original content.</p>}
    <details><summary className="cursor-pointer text-xs text-muted-foreground">Full change comparison</summary><div className="mt-3"><PackageChangeImpactSummary impact={impact} disabled={disabled} onNavigate={onNavigate} /></div></details>
  </section>;
  const countLine = (items: readonly [count: number, singular: string, plural: string][]) =>
    items.filter(([count]) => !proposed || count > 0).map(([count, singular, plural]) => `${count} ${count === 1 ? singular : plural}`).join(' · ');
  const changes = countLine([
    [summary.changedMembers, 'changed document input', 'changed document inputs'],
    [summary.movedMembers, 'moved', 'moved'],
    [summary.changedFacts, 'changed shared value', 'changed shared values'],
  ]);
  const findings = countLine([
    [summary.affectedOutputs, 'retained PDF needs another check', 'retained PDFs need another check'],
    [summary.affectedReviews, 'recorded review affected', 'recorded reviews affected'],
    [summary.unknownEvidence, 'unavailable or unknown comparison', 'unavailable or unknown comparisons'],
  ]);
  if (proposed && !impact.limited && !changes && !findings && !impact.changed) return null;
  return <section aria-label="Package impact details" className="min-w-0 space-y-3 rounded border p-2 sm:p-3 text-sm">
    <h4 className="font-medium">What this change affects</h4>
    {impact.limited ? <p role="status">Detailed comparison is unavailable.</p> : changes && <p className="break-words">{changes}</p>}
    {findings && <p className="break-words text-xs text-muted-foreground">{findings}</p>}
    {impact.notices.map((notice, index) => <p key={index} className="break-words text-xs text-muted-foreground">{notice}</p>)}
    {!proposed && !impact.limited && !impact.changed && <p>{summary.unknownEvidence ? 'No changes were confirmed; inspect the unavailable or unknown comparison items.' : 'No document or package-context changes were found in this comparison.'}</p>}
    {!proposed && !impact.limited && <Button className={buttonClass} variant="outline" size="sm" disabled={disabled} aria-pressed={showUnchanged} onClick={() => setShowUnchanged(value => !value)}>
      {showUnchanged ? 'Hide unchanged items' : 'Show unchanged items'}
    </Button>}
    {impact.sections.map(section => {
      if (proposed && section.kind === 'member') return null;
      const items = section.items.filter(item => !proposed && showUnchanged || item.state !== 'unchanged');
      if (!items.length) return null;
      const count = counts[section.kind] ?? 25;
      return <details key={section.kind} className="min-w-0 space-y-2 rounded border p-2 sm:p-3" open={section.kind === 'member'}>
        <summary className="cursor-pointer break-words font-medium">{section.label} ({items.length})</summary>
        <ul className="min-w-0 space-y-2 pt-2">{items.slice(0, count).map(item => <ImpactItem key={item.id} item={item} disabled={disabled} proposed={proposed} onNavigate={onNavigate} />)}</ul>
        {items.length > count && <Button className={buttonClass} variant="outline" size="sm" disabled={disabled} onClick={() => setPagination({ scope, counts: { ...counts, [section.kind]: count + 25 } })}>Show more {section.label.toLocaleLowerCase()}</Button>}
      </details>;
    })}
  </section>;
}
