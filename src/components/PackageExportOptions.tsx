import type { usePackageChecks } from '@/components/usePackageChecks';
import { DocumentPdfChecks } from './PackageNextActions';
import { packageDocumentName } from '@/lib/actionPackages';
import { useEffect, useMemo, useState } from 'react';
import type { PackageDestination } from '@/lib/packageDestinations';
import type { PackageRequirementFinding } from '@/lib/packageRequirements';
import { indexDeliveryDocuments } from '@/lib/packageDeliveryDocuments';
import { packageFormSigningAction } from '@/lib/packageOfficialForms';
import { packageSignatureFieldLabel } from '@/lib/packageSignatureFieldLabel';
import { PackageDeliveryFindings } from './PackageDeliveryFindings';
import type { PackageRevision } from '@/lib/actionPackages';
import { Button } from './ui/button';

export type PackageExportFormat = 'pdf' | 'draft' | 'editable' | 'recipient';

export function PackageExportOptions({ revision, checks, format, disabled, pdfDisabled, active, canSign, onNavigate, onFormat, onPrepare, onOpenDocument, onReviewCopy }: {
  revision: PackageRevision;
  checks?: ReturnType<typeof usePackageChecks>;
  active: boolean;
  canSign: boolean;
  onNavigate(target: PackageDestination): void;
  format: PackageExportFormat;
  disabled: boolean;
  pdfDisabled: boolean;
  onFormat(format: PackageExportFormat): void;
  onPrepare(): void;
  onOpenDocument(id: string): void;
  onReviewCopy?(): void;
}) {
  const signed = revision.members.some(member => member.kind === 'original' && member.signedOriginal);
  const inspect = active && format === 'pdf';
  const [inspection, setInspection] = useState<{ revision: PackageRevision; findings: PackageRequirementFinding[]; error?: string }>();
  useEffect(() => {
    if (!inspect) return;
    const controller = new AbortController();
    void (async () => {
      const { assertDeliveryRequirements, PackageDeliveryBlocked } = await import('@/lib/packageRequirements');
      controller.signal.throwIfAborted();
      try {
        await assertDeliveryRequirements(revision, undefined, controller.signal);
        if (!controller.signal.aborted) setInspection({ revision, findings: [] });
      } catch (error) {
        if (error instanceof PackageDeliveryBlocked && !controller.signal.aborted) {
          setInspection({ revision, findings: error.findings });
        } else throw error;
      }
    })().catch(() => {
      if (!controller.signal.aborted) setInspection({ revision, findings: [], error: 'Delivery checks could not be loaded. Prepare PDF to run the checks again.' });
    });
    return () => controller.abort();
  }, [inspect, revision]);
  const checked = inspect && inspection?.revision === revision ? inspection : undefined;
  const checking = inspect && (!checked || !!checks && !checks.result && !checks.error);
  const additional = inspect ? checks?.result?.actions.filter(action => action.blocking
    && !(checked?.findings.some(finding => (finding.question && finding.question.key === action.destination?.intakeQuestion)
      || finding.memberId === action.destination?.memberId && (action.id === 'requirement-' + finding.id || action.message === finding.message || finding.documentIssues?.includes(action.message))))) ?? [] : [];
  const firstAction = (inspect ? checks?.result : undefined)?.actions.find(action => action.blocking && action.destination
    && (action.destination.panel || action.destination.memberId || action.destination.section !== 'delivery'));
  const documents = useMemo(() => indexDeliveryDocuments(revision), [revision]);
  const firstMemberId = firstAction?.destination?.memberId;
  const firstMember = firstMemberId ? documents.members.get(firstMemberId) : undefined;
  const firstSlot = firstMemberId ? documents.slots.get(firstMemberId) : undefined;
  const firstFinding = checked?.findings.find(finding => firstAction?.id === 'requirement-' + finding.id);
  const signature = canSign && firstMember && packageFormSigningAction(firstMember) && !firstAction?.destination?.correction
    ? firstFinding?.signatureFields?.[0] : undefined;
  let firstDestination: PackageDestination | undefined = firstAction?.destination;
  let actionLabel = firstDestination?.correction?.label ?? (firstAction?.label === 'Resolve saved intake' ? 'Complete package details' : firstAction?.label);
  if (firstSlot && (firstAction?.kind === 'intake' || !firstMember)) {
    firstDestination = { panel: 'intake', intakeSlot: firstSlot.key };
    actionLabel = 'Review intake';
  } else if (signature && firstMember) {
    firstDestination = { memberId: firstMember.id, signatureField: signature };
    actionLabel = 'Review ' + (firstFinding?.signatureLabels?.[signature] || packageSignatureFieldLabel(firstMember, signature));
  } else if (!canSign && firstMember && firstDestination?.correction) {
    firstDestination = { memberId: firstMember.id, section: 'documents' };
    actionLabel = 'Open document';
  }
  const byDocument = new Map<string, PackageRequirementFinding[]>();
  const remaining: PackageRequirementFinding[] = [];
  for (const item of checked?.findings ?? []) {
    // The primary intake button already presents this package-wide instruction.
    if (!pdfDisabled && firstDestination?.panel === 'intake' && item.fromIntake && !item.memberId && !item.question
      && item.message === firstAction?.message) continue;
    if (item.question || !item.memberId || !documents.members.has(item.memberId)) { remaining.push(item); continue; }
    const group = byDocument.get(item.memberId);
    if (group) group.push(item);
    else byDocument.set(item.memberId, [item]);
  }
  const reviewItems = (items: PackageRequirementFinding[]) => <PackageDeliveryFindings documents={documents} revision={revision} findings={items} onNavigate={onNavigate} disabled={disabled} canSign={canSign} />;
  return <div className="max-w-4xl space-y-5">
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">What are you preparing?</legend>
      <div className="flex flex-wrap gap-2">
        {([
          ['pdf', 'Make a reading copy', 'Combined PDF'],
          ['recipient', 'Deliver originals', 'Original files (.zip)'],
          ['editable', 'Continue editing elsewhere', 'Editable package'],
        ] as const).map(([value, purpose, label]) => {
          const selected = format === value || value === 'pdf' && format === 'draft';
          return <Button key={value} variant={selected ? 'secondary' : 'outline'} aria-pressed={selected}
            className="h-auto flex-col items-start gap-0.5 whitespace-normal text-left" disabled={disabled} onClick={() => onFormat(value)}>
            {purpose}<span className="text-xs font-normal text-muted-foreground">{label}</span>
          </Button>;
        })}
        {onReviewCopy && <Button variant="outline" className="h-auto flex-col items-start gap-0.5 whitespace-normal text-left"
          disabled={disabled} onClick={onReviewCopy}>Send for review<span className="text-xs font-normal text-muted-foreground">Review copy</span></Button>}
      </div>
    </fieldset>
    <p className="text-xs text-muted-foreground">Saved revision {revision.id.slice(-8)} · {revision.members.length} {revision.members.length === 1 ? 'document' : 'documents'}</p>
    {format !== 'recipient' && <>
    <div className="flex flex-wrap items-center gap-4">
      {firstAction?.terminal ? <p role="status" className="text-sm">{firstAction.message} Use Editable package to keep a portable copy.</p> : firstDestination && firstAction && !pdfDisabled ? <div role="group" aria-label="Next delivery action" className="flex flex-wrap items-center gap-3">
        <Button disabled={disabled} onClick={() => onNavigate({ revisionId: revision.id, ...firstDestination })}>{actionLabel}</Button>
        <span className="text-sm text-muted-foreground">{firstAction.message}</span>
      </div> : <Button disabled={disabled || checking || format !== 'editable' && (pdfDisabled || !revision.members.length)} onClick={onPrepare}>{format === 'draft' ? 'Prepare draft PDF' : format === 'pdf' ? 'Prepare PDF' : 'Prepare editable package'}</Button>}
      {format !== 'editable' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={format === 'draft'}
        disabled={disabled} onChange={e => onFormat(e.target.checked ? 'draft' : 'pdf')} />Draft PDF</label>}
    </div>
    <section aria-label="Included documents"><div className="mb-3">
      <h3 className="text-sm font-medium">Included documents</h3><p className="text-xs text-muted-foreground">{format === 'draft' ? 'Draft marked on every page' : format === 'pdf' ? 'Combined PDF · Unsigned' : 'Working documents and original files'}</p>
      {signed && (format === 'pdf' || format === 'draft') && <p className="mt-1 text-sm">Choose
        {' '}<Button size="sm" variant="link" className="h-auto p-0" disabled={disabled} onClick={() => onFormat('recipient')}>selected files (.zip)</Button>
        {' '}to send the original signed PDFs.</p>}
    </div>
      {checking && <p role="status" className="text-xs text-muted-foreground">Checking delivery requirements…</p>}
      {inspect && checks?.error && <p role="alert" className="text-sm">{checks.error}</p>}
      {checked?.error && <p role="alert" className="text-sm">{checked.error}</p>}
      <ol className="divide-y">{revision.members.map((member, index) => {
        const items = byDocument.get(member.id) ?? [];
        const actions = additional.filter(action => action.destination?.memberId === member.id);
        const signatures = new Set(items.flatMap(item => item.signatureFields ?? [])).size;
        const otherIssues = actions.length + new Set(items.flatMap(item => (item.documentIssues ?? (item.signatureFields?.length ? [] : [item.message]))
          .map(message => JSON.stringify([item.label, message])))).size;
        const summary = [signatures && `${signatures} signature${signatures === 1 ? '' : 's'} needed`,
          otherIssues && `${otherIssues} item${otherIssues === 1 ? '' : 's'} to resolve`].filter(Boolean).join(' · ');
        return <li key={member.id} className="py-3">
          <div className="flex items-center gap-4"><span className="text-xs text-muted-foreground">{index + 1}</span><span className="min-w-0 flex-1 break-words text-sm">{packageDocumentName(revision, member)}</span><Button variant="link" size="sm" disabled={disabled} onClick={() => onOpenDocument(member.id)}>Open</Button></div>
          {(items.length > 0 || actions.length > 0) && <details className="ml-5 text-sm"><summary className="cursor-pointer">{summary}</summary>
            {items.length > 0 && reviewItems(items)}
            <DocumentPdfChecks inline editable={canSign} actions={actions} disabled={disabled} onNavigate={onNavigate} />
          </details>}
        </li>;
      })}</ol>
      <DocumentPdfChecks editable={canSign} actions={additional.filter(action => !action.destination?.memberId || !documents.members.has(action.destination.memberId))} disabled={disabled} onNavigate={onNavigate} />
      {!!remaining.length && <section className="mt-3 border-t pt-3" aria-label="Package requirements"><h4 className="text-sm font-medium">Package requirements</h4>{reviewItems(remaining)}</section>}
      {!revision.members.length && format === 'editable' && <p className="text-sm text-muted-foreground">No documents have been generated yet. The editable package preserves this saved draft.</p>}
      {format === 'editable' && <>
        {revision.outputs.map(output => <p key={output.id} className="border-t py-3 text-sm">{output.asset.name}<span className="ml-3 text-xs text-muted-foreground">Retained PDF</span></p>)}
        <p className="mt-3 text-xs text-muted-foreground">Includes full saved editable data, including inactive answers and embedded files. Earlier package versions are excluded.</p>
      </>}
    </section>
    </>}
  </div>;
}
