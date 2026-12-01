import { packageFormFields } from '../packageFormFields';
import type { MaintainedRecipe } from '../maintainedPackageActions';
import { correspondenceMember, equals, program, question } from '../packageRecipeMembers';
import type { PackageTemplateCondition } from '../packageTemplateProgram';

const edition = { id: 'dd0368', edition: '2011-08.upd20241126' };
const approved = equals('stage', 'approved');
const disapproved = equals('stage', 'disapproved');
const completed = equals('stage', 'completed');
const hasDecision: PackageTemplateCondition = { op: 'any', conditions: [approved, disapproved, completed] };
const approvalOnFile: PackageTemplateCondition = { op: 'any', conditions: [approved, completed] };

export async function conditionalRelease(): Promise<MaintainedRecipe> {
  const field = await packageFormFields(edition);
  const destination = field('target_component');
  const sameRequest = [
    { name: destination, label: 'Requested service or component' },
    { name: field('member_name'), label: 'Member name' },
    { name: field('edipi'), label: 'Member EDIPI', optional: true as const },
  ];
  const expiration = field('valid_until');
  const approvedMark = field('approved');
  const disapprovedMark = field('disapproved');
  const memberSignature = field('member_signature');
  const recruiterSignature = field('recruiter_signature');
  const authoritySignature = field('authority_signature');
  const certifierSignature = field('certifier_signature');
  const requestDates = [
    { label: 'Item 3.e member signing date', alternatives: [[field('member_date')]], beforeSignatures: [memberSignature] },
    { label: 'Item 4.d recruiter signing date', alternatives: [[field('recruiter_date')]], beforeSignatures: [recruiterSignature] },
  ];
  const certificationAnswers = [
    { label: 'Item 7 service or component', alternatives: [[field('oath_component')]], beforeSignatures: [certifierSignature] },
    { label: 'Item 8.g certifier signing date', alternatives: [[field('certifier_date')]], beforeSignatures: [certifierSignature] },
  ];
  const returnAddress = [
    ['authority_street', 'Item 6.d mailing street'],
    ['authority_city', 'Item 6.d mailing city'],
    ['authority_state', 'Item 6.d mailing state'],
    ['authority_zip', 'Item 6.d mailing ZIP code'],
  ].map(([id, label]) => ({ name: field(id), label }));
  const authorityAnswers = [
    { name: field('authority_name'), label: 'Item 6.a authority name' },
    { name: field('authority_title'), label: 'Item 6.b authority title' },
    { name: field('authority_phone'), label: 'Item 6.c authority phone number' },
    ...returnAddress,
    { name: field('authority_date'), label: 'Item 6.f authority date' },
  ].map(({ name, label }) => ({ label, alternatives: [[name]], beforeSignatures: [authoritySignature] }));
  const decisionSelections = (isApproved: boolean) => [
    { field: approvedMark, expected: isApproved, label: isApproved ? 'Approval must be selected.' : 'Approval must be clear.' },
    { field: disapprovedMark, expected: !isApproved, label: isApproved ? 'Disapproval must be clear.' : 'Disapproval must be selected.' },
  ];
  return {
    kind: 'dondocs-package-template', version: 2, id: 'dondocs_conditional_release',
    name: 'Conditional release', primaryMemberKey: 'request-letter', createdAt: 0,
    program: program([
      question('memberName', 'Member name (last, first, middle initial)'),
      question('unit', 'Current unit or command'),
      question('destination', 'Requested service or component'),
      question('endorser', 'Endorsing command'),
      question('stage', 'Transfer status', 'choice', { options: [
        { id: 'request', label: 'Preparing the request' }, { id: 'approved', label: 'Release approved' },
        { id: 'disapproved', label: 'Release disapproved' }, { id: 'completed', label: 'Enlisted or appointed' },
      ] }),
    ], { revision: '5', requirements: [
      { id: 'endorsement-authority', kind: 'confirmation', label: 'Confirm the O-5 or O-6 commanding officer endorsed the request, or the general officer for a G-level command',
        operations: ['pdf'] },
      { id: 'request-signed', memberKey: 'request', kind: 'document', label: 'Member and recruiter signatures',
        operations: ['pdf'], completion: { expectedForm: edition, answerGroups: requestDates,
          signatureFields: [memberSignature, recruiterSignature] } },
      { id: 'approval', memberKey: 'decision-form', kind: 'document', label: 'Approved release and expiration',
        operations: ['pdf'], when: approvalOnFile, completion: { expectedForm: edition, requiredPdfFields: [expiration], pdfSelections: decisionSelections(true) } },
      { id: 'disapproval', memberKey: 'decision-form', kind: 'document', label: 'Disapproval and explanation in remarks',
        operations: ['pdf'], when: disapproved, completion: { expectedForm: edition, requiredPdfFields: [field('remarks')], pdfSelections: decisionSelections(false) } },
      { id: 'decision-match', kind: 'confirmation', label: 'Confirm the returned decision is for this member and request and exactly one decision is marked',
        operations: ['review', 'pdf'], when: hasDecision },
      { id: 'return', kind: 'confirmation', label: 'Confirm the form and oath went to the item 6.d address and the orders and completed form went to MMSR-2',
        operations: ['review'], when: completed },
    ] }),
    members: [
      { ...await correspondenceMember({ key: 'request-letter', label: 'Transfer request letter', docType: 'naval_letter',
        subject: 'REQUEST FOR CONDITIONAL RELEASE', role: 'basic-letter', facts: { from: 'memberName' } }), completion: { writtenContent: true } },
      { ...await correspondenceMember({ key: 'endorsement', label: 'Command endorsement', docType: 'new_page_endorsement',
        subject: 'REQUEST FOR CONDITIONAL RELEASE', role: 'endorsement', endorses: 'request-letter', facts: { from: 'endorser' } }),
        completion: { writtenContent: true } },
      { key: 'request', kind: 'official-form', formId: edition.id, role: 'supporting-document', required: true,
        facts: { member_name: 'memberName', unit: 'unit', target_component: 'destination' },
        completion: { expectedForm: edition, requiredPdfFields: [field('member_name'), destination] } },
      { key: 'decision-form', kind: 'attachment', label: 'Signed DD Form 368 decision', role: 'supporting-document', required: true,
        when: hasDecision, completion: { expectedForm: edition, answerGroups: authorityAnswers, matchingPdfFields: [{ memberKey: 'request', fields: sameRequest }], signatureFields: [authoritySignature] } },
      { key: 'notification', kind: 'attachment', label: 'Completed DD Form 368 with Section III certification',
        role: 'supporting-document', required: true, when: completed, completion: { expectedForm: edition, signatureFields: [
            memberSignature, recruiterSignature, authoritySignature, certifierSignature,
          ],
          answerGroups: [...requestDates, ...authorityAnswers, ...certificationAnswers], requiredPdfFields: [expiration],
          pdfSelections: decisionSelections(true), matchingPdfFields: [
            { memberKey: 'request', fields: sameRequest },
            { memberKey: 'decision-form', fields: [
              ...sameRequest, ...returnAddress,
              { name: field('oath_component'), sourceName: destination, label: 'Item 7 service or component' },
              { name: expiration, label: 'Approval expiration' },
            ] },
          ] } },
      { key: 'oath', kind: 'attachment', label: 'Oath of enlistment or appointment', role: 'supporting-document', required: true, when: completed },
      { key: 'orders', kind: 'attachment', label: 'Orders showing the enlistment or commissioning date', role: 'supporting-document', required: true, when: completed },
    ],
  };
}
