import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { getExportDeploymentPolicy } from '@/config/classification';
import { maintainedPackageAction } from '@/lib/maintainedPackageActions';
import { listConditionalPackageInstances } from '@/lib/packageConditional';
import { compileFormDefinition, validateAnswers } from '@/services/forms/model';
import { fillNativeAcroForm } from '@/services/forms/fillNativeAcroForm';
import { renderForm } from '@/services/forms/render';

vi.mock('react-pdf', async () => ({ pdfjs: await import('pdfjs-dist/legacy/build/pdf.mjs') }));
vi.mock('@/components/pdf/pdfConfig', async () => {
  const { GlobalWorkerOptions } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  GlobalWorkerOptions.workerSrc = resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs');
  return { HARDENED_PDF_OPTIONS: { isEvalSupported: false } };
});
afterEach(() => vi.unstubAllGlobals());
const directory = 'public/templates/dd/0368/2024-11-26';

async function fetchPublicFile(url: string) {
  const path = decodeURIComponent(new URL(url, 'https://test.invalid').pathname);
  if (path === '/classification.config.json') return Response.json(null);
  return new Response(new Uint8Array(await readFile('public' + path)));
}

it('fills the official two-page PDF and reopens the same named answers and four signature boxes', async () => {
  const original = await readFile(directory + '/original.pdf');
  const definition = compileFormDefinition(JSON.parse(await readFile(directory + '/form.json', 'utf8')));
  const answers = { member_name: 'RIVERA, EXAMPLE', member_street: '123 Training Lane', approved: true,
    valid_until: '270301', remarks: 'Training only' };
  expect(validateAnswers(definition, { ...answers, disapproved: true }, {})).toContainEqual(
    expect.objectContaining({ code: 'conflicting-decision' }));
  const output = await renderForm({ definition, answers, answerRevision: 1, rows: {} }, 'export', async () => original);
  expect(original.equals(output.bytes.subarray(0, original.length))).toBe(true);
  const pdf = await getDocument({ data: output.bytes, isEvalSupported: false }).promise;
  try {
    const widgets = await pdf.getFieldObjects();
    expect(pdf.numPages).toBe(2);
    for (const [key, value] of Object.entries(answers)) {
      const field = definition.fields[key].sourceIds![0];
      const widget = widgets?.[field]?.[0];
      expect(widget && 'value' in widget && widget.value).toBe(value === true ? '1' : value);
    }
    expect(Object.values(widgets!).flat().filter(widget => 'type' in widget && widget.type === 'signature')).toHaveLength(4);
  } finally { await pdf.destroy(); }
});

it('checks all five printed dates in the editor, including leap days', async () => {
  const definition = compileFormDefinition(JSON.parse(await readFile(directory + '/form.json', 'utf8')));
  for (const key of ['member_date', 'recruiter_date', 'authority_date', 'valid_until', 'certifier_date']) {
    for (const value of ['991332', '270229', '2028-02-29', '280231']) {
      expect(validateAnswers(definition, { [key]: value }, {}, false))
        .toContainEqual(expect.objectContaining({ path: key, code: 'date' }));
    }
    for (const value of ['', '280229']) expect(validateAnswers(definition, { [key]: value }, {}, false)).toEqual([]);
  }
  const dates = { authority_date: '270101', valid_until: '261231' };
  expect(validateAnswers(definition, { ...dates, approved: true }, {}, false))
    .toContainEqual(expect.objectContaining({ path: 'valid_until', code: 'date-order' }));
  expect(validateAnswers(definition, { ...dates, approved: true, valid_until: '270101' }, {}, false)).toEqual([]);
  expect(validateAnswers(definition, { ...dates, disapproved: true }, {}, false)).toEqual([]);
});

it('selects the request, returned decision, and final records independently by stage', async () => {
  vi.stubGlobal('fetch', fetchPublicFile);
  const template = await maintainedPackageAction('conditional-release');
  const request = ['request-letter', 'endorsement', 'request'];
  for (const [stage, expected] of Object.entries({ request, approved: [...request, 'decision-form'],
    disapproved: [...request, 'decision-form'], completed: [...request, 'decision-form', 'notification', 'oath', 'orders'] })) {
    const instances = listConditionalPackageInstances(template, { version: 1, groups: {}, values: { stage } });
    expect(instances.filter(item => item.condition === true).map(item => item.memberKey)).toEqual(expected);
  }
  expect(template.members.find(m => m.key === 'request')).toMatchObject({ kind: 'native', draft: { genericForm: { definition: { formId: 'dd0368' } } } });
});

it('checks the signing date for the selected signature against the exact request PDF', async () => {
  const { getPackageRevision } = await import('@/lib/actionPackages');
  const { startConditionalPackage } = await import('@/lib/packageConditional');
  const { checkPackageSigningPrerequisites } = await import('@/lib/packageSigningPrerequisites');
  vi.stubGlobal('fetch', fetchPublicFile);
  const template = await maintainedPackageAction('conditional-release');
  const policy = await getExportDeploymentPolicy(undefined, true);
  const revision = getPackageRevision(await startConditionalPackage(template, policy, undefined, () => true));
  const request = revision.templateState!.instances.find(instance => instance.memberKey === 'request')!;
  const definition = compileFormDefinition(JSON.parse(await readFile(directory + '/form.json', 'utf8')));
  const original = await readFile(directory + '/original.pdf');
  const field = (id: string) => definition.fields[id].sourceIds![0];
  const withDate = async (answers: Record<string, string>) =>
    Uint8Array.from(await fillNativeAcroForm({ definition, answers, rows: {}, answerRevision: 1 }, original)).buffer;
  const memberOnly = await withDate({ member_date: '261231' });
  const recruiterOnly = await withDate({ recruiter_date: '270101' });

  await expect(checkPackageSigningPrerequisites(revision, request.memberId, field('member_signature'), memberOnly)).resolves.toBeUndefined();
  await expect(checkPackageSigningPrerequisites(revision, request.memberId, field('recruiter_signature'), memberOnly)).rejects.toThrow('Item 4.d');
  await expect(checkPackageSigningPrerequisites(revision, request.memberId, field('recruiter_signature'), recruiterOnly)).resolves.toBeUndefined();
  await expect(checkPackageSigningPrerequisites(revision, request.memberId, field('member_signature'), recruiterOnly)).rejects.toThrow('Item 3.e');
});

it('preserves the received DD 368 exactly through transfer and blocks conflicting decision marks', async () => {
  const { captureOriginalPackageMember } = await import('@/lib/actionPackageAssets');
  const { createActionPackage, getPackageRevision, reviseActionPackage } = await import('@/lib/actionPackages');
  const { buildPortableActionPackage, parsePortableActionPackage } = await import('@/lib/actionPackageTransfer');
  const { inspectPackageRequirements } = await import('@/lib/packageRequirements');
  const original = await readFile(directory + '/original.pdf');
  const definition = compileFormDefinition(JSON.parse(await readFile(directory + '/form.json', 'utf8')));
  const filled = await renderForm({ definition, answers: { member_name: 'RIVERA, EXAMPLE', approved: true },
    answerRevision: 1, rows: {} }, 'export', async () => original);
  const file = { name: 'returned.pdf', data: new Uint8Array(filled.bytes).buffer };
  const member = await captureOriginalPackageMember(file, 'supporting-document', true);
  if (member.kind !== 'original') throw new Error('Expected a preserved official original');
  expect(member.officialFormId).toBe('dd0368');
  const record = await reviseActionPackage(await createActionPackage('Return test'), [member]);
  const { record: restored, resources } = await parsePortableActionPackage(await buildPortableActionPackage(record));
  expect(new Uint8Array(resources.get('assets/' + member.original.id)!.data)).toEqual(new Uint8Array(file.data));

  const revision = getPackageRevision(restored);
  const approval = definition.fields.approved.sourceIds![0], disapproval = definition.fields.disapproved.sourceIds![0];
  const rule = { requiredPdfFields: [approval], pdfSelections: [{ field: disapproval, expected: false, label: 'conflicting selection' }] };
  revision.requirements = { version: 1, items: [{ id: 'decision', kind: 'document', label: 'Decision',
    operations: ['pdf'], memberId: member.id, condition: 'active', completion: rule }] };
  expect((await inspectPackageRequirements(revision, 'pdf')).ready).toBe(true);
  // An external producer can save both independent widgets even though DonDocs rejects this edit.
  const pdf = await getDocument({ data: new Uint8Array(file.data.slice(0)) }).promise;
  let ambiguous: Uint8Array;
  try {
    const widget = (await pdf.getFieldObjects())?.[disapproval]?.[0];
    if (!widget || !('id' in widget) || typeof widget.id !== 'string') throw new Error('Missing checkbox');
    pdf.annotationStorage.setValue(widget.id, { value: true });
    ambiguous = await pdf.saveDocument();
  } finally { await pdf.destroy(); }
  const replacement = await captureOriginalPackageMember({ name: 'ambiguous.pdf', data: new Uint8Array(ambiguous).buffer }, 'supporting-document', true);
  revision.members = [replacement];
  const decision = revision.requirements.items[0];
  if (decision.kind !== 'document') throw new Error('Expected a document requirement');
  decision.memberId = replacement.id;
  const inspected = await inspectPackageRequirements(revision, 'pdf');
  expect(inspected.ready).toBe(false);
  expect(inspected.items[0].message).toContain('conflicting selection');
});

async function certificationFixture() {
  const { captureOriginalPackageMember } = await import('@/lib/actionPackageAssets');
  const { getPackageRevision } = await import('@/lib/actionPackages');
  const { startConditionalPackage } = await import('@/lib/packageConditional');
  const { verifyRevisionForEvidence } = await import('@/lib/packageRequirements');
  const template = await maintainedPackageAction('conditional-release');
  const policy = await getExportDeploymentPolicy(undefined, true);
  const revision = getPackageRevision(await startConditionalPackage(template, policy, undefined, () => true));
  const rule = template.members.find(m => m.key === 'notification')!.completion!;
  expect(rule.signatureFields).toEqual(['member[0]', 'recruiter[0]', 'ao[0]', 'SignatureField1[0]'].map(name => 'form1[0].#subform[0].' + name));
  // Exercise printed data independently of the four signatures, which these synthetic files lack.
  const { signatureFields: _signatures, ...printed } = rule;
  const definition = compileFormDefinition(JSON.parse(await readFile(directory + '/form.json', 'utf8')));
  const original = await readFile(directory + '/original.pdf');
  async function pdf(answers: Record<string, string | boolean>) {
    // External editors can write invalid answers. Exercise the printed PDF independently of DonDocs input validation.
    const bytes = await fillNativeAcroForm({ definition, answers, rows: {}, answerRevision: 1 }, original);
    return captureOriginalPackageMember({ name: 'training.pdf', data: Uint8Array.from(bytes).buffer }, 'supporting-document', true);
  }
  const identity = { target_component: 'USN', member_name: 'RIVERA, EXAMPLE', edipi: '0000000001' };
  const request = { ...identity, member_date: '261231', recruiter_date: '261231' };
  const decision = { ...request, authority_name: 'MORGAN, EXAMPLE', authority_title: 'Training Official',
    authority_phone: '202-555-0100', authority_street: '123 Training Lane', authority_city: 'Example',
    authority_state: 'VA', authority_zip: '22222', authority_date: '270101', approved: true, valid_until: '270301' };
  const complete = { ...decision, oath_component: 'USN', certifier_date: '270201' };
  const savedRequest = await pdf(request);
  const savedDecision = await pdf(decision);
  for (const [key, source] of [['request', savedRequest], ['decision-form', savedDecision]] as const) {
    const slot = revision.templateState!.instances.find(item => item.memberKey === key)!;
    slot.condition = true;
    slot.memberId = source.id;
    revision.members.push(source);
  }
  const { signatureFields: _requestSignatures, ...requestFields } =
    template.program.requirements.find(requirement => requirement.id === 'request-signed')!.completion!;
  const decisionRule = template.members.find(member => member.key === 'decision-form')!.completion!;
  const { signatureFields: _authoritySignature, ...decisionFields } = decisionRule;
  return { template, revision, pdf, savedRequest, request, decision, complete, rule, printed, requestFields, decisionFields, verifyRevisionForEvidence };
}

describe('DD Form 368 return verification', () => {
  let fixture: Awaited<ReturnType<typeof certificationFixture>>;

  beforeAll(async () => {
    vi.stubGlobal('fetch', fetchPublicFile);
    try {
      fixture = await certificationFixture();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  beforeEach(() => { vi.stubGlobal('fetch', fetchPublicFile); });

  it('requires both signing dates on the returned request', async () => {
    const { pdf, request, requestFields, savedRequest, verifyRevisionForEvidence } = fixture;
    await expect(verifyRevisionForEvidence(savedRequest, [requestFields])).resolves.toBeUndefined();
    await expect(verifyRevisionForEvidence(await pdf({ ...request, member_date: '' }), [requestFields])).rejects.toThrow('Item 3.e');
    await expect(verifyRevisionForEvidence(await pdf({ ...request, recruiter_date: '' }), [requestFields])).rejects.toThrow('Item 4.d');
  });

  it.each(['approval', 'disapproval'] as const)('checks the returned %s and its authority fields', async id => {
    const { template, revision, pdf, decision, decisionFields, verifyRevisionForEvidence } = fixture;
    const answers = id === 'approval' ? decision
      : { ...decision, approved: false, disapproved: true, valid_until: '', remarks: 'Training decision' };
    const stage = template.program.requirements.find(requirement => requirement.id === id)!.completion!;
    const checkDecision = async (overrides: Record<string, string>) =>
      verifyRevisionForEvidence(await pdf({ ...answers, ...overrides }), [decisionFields, stage], { referenceRevision: revision });
    await expect(checkDecision({})).resolves.toBeUndefined();
    await expect(checkDecision({ target_component: 'USAR' })).rejects.toThrow('Requested service or component must match');
    for (const [key, item] of [['authority_name', '6.a'], ['authority_title', '6.b'], ['authority_phone', '6.c']])
      await expect(checkDecision({ [key]: '' })).rejects.toThrow('Item ' + item);
    if (id === 'approval') {
      await expect(checkDecision({ valid_until: '261231' })).rejects.toThrow('The release expiration must be on or after');
      await expect(checkDecision({ valid_until: '270101' })).resolves.toBeUndefined();
    }
    await expect(checkDecision({ authority_city: '' })).rejects.toThrow('Item 6.d mailing city');
    await expect(checkDecision({ authority_date: '' })).rejects.toThrow('Item 6.f authority date');
  });

  async function checkCertification(overrides: Record<string, string | boolean>) {
    const { pdf, complete, printed, revision, verifyRevisionForEvidence } = fixture;
    return verifyRevisionForEvidence(await pdf({ ...complete, ...overrides }), [printed], { referenceRevision: revision });
  }

  it('matches the certification authority to the saved decision', async () => {
    for (const key of ['authority_street', 'authority_city', 'authority_state', 'authority_zip', 'authority_date'])
      await expect(checkCertification({ [key]: '' })).rejects.toThrow(/Item 6[.][df]/);
    for (const [key, value] of Object.entries({ authority_street: '900 Other Lane', authority_city: 'Other',
      authority_state: 'MD', authority_zip: '22223' })) {
      await expect(checkCertification({ [key]: value })).rejects.toThrow(/Item 6.d mailing .* must match/);
    }
    await expect(checkCertification({ authority_date: '270229' })).rejects.toThrow('Authority date must be a valid date');
  });

  it('matches the certification identity and outcome to the saved request and decision', async () => {
    await expect(checkCertification({ target_component: 'USAR' })).rejects.toThrow('Requested service or component must match');
    await expect(checkCertification({ oath_component: 'USAR' })).rejects.toThrow('Item 7 service or component must match');
    await expect(checkCertification({ member_name: 'OTHER, EXAMPLE' })).rejects.toThrow('Member name must match');
    await expect(checkCertification({ edipi: '0000000002' })).rejects.toThrow('Member EDIPI must match');
    await expect(checkCertification({ valid_until: '271231' })).rejects.toThrow('Approval expiration must match');
    await expect(checkCertification({ approved: false, disapproved: true })).rejects.toThrow('Disapproval must be clear');
  });

  it('checks certification dates and requires verification of the four signatures', async () => {
    const { pdf, complete, printed, rule, revision, verifyRevisionForEvidence } = fixture;
    const certification = await pdf(complete);
    await expect(verifyRevisionForEvidence(certification, [printed], { referenceRevision: revision })).resolves.toBeUndefined();
    await expect(checkCertification({ member_date: '' })).rejects.toThrow('Item 3.e');
    await expect(checkCertification({ certifier_date: '991332' })).rejects.toThrow('Certifier date must be a valid date');
    await expect(checkCertification({ certifier_date: '' })).rejects.toThrow('Item 8.g certifier signing date');
    await expect(verifyRevisionForEvidence(certification, [rule], { referenceRevision: revision })).rejects.toThrow(/sign or verify/i);
  });

  it('preserves a missing EDIPI from the saved request', async () => {
    const { pdf, request, decision, decisionFields, verifyRevisionForEvidence } = fixture;
    const referenceRevision = structuredClone(fixture.revision);
    const requestSlot = referenceRevision.templateState!.instances.find(item => item.memberKey === 'request')!;
    const anonymousRequest = await pdf({ target_component: request.target_component, member_name: request.member_name });
    requestSlot.memberId = anonymousRequest.id;
    referenceRevision.members.push(anonymousRequest);
    const { edipi: _edipi, ...withoutEdipi } = decision;
    await expect(verifyRevisionForEvidence(await pdf(withoutEdipi), [decisionFields], { referenceRevision })).resolves.toBeUndefined();
    await expect(verifyRevisionForEvidence(await pdf(decision), [decisionFields], { referenceRevision })).rejects.toThrow('Member EDIPI must match');
  });
});
