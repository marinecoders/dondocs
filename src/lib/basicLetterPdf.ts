import type { DocumentData } from '@/types/document';
import { detectDocumentType } from './detectDocumentType';
import { composeBasicLetterId } from './endorsement';
import { parseNavalLetter } from './parseNavalLetter';
import { extractPdfPrintedSource } from './pdfText';
import { referenceLetterAt } from './referenceLetters';
import { unfilled } from './requiredField';

type BasicLetterPdfFields = Pick<DocumentData, 'ssic' | 'subject' | 'basicLetterId' | 'startingReferenceLetter' | 'startingEnclosureNumber'>;
type BasicLetterPdfMetadata = Partial<BasicLetterPdfFields> & {
  /** null indicates a preceding endorsement with no reliable final page number. */
  startingPageNumber?: number | null;
};

export async function readBasicLetterPdf(data: ArrayBuffer): Promise<BasicLetterPdfMetadata> {
  // The PDF.js worker can take ownership of the buffer. Keep the original
  // bytes available for storage and assembly.
  const { body: text, lastPrintedPage } = await extractPdfPrintedSource(data.slice(0));
  const source = parseNavalLetter(text, { printedSource: true });
  const facts = source.sourceFacts;
  const header = text.split(/^\s*\d+\.\s+/m, 1)[0];
  const { docType } = detectDocumentType(header);
  const basicLetterId = facts?.basicLetterId || (!unfilled(source.from) && !unfilled(source.ssic) && !unfilled(source.date)
    ? composeBasicLetterId({ docType, formData: source }) : undefined);
  return {
    ...(source.ssic ? { ssic: source.ssic } : {}),
    ...(source.subject ? { subject: source.subject } : {}),
    ...(basicLetterId ? { basicLetterId } : {}),
    ...(facts?.basicLetterId ? {
      startingPageNumber: lastPrintedPage !== undefined && lastPrintedPage < Number.MAX_SAFE_INTEGER ? lastPrintedPage + 1 : null,
    } : {}),
    ...(facts?.lastReferenceIndex !== undefined ? { startingReferenceLetter: referenceLetterAt(facts.lastReferenceIndex + 1) } : {}),
    ...(facts?.lastEnclosureNumber !== undefined && facts.lastEnclosureNumber < Number.MAX_SAFE_INTEGER
      ? { startingEnclosureNumber: facts.lastEnclosureNumber + 1 } : {}),
  };
}

export function missingBasicLetterPdfFields(
  metadata: Partial<BasicLetterPdfFields>,
  current: Partial<BasicLetterPdfFields>,
): Partial<BasicLetterPdfFields> {
  return {
    ...(metadata.ssic && unfilled(current.ssic) ? { ssic: metadata.ssic } : {}),
    ...(metadata.subject && unfilled(current.subject) ? { subject: metadata.subject } : {}),
    ...(metadata.basicLetterId && unfilled(current.basicLetterId) ? { basicLetterId: metadata.basicLetterId } : {}),
    ...(metadata.startingReferenceLetter && unfilled(current.startingReferenceLetter) ? { startingReferenceLetter: metadata.startingReferenceLetter } : {}),
    ...(metadata.startingEnclosureNumber !== undefined && current.startingEnclosureNumber == null
      ? { startingEnclosureNumber: metadata.startingEnclosureNumber } : {}),
  };
}
