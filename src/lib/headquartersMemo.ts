import { toTitleCase } from './titleCase';

const CONTINUATION_FOOTER_TYPES = new Set(['standard_memorandum', 'executive_memorandum', 'information_memorandum']);

export function usesExecutiveMemoNumbering(docType: string): boolean {
  return CONTINUATION_FOOTER_TYPES.has(docType) || docType === 'action_memorandum';
}

export function usesHeadquartersContinuationFooter(docType?: string): boolean {
  return docType !== undefined && CONTINUATION_FOOTER_TYPES.has(docType);
}

/** An indented line is a runover of the preceding addressee. */
export function headquartersRecipients(value?: string): string[][] {
  const recipients: string[][] = [];
  for (const line of value?.split(/\r\n?|\n/) ?? []) {
    if (!line.trim()) continue;
    if (/^\s/.test(line) && recipients.length) recipients.at(-1)!.push(line.trim());
    else recipients.push([line.trim()]);
  }
  return recipients;
}

const DON_INITIALISMS = new Set(['ACMC', 'CMC', 'CNO', 'DON', 'HQDON', 'HQMC', 'OSD', 'SECNAV', 'UNSECNAV', 'USMC', 'VCNO']);

export function headquartersDistributionTitle(value: string): string {
  if (value !== value.toUpperCase()) return toTitleCase(value);
  // All-caps action addressees are common. Keep recognizable DON titles and
  // initialisms while changing the ordinary words to the required title case.
  const recased = value.replace(/[A-Z]+/g, word => DON_INITIALISMS.has(word) ? word : word.toLowerCase());
  return toTitleCase(recased);
}
