import type { DocumentData, Paragraph } from '@/types/document';

export const replyContactTypes = new Set(['naval_letter', 'standard_letter', 'multiple_address_letter']);

/** SECNAV M-5216.5 §2-1(1)(d). Keep reply contacts separate from marking contacts. */
export function withReplyContact<T extends { docType: string; formData: Partial<DocumentData>; paragraphs: Paragraph[] }>(store: T): T {
  if (!replyContactTypes.has(store.docType)) return store;
  const { replyContactName, replyContactPhone, replyContactEmail } = store.formData;
  const details = [replyContactName, replyContactPhone, replyContactEmail]
    .map(value => value?.trim().replace(/\s+/g, ' ')).filter(Boolean).join(', ');
  if (!details) return store;
  return { ...store, paragraphs: [...store.paragraphs, { level: 0, text: `Point of contact: ${details}.` }] };
}
