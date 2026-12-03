import { normalizeDate } from '@/lib/dateFormatting';
import { ALL_SERVICE_RANKS } from '@/data/ranks';
import type { DocumentData } from '@/types/document';
import { composeSenderSymbol } from './senderSymbol';

/** Chapter 11 calls for the spelled-out grade. Preserve free-text grades. */
export function businessLetterRank(value: string | undefined): string {
  const grade = value?.trim() ?? '';
  const [abbreviation, suffix] = grade.split(',', 2).map(part => part.trim());
  for (const service of ALL_SERVICE_RANKS) {
    if (suffix && suffix.toUpperCase() !== service.suffix) continue;
    const rank = service.categories.flatMap(category => category.ranks).find(entry =>
      entry.abbrev.toLowerCase() === abbreviation.toLowerCase());
    if (rank) {
      const comma = grade.indexOf(',');
      const qualifications = comma === -1 ? '' : grade.slice(comma + 1).trimStart();
      return qualifications ? `${rank.title}, ${qualifications}` : rank.title;
    }
  }
  return grade;
}

/** The same identification lines appear on the opening and continuation pages. */
export function businessLetterIdentification(data: Partial<DocumentData>) {
  const date = data.date?.trim() ?? '';
  return {
    ssic: data.ssic?.trim() ?? '',
    sender: composeSenderSymbol(data.officeCode, data.serial),
    date: normalizeDate(date, 'spelled') ?? date,
  };
}

export function businessLetterClosing(data: Partial<DocumentData>, enclosureCount: number) {
  return {
    label: enclosureCount === 1 ? 'Enclosure' : 'Enclosures',
    countOnly: data.businessEnclosuresCountOnly === true,
    separateMailing: data.businessSeparateMailing?.trim().replace(/\s+/g, ' ') ?? '',
  };
}

export function businessLetterContinuation(docType: string, data: Partial<DocumentData>): string[] {
  return docType === 'business_letter' ? Object.values(businessLetterIdentification(data)).filter(Boolean) : [];
}
