import { useEffect, useState } from 'react';
import { listActionPackages, permanentlyDeletePackage, setPackageTrashed, type ActionPackage } from '@/lib/actionPackages';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function TrashedPackages({ query }: { query: string }) {
  const [records, setRecords] = useState<ActionPackage[]>([]);
  const [error, setError] = useState('');
  const [target, setTarget] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void listActionPackages(undefined, 'trash').then(values => {
      if (live) setRecords(values.sort((a, b) => b.deletedAt! - a.deletedAt!));
    }).catch(() => { if (live) setError('Could not read deleted packages. Reopen Trash to retry.'); });
    return () => { live = false; };
  }, []);
  async function apply(record: ActionPackage, purge: boolean) {
    setBusy(true);
    setError('');
    try {
      if (purge) await permanentlyDeletePackage(record, confirmation);
      else await setPackageTrashed(record, false);
      setRecords(previous => previous.filter(item => item.id !== record.id));
      setTarget('');
      setConfirmation('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The package could not be updated.');
    } finally { setBusy(false); }
  }
  const visible = records.filter(row => row.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    {error && <li role="alert" className="text-sm text-destructive">{error}</li>}
    {visible.map(record => <li key={record.id} className="space-y-2 rounded-md border p-3">
      <p className="break-words font-medium">{record.name}</p>
      <p className="text-xs text-muted-foreground">Package · {record.revisions.length} saved versions · Deleted {new Date(record.deletedAt!).toLocaleDateString()}</p>
      {target === record.id ? <form className="space-y-2" onSubmit={event => { event.preventDefault(); void apply(record, true); }}>
        <label className="block text-sm">Type the package name to permanently delete its local copy and revision history.
          <Input value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" />
        </label>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setTarget('')}>Cancel</Button>
        <Button type="submit" variant="destructive" size="sm" disabled={busy || confirmation !== record.name}>Delete permanently</Button>
      </form> : <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void apply(record, false)}>Restore package</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setTarget(record.id); setConfirmation(''); }}>Delete package permanently…</Button>
      </div>}
    </li>)}
  </>;
}
