import { PDFDocument } from 'pdf-lib';
import { directiveContinuation, isSecnavDirective, SECNAV_DIRECTIVE_PAGE_LIMIT } from '@/lib/directiveFormats';
import { correspondenceStationery } from '@/lib/stationery';
import { resolvePublicationDestinations } from './publicationDestinations';
import { publicationMarking } from '@/lib/publicationMarking';
import { formatPublicationDate } from '@/lib/publicationDate';
import { resolveAppendedEndorsements } from '@/lib/appendedEndorsement';
import { isEndorsement } from '@/lib/endorsement';
import { jointSignatories } from '@/lib/signingAuthority';
import { abbreviatedFullSignatoryName } from '@/lib/signatoryName';
import { DOC_TYPE_CONFIG, type DocumentData, type Paragraph } from '@/types/document';
import type { GeneratedFiles } from '@/services/latex/generator';
import { mergeEnclosures, type ClassificationInfo, type EnclosureError } from './mergeEnclosures';
import { assembleEndorsement, shouldAssembleBasicLetter } from './assembleEndorsement';
import { addSignatureField, addDualSignatureFields, addTemplateSignatureFields, type DualSignatureFieldConfig, type SignatureFieldConfig, type TemplateSignatureField } from './addSignatureField';

/**
 * Assemble the uploaded basic letter ahead of a compiled endorsement, so the
 * exported PDF is the letter followed by the endorsement (SECNAV M-5216.5 Ch 9:
 * the endorsement continues the basic letter's page numbers, so the letter
 * reads first). A no-op for non-endorsements or when no basic-letter PDF is
 * attached. Runs before the enclosure merge, so `mergeEnclosures` treats the
 * combined [letter + endorsement] as the main document and the signature-field
 * placement (`basicPageCount - 1`) still lands on the endorsement's last page.
 * On a bad upload it returns the endorsement unchanged plus an error for the
 * caller to surface — never a silently dropped export.
 */
export async function assembleBasicLetter(
  pdfBytes: Uint8Array,
  docType: string,
  formData: Partial<DocumentData>, signal?: AbortSignal
): Promise<{ pdfBytes: Uint8Array; prependedPageCount: number; error?: string }> {
  // The gate (new-page only, letter attached) lives in assembleEndorsement.ts
  // where it is unit-tested; see shouldAssembleBasicLetter for the reasoning.
  if (!shouldAssembleBasicLetter(docType, formData)) return { pdfBytes, prependedPageCount: 0 };
  const result = await assembleEndorsement(pdfBytes, formData.basicLetterFile!.data, signal);
  return result.ok
    ? { pdfBytes: result.pdfBytes, prependedPageCount: result.basicLetterPageCount }
    : { pdfBytes, prependedPageCount: 0, error: result.error };
}

/** An EnclosureError-shaped entry so a failed basic-letter assembly surfaces in
 *  the same modal the enclosure merge uses — tagged so the modal doesn't call
 *  it "Enclosure (0)" or claim a placeholder page exists for it. */
export function basicLetterError(error: string): EnclosureError {
  return { enclosureNumber: 0, title: 'Basic letter', error, kind: 'basicLetter' };
}

export function getClassificationInfo(
  classLevel: string | undefined,
  customClassification?: string
): ClassificationInfo | undefined {
  if (!classLevel || classLevel === 'unclassified') {
    return undefined;
  }

  // Handle custom classification
  if (classLevel === 'custom' && customClassification) {
    return { level: classLevel, marking: customClassification };
  }

  const markingMap: Record<string, string> = {
    cui: 'CUI',
    confidential: 'CONFIDENTIAL',
    secret: 'SECRET',
    top_secret: 'TOP SECRET',
    top_secret_sci: 'TOP SECRET//SCI',
  };

  const marking = markingMap[classLevel];
  if (!marking) return undefined;

  return { level: classLevel, marking };
}

/**
 * Build signatory name configuration for signature field positioning.
 * Returns the abbreviated name format (e.g., "J. M. SMITH") used in signature blocks.
 */
export function getSignatoryConfig(formData: Partial<DocumentData>): SignatureFieldConfig {
  // Build abbreviated name for single signatures: F. M. LASTNAME
  const firstName = formData.sigFirst?.trim() || '';
  const middleName = formData.sigMiddle?.trim() || '';
  const lastName = formData.sigLast?.toUpperCase()?.trim() || '';

  const abbrevName = [
    firstName ? `${firstName[0].toUpperCase()}.` : '',
    middleName ? `${middleName[0].toUpperCase()}.` : '',
    lastName,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    signatoryName: abbrevName || undefined,
  };
}

/**
 * Build dual signatory name configuration for joint letter/MOA/MOU signature field positioning.
 * Returns junior and senior signatory names as they appear in the PDF.
 */
export function getDualSignatoryConfig(formData: Partial<DocumentData>, uiMode: string | undefined): DualSignatureFieldConfig {
  let juniorName: string | undefined;
  let seniorName: string | undefined;

  if (uiMode === 'moa') {
    juniorName = abbreviatedFullSignatoryName(formData.juniorSigName) || undefined;
    seniorName = abbreviatedFullSignatoryName(formData.seniorSigName) || undefined;
  } else if (uiMode === 'joint' || uiMode === 'joint_memo') {
    const signers = jointSignatories(formData, uiMode === 'joint_memo');
    juniorName = signers.juniorName.toUpperCase().trim() || undefined;
    seniorName = signers.seniorName.toUpperCase().trim() || undefined;
  }

  return {
    juniorSignatoryName: juniorName,
    seniorSignatoryName: seniorName,
  };
}

const anchoredLetters = new Set(['naval_letter', 'standard_letter', 'multiple_address_letter', 'business_letter']);

function positionedSignatureFields(docType: string, data: Partial<DocumentData>): TemplateSignatureField[] {
  if (docType === 'joint_letter' && data.jointAdditionalCommands?.length) {
    return [
      { role: 'junior', name: 'JuniorSignature', width: 132 },
      { role: 'middle', name: 'MiddleSignature', width: 132 },
      { role: 'senior', name: 'SeniorSignature', width: 132 },
    ];
  }
  const endorsements = resolveAppendedEndorsements(docType, data);
  if (!anchoredLetters.has(docType) && !isEndorsement(docType) && !endorsements.length) return [];
  return [
    { role: 'single', name: 'Signature1' },
    ...endorsements.filter(endorsement => endorsement.signer).map(({ ordinal }): TemplateSignatureField => ({
      role: `endorsement.${ordinal}`,
      name: `${ordinal[0]}${ordinal.slice(1).toLowerCase()}EndorsementSignature`,
    })),
  ];
}

/** The same assembly sequence is used by single downloads and batch results. */
export async function finishCorrespondencePdf(pdf: Uint8Array, docType: string, formData: Partial<DocumentData>, generated: GeneratedFiles, paragraphs: Paragraph[] = [], resolved?: { marking: ClassificationInfo | undefined; referenceDate?: Date; signal?: AbortSignal }): Promise<{ pdfBytes: Uint8Array; errors: EnclosureError[] }> {
  const secnav = isSecnavDirective(docType);
  if (secnav && (await PDFDocument.load(pdf)).getPageCount() > SECNAV_DIRECTIVE_PAGE_LIMIT) {
    throw new Error('SECNAV directives may contain at most five pages of text, including the signature block and excluding attachments. Shorten the directive or move supporting material to an enclosure.');
  }
  const config = DOC_TYPE_CONFIG[docType];
  const dualSignature = config?.uiMode === 'moa' || config?.compliance?.dualSignature;
  const stock = correspondenceStationery(docType, formData);
  // Information memoranda are signed on the FROM line. An inherited
  // signing style must not create a standalone widget elsewhere on the page.
  const wantsSignatureField = formData.signatureType === 'digital' && docType !== 'information_memorandum';
  const templateFields = wantsSignatureField ? positionedSignatureFields(docType, formData) : [];
  const assembled = await assembleBasicLetter(pdf, docType, formData, resolved?.signal);
  const signing = templateFields.length ? { firstGeneratedPage: assembled.prependedPageCount,
    roles: templateFields.map(({ role }) => role) } : undefined;
  let pdfBytes = wantsSignatureField && (templateFields.length || dualSignature || stock.small)
    ? await resolvePublicationDestinations(assembled.pdfBytes, false, signing) : assembled.pdfBytes;
  const errors = assembled.error ? [basicLetterError(assembled.error)] : [];
  let lastBasicPageIndex: number | undefined;
  if (generated.enclosures.length || (generated.includeHyperlinks && generated.referenceUrls.length)) {
    const replacement = docType === 'change_transmittal';
    const [line1, line2] = secnav ? directiveContinuation(docType, formData)?.lines ?? [] : [];
    const header = secnav && !replacement && line1 ? { line1, line2: line2 ?? '' }
      : config?.enclosureLabel === 'footer' ? {
        line1: formData.shortTitle ?? '', line2: formatPublicationDate(formData.date ?? '', resolved?.referenceDate),
      } : undefined;
    const merged = await mergeEnclosures(pdfBytes, generated.enclosures,
      resolved ? resolved.marking : publicationMarking(formData, paragraphs),
      generated.includeHyperlinks, generated.referenceUrls, {
        signal: resolved?.signal, preserveReplacementPages: replacement,
        enclosureLabel: secnav && !replacement ? 'directive' : config?.enclosureLabel, header,
      });
    pdfBytes = merged.pdfBytes;
    lastBasicPageIndex = merged.basicPageCount !== undefined ? merged.basicPageCount - 1 : undefined;
    if (merged.hasErrors) errors.push(...merged.errors);
  }
  if (templateFields.length) {
    pdfBytes = await addTemplateSignatureFields(pdfBytes, templateFields, assembled.prependedPageCount, lastBasicPageIndex);
  } else if (wantsSignatureField) {
    pdfBytes = dualSignature
      ? await addDualSignatureFields(pdfBytes, { ...getDualSignatoryConfig(formData, config?.uiMode), lastBasicPageIndex, requireTemplateAnchors: true })
      : await addSignatureField(pdfBytes, { ...getSignatoryConfig(formData), ...(stock.small ? { width: Math.min(144, stock.textWidth * 36), requireTemplateAnchor: true } : {}), lastBasicPageIndex });
  }
  return { pdfBytes, errors };
}
