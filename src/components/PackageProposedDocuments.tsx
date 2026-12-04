import { useState, type ReactNode } from 'react';
import type { PackageChangeImpact, PackageImpactItem } from '@/lib/packageChangeImpact';
import type { ConditionalPackageChange } from '@/lib/packageConditional';
import type { PackageUpdateChoices, PackageUpdatePreview } from '@/lib/packageUpdates';
import { Button } from './ui/button';

interface Props {
  impact?: PackageChangeImpact;
  operations?: readonly ConditionalPackageChange[];
  fields: readonly PackageUpdatePreview[];
  fieldChoices: PackageUpdateChoices;
  disabled: boolean;
  memberLabels?: ReadonlyMap<string, string>;
  renderOperation?(change: ConditionalPackageChange, index: number): ReactNode;
  renderField(change: PackageUpdatePreview, index: number): ReactNode;
  renderOptions?(fields: readonly PackageUpdatePreview[]): ReactNode;
}
interface DocumentChange {
  label: string;
  operation?: { change: ConditionalPackageChange; index: number };
  impact?: PackageImpactItem;
  fields: { change: PackageUpdatePreview; index: number }[];
}

function fieldNeedsDecision(change: PackageUpdatePreview) {
  return change.state === 'conflict' || change.state === 'unavailable' || change.state === 'signed-original';
}

function proposedPackageFields(fields: readonly PackageUpdatePreview[], choices: PackageUpdateChoices, impact?: PackageChangeImpact) {
  const changedLinks = new Set(impact?.sections.find(section => section.kind === 'binding')?.items
    .filter(item => item.state !== 'unchanged').map(item => item.id));
  return fields.filter(change => !['unchanged', 'override'].includes(change.state) || !!choices[change.bindingId] || changedLinks.has(change.bindingId));
}

/** A member can have a membership change, different fields and a new position in the same proposal. */
export function PackageProposedDocuments({ impact, operations = [], fields, fieldChoices, disabled, memberLabels, renderOperation, renderField, renderOptions }: Props) {
  const [limit, setLimit] = useState(25);
  const memberItems = impact?.sections.find(section => section.kind === 'member')?.items ?? [];
  const visibleFields = proposedPackageFields(fields, fieldChoices, impact);
  const operationId = (change: ConditionalPackageChange) => change.memberId ?? `slot:${change.key}`;
  const labels = new Map(memberItems.map(item => [item.id, item.label]));
  for (const change of visibleFields) {
    if (!labels.has(change.memberId)) labels.set(change.memberId, change.memberLabel ?? 'Document');
  }
  for (const change of operations) labels.set(operationId(change), change.label);
  for (const [id, label] of memberLabels ?? []) labels.set(id, label);
  // Count the full proposal so opening another page can't rename a visible copy.
  const copies = new Map<string, string[]>();
  for (const [id, label] of labels) {
    const ids = copies.get(label) ?? [];
    ids.push(id);
    copies.set(label, ids);
  }
  for (const [label, ids] of copies) {
    if (ids.length > 1) ids.forEach((id, index) => labels.set(id, `${label} · Copy ${index + 1}`));
  }

  const groups = new Map<string, DocumentChange>();
  function getGroup(id: string): DocumentChange {
    const group = groups.get(id) ?? { label: labels.get(id) ?? 'Document', fields: [] };
    groups.set(id, group);
    return group;
  }
  const impacted = memberItems.filter(item => item.state !== 'unchanged');
  const orderedFields = [...visibleFields.filter(fieldNeedsDecision), ...visibleFields.filter(change => !fieldNeedsDecision(change))];
  const coveredOperations = operations.slice(0, limit);
  coveredOperations.forEach((change, index) => {
    getGroup(operationId(change)).operation = { change, index };
  });
  const coveredFields = orderedFields.slice(0, limit);
  coveredFields.forEach((change, index) => {
    getGroup(change.memberId).fields.push({ change, index });
  });
  impacted.forEach(item => {
    const group = groups.get(item.id);
    if (group) group.impact = item;
  });
  const otherImpacts = impacted.filter(item => !groups.has(item.id));
  otherImpacts.slice(0, limit).forEach(item => { getGroup(item.id).impact = item; });
  if (!groups.size) return null;
  const moreFields = orderedFields.length > coveredFields.length;
  return <section aria-label="Document changes" className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h5 className="text-sm font-medium">Document changes</h5>
      {renderOptions?.(visibleFields)}
    </div>
    {Array.from(groups, ([id, group]) => {
      const item = group.impact;
      return <article key={id} className="min-w-0 space-y-2 rounded-md border p-3">
        <h6 className="break-words text-sm font-medium">{group.label}</h6>
        {group.operation && renderOperation?.(group.operation.change, group.operation.index)}
        {item && !group.operation && item.state !== 'moved' && (item.state !== 'changed' || !group.fields.length) &&
          <p className="break-words text-sm">{item.message}</p>}
        {item?.beforePosition !== undefined && item.afterPosition !== undefined && item.beforePosition !== item.afterPosition &&
          <p className="text-sm">Moved from position {item.beforePosition} to {item.afterPosition}</p>}
        {group.fields.map(({ change, index }) => renderField(change, index))}
      </article>;
    })}
    {(moreFields || operations.length > limit || otherImpacts.length > limit) && <Button variant="outline" size="sm" disabled={disabled} onClick={() => setLimit(value => value + 25)}>
      {moreFields ? 'Show more linked fields' : 'Show more document changes'}
    </Button>}
  </section>;
}
