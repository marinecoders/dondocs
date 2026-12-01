import 'fake-indexeddb/auto';
import { PDFDocument } from 'pdf-lib';
import { expect, it, vi } from 'vitest';
import { captureOriginalPackageMember, readPackageAsset } from '@/lib/actionPackageAssets';
import { createActionPackage, getPackageRevision, listActionPackages, retainPackageConfirmations, reviseActionPackage } from '@/lib/actionPackages';
import { packageMemberHistory, replacePackagePdf } from '@/lib/packageMemberHistory';

vi.mock('@/stores/backupStore', () => ({ scheduleBackup: vi.fn() }));

it('replaces one original in place, preserving both copies and rejecting stale and identical replacements', async () => {
  async function pdf(text: string) {
    const document = await PDFDocument.create();
    document.addPage().drawText(text);
    return new Uint8Array(await document.save()).buffer;
  }
  const blank = await pdf('Blank');
  const filled = await pdf('Filled');
  const first = await captureOriginalPackageMember({ name: 'same.pdf', data: blank }, 'basic-letter', false);
  const second = await captureOriginalPackageMember({ name: 'same.pdf', data: blank }, 'enclosure', false);
  for (const member of [first, second]) {
    if (member.kind !== 'original') throw new Error('Expected original PDF');
    member.signatureReviewSha256 = member.original.sha256;
    member.signatureReviewStatements = ['I verified both signatures.'];
  }
  const record = await reviseActionPackage(await createActionPackage('Replacement'), [first, second]);
  await expect(replacePackagePdf(record, first, new File([blank], 'copy.pdf'), false)).rejects.toThrow('already saved');
  await replacePackagePdf(record, first, new File([filled], 'filled.pdf'), false);
  const [saved] = await listActionPackages(record.id);
  const members = getPackageRevision(saved).members;
  expect(members[0]).toMatchObject({ id: first.id, role: first.role, label: first.label });
  expect(members[0]).not.toHaveProperty('signatureReviewSha256');
  expect(members[0]).not.toHaveProperty('signatureReviewStatements');
  expect(members[1]).toEqual(second);
  const history = packageMemberHistory(saved, first.id, saved.currentRevisionId);
  expect(history).toHaveLength(2);
  for (const [index, entry] of history.entries()) {
    if (entry.member.kind !== 'original') throw new Error('Expected a PDF');
    expect(await readPackageAsset(entry.member.original)).toEqual([blank, filled][index]);
  }
  await expect(replacePackagePdf(saved, first, new File([filled], 'stale.pdf'), false)).rejects.toThrow('current PDF');
});

it('prepares multiple custom originals in order without assigning two main documents', async () => {
  const { preparePackageUploads } = await import('@/lib/packageSlotFiles');
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = Uint8Array.from(await pdf.save());
  const files = ['first.pdf', 'second.pdf'].map(name => new File([bytes], name));
  const { members, attachments } = await preparePackageUploads(files, 'basic-letter', false);
  expect(members.map(member => [member.label, member.role])).toEqual([['first.pdf', 'basic-letter'], ['second.pdf', 'supporting-document']]);
  expect(attachments.map(asset => asset.data.byteLength)).toEqual([bytes.length, bytes.length]);
  await expect(preparePackageUploads([...files, new File(['invalid'], 'third.pdf')], 'enclosure', false)).rejects.toThrow();
});

it('clears saved decisions when the official evidence bytes change', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText('Decision fixture');
  const member = await captureOriginalPackageMember({ name: 'decision.pdf', data: new Uint8Array(await pdf.save()).buffer }, 'supporting-document', false);
  if (member.kind !== 'original') throw new Error('Expected a PDF original.');
  const revision = {
    ...getPackageRevision(await createActionPackage('Evidence confirmation')),
    members: [member],
    requirements: { version: 1, items: [
      { kind: 'document', id: 'decision', memberId: member.id, label: 'Signed decision',
        condition: 'active', operations: ['pdf'], completion: { expectedForm: { id: 'dd_368', edition: 'fixture' } } },
      { kind: 'confirmation', id: 'confirmed', label: 'Confirm decision',
        condition: 'active', operations: ['pdf'], confirmed: true },
    ] },
  } satisfies import('@/lib/actionPackages').PackageRevision;
  const identical = { ...member, revisionId: 'member-revision-recaptured' };
  expect(retainPackageConfirmations(revision, [identical])).toBe(revision.requirements);
  const replacement = { ...member, original: { ...member.original, sha256: 'f'.repeat(64) } };
  expect(retainPackageConfirmations(revision, [replacement])?.items[1]).toMatchObject({ confirmed: false });
  expect(retainPackageConfirmations(revision, [])?.items[1]).toMatchObject({ confirmed: false });
});
