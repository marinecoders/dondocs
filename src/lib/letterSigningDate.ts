import type { DocumentData } from '@/types/document';

export function canDeferLetterDate(docType: string): boolean {
  return docType === 'naval_letter' || docType === 'standard_letter' || docType === 'multiple_address_letter';
}

export function leavesDateForSigning(docType: string, data: Partial<Pick<DocumentData, 'dateAtSigning'>>): boolean {
  return data.dateAtSigning === true && canDeferLetterDate(docType);
}
