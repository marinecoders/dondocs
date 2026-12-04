import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PDFDocument } from 'pdf-lib';
import { PackageDeliveryFindings } from '@/components/PackageDeliveryFindings';
import { PackageDeliveryPanel } from '@/components/PackageDeliveryPanel';
import { createActionPackage, getPackageRevision, reviseActionPackage } from '@/lib/actionPackages';
import { captureOriginalPackageMember, capturePackageMember } from '@/lib/actionPackageAssets';
import { captureDocumentRevision } from '@/lib/capturedDocument';
import { resolveExportDeploymentPolicy } from '@/lib/exportDeploymentPolicy';
import { parsePackageDeliveryBundle } from '@/lib/packageDeliveryBundle';
import { createBlankSession } from '@/stores/documentStore';
import * as deliveryBundle from '@/lib/packageDeliveryBundle';
import * as encoding from '@/lib/encoding';
import * as handoffHistory from '@/lib/packageHandoffHistory';
import * as delivery from '@/lib/packageDelivery';
import * as classification from '@/config/classification';

vi.mock('@/stores/backupStore', () => ({ scheduleBackup: vi.fn() }));
vi.mock('@/lib/pdfText', () => ({ extractPdfText: vi.fn(async () => '') }));
const policy = resolveExportDeploymentPolicy({ hostname: 'localhost', environment: null, runtime: { status: 'absent' } });
vi.mock('@/config/classification', async original => ({ ...await original<typeof import('@/config/classification')>(), getExportDeploymentPolicy: async () => policy, getExportDeploymentPolicySync: () => policy }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function waitForDeliveryIdle() {
  const panel = screen.getByRole('region', { name: 'Recipient delivery' });
  await waitFor(() => expect(panel).toHaveAttribute('aria-busy', 'false'));
}

async function fixture() {
  const pdf = await PDFDocument.create(); pdf.addPage(); const data = new Uint8Array(await pdf.save()).buffer;
  const first = await captureOriginalPackageMember({ name: 'First selected.pdf', data }, 'basic-letter', false);
  const second = await captureOriginalPackageMember({ name: 'Second excluded.pdf', data }, 'enclosure', false);
  return reviseActionPackage(await createActionPackage(`Delivery UI ${crypto.randomUUID()}`), [first, second]);
}
it('prepares exact scope, requires review, downloads captured bytes and clears its search scope when selection changes', async () => {
  const record = await fixture(), user = userEvent.setup(), onPreparedChange = vi.fn(), download = vi.spyOn(encoding, 'triggerDownload').mockImplementation(() => {});
  let releaseHistoryWrite!: () => void;
  const historyWrite = new Promise<void>(resolve => { releaseHistoryWrite = resolve; });
  const rememberHandoff = handoffHistory.rememberPackageHandoff;
  vi.spyOn(handoffHistory, 'rememberPackageHandoff').mockImplementationOnce(async handoff => {
    await historyWrite;
    return rememberHandoff(handoff);
  });
  render(<PackageDeliveryPanel record={record} revision={getPackageRevision(record)} disabled={false} busy={false} run={async action => action()} signal={() => undefined} isCurrent={() => true} onPreparedChange={onPreparedChange} />);
  expect(screen.getByLabelText('Delivery name')).toHaveValue('Complete package');
  await user.click(screen.getByLabelText('Include Second excluded.pdf'));
  const deliveryName = screen.getByLabelText('Delivery name');
  expect(deliveryName).toHaveValue('Selected files');
  await user.clear(deliveryName);
  await user.type(deliveryName, 'My delivery');
  await user.selectOptions(screen.getByLabelText('Delivery scope'), 'complete');
  await user.click(screen.getByLabelText('Include Second excluded.pdf'));
  expect(deliveryName).toHaveValue('My delivery');
  await user.click(screen.getByRole('button', { name: 'Prepare selected delivery' }));
  const contents = await screen.findByRole('region', { name: 'Captured delivery contents' });
  expect(contents).toHaveTextContent('1 included document · 1 excluded');
  const approval = screen.getByRole('checkbox', { name: /^I reviewed every included document/ });
  const downloadPackage = screen.getByRole('button', { name: 'Download reviewed delivery package' });
  expect(approval).toBeDisabled();
  expect(downloadPackage).toBeDisabled();
  releaseHistoryWrite();
  await waitForDeliveryIdle();
  expect(approval).toBeEnabled();
  expect(downloadPackage).toBeDisabled();
  await user.click(approval);
  expect(downloadPackage).toBeEnabled();
  await user.click(downloadPackage);
  await waitForDeliveryIdle();
  expect(download).toHaveBeenCalledTimes(1);
  const payload = JSON.parse(new TextDecoder().decode(download.mock.calls[0][0] as Uint8Array));
  expect(payload.package.revisions[0].members).toHaveLength(1); expect(JSON.stringify(payload.package)).not.toContain('Second excluded.pdf');
  await user.click(screen.getByRole('button', { name: 'Download reviewed delivery bundle' }));
  await waitForDeliveryIdle();
  expect(download).toHaveBeenCalledTimes(2);
  const bundle = await parsePackageDeliveryBundle(download.mock.calls[1][0] as Uint8Array);
  expect(bundle.manifest.members).toHaveLength(1);
  expect(bundle.manifest.name).toBe('My delivery');
  expect(onPreparedChange.mock.calls.some(([value]) => value?.members.length === 1)).toBe(true);
  await user.type(screen.getByLabelText('Delivery name'), ' revised');
  expect(screen.queryByRole('region', { name: 'Captured delivery contents' })).toBeNull(); expect(onPreparedChange).toHaveBeenLastCalledWith(null);
});

it('holds direct recipient downloads for the captured letter’s envelope mailing review', async () => {
  const session = createBlankSession();
  Object.assign(session.formData, {
    windowEnvelope: 'standard', to: 'TRAINING OFFICE\nQUANTICO VA 22134', subject: 'WINDOW DELIVERY',
    date: '23 Nov 26', unitLine1: 'TRAINING COMMAND', fontFamily: 'times', fontSize: '12pt', via: '',
  });
  const member = await capturePackageMember(captureDocumentRevision({ documentId: 'window-letter', epoch: 0, editSequence: 0, capturedAt: 0 },
    { ...session, endItems: [], publicationTables: {} }), 'Window letter', 'basic-letter');
  const record = await reviseActionPackage(await createActionPackage(`Window delivery ${crypto.randomUUID()}`), [member]);
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = await pdf.save();
  const ports = { compile: vi.fn(async () => bytes), convertDocx: vi.fn(), waitForReady: async () => true };
  const user = userEvent.setup(), onPreparedChange = vi.fn(), download = vi.spyOn(encoding, 'triggerDownload').mockImplementation(() => {});
  render(<PackageDeliveryPanel record={record} revision={getPackageRevision(record)} disabled={false} busy={false} run={async action => action()} signal={() => undefined} isCurrent={() => true} directDownload ports={ports} onPreparedChange={onPreparedChange} />);
  await user.click(screen.getByRole('button', { name: 'Prepare selected delivery' }));
  const contents = await screen.findByRole('region', { name: 'Captured delivery contents' });
  await waitForDeliveryIdle();
  expect(contents).toHaveTextContent(/Print at actual size and check that the complete address stays visible when folded and shifted/);
  expect(contents).toHaveTextContent(/⅛ inch clearance/);
  const prepared = onPreparedChange.mock.lastCall?.[0];
  expect(prepared.sourceRevisionId).toBe(record.currentRevisionId);
  expect(prepared.reviews).toContainEqual(expect.objectContaining({ member: 'Window letter', review: expect.objectContaining({ layoutReview: true }) }));
  expect(ports.compile).toHaveBeenCalledTimes(1);
  const packageButton = screen.getByRole('button', { name: 'Download reviewed delivery package' });
  const bundleButton = screen.getByRole('button', { name: 'Download reviewed delivery bundle' });
  expect(packageButton).toBeDisabled();
  expect(bundleButton).toBeDisabled();
  await expect(delivery.buildPackageDeliveryFile(prepared, policy, false)).rejects.toThrow(/Review every/);

  await user.click(screen.getByRole('checkbox', { name: /^I reviewed the layout notices/ }));
  await user.click(packageButton);
  await waitForDeliveryIdle();
  expect(download).toHaveBeenCalledTimes(1);
  const payload = JSON.parse(new TextDecoder().decode(download.mock.calls[0][0] as Uint8Array));
  expect(payload.package.revisions[0].members).toEqual([expect.objectContaining({ label: 'Window letter', kind: 'original' })]);
  expect(JSON.stringify(payload.package)).not.toContain(record.id);
  await user.click(bundleButton);
  await waitForDeliveryIdle();
  expect(download).toHaveBeenCalledTimes(2);
  const bundle = await parsePackageDeliveryBundle(download.mock.calls[1][0] as Uint8Array);
  expect(bundle.manifest.members).toHaveLength(1);

  await user.type(screen.getByLabelText('Delivery name'), ' edited');
  await user.click(screen.getByRole('button', { name: 'Prepare selected delivery' }));
  await screen.findByRole('region', { name: 'Captured delivery contents' });
  await waitForDeliveryIdle();
  expect(screen.getByRole('checkbox', { name: /^I reviewed the layout notices/ })).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Download reviewed delivery bundle' })).toBeDisabled();
});
it('reports parent operation rejection without trapping the controls and invalidates old scope on package switch', async () => {
  const record = await fixture(), user = userEvent.setup(), onPreparedChange = vi.fn();
  const props = { record, revision: getPackageRevision(record), disabled: false, busy: false, signal: () => undefined, isCurrent: () => true, onPreparedChange };
  const view = render(<PackageDeliveryPanel {...props} run={async () => { throw new Error('Parent unavailable'); }} />);
  await user.click(screen.getByRole('button', { name: 'Prepare selected delivery' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Parent unavailable'); expect(screen.getByRole('button', { name: 'Prepare selected delivery' })).toBeEnabled();
  const other = await fixture(); view.rerender(<PackageDeliveryPanel {...props} record={other} revision={getPackageRevision(other)} run={async action => action()} />);
  expect(screen.queryByRole('alert')).toBeNull(); expect(onPreparedChange).toHaveBeenLastCalledWith(null);
});

for (const format of ['package', 'bundle'] as const) it(`rechecks policy synchronously after ${format} generation and before starting the browser download`, async () => {
  const record = await fixture(), user = userEvent.setup(), download = vi.spyOn(encoding, 'triggerDownload').mockImplementation(() => {});
  render(<PackageDeliveryPanel record={record} revision={getPackageRevision(record)} disabled={false} busy={false} run={async action => action()} signal={() => undefined} isCurrent={() => true} />);
  await user.click(screen.getByRole('button', { name: 'Prepare selected delivery' }));
  await screen.findByRole('region', { name: 'Captured delivery contents' });
  await waitForDeliveryIdle();
  await user.click(screen.getByRole('checkbox', { name: /^I reviewed every included document/ }));
  if (format === 'package') {
    const build = delivery.buildPackageDeliveryFile;
    vi.spyOn(delivery, 'buildPackageDeliveryFile').mockImplementationOnce(async (...args) => {
      const json = await build(...args);
      vi.spyOn(classification, 'getExportDeploymentPolicySync').mockReturnValue({ status: 'error', message: 'Policy unavailable after generation' });
      return json;
    });
  } else {
    const build = deliveryBundle.buildPackageDeliveryBundle;
    vi.spyOn(deliveryBundle, 'buildPackageDeliveryBundle').mockImplementationOnce(async (...args) => {
      const bundle = await build(...args);
      vi.spyOn(classification, 'getExportDeploymentPolicySync').mockReturnValue({ status: 'error', message: 'Policy unavailable after generation' });
      return bundle;
    });
  }
  await user.click(screen.getByRole('button', { name: `Download reviewed delivery ${format}` }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Policy unavailable after generation');
  expect(download).not.toHaveBeenCalled();
  expect(screen.queryByRole('region', { name: 'Captured delivery contents' })).toBeNull();
});

it('does not download an already generated delivery after the parent disables the selection', async () => {
  const record = await fixture(), user = userEvent.setup(), download = vi.spyOn(encoding, 'triggerDownload').mockImplementation(() => {}), onPreparedChange = vi.fn();
  const props = { record, revision: getPackageRevision(record), disabled: false, busy: false, run: async (action: () => Promise<void>) => action(), signal: () => undefined, isCurrent: () => true, onPreparedChange };
  const view = render(<PackageDeliveryPanel {...props} />);
  await user.click(screen.getByRole('button', { name: 'Prepare selected delivery' }));
  await screen.findByRole('region', { name: 'Captured delivery contents' });
  await waitForDeliveryIdle();
  await user.click(screen.getByRole('checkbox', { name: /^I reviewed every included document/ }));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), build = delivery.buildPackageDeliveryFile;
  vi.spyOn(delivery, 'buildPackageDeliveryFile').mockImplementationOnce(async (...args) => { const json = await build(...args); await gate; return json; });
  await user.click(screen.getByRole('button', { name: 'Download reviewed delivery package' }));
  view.rerender(<PackageDeliveryPanel {...props} disabled />); release();
  await waitFor(() => expect(screen.getByRole('region', { name: 'Recipient delivery' })).toHaveAttribute('aria-busy', 'false'));
  expect(download).not.toHaveBeenCalled(); expect(onPreparedChange).toHaveBeenLastCalledWith(null);
});

it('opens intake for an unresolved condition even when its document already exists', async () => {
  const revision = getPackageRevision(await fixture());
  const member = revision.members[0], navigate = vi.fn();
  render(<PackageDeliveryFindings revision={revision} onNavigate={navigate} disabled={false} findings={[{
    id: 'intake:1', kind: 'document', state: 'missing', label: member.label,
    memberId: member.id, fromIntake: true, message: 'Resolve the intake questions.',
  }]} />);
  await userEvent.click(screen.getByRole('button', { name: 'Review intake' }));
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ revisionId: revision.id, panel: 'intake' }));
});

it('groups issues on the same document and opens each exact signature field once', async () => {
  const revision = getPackageRevision(await fixture()), member = revision.members[0], navigate = vi.fn();
  if (member.kind !== 'original') throw new Error('Expected an original PDF');
  const signed = { ...revision, members: [{ ...member, signedOriginal: true, officialFormId: 'navmc_118_11' }] };
  const signature = 'page[0].SignatureField1[0]';
  const common = { kind: 'document', state: 'missing', memberId: member.id, signatureFields: [signature], signatureLabels: { [signature]: 'Certifying official' }, message: 'Internal summary', label: member.label } as const;
  const view = render(<PackageDeliveryFindings revision={signed} onNavigate={navigate} disabled={false} findings={[
    { ...common, id: 'first', signatureFields: [signature], documentIssues: ['Complete the date.'] },
    { ...common, id: 'second', signatureFields: [signature], documentIssues: [] },
  ]} />);
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByText('Complete the date.')).toBeVisible();
  expect(screen.queryByText('Internal summary')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Review Certifying official' }));
  expect(navigate).toHaveBeenCalledWith({ revisionId: revision.id, memberId: member.id, signatureField: signature });
  view.rerender(<PackageDeliveryFindings revision={signed} canSign={false} onNavigate={navigate} disabled={false}
    findings={[{ ...common, id: 'first', signatureFields: [signature], documentIssues: [] }]} />);
  expect(screen.queryByRole('button', { name: 'Review Certifying official' })).toBeNull();
  expect(screen.getByText('Outstanding signatures: Certifying official.')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Open document' }));
  expect(navigate).toHaveBeenLastCalledWith({ revisionId: revision.id, memberId: member.id });
});

it('offers one intake action per missing slot and preserves the individual findings', async () => {
  const revision = getPackageRevision(await fixture());
  const slot = { key: 'missing-slot', memberId: 'unfilled', memberKey: 'training', label: 'Training attachment', required: true, condition: 'unknown' } as const;
  const common = { kind: 'document', state: 'unknown', memberId: slot.memberId, fromIntake: true } as const;
  const navigate = vi.fn();
  render(<PackageDeliveryFindings revision={revision} documents={{ members: new Map(), slots: new Map([[slot.memberId, slot]]) }}
    onNavigate={navigate} disabled={false} findings={[
      { ...common, id: 'rule', label: 'Training attachment', message: 'Choose the stage.' },
      { ...common, id: 'membership', label: 'Evidence requirement', message: 'Confirm applicability.' },
    ]} />);
  expect(screen.getByText('Choose the stage.')).toBeVisible();
  expect(screen.getByText(/Evidence requirement.*Confirm applicability/)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Open intake slot' }));
  expect(navigate).toHaveBeenCalledWith({ revisionId: revision.id, panel: 'intake', intakeSlot: slot.key });
});
