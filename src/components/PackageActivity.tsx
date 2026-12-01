import { useEffect, useState } from 'react';
import type { ActionPackage } from '@/lib/actionPackages';
import { listPackageHandoffs, type PackageHandoff } from '@/lib/packageHandoffHistory';

export function PackageActivity({ record }: { record: ActionPackage }) {
  const [files, setFiles] = useState<PackageHandoff[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    void listPackageHandoffs(record.id).then(value => {
      if (current) setFiles(value);
    }).catch(() => {
      if (current) setFailed(true);
    });
    return () => { current = false; };
  }, [record.id]);

  const items = new Map<string, { date: number; label: string; detail: string }>();
  const versions = new Map(record.revisions.map((revision, index) =>
    [revision.id, record.historyScope === 'selected-revision' ? `Revision ${revision.id.slice(-8)}` : `Version ${index + 1}`]));
  record.revisions.forEach(revision => {
    items.set('revision/' + revision.id, { date: revision.createdAt, label: 'Saved', detail: versions.get(revision.id)! });
    revision.signing?.handoffs.forEach(handoff => {
      items.set('handoff/' + handoff.id, { date: handoff.createdAt, label: 'Signing handoff captured', detail: versions.get(handoff.sourceRevisionId) ?? 'Earlier revision' });
      handoff.returns?.forEach(receipt => items.set('return/' + receipt.id, {
        date: receipt.createdAt, label: 'Return recorded', detail: receipt.returnedAsset.name,
      }));
    });
  });
  for (const round of record.reviewRounds ?? []) {
    items.set('review/' + round.id, { date: round.createdAt, label: 'Review captured', detail: round.label });
  }
  for (const file of files ?? []) {
    const detail = file.output?.name ?? file.label;
    if (file.purpose === 'recipient' || !file.downloadedAt)
      items.set('file/' + file.id, { date: file.createdAt, label: file.purpose === 'recipient' ? 'Prepared' : 'File recorded', detail });
    if (file.downloadedAt) items.set('download/' + file.id, { date: file.downloadedAt, label: 'Download started', detail });
  }
  const recent = [...items].sort(([, a], [, b]) => b.date - a.date).slice(0, 30);
  return <div className="space-y-2">
    <p className="text-xs text-muted-foreground">Latest activity recorded in this browser.</p>
    {failed && <p role="status" className="text-sm text-muted-foreground">File history could not be read.</p>}
    {!files && !failed && <p role="status" className="text-sm text-muted-foreground">Loading file activity…</p>}
    <ol className="divide-y">{recent.map(([id, item]) => <li key={id} className="space-y-1 py-2 text-sm">
      <div className="flex flex-wrap justify-between gap-x-3">
        <span className="font-medium">{item.label}</span>
        <span className="text-xs text-muted-foreground">{new Date(item.date).toLocaleString()}</span>
      </div>
      <p className="break-words text-muted-foreground">{item.detail}</p>
    </li>)}</ol>
  </div>;
}
