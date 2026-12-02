import { composeSenderSymbol } from '@/services/latex/senderSymbol';
import type { DocumentData } from '@/types/document';

const STANDARD_LETTERS = new Set(['naval_letter', 'standard_letter', 'multiple_address_letter']);
const DESIGNATORS = new Map([
  ['confidential', 'C'], ['secret', 'S'], ['top_secret', 'TS'], ['top_secret_sci', 'TS'],
]);
export const usesClassifiedLetterSerial = (docType: string): boolean => STANDARD_LETTERS.has(docType);

/** Check the identification line the standard-letter renderers will print. */
export function classifiedLetterSerialIssue(
  docType: string,
  data: Partial<Pick<DocumentData, 'officeCode' | 'serial'>>,
  level: string,
): string | undefined {
  const designator = DESIGNATORS.get(level);
  if (!designator || !usesClassifiedLetterSerial(docType)) return;
  if (!data.serial?.trim()) return `Enter the activity-assigned serial number with the ${designator} designator.`;

  const senderSymbol = composeSenderSymbol(data.officeCode, data.serial);
  const mark = /^Ser +[^/\r\n]*[^/\s]\/([A-Z]+)\d+$/i.exec(senderSymbol)?.[1];
  if (mark?.toUpperCase() !== designator) {
    return `Use the ${designator} designator between the slash and the serial number, as in Code 13/${designator}20.`;
  }
}
