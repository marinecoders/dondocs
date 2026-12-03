import { isDirective } from './directiveFormats';
import { usesExecutiveMemoNumbering } from './headquartersMemo';
import type { DocumentMode } from '@/types/document';

const BASIC_LETTERS = new Set([
  'naval_letter', 'standard_letter', 'multiple_address_letter', 'joint_letter',
]);
const OTHER_NUMBERED_LETTERS = new Set([
  'business_letter', 'same_page_endorsement', 'new_page_endorsement',
]);

export function usesBasicLetterContinuation(docType: string): boolean {
  return BASIC_LETTERS.has(docType);
}

export function usesSecnavLetterNumbering(docType: string): boolean {
  return usesBasicLetterContinuation(docType) || OTHER_NUMBERED_LETTERS.has(docType) || isDirective(docType) || usesExecutiveMemoNumbering(docType);
}

/** Chapter 7 ¶17, Figure 9-2, and Chapter 11 ¶15: plain continuation numbers.
 * Custom documents retain their explicitly selected numbering style. */
export function resolvePageNumbering(docType: string, mode: DocumentMode | undefined, selected?: string): string {
  return mode === 'compliant' && usesSecnavLetterNumbering(docType) ? 'simple' : selected || 'none';
}

/** Chapter 7 ¶16 applies to the basic letter. Business letters use their own
 * running identification in compliant mode. Other formats keep their choice. */
export function resolveContinuationSubject(docType: string, mode: DocumentMode | undefined, selected?: boolean): boolean {
  if (docType === 'business_letter' && mode !== 'custom') return false;
  return (mode === 'compliant' && usesBasicLetterContinuation(docType)) || !!selected;
}
