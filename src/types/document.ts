import { DIRECTIVE_TYPES } from '@/lib/directiveFormats';
import { STAFF_PAPER_TYPES } from '@/lib/staffPapers';
import type { PublicationVolume } from '@/lib/publicationVolume';
import type { PublicationSection } from '@/data/techpub/sections';
import type { ManualFrontMatter } from '@/data/techpub/manualFrontMatter';
import type { Sl3Data } from '@/data/techpub/sl3';
import type { Sl4Data } from '@/data/techpub/sl4';
import type { AdditionalEndorsement } from '@/lib/appendedEndorsement';
import type { BodyTable } from '@/lib/bodyTable';
import type { WordSourceMetadata } from '@/lib/wordSource';

export type DocumentMode = 'compliant' | 'custom';

// Top-level document category: correspondence (letters, memos, etc.) or forms (6105, Page 11, etc.)
export type DocumentCategory = 'correspondence' | 'forms';

// Form types
/** The forms with bespoke editors/generators. Config-driven forms (form.json,
 *  see src/types/formConfig.ts) use their registry id as the form type. */
export type BuiltinFormType = 'navmc_10274' | 'navmc_118_11';
export type FormType = BuiltinFormType | (string & {});

export const FORM_TYPE_LABELS: Record<BuiltinFormType, string> = {
  navmc_10274: 'NAVMC 10274 - Administrative Action',
  navmc_118_11: 'NAVMC 118 (11) - Administrative Remarks (6105)',
};

export function formTypeLabel(type: FormType, title?: string): string {
  return title ?? (Object.hasOwn(FORM_TYPE_LABELS, type) ? FORM_TYPE_LABELS[type as BuiltinFormType] : type);
}

export const FORM_TYPE_CATEGORIES: { category: string; types: BuiltinFormType[] }[] = [
  {
    category: 'Administrative',
    types: ['navmc_10274', 'navmc_118_11'],
  },
];

/** One row of a technical publication's End Item table. The table always
 *  prints six rows -- unused ones stay blank rather than being removed -- and
 *  a seventh item moves the whole list to the back of the cover page. */
export interface EndItem {
  nsn: string;
  tamcn: string;
  id: string;
  model: string;
}

/** MIL-STD-38784C safety callouts. A WARNING covers long-term health hazards,
 *  injury or death; a CAUTION damage to equipment or loss of mission
 *  effectiveness; a NOTE is neither, and may follow what it refers to. */
export type CalloutKind = 'warning' | 'caution' | 'note';

/** One row of a technical publication table, keyed by that table's column
 *  keys. `level` nests a "consisting of" item beneath its parent. */
export interface PublicationTableRow {
  values: Record<string, string>;
  level?: number;
  identificationException?: string;
  openPurchase?: { manufacturer: string; address: string };
}

export interface Reference {
  letter: string;
  title: string;
  url?: string;
}

export type EnclosurePageStyle = 'border' | 'fullpage' | 'fit';

// A durable pointer to enclosure file bytes stored in the IndexedDB `attachments`
// store. Persisted in the serialized session so an enclosure's file survives a
// reload (and travels in a full backup), instead of being dropped to a re-attach.
export interface FileRef {
  id: string; // key into the attachments store
  name: string;
  size: number;
  type: string; // MIME type ('' when the browser didn't provide one)
}

export interface Enclosure {
  title: string;
  /** Absent inherits the cover; an explicit unclassified value does not. */
  marking?: EnclosureMarking;
  file?: {
    name: string;
    size: number;
    data: ArrayBuffer;
  };
  fileRef?: FileRef; // durable handle to `file`'s bytes; set once the file is persisted
  pageStyle?: EnclosurePageStyle; // 'border' = 85% with border, 'fullpage' = full page, 'fit' = fit to margins
  hasCoverPage?: boolean; // If true, add a cover page before the enclosure content
  coverPageDescription?: string; // Optional description text for the cover page
}

export interface EnclosureMarking {
  classLevel: 'unclassified' | 'cui' | 'confidential' | 'secret' | 'top_secret' | 'top_secret_sci' | 'custom';
  customClassification?: string;
  cuiCategory?: string;
  cuiDissemination?: string;
}

export type PortionMarking = 'U' | 'CUI' | 'FOUO' | 'C' | 'S' | 'TS';

export interface Paragraph {
  /** Owning section of a structured technical volume; body assets remain native. */
  volumeSectionId?: string;
  /** Stable native editing identity, separate from publication cross-references. */
  id?: string;
  referenceId?: string;
  tableFootnotes?: { id: string; text: string }[];
  publicationSection?: PublicationSection;
  text: string;
  bodyTable?: BodyTable;
  level: number;
  header?: string; // Optional paragraph heading (underlined per Ch 7 ¶13d)
  /** A technical publication paragraph may carry one of its fixed tables; the
   *  key names which. Absent on correspondence, which has none. */
  tableKey?: string;
  tableIdentifierMode?: 'stock' | 'software';
  /** Renders as a safety callout rather than a numbered paragraph. WARNING is
   *  risk to people, CAUTION risk to equipment, NOTE neither. */
  callout?: CalloutKind;
  /** A procedural step. Its carry-over lines block under the first letter of
   *  the step rather than returning to the margin (MIL-STD-38784C 4.7.11.5.3). */
  procedure?: boolean;
  /** Starts an appendix, lettered in order; the heading is its title. Pages
   *  number A-1, A-2 and paragraph numbers restart (MIL-STD-38784C 4.7.4.1.4). */
  appendix?: boolean;
  /** A figure: an image placed in the body, numbered in order, titled by the
   *  paragraph's text ("Figure 1. Rail alignment"). The image lives in the
   *  attachments store; `fileRef` is its durable handle. */
  figure?: { fileRef?: FileRef; name?: string; type?: string; width?: number; height?: number; portionMarking?: PortionMarking; placement?: 'body'; altText?: string };
  portionMarking?: PortionMarking;
}

export interface CopyTo {
  text: string;
}

export interface Distribution {
  text: string;
}

export interface SignatureImage {
  name: string;
  size: number;
  data: string; // Materialized PNG bytes; persisted assets keep this empty.
  fileRef?: FileRef;
}

// Signature type: 'none' = just typed name, 'image' = uploaded signature image, 'digital' = empty field for CAC/digital signing
export type SignatureType = 'none' | 'image' | 'digital';

export interface Profile {
  department?: string;
  unitLine1: string;
  unitLine2: string;
  unitAddress: string;
  ssic: string;
  from: string;
  sigFirst: string;
  sigMiddle: string;
  sigLast: string;
  sigRank: string;
  sigTitle: string;
  officeCode?: string;
  byTitle?: boolean;
  byDirection?: boolean;
  byDirectionAuthority?: string;
  acting?: boolean;
  actingTitle?: string;
  cuiControlledBy?: string;
  pocEmail?: string;
  signatureImage?: SignatureImage;
  signatureType?: SignatureType;
}

export interface CoordinationEntry {
  office: string;
  contact: string;
  phone: string;
  date: string;
  position: string;
}

export interface DocumentData {
  volume?: PublicationVolume;
  /** Exact source Word file, retained independently of editable imported content. */
  wordSource?: WordSourceMetadata;
  manualFrontMatter?: ManualFrontMatter;
  publicationSigningDate?: string;
  publicationClosedDates?: string;
  // Document type
  docType: string;

  // Font settings
  fontSize: string;
  fontFamily: string;

  // Page settings
  pageNumbering: string;
  startingPageNumber: number;
  // Endorsements continue the basic letter's sequences rather than opening
  // their own: the reference sequence of letters (SECNAV M-5216.5 Ch 9 ¶3),
  // the enclosure sequence of numbers (Ch 9 ¶4), and the page numbers
  // (Fig 9-2 ¶1). The basic letter is a separate document, so the user
  // supplies where this one picks up. See `referenceStartIndex` /
  // `enclosureStartNumber` in lib/endorsement.ts.
  startingReferenceLetter?: string;
  startingEnclosureNumber?: number;

  // Letterhead
  stationerySize?: import('@/lib/stationery').StationerySize;
  letterheadMode?: 'full' | 'title-only' | 'preprinted' | 'plain';
  windowEnvelope?: import('@/lib/windowEnvelope').WindowEnvelopeLayout;
  directiveNumber?: string;
  directiveCancellation?: string;
  directiveChangeNumber?: string;
  directiveReports?: string;
  staffApprovedBy?: string;
  staffDecisionOptions?: string;
  staffDecisionOfficials?: string;
  staffDecisionStyle?: 'single' | 'choose_one' | 'independent';
  coordinationEntries?: CoordinationEntry[];
  coordinationComments?: string;
  coordinationLayout?: 'secnav' | 'hqmc';
  letterheadStandard?: 'don' | 'dla';
  department: string;
  unitLine1: string;
  unitLine2: string;
  unitAddress: string;
  sealType: string;
  letterheadColor: 'blue' | 'black';

  // Document identification
  ssic: string;
  serial: string;
  date: string;

  // Addressing
  from: string;
  to: string;
  via: string;
  subject: string;
  /** Technical publication cover: the equipment this publication covers.
   *  Two lines at most. Empty for correspondence. */
  nomenclature?: string;
  /** SL-3 inventory content; shared publication metadata remains above. */
  sl3?: Sl3Data;
  sl4?: Sl4Data;
  /** Which I-Type this is; defaults to a Modification Instruction. */
  publicationType?: 'MI' | 'SI' | 'TI' | 'LI';
  /** The office that controls the publication; closes the signature block
   *  and the cover's Controlled by line. */
  controllingOffice?: string;
  /** URGENT modification instructions must complete inside a year; NORMAL ones
   *  run a year by default and say nothing. */
  miUrgency?: 'urgent' | 'normal';
  /** Completion date an URGENT instruction must give. */
  miCompletionDate?: string;
  /** Short Title from the PCN request, e.g. "XI 12345A-12/1". Runs in the
   *  header of every page. */
  shortTitle?: string;
  /** Publication Control Number, printed in the cover footer only. */
  pcn?: string;
  /** Supersedure notice, when this publication replaces an earlier one. */
  supersedure?: string;
  /** The technical data is export-restricted, which adds the Arms Export
   *  Control Act warning between the distribution statement and the
   *  destruction notice. */
  exportRestricted?: boolean;

  // Endorsements only (same_page_endorsement, new_page_endorsement)
  // Per SECNAV M-5216.5 Ch 9 §2.1.b -- endorsement line format is:
  //   "[ORDINAL] ENDORSEMENT on [basic letter id]"
  // where ORDINAL is the word ordinal (FIRST, SECOND, THIRD, ...) for
  // the endorsement's position in the routing chain. Both fields are
  // populated by dedicated UI in AddressingSection that only renders
  // for endorsement doc types. The generators read them directly
  // (with regex fallback to subject for sessions saved before this
  // structured-fields migration).
  endorsementOrdinal?: string;
  basicLetterId?: string;

  // The basic letter this endorsement is written on, uploaded as a PDF so the
  // exported endorsement can be assembled after it (SECNAV M-5216.5 Ch 9 — the
  // endorsement continues the basic letter's page numbers, so the letter reads
  // first). Stored like an enclosure file: bytes live in the attachments
  // store, only `basicLetterFileRef` is serialized, and `basicLetterFile.data`
  // is rehydrated from it on load. Endorsement doc types only.
  basicLetterFile?: {
    name: string;
    size: number;
    data: ArrayBuffer;
  };
  basicLetterFileRef?: FileRef;

  // Signature
  sigFirst: string;
  sigMiddle: string;
  sigLast: string;
  sigRank: string;
  sigTitle: string;
  officeCode: string;
  byTitle?: boolean;
  byDirection: boolean;
  byDirectionAuthority: string;
  acting?: boolean;
  actingTitle?: string;
  /** Each party independently signs in an acting capacity on dual-signature documents. */
  seniorActing?: boolean;
  juniorActing?: boolean;
  /** Word places the shared uploaded image on this party only. */
  signatureImageSigner?: 'junior' | 'senior';
  signatureImage?: SignatureImage;
  signatureType?: SignatureType;

  // Acknowledgement endorsement — an appointment letter usually carries the
  // appointee's acknowledgement on its own sheet: the appointing officer signs,
  // a rule divides the page, the appointee endorses back below it. Both halves
  // are written at once, so the endorsement keeps its own addressees, body, and
  // signer rather than reusing the letter's. Addressees default to inverting
  // the letter. See src/lib/appendedEndorsement.ts.
  appendEndorsement?: boolean;
  dateAtSigning?: boolean;
  appendEndorsementOnNewPage?: boolean;
  wordCopyToNewPage?: boolean;
  replyContactName?: string;
  replyContactPhone?: string;
  replyContactEmail?: string;
  additionalEndorsements?: AdditionalEndorsement[];
  endorsementFrom?: string;
  endorsementTo?: string;
  /** One paragraph per line; numbered like any endorsement body. */
  endorsementBody?: string;
  endorsementSigFirst?: string;
  endorsementSigMiddle?: string;
  endorsementSigLast?: string;
  /** Distinct from the letter's own serial/date: the appointee signs later. */
  endorsementSerial?: string;
  endorsementDate?: string;

  // Classification
  classLevel: string;
  customClassification: string;
  classifiedBy: string;
  classificationBasis?: 'original' | 'derivative';
  derivedFrom: string;
  declassifyOn: string;
  classReason: string;
  classifiedPocEmail: string;

  // CUI
  cuiControlledBy: string;
  cuiCategory: string;
  cuiDissemination: string;
  /** Author-confirmed cover-only transmittal wording; never changes source markings. */
  cuiTransmittalNote?: boolean;
  cuiDistStatement: string;
  /** Fill-ins for Distribution Statements B through F on a technical
   *  publication (DoDI 5230.24): why distribution is restricted, and the date
   *  of that determination. The controlling office is `controllingOffice`. */
  distReason?: string;
  distDate?: string;
  pocEmail: string;

  // MOA/MOU fields
  seniorCommandName: string;
  seniorSSIC: string;
  seniorSerial: string;
  seniorDate: string;
  seniorSigName: string;
  seniorSigRank: string;
  seniorSigTitle: string;
  juniorCommandName: string;
  juniorSSIC: string;
  juniorSerial: string;
  juniorDate: string;
  juniorSigName: string;
  juniorSigRank: string;
  juniorSigTitle: string;
  moaSubject: string;

  // Joint Letter fields
  jointSeniorName: string;
  jointSeniorZip: string;
  jointSeniorCode: string;
  jointSeniorFrom: string;
  jointSeniorSigName: string;
  jointSeniorSigTitle: string;
  jointJuniorName: string;
  jointJuniorZip: string;
  jointJuniorCode: string;
  jointJuniorSSIC: string;
  jointJuniorSerial: string;
  jointJuniorDate: string;
  jointJuniorSigName: string;
  jointJuniorSigTitle: string;
  jointJuniorFrom: string;
  jointCommonLocation: string;
  /** Optional middle cosigner, qualified for three-command joint letters. */
  jointAdditionalCommands?: import('@/lib/jointLetterCommands').JointLetterCommand[];
  jointTo: string;
  jointSubject: string;

  // Joint Memorandum fields
  jointMemoSeniorFrom: string;
  jointMemoSeniorSigName: string;
  jointMemoSeniorSigTitle: string;
  jointMemoJuniorFrom: string;
  jointMemoJuniorSigName: string;
  jointMemoJuniorSigTitle: string;

  // Body
  body: string;

  // In reply to
  inReplyTo: boolean;
  inReplyToText: string;

  // Hyperlinks
  includeHyperlinks: boolean;

  // Continuation subject on page 2+
  showSubjectOnContinuation: boolean;
  businessEnclosuresCountOnly?: boolean;
  businessSeparateMailing?: string;
  businessAttention?: string;
  businessSubjectOnly?: boolean;
  mfrFileCopy?: boolean;
  /** Ch 9 lets a same-page endorsement omit the subject when the whole page is
   *  photocopied. Omitting is the norm, so this is opt-in. */
  includeEndorsementSubject: boolean;

  // Underline subject line in generated PDF/DOCX
  underlineSubject: boolean;

  // Business letter fields (compliance-driven)
  salutation: string;
  complimentaryClose: string;

  // Executive memo fields (Ch 12)
  memorandumFor: string;       // "MEMORANDUM FOR" addressee
  attnLine: string;            // Optional ATTN: line
  throughLine: string;         // Optional THROUGH: line
  coordination: string;        // COORDINATION: section (Action/Info memos)
  preparedBy: string;          // Prepared By: line (Action/Info memos)
}

export interface DocTypeConfig {
  letterhead: boolean;
  ssic: boolean;
  fromTo: boolean;
  via: boolean;
  memoHeader: boolean;
  headquartersMemo?: boolean;
  signature: 'abbrev' | 'full' | 'dual';
  uiMode: 'standard' | 'moa' | 'joint' | 'joint_memo' | 'memo' | 'business' | 'executive';
  // Optional flags for special document types
  dateOnly?: boolean;           // Show only date field (no SSIC/Serial) - for business letters
  recipientAddress?: boolean;   // Show multi-line "To" address (no "From") - for business letters
  regulations: {
    fontSize: string;
    fontSizeOptions?: string[];    // Allowed sizes in compliant mode (e.g., ['10pt', '11pt', '12pt'])
                                   // When absent, defaults to [fontSize] (locked to one value)
    fontFamily: string;
    fontFamilyRequired?: boolean;  // true = lock to fontFamily in compliant mode (Ch 12 exec docs)
                                   // When absent/false = font family is RECOMMENDED, not required
    /** Governing publication. Defaults to SECNAV M-5216.5, which governs all
     *  correspondence; technical publications answer to a different standard. */
    authority?: string;
    ref: string;
  };
  // Layout fields — single source of truth for both PDF and DOCX generators
  showSignatureRankTitle?: boolean;    // default true — false for name-only signatures
  signatureSpacing?: '36pt' | '48pt'; // default '48pt' — '36pt' for memos
  memoTitle?: string;                  // centered memo header text (e.g., 'MEMORANDUM')
  skipSubject?: boolean;               // default false — true omits Subj: row in address block
  topSpacing?: string;                 // extra top spacing (e.g., '1in') for non-letterhead docs
  subjectPrefix?: string;              // prefix before subject in body (e.g., 'SUBJECT: ')
  hasDecisionBlock?: boolean;          // default false — true adds APPROVE/DISAPPROVE block
  publication?: true;                  // Uses the native publication renderers and content model.
  enclosureLabel?: 'corner' | 'footer'; // default 'corner' — "Enclosure (1)" bottom right (SECNAV);
                                       // 'footer' — "Enclosure 1" centred above the page number (MIL-STD-38784C)
  // Optional field indicators — shown in compliant mode to note "not required" per SECNAV
  optionalLetterhead?: boolean;        // true = letterhead shown but marked "(optional)" in compliant mode
  optionalSSIC?: boolean;              // true = SSIC shown but marked "(optional)" in compliant mode
  // Compliance restrictions (used in compliant mode)
  compliance: {
    numberedParagraphs: boolean;     // false = no numbered paragraphs (business letters)
    numberedSubparagraphs?: boolean;
    allowReferences: boolean;        // false = no formal references section (business letters)
    allowEnclosures: boolean;        // false = no formal enclosures section
    requiresSalutation: boolean;     // true = needs "Dear Mr./Ms.:" (business letters)
    requiresComplimentaryClose: boolean; // true = needs "Sincerely," (business letters)
    dualSignature: boolean;          // true = two signature blocks (MOA/MOU/Joint)
    dateFormat: 'military' | 'spelled'; // 'military' = "4 Jan 26", 'spelled' = "January 4, 2026"
  };
}

// Default compliance settings for most document types
const DEFAULT_COMPLIANCE = {
  numberedParagraphs: true,
  allowReferences: true,
  allowEnclosures: true,
  requiresSalutation: false,
  requiresComplimentaryClose: false,
  dualSignature: false,
  dateFormat: 'military' as const,
};

// Business letter compliance (Ch 11) - no numbered paragraphs or formal reference block
const BUSINESS_COMPLIANCE = {
  numberedParagraphs: false,
  allowReferences: false,  // Mentioned in body only
  allowEnclosures: false,
  requiresSalutation: true,
  requiresComplimentaryClose: true,
  dualSignature: false,
  dateFormat: 'spelled' as const,  // "January 4, 2026" format
};

// Dual signature compliance (MOA/MOU/Joint)
const DUAL_SIGNATURE_COMPLIANCE = {
  ...DEFAULT_COMPLIANCE,
  dualSignature: true,
};

// Executive correspondence compliance (Ch 12) - bullets not numbered paragraphs, uses "Attachments:" not "Encl:"
const EXECUTIVE_COMPLIANCE = {
  numberedParagraphs: false,     // Uses bullets per Ch 12 ¶4.3a(2)
  allowReferences: false,        // Avoided for principal signatures per Ch 12 ¶2m
  allowEnclosures: true,         // Chapter 12 uses attachment notation after the body
  requiresSalutation: false,
  requiresComplimentaryClose: false,
  dualSignature: false,
  dateFormat: 'spelled' as const,  // Executive uses spelled date
};

const DIRECTIVE_CONFIG: DocTypeConfig = {
  letterhead: true, ssic: true, fromTo: true, via: false, memoHeader: false,
  signature: 'abbrev', uiMode: 'standard', showSignatureRankTitle: false,
  regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '12pt'], fontFamily: 'courier', fontFamilyRequired: true, authority: 'MCO 5215.1K', ref: 'Chapters 1–3' },
  compliance: DEFAULT_COMPLIANCE,
};

const SECNAV_DIRECTIVE_CONFIG: DocTypeConfig = {
  ...DIRECTIVE_CONFIG,
  regulations: { fontSize: '12pt', fontFamily: 'courier', fontFamilyRequired: true, authority: 'SECNAV M-5215.1', ref: 'Appendix D' },
};

const STAFF_PAPER_CONFIG: DocTypeConfig = {
  letterhead: false, ssic: false, fromTo: false, via: false, memoHeader: false, signature: 'abbrev', uiMode: 'memo',
  regulations: { fontSize: '12pt', fontFamily: 'times', authority: 'MCO 5216.20B', ref: 'Chapter 13, section 10' },
  compliance: { ...DEFAULT_COMPLIANCE, allowReferences: false, allowEnclosures: false },
};

export const DOC_TYPE_CONFIG: Record<string, DocTypeConfig> = {
  marine_corps_order: DIRECTIVE_CONFIG,
  marine_corps_bulletin: DIRECTIVE_CONFIG,
  secnav_instruction: SECNAV_DIRECTIVE_CONFIG,
  secnav_notice: SECNAV_DIRECTIVE_CONFIG,
  change_transmittal: SECNAV_DIRECTIVE_CONFIG,
  position_decision_paper: { ...STAFF_PAPER_CONFIG, compliance: { ...STAFF_PAPER_CONFIG.compliance, allowReferences: true } },
  information_paper: STAFF_PAPER_CONFIG,
  coordination_page: {
    ...STAFF_PAPER_CONFIG,
    regulations: { ...STAFF_PAPER_CONFIG.regulations, authority: 'SECNAV M-5216.5 / MCO 5216.20B', ref: 'Figures 12-13 / 13-8' },
    compliance: { ...STAFF_PAPER_CONFIG.compliance, numberedParagraphs: false },
  },
  naval_letter: {
    letterhead: true, ssic: true, fromTo: true, via: true, memoHeader: false, signature: 'abbrev', uiMode: 'standard',
    showSignatureRankTitle: false, // Per SECNAV Ch 7 ¶14a(2): abbreviated name only, NO rank, NO title
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 7' },
    compliance: DEFAULT_COMPLIANCE,
  },
  standard_letter: {
    letterhead: false, ssic: true, fromTo: true, via: true, memoHeader: false, signature: 'abbrev', uiMode: 'standard',
    showSignatureRankTitle: false,
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 7' },
    compliance: DEFAULT_COMPLIANCE,
  },
  business_letter: {
    letterhead: true, ssic: true, fromTo: false, via: false, memoHeader: false, signature: 'full', uiMode: 'business',
    recipientAddress: true,
    subjectPrefix: 'SUBJECT: ',
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 11' },
    compliance: { ...BUSINESS_COMPLIANCE, numberedSubparagraphs: true, allowEnclosures: true },
  },
  multiple_address_letter: {
    letterhead: true, ssic: true, fromTo: true, via: true, memoHeader: false, signature: 'abbrev', uiMode: 'standard',
    showSignatureRankTitle: false,
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 8' },
    compliance: DEFAULT_COMPLIANCE,
  },
  joint_letter: {
    letterhead: true, ssic: true, fromTo: true, via: false, memoHeader: false, signature: 'dual', uiMode: 'joint',
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 7' },
    compliance: DUAL_SIGNATURE_COMPLIANCE,
  },
  // Endorsements number their paragraphs. The rule is Ch 7 ¶13a
  // (Correspondence Format) -- "Identify all paragraphs or subparagraphs with a
  // number or letter" -- which an endorsement inherits by being
  // letter-formatted: Ch 9 sets only the endorsement line, addressees and
  // signature, and states no paragraph rule of its own. Figs 9-1 and 9-2 settle
  // it directly, both showing a numbered body (9-1 numbers even its single
  // paragraph). Where this manual wants paragraphs unnumbered it says so in
  // those words (Ch 11 ¶6, Ch 12 ¶3.2c(2)); Ch 9 has no such sentence, and its
  // only "do not number" is for Via addressees.
  //
  // These rendered unnumbered because Ch 9's "continue the sequence" language
  // was read as a paragraph rule. It never is: ¶3 continues a sequence of
  // *letters* (references), ¶4 a sequence of *numbers* (enclosures), and
  // Fig 9-2's own first paragraph continues *page* numbers.
  same_page_endorsement: {
    letterhead: false, ssic: false, fromTo: true, via: true, memoHeader: false, signature: 'abbrev', uiMode: 'standard',
    showSignatureRankTitle: false, // Endorsements use abbreviated name only per Ch 9
    skipSubject: true,
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 9' },
    compliance: DEFAULT_COMPLIANCE,
  },
  new_page_endorsement: {
    letterhead: true, ssic: true, fromTo: true, via: true, memoHeader: false, signature: 'abbrev', uiMode: 'standard',
    showSignatureRankTitle: false, // Endorsements use abbreviated name only per Ch 9
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 9' },
    compliance: DEFAULT_COMPLIANCE,
  },
  mfr: {
    letterhead: true, ssic: true, fromTo: false, via: false, memoHeader: true, signature: 'abbrev', uiMode: 'memo',
    signatureSpacing: '36pt', memoTitle: 'MEMORANDUM FOR THE RECORD',
    optionalLetterhead: true,  // Ch 10 ¶1: "plain paper acceptable", letterhead NOT required
    optionalSSIC: true,        // Ch 10 ¶1: "identification symbols are not required"
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 10' },
    compliance: DEFAULT_COMPLIANCE,
  },
  plain_paper_memorandum: {
    letterhead: false, ssic: true, optionalSSIC: true, fromTo: true, via: true, memoHeader: true, signature: 'abbrev', uiMode: 'memo',
    showSignatureRankTitle: false, signatureSpacing: '36pt', memoTitle: 'MEMORANDUM', topSpacing: '1in',
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 10 ¶3' },
    compliance: DEFAULT_COMPLIANCE,
  },
  letterhead_memorandum: {
    letterhead: true, ssic: true, fromTo: true, via: false, memoHeader: true, signature: 'abbrev', uiMode: 'memo',
    showSignatureRankTitle: false, signatureSpacing: '36pt', memoTitle: 'MEMORANDUM',
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 10 ¶4' },
    compliance: DEFAULT_COMPLIANCE,
  },
  decision_memorandum: {
    letterhead: false, ssic: false, fromTo: true, via: false, memoHeader: true, signature: 'abbrev', uiMode: 'memo',
    showSignatureRankTitle: false, signatureSpacing: '36pt', memoTitle: 'DECISION MEMORANDUM', topSpacing: '1in', hasDecisionBlock: true,
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 10 ¶5' },
    compliance: DEFAULT_COMPLIANCE,
  },
  executive_memorandum: {
    letterhead: true, ssic: false, fromTo: false, via: false, memoHeader: false, signature: 'full', uiMode: 'executive', headquartersMemo: true,
    topSpacing: '1in',
    regulations: { fontSize: '12pt', fontFamily: 'times', fontFamilyRequired: true, ref: 'Ch 12 ¶2' },
    compliance: { ...EXECUTIVE_COMPLIANCE, allowReferences: true },
  },
  moa: {
    letterhead: true, ssic: true, fromTo: false, via: false, memoHeader: false, signature: 'dual', uiMode: 'moa',
    optionalLetterhead: true,  // Ch 10 ¶6c: "Both commands or plain bond" — letterhead not required
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 10 ¶6' },
    compliance: DUAL_SIGNATURE_COMPLIANCE,
  },
  mou: {
    letterhead: true, ssic: true, fromTo: false, via: false, memoHeader: false, signature: 'dual', uiMode: 'moa',
    optionalLetterhead: true,  // Ch 10 ¶6c: "Both commands or plain bond" — letterhead not required
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 10 ¶6' },
    compliance: DUAL_SIGNATURE_COMPLIANCE,
  },
  joint_memorandum: {
    letterhead: true, ssic: true, fromTo: true, via: false, memoHeader: true, signature: 'dual', uiMode: 'joint_memo',
    memoTitle: 'JOINT MEMORANDUM',
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 12' },
    compliance: DUAL_SIGNATURE_COMPLIANCE,
  },
  mf: {
    letterhead: true, ssic: true, fromTo: false, via: false, memoHeader: true, signature: 'abbrev', uiMode: 'memo',
    memoTitle: 'MEMORANDUM FOR',
    optionalLetterhead: true,  // Ch 10 ¶2: Form-based (OPNAV 5215/144A/B), letterhead not required
    regulations: { fontSize: '12pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times', ref: 'Ch 10' },
    compliance: DEFAULT_COMPLIANCE,
  },
  executive_correspondence: {
    letterhead: true, ssic: false, fromTo: false, via: false, memoHeader: false, signature: 'full', uiMode: 'business',
    dateOnly: true, recipientAddress: true, topSpacing: '1in',
    subjectPrefix: 'SUBJECT: ',
    regulations: { fontSize: '12pt', fontFamily: 'times', fontFamilyRequired: true, ref: 'Ch 12' },
    compliance: { ...BUSINESS_COMPLIANCE, allowEnclosures: true },
  },
  standard_memorandum: {
    headquartersMemo: true,
    letterhead: true, ssic: false, fromTo: false, via: false, memoHeader: false, signature: 'full', uiMode: 'executive',
    topSpacing: '1in', // Achieves 2" top margin (1" geometry + 1" extra) per Ch 12 ¶2b
    regulations: { fontSize: '12pt', fontFamily: 'times', fontFamilyRequired: true, ref: 'Ch 12 ¶2' },
    compliance: { ...EXECUTIVE_COMPLIANCE, allowReferences: true },
  },
  action_memorandum: {
    letterhead: true, ssic: false, fromTo: false, via: false, memoHeader: false, signature: 'full', uiMode: 'executive',
    topSpacing: '1in',
    regulations: { fontSize: '12pt', fontFamily: 'times', fontFamilyRequired: true, ref: 'Ch 12 ¶3' },
    compliance: EXECUTIVE_COMPLIANCE,
  },
  information_memorandum: {
    letterhead: true, ssic: false, fromTo: false, via: false, memoHeader: false, signature: 'abbrev', uiMode: 'executive',
    topSpacing: '1in',
    regulations: { fontSize: '12pt', fontFamily: 'times', fontFamilyRequired: true, ref: 'Ch 12 ¶4' },
    compliance: EXECUTIVE_COMPLIANCE,
  },
  // I-Type (Instructional) technical publication -- MI/SI/TI/LI. A directive
  // to the fleet rather than correspondence: no From/To, no Via, identified by
  // a PCN rather than an SSIC, and authenticated rather than signed off.
  // MIL-DTL-28999D governs I-Type content; MIL-STD-38784C supplies general format.
  sl3: {
    letterhead: false, ssic: false, fromTo: false, via: false, memoHeader: false,
    signature: 'full', uiMode: 'memo', showSignatureRankTitle: true, topSpacing: '1in',
    publication: true,
    regulations: { fontSize: '10pt', fontSizeOptions: ['10pt'], fontFamily: 'times', fontFamilyRequired: true,
      authority: 'MCO 5215.17D / MIL-STD-38784C', ref: 'SL-3' },
    compliance: DEFAULT_COMPLIANCE,
  },
  sl4: {
    letterhead: false, ssic: false, fromTo: false, via: false, memoHeader: false,
    signature: 'full', uiMode: 'memo', showSignatureRankTitle: true, topSpacing: '1in',
    publication: true,
    regulations: { fontSize: '10pt', fontSizeOptions: ['10pt'], fontFamily: 'times', fontFamilyRequired: true,
      authority: 'MCO 5215.17D / MIL-STD-38784C', ref: 'SL-4' },
    compliance: DEFAULT_COMPLIANCE,
  },
  tm_ietm_front_matter: {
    letterhead: false, ssic: false, fromTo: false, via: false, memoHeader: false,
    signature: 'full', uiMode: 'memo', showSignatureRankTitle: true, topSpacing: '1in', publication: true,
    regulations: { fontSize: '10pt', fontSizeOptions: ['10pt'], fontFamily: 'times', fontFamilyRequired: true,
      authority: 'MCO 5215.17D / MIL-STD-38784C', ref: '§4.9.1' },
    compliance: DEFAULT_COMPLIANCE,
  },
  technical_volume: {
    letterhead: false, ssic: false, fromTo: false, via: false, memoHeader: false,
    signature: 'full', uiMode: 'memo', publication: true,
    regulations: { fontSize: '10pt', fontSizeOptions: ['10pt', '11pt', '12pt'], fontFamily: 'times',
      authority: 'Structured volume authoring', ref: 'Chapters and appendices' },
    compliance: { ...DEFAULT_COMPLIANCE, numberedParagraphs: false, allowReferences: false, allowEnclosures: false },
  },
  i_type: {
    letterhead: false, ssic: false, fromTo: false, via: false, memoHeader: false,
    signature: 'full', uiMode: 'memo', showSignatureRankTitle: true, topSpacing: '1in',
    publication: true,
    enclosureLabel: 'footer',
    regulations: {
      fontSize: '12pt', fontSizeOptions: ['12pt'], fontFamily: 'times', fontFamilyRequired: true,
      authority: 'MIL-DTL-28999D(MC) / MIL-STD-38784C', ref: '\u00a73 / \u00a74.7',
    },
    compliance: DEFAULT_COMPLIANCE,
  },
};

// Labels for document types visible in the UI
export const DOC_TYPE_LABELS: Record<string, string> = {
  marine_corps_order: 'Marine Corps Order',
  marine_corps_bulletin: 'Marine Corps Bulletin',
  secnav_instruction: 'SECNAV Instruction',
  secnav_notice: 'SECNAV Notice',
  change_transmittal: 'Change Transmittal',
  position_decision_paper: 'HQMC Position/Decision Paper',
  information_paper: 'HQMC Information Paper',
  coordination_page: 'Coordination Page',
  naval_letter: 'Naval Letter (on letterhead)',
  standard_letter: 'Standard Letter (plain paper)',
  business_letter: 'Business Letter',
  multiple_address_letter: 'Multiple Address Letter',
  joint_letter: 'Joint Letter',
  same_page_endorsement: 'Same-Page Endorsement',
  new_page_endorsement: 'New-Page Endorsement',
  mfr: 'Memorandum for the Record (MFR)',
  plain_paper_memorandum: 'Plain Paper Memorandum',
  letterhead_memorandum: 'Letterhead Memorandum',
  decision_memorandum: 'Decision Memorandum',
  executive_memorandum: 'Executive Memorandum',
  moa: 'Memorandum of Agreement (MOA)',
  mou: 'Memorandum of Understanding (MOU)',
  joint_memorandum: 'Joint Memorandum',
  mf: 'Memorandum For',
  executive_correspondence: 'Executive Correspondence',
  standard_memorandum: 'Standard Memorandum (HqDON)',
  action_memorandum: 'Action Memorandum',
  information_memorandum: 'Information Memorandum',
  tm_ietm_front_matter: 'TM/IETM Cover and Signature Pages',
  technical_volume: 'Technical Volume',
  i_type: 'I-Type Instruction (MI/SI/TI/LI)',
  sl3: 'SL-3 Components List',
  sl4: 'SL-4 Repair Parts List',
};

/**
 * Short, scannable type code shown as a chip on each Recents row, using the
 * shorthand a correspondence clerk reads at a glance (LTR / MEMO / END / MFR /
 * MOA …) so a document package stops being a wall of identical file icons.
 */
export const DOC_TYPE_CHIP: Record<string, string> = {
  marine_corps_order: 'MCO',
  marine_corps_bulletin: 'MCBUL',
  secnav_instruction: 'SECNAVINST',
  secnav_notice: 'SECNAVNOTE',
  change_transmittal: 'CHG',
  position_decision_paper: 'PDP',
  information_paper: 'IP',
  coordination_page: 'COORD',
  naval_letter: 'LTR',
  standard_letter: 'LTR',
  business_letter: 'BL',
  multiple_address_letter: 'LTR',
  joint_letter: 'JLTR',
  same_page_endorsement: 'END',
  new_page_endorsement: 'END',
  mfr: 'MFR',
  plain_paper_memorandum: 'MEMO',
  letterhead_memorandum: 'MEMO',
  decision_memorandum: 'MEMO',
  executive_memorandum: 'MEMO',
  moa: 'MOA',
  mou: 'MOU',
  joint_memorandum: 'JMEM',
  mf: 'MF',
  executive_correspondence: 'EXEC',
  standard_memorandum: 'MEMO',
  action_memorandum: 'MEMO',
  information_memorandum: 'MEMO',
  i_type: 'I-TYPE',
  tm_ietm_front_matter: 'TM/IETM',
  technical_volume: 'VOL',
  sl3: 'SL-3',
  sl4: 'SL-4',
};

/** The Recents type chip for a doc type (falls back to a generic code). */
export function docTypeChip(docType: string): string {
  if (docType === 'navmc_10274') return 'AA';
  if (docType === 'navmc_118_11') return '6105';
  return docType === 'form' ? 'FORM' : DOC_TYPE_CHIP[docType] ?? 'DOC';
}

// Categorized document types for the selector UI
export const DOC_TYPE_CATEGORIES: { category: string; types: string[] }[] = [
  {
    category: 'Letters',
    types: ['naval_letter', 'standard_letter', 'business_letter', 'multiple_address_letter', 'joint_letter'],
  },
  {
    category: 'Endorsements',
    types: ['same_page_endorsement', 'new_page_endorsement'],
  },
  {
    category: 'Memoranda',
    types: ['mfr', 'mf', 'plain_paper_memorandum', 'letterhead_memorandum', 'decision_memorandum', 'executive_memorandum', 'joint_memorandum'],
  },
  {
    category: 'Agreements',
    types: ['moa', 'mou'],
  },
  {
    category: 'Executive',
    types: ['executive_correspondence', 'standard_memorandum', 'action_memorandum', 'information_memorandum'],
  },
  {
    category: 'Directives',
    types: [...DIRECTIVE_TYPES],
  },
  {
    category: 'Staff Papers',
    types: [...STAFF_PAPER_TYPES],
  },
  {
    category: 'Technical Publications',
    types: ['i_type', 'sl3', 'sl4', 'tm_ietm_front_matter', 'technical_volume'],
  },
];
