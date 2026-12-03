import { jointAdditionalCommandsSchema } from './jointLetterCommands';
import { publicationVolumeSchema, validatePublicationVolume, VOLUME_DOC_TYPE } from './publicationVolume';
import { DOC_TYPE_LABELS, type Paragraph } from '@/types/document';
import { reviewCommentsSchema } from './reviewComments';
import { bodyTableSchema, assertRichBlockShape } from './bodyTable';
import { wordSourceSchema } from './wordSource';
import { validateParagraphIds } from './paragraphIdentity';
import { sl4Schema } from '@/data/techpub/sl4';
import { additionalEndorsementsSchema } from './endorsementValidation';
import { sl3Schema } from '@/data/techpub/sl3';
import { parseFormInstance } from '@/services/forms/model';
import { manualFrontMatterSchema } from '@/data/techpub/manualFrontMatter';
import { enclosureMarkingSchema } from './enclosureMarkings';

const MAX_ITEMS = 100_000;
type RecordValue = Record<string, unknown>;
function object(value: unknown, label: string): RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid ${label}`);
  return value as RecordValue;
}
function strings(value: RecordValue, keys: string[], label: string) {
  for (const key of keys) if (value[key] !== undefined && typeof value[key] !== 'string') throw new Error(`Invalid ${label}.${key}`);
}

function validateAttachmentReference(value: unknown): void {
  const reference = object(value, 'attachment reference');
  if (typeof reference.id !== 'string' || !reference.id) throw new Error('Invalid attachment reference');
}

function validateSignatureReference(value: unknown): void {
  const ref = object(value, 'signature reference');
  if (typeof ref.id !== 'string' || !ref.id || typeof ref.name !== 'string' || typeof ref.type !== 'string'
    || typeof ref.size !== 'number' || !Number.isFinite(ref.size) || ref.size < 0) throw new Error('Invalid signature reference');
}
function validateSignatureImage(value: unknown): void {
  const image = object(value, 'signature image');
  if (typeof image.data !== 'string' || typeof image.name !== 'string' || typeof image.size !== 'number'
    || !Number.isFinite(image.size) || image.size < 0) throw new Error('Invalid signature image');
  if (image.fileRef !== undefined) validateSignatureReference(image.fileRef);
}
function validateForms(value: unknown): void {
  const forms = object(value, 'forms');
  if (forms.includeCoverPage !== undefined && typeof forms.includeCoverPage !== 'boolean') throw new Error('Invalid cover page setting');
  for (const key of ['navmc10274', 'navmc11811']) {
    if (forms[key] === undefined || forms[key] === null) continue;
    const form = object(forms[key], key);
    for (const [field, value] of Object.entries(form)) {
      if (field === 'signatureBlocks') {
        if (!Array.isArray(value)) throw new Error('Invalid signature blocks');
        for (const entry of value) {
          const block = object(entry, 'signature block');
          strings(block, ['name', 'statement', 'style', 'image'], 'signature block');
          if (block.imageRef !== undefined) validateSignatureReference(block.imageRef);
          if (block.digital !== undefined && typeof block.digital !== 'boolean') throw new Error('Invalid legacy signature');
        }
      } else if (typeof value !== 'string') throw new Error(`Invalid ${key}.${field}`);
    }
  }
  const values = (value: unknown) => {
    for (const answer of Object.values(object(value, 'form answers'))) if (typeof answer !== 'string' && typeof answer !== 'boolean') throw new Error('Invalid form answer');
  };
  if (forms.configFormValues !== undefined) for (const value of Object.values(object(forms.configFormValues, 'form values'))) values(value);
  if (forms.configFormRows !== undefined) for (const form of Object.values(object(forms.configFormRows, 'form rows'))) {
    for (const rows of Object.values(object(form, 'row groups'))) {
      if (!Array.isArray(rows)) throw new Error('Invalid rows');
      rows.forEach(values);
    }
  }
}

export function validateBackupSession(value: unknown) {
  const data = object(value, 'session');
  if (data.docType === 'technical_volume' && !Object.hasOwn(DOC_TYPE_LABELS, data.docType)) throw new Error('This version of DonDocs cannot read active technical volumes. Update DonDocs before restoring this workspace.');
  if (data.reviewComments !== undefined) reviewCommentsSchema.parse(data.reviewComments);
  for (const key of ['formData', 'publicationTables']) if (data[key] !== undefined) object(data[key], key);
  for (const key of ['enclosures', 'paragraphs', 'references', 'endItems', 'copyTos', 'distributions']) if (data[key] !== undefined && !Array.isArray(data[key])) throw new Error(`Invalid session.${key}`);
  if (Array.isArray(data.paragraphs)) validateParagraphIds(data.paragraphs);
  const formData = data.formData as RecordValue | undefined;
  if (formData?.cuiTransmittalNote !== undefined && typeof formData.cuiTransmittalNote !== 'boolean') throw new Error('Invalid CUI transmittal confirmation');
  if (formData?.stationerySize !== undefined && !['letter', '7x9', '5x7'].includes(formData.stationerySize as string)) throw new Error('Invalid stationery size');
  if (formData?.letterheadMode !== undefined && (typeof formData.letterheadMode !== 'string' || !['full', 'title-only', 'preprinted', 'plain'].includes(formData.letterheadMode))) throw new Error('Invalid letterhead mode');
  if (formData?.wordSource !== undefined) wordSourceSchema.parse(formData.wordSource);
  if (formData?.jointAdditionalCommands !== undefined) jointAdditionalCommandsSchema.parse(formData.jointAdditionalCommands);
  if (formData?.additionalEndorsements !== undefined) additionalEndorsementsSchema.parse(formData.additionalEndorsements);
  if (data.docType === VOLUME_DOC_TYPE) validatePublicationVolume(formData?.volume, (data.paragraphs ?? []) as Paragraph[]);
  else if (formData?.volume !== undefined) publicationVolumeSchema.parse(formData.volume);
  if (formData?.sl3 !== undefined) sl3Schema.parse(formData.sl3);
  if (formData?.sl4 !== undefined) sl4Schema.parse(formData.sl4);
  if (formData?.manualFrontMatter !== undefined) manualFrontMatterSchema.parse(formData.manualFrontMatter);
  const signer = formData?.signatureImageSigner;
  if (signer !== undefined && signer !== 'junior' && signer !== 'senior') {
    throw new Error('Invalid signature image signer');
  }
  if (formData?.signatureImage !== undefined) validateSignatureImage(formData.signatureImage);
  if (data.forms !== undefined) validateForms(data.forms);
  if (formData?.basicLetterFileRef !== undefined) validateAttachmentReference(formData.basicLetterFileRef);
  for (const entry of (data.enclosures ?? []) as unknown[]) {
    const enclosure = object(entry, 'enclosure');
    if (enclosure.marking !== undefined) enclosureMarkingSchema.parse(enclosure.marking);
    if (enclosure.fileRef !== undefined) validateAttachmentReference(enclosure.fileRef);
  }
  for (const entry of (data.paragraphs ?? []) as unknown[]) {
    const paragraph = object(entry, 'paragraph');
    assertRichBlockShape(paragraph);
    if (paragraph.bodyTable !== undefined) bodyTableSchema.parse(paragraph.bodyTable);
    if (paragraph.figure !== undefined) {
      const figure = object(paragraph.figure, 'figure');
      if (figure.placement !== undefined && figure.placement !== 'body') throw new Error('Invalid body image placement.');
      if (figure.altText !== undefined && (typeof figure.altText !== 'string' || figure.altText.length > 2_000)) throw new Error('Invalid image alternative text.');
      if (figure.fileRef !== undefined) validateAttachmentReference(figure.fileRef);
    }
  }
  if (data.genericForm) {
    const form = parseFormInstance(data.genericForm);
    if (data.documentCategory !== 'forms' || data.formType !== form.definition.formId) throw new Error('Form type does not match the saved definition');
  }
}

/** Validate present fields; older backups may legitimately omit newer sections. */
export function validateBackup(data: RecordValue): void {
  // Bound traversal and reject dictionary keys that can affect object prototypes.
  let items = 0;
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 50 || ++items > MAX_ITEMS) throw new Error('Backup is too complex to import');
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Invalid backup key');
      visit(child, depth + 1);
    }
  };
  visit(data);
  for (const key of ['version', 'exportedAt']) if (data[key] !== undefined && (typeof data[key] !== 'number' || !Number.isFinite(data[key]))) throw new Error(`Invalid ${key}`);
  for (const key of ['documents', 'snippets', 'attachments']) if (data[key] !== undefined && !Array.isArray(data[key])) throw new Error(`Invalid ${key}`);
  for (const document of (data.documents ?? []) as unknown[]) validateBackupSession(object(document, 'document').session);
  if (data.profiles !== undefined) {
    const profiles = object(data.profiles, 'profiles');
    const records = object(profiles.profiles, 'profile records');
    if (profiles.selectedProfile !== undefined && profiles.selectedProfile !== null && typeof profiles.selectedProfile !== 'string') throw new Error('Invalid selected profile');
    for (const value of Object.values(records)) {
      const profile = object(value, 'profile');
      strings(profile, ['department', 'unitLine1', 'unitLine2', 'unitAddress', 'ssic', 'from', 'sigFirst', 'sigMiddle', 'sigLast', 'sigRank', 'sigTitle', 'officeCode', 'actingTitle', 'byDirectionAuthority', 'cuiControlledBy', 'pocEmail', 'signatureType'], 'profile');
      if (profile.acting !== undefined && typeof profile.acting !== 'boolean') throw new Error('Invalid profile.acting');
      if (profile.byTitle !== undefined && typeof profile.byTitle !== 'boolean') throw new Error('Invalid profile.byTitle');
      if (profile.byDirection !== undefined && typeof profile.byDirection !== 'boolean') throw new Error('Invalid profile.byDirection');
      if (profile.signatureImage !== undefined && profile.signatureImage !== null) {
        validateSignatureImage(profile.signatureImage);
      }
    }
  }
  const ids = new Set<string>();
  for (const value of (data.snippets ?? []) as unknown[]) {
    const snippet = object(value, 'snippet');
    if (typeof snippet.id !== 'string' || !snippet.id || typeof snippet.name !== 'string' || typeof snippet.text !== 'string' || ids.has(snippet.id)) throw new Error('Invalid or duplicate snippet');
    ids.add(snippet.id);
  }
  if (data.userTemplates !== undefined) for (const [id, value] of Object.entries(object(data.userTemplates, 'templates'))) {
    const template = object(value, 'template');
    if (template.id !== id || typeof template.name !== 'string' || typeof template.docType !== 'string' || typeof template.createdAt !== 'number' || !Number.isFinite(template.createdAt)) throw new Error('Invalid template');
    validateBackupSession(template.session);
  }
  if (data.routingOverrides !== undefined) {
    for (const value of Object.values(object(data.routingOverrides, 'routing overrides'))) if (typeof value !== 'string') throw new Error('Invalid routing override');
  }
  if (data.forms !== undefined) validateForms(data.forms);
}
