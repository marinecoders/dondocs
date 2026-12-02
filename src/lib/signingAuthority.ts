import type { DocTypeConfig, DocumentData } from '@/types/document';

export type SigningCapacity = 'regular' | 'byTitle' | 'byDirection' | 'acting';

export interface SigningAuthority {
  byTitle?: boolean;
  byDirection?: boolean;
  byDirectionAuthority?: string;
  sigTitle?: string;
  acting?: boolean;
  /** Title of a temporarily replaced official who signs by title, e.g. Deputy.
   *  Separate from sigTitle so a profile's Commanding Officer title does not
   *  leak into a name-only naval-letter block. */
  actingTitle?: string;
}

const ACTING_DOCUMENT_TYPES = new Set([
  'naval_letter', 'standard_letter', 'multiple_address_letter', 'business_letter',
  'same_page_endorsement', 'new_page_endorsement', 'joint_letter', 'joint_memorandum',
  'moa', 'mou', 'mfr', 'mf', 'plain_paper_memorandum', 'letterhead_memorandum',
  'decision_memorandum', 'executive_memorandum', 'executive_correspondence',
  'standard_memorandum', 'action_memorandum',
]);

/** Ch 2 ¶5c–d applies to correspondence; Info Memos have no bottom signature
 *  block (Ch 12 §12-4 ¶4a(7)). Forms and technical publications keep their own rules. */
export function supportsActingSignature(docType: string): boolean {
  return ACTING_DOCUMENT_TYPES.has(docType);
}

/** Older drafts may carry stale flags. Select one printing capacity. */
export function signingCapacity(data: SigningAuthority): SigningCapacity {
  if (data.acting) return 'acting';
  if (data.byTitle) return 'byTitle';
  return data.byDirection ? 'byDirection' : 'regular';
}

export function signingCapacityPatch(value: SigningCapacity) {
  return { acting: value === 'acting', byTitle: value === 'byTitle', byDirection: value === 'byDirection' };
}

/** Plain text; each output engine escapes it for its own context. */
export function signatureAuthorityLine(data: SigningAuthority, allowActing = true): string {
  if (data.acting) return allowActing ? 'Acting' : '';
  if (signingCapacity(data) !== 'byDirection') return '';
  const authority = (data.byDirectionAuthority || '').trim();
  return authority ? `By direction of ${authority}` : 'By direction';
}

export function signaturePosition(data: SigningAuthority, config: DocTypeConfig): string {
  if (config.showSignatureRankTitle !== false) return data.sigTitle || '';
  const capacity = signingCapacity(data);
  if (capacity === 'acting') return (data.actingTitle || '').trim();
  // A named by-direction authority is the pay-and-allowances form and
  // includes the signer's title, as does signing by title itself (Ch 7 ¶14b).
  const needsTitle = capacity === 'byTitle' || (capacity === 'byDirection' && !!data.byDirectionAuthority?.trim());
  return needsTitle ? (data.sigTitle || '').trim() : '';
}

/** Joint memos have their own editor fields. Fall back only for older sessions;
 *  an explicitly cleared memo field must not revive a previous letter's signer. */
export function jointSignatories(data: Partial<DocumentData>, isMemo: boolean) {
  return {
    seniorName: (isMemo ? data.jointMemoSeniorSigName : undefined) ?? data.jointSeniorSigName ?? '',
    seniorTitle: (isMemo ? data.jointMemoSeniorSigTitle : undefined) ?? data.jointSeniorSigTitle ?? '',
    juniorName: (isMemo ? data.jointMemoJuniorSigName : undefined) ?? data.jointJuniorSigName ?? '',
    juniorTitle: (isMemo ? data.jointMemoJuniorSigTitle : undefined) ?? data.jointJuniorSigTitle ?? '',
  };
}
