import { isTechnicalPublication } from '../src/lib/publicationPreflight';
/**
 * What a caller can ask for, and how it becomes a generator store.
 *
 * `DocumentData` carries ~100 fields, most of them specific to one document
 * type. Exposing all of them would make the contract unreadable for an agent
 * and would break every time the app adds a field. So this names the fields a
 * naval letter actually needs, each checked by the schema before it reaches
 * the generator; nothing else gets through.
 *
 * Defaults come from a config file (`defaults.ts`) so an agent does not restate
 * its own unit on every call: the unit is a property of the machine, not of the
 * request.
 */
import type * as z from 'zod';
import type { letterSchema, paragraph } from './letterSchema';
import type { Paragraph } from '../src/types/document';
import { publicationFields, publicationParagraphs, publicationEnclosures, attachment } from './publicationInput';
import { manualFrontMatterFields } from './manualFrontMatterInput';
import { format } from 'date-fns';
import { canonicalizeUnitAddress } from '../src/lib/unitAddress';
import { DOC_TYPE_CONFIG } from '../src/types/document';
import { resolvePageNumbering } from '../src/lib/pageNumbering';
import { isEndorsement, referenceStartIndex } from '../src/lib/endorsement';
import { referenceLetterAt } from '../src/lib/referenceLetters';

export type ParagraphInput = z.infer<typeof paragraph>;

export interface ReferenceInput {
  /** (a), (b) … assigned in order when omitted, which is what a caller expects. */
  letter?: string;
  title: string;
}

export interface EnclosureInput {
  title: string;
}

export interface UnitInput {
  name?: string;
  line1?: string;
  line2?: string;
  /**
   * The mailing address as one string, e.g.
   * "PSC BOX 20004, CAMP LEJEUNE NC 28542-0004".
   * `splitAddressForLetterhead` breaks it into the two letterhead lines, so it
   * must arrive whole rather than as separate city/state/zip fields — an
   * earlier version invented those and the address silently never rendered.
   */
  address?: string;
  /** usmc | navy | dod — the department heading. */
  department?: string;
  /** dow | dod — which seal is drawn. */
  seal?: string;
  letterheadColor?: 'blue' | 'black';
  stationerySize?: import('@/lib/stationery').StationerySize;
  letterheadMode?: 'full' | 'title-only' | 'preprinted' | 'plain';
}

export interface SignatureInput {
  first?: string;
  middle?: string;
  last?: string;
  rank?: string;
  title?: string;
  byTitle?: boolean;
  byDirection?: boolean;
  byDirectionAuthority?: string;
}

export interface PartyInput {
  name: string;
  from?: string;
  code?: string;
  zip?: string;
  ssic?: string;
  serial?: string;
  date?: string;
  signature?: { name: string; rank?: string; title?: string };
}

export type LetterInput = z.infer<typeof letterSchema>;

/** Defaults for the machine — unit, signer, department. */
export interface CompanionDefaults {
  unit?: UnitInput;
  signature?: SignatureInput;
  ssic?: string;
  originatorCode?: string;
}

/**
 * Today, in the format the doc type's chapter prescribes: `8 Aug 26` for a
 * naval letter, `August 8, 2026` for business and executive correspondence
 * (Ch 11, Ch 12). The two patterns mirror `src/components/ui/date-picker.tsx`,
 * which the companion cannot import without dragging in React.
 */
function today(docType: string): string {
  const spelled = DOC_TYPE_CONFIG[docType]?.compliance?.dateFormat === 'spelled';
  return format(new Date(), spelled ? 'MMMM d, yyyy' : 'd MMM yy');
}

/** The store shape the generators consume. */
type CoreStore = Parameters<typeof import('../src/services/latex/generator').generateAllLatexFiles>[0];
export type GeneratorStore = Omit<CoreStore, 'formData'> & { formData: CoreStore['formData'] & Record<string, unknown> };

/**
 * The published docType where it differs from the template the generator loads.
 *
 * `main.tex` resolves the type through `\input{\DocumentType}`, so the value has
 * to name a file in `tex/templates/`. There is no `memorandum.tex`; the app's
 * registry calls it `standard_memorandum`. The published name is unchanged, only
 * the lookup.
 */
export const TEMPLATE_FOR: Record<string, string> = {
  memorandum: 'standard_memorandum',
};

/** The template a published docType loads. Exported so a test can check the
 *  advertised list against the app's registry without restating the mapping. */
export function templateFor(docType: string): string {
  return TEMPLATE_FOR[docType] ?? docType;
}

/** Both flat families for the two parties, from the one published shape. */
function partyFields(input: LetterInput): Record<string, unknown> {
  const p = input.parties;
  if (!p) { return {}; }
  if (p.additional?.length && input.docType !== 'joint_letter') throw new Error('Additional commands are supported only for joint letters.');
  const s = p.senior, j = p.junior;
  return {
    // joint_letter / joint_memorandum
    jointSeniorName: s.name, jointSeniorFrom: s.from ?? input.from ?? '',
    jointSeniorCode: s.code ?? '', jointSeniorZip: s.zip ?? '',
    jointSeniorSigName: s.signature?.name ?? '', jointSeniorSigTitle: s.signature?.title ?? '',
    jointJuniorName: j.name, jointJuniorFrom: j.from ?? '',
    jointJuniorCode: j.code ?? '', jointJuniorZip: j.zip ?? '',
    jointJuniorSSIC: j.ssic ?? '', jointJuniorSerial: j.serial ?? '', jointJuniorDate: j.date ?? '',
    jointJuniorSigName: j.signature?.name ?? '', jointJuniorSigTitle: j.signature?.title ?? '',
    ...(p.additional?.length ? { jointAdditionalCommands: p.additional.map((command, index) => ({ id: `joint-additional-${index}`, name: command.name, location: command.zip ?? '', code: command.code ?? '', ssic: command.ssic ?? '', serial: command.serial ?? '', date: command.date ?? '', from: command.from ?? '', signatureName: command.signature?.name ?? '', signatureTitle: command.signature?.title ?? '', acting: false })) } : {}),
    jointCommonLocation: p.commonLocation ?? '',
    // moa / mou
    seniorCommandName: s.name, juniorCommandName: j.name,
    juniorSSIC: j.ssic ?? '', juniorSerial: j.serial ?? '', juniorDate: j.date ?? '',
    seniorSigName: s.signature?.name ?? '', seniorSigRank: s.signature?.rank ?? '', seniorSigTitle: s.signature?.title ?? '',
    juniorSigName: j.signature?.name ?? '', juniorSigRank: j.signature?.rank ?? '', juniorSigTitle: j.signature?.title ?? '',
  };
}

/**
 * Fold request over machine defaults over built-in fallbacks.
 *
 * Precedence is request > config > fallback at every field, so a caller can
 * override the machine's unit for one letter without editing anything.
 */
export function toStore(input: LetterInput, defaults: CompanionDefaults = {}): GeneratorStore {
  const unit = { ...defaults.unit, ...input.unit };
  // One printed line under the department heading, under either field name;
  // resolved per source so a request name beats a configured line1. No
  // fallback: the heading already says UNITED STATES MARINE CORPS.
  const unitLine = input.unit?.name ?? input.unit?.line1 ?? defaults.unit?.name ?? defaults.unit?.line1 ?? '';
  const sig = { ...defaults.signature, ...input.signature };
  const signatureFile = input.signature?.imageFileId ? attachment(input, input.signature.imageFileId) : undefined;
  const docType = templateFor(input.docType);
  if (input.unit?.stationerySize && input.unit.stationerySize !== 'letter' && docType !== 'executive_correspondence') throw new Error('Small stationery is supported only for executive_correspondence.');
  // The senior party's identifying block outranks the plain fields: joint
  // documents read the senior column from data.ssic/serial/date (generator.ts
  // 110-112) while agreements read seniorSSIC/seniorSerial/seniorDate, so the
  // party value has to land in both places to reach both.
  const senior = input.parties?.senior;
  const date = senior?.date ?? input.date ?? (docType === 'executive_correspondence' ? '' : today(docType));
  const ssic = docType === 'new_page_endorsement' ? input.ssic?.trim() ?? '' : senior?.ssic ?? input.ssic ?? defaults.ssic ?? '5216';
  const serial = senior?.serial ?? input.serial ?? '';
  const endorsement = isEndorsement(docType) ? input.endorsement : undefined;
  const referenceOffset = referenceStartIndex(docType, endorsement?.startingReferenceLetter);

  return {
    docType,
    formData: {
      docType,

      unitName: unitLine,
      unitLine1: unitLine,
      unitLine2: unit.line2 ?? '',
      // Normalize tool/config addresses to the comma layout the letterhead
      // splitter expects, just as the web app does when loading an address.
      unitAddress: canonicalizeUnitAddress(unit.address ?? ''),
      department: unit.department ?? 'usmc',
      seal: unit.seal ?? 'dow',
      sealType: unit.seal ?? 'dow',
      letterheadColor: unit.letterheadColor ?? 'blue',
      ...(unit.stationerySize ? { stationerySize: unit.stationerySize } : {}),
      ...(unit.letterheadMode ? { letterheadMode: unit.letterheadMode } : {}),

      ssic,
      serial,
      date,
      originatorCode: input.originatorCode ?? defaults.originatorCode ?? '',
      officeCode: input.originatorCode ?? defaults.originatorCode ?? '',

      from: input.from ?? '',
      to: input.to ?? '',
      via: (input.via ?? []).join('\n'),
      dateAtSigning: input.dateAtSigning,
      replyContactName: input.replyContact?.name,
      replyContactPhone: input.replyContact?.phone,
      replyContactEmail: input.replyContact?.email,
      subject: input.subject ?? '',
      // Several uiModes read the basics under their own names: executive
      // memoranda take the addressee from `memorandumFor`, joint documents take
      // from/to/subject from `joint*`, and agreements take the subject from
      // `moaSubject` and the date from `seniorDate` (generator.ts, lines
      // 112-126 and 208). Feeding every alias keeps one set of request fields
      // right for every type; a type ignores the aliases it does not read.
      memorandumFor: input.to ?? '',
      jointSeniorFrom: input.from ?? '',
      jointTo: input.to ?? '',
      jointSubject: input.subject ?? '',
      moaSubject: input.subject ?? '',
      seniorSSIC: ssic,
      seniorSerial: serial,
      seniorDate: date,

      sigFirst: sig.first ?? '',
      signatureImageSigner: input.signature?.imageSigner,
      ...(signatureFile ? { signatureType: 'image' as const, signatureImage: { name: signatureFile.name, size: Buffer.byteLength(signatureFile.dataBase64, 'base64'), data: signatureFile.dataBase64 } } : {}),
      sigMiddle: sig.middle ?? '',
      sigLast: sig.last ?? '',
      sigRank: sig.rank ?? '',
      sigTitle: sig.title ?? '',
      byTitle: sig.byTitle,
      byDirection: sig.byDirection ?? false,
      byDirectionAuthority: sig.byDirectionAuthority ?? '',

      // A custom banner is its own level: the generators print it only under
      // classLevel 'custom', which no published level names.
      classLevel: input.classification?.level ?? (input.classification?.custom ? 'custom' : 'unclassified'),
      pocEmail: input.pocEmail ?? input.classification?.pocEmail ?? '',
      customClassification: input.classification?.custom ?? '',
      classifiedBy: input.classification?.classifiedBy ?? '',
      derivedFrom: input.classification?.derivedFrom ?? '',
      declassifyOn: input.classification?.declassifyOn ?? '',
      classReason: input.classification?.reason ?? '',
      classifiedPocEmail: input.classification?.pocEmail ?? input.pocEmail ?? '',
      cuiCategory: input.classification?.cui?.category ?? '',
      cuiControlledBy: input.classification?.cui?.controlledBy ?? '',
      cuiDissemination: input.classification?.cui?.dissemination ?? '',
      cuiTransmittalNote: input.classification?.cui?.transmittalNote,
      cuiDistStatement: input.classification?.cui?.distStatement ?? '',

      salutation: input.salutation ?? 'Dear Sir or Madam:',
      complimentaryClose: input.complimentaryClose ?? 'Sincerely,',
      businessSeparateMailing: input.businessSeparateMailing,
      businessEnclosuresCountOnly: input.businessEnclosuresCountOnly,
      businessAttention: input.businessAttention ?? (docType === 'business_letter' ? input.attnLine : undefined),
      businessSubjectOnly: input.businessSubjectOnly,
      mfrFileCopy: input.mfrFileCopy,
      attnLine: input.attnLine ?? '',
      throughLine: input.throughLine ?? '',
      inReplyTo: input.inReplyTo ?? false,
      coordination: input.coordination ?? '',
      preparedBy: input.preparedBy ?? '',
      pageNumbering: input.pageNumbering ?? resolvePageNumbering(docType, 'compliant'),

      // Endorsements: the generator can also parse these out of a subject like
      // "FIRST ENDORSEMENT on ...", so these are the explicit form.
      endorsementOrdinal: endorsement?.ordinal ?? '',
      basicLetterId: endorsement?.basicLetterId ?? '',
      includeEndorsementSubject: docType === 'new_page_endorsement' || !!endorsement?.includeSubject,
      startingPageNumber: endorsement?.startingPageNumber,
      startingReferenceLetter: endorsement?.startingReferenceLetter,
      startingEnclosureNumber: endorsement?.startingEnclosureNumber,

      // The two parties, fed to BOTH flat families the app keeps. Joint
      // documents read joint*; agreements read senior*/junior*. Each type
      // ignores the family it does not use, so populating both from one shape
      // costs nothing and needs no branching on uiMode. Where a party carries a
      // from line it overrides the plain one routed above.
      ...partyFields(input),

      fontFamily: 'times',
      fontSize: input.fontSize ?? (['sl3', 'sl4'].includes(input.docType) ? '10pt' : '12pt'),
      includeHyperlinks: input.publication?.includeHyperlinks ?? false,
      showSubjectOnContinuation: true,
      classificationBasis: input.classification?.basis,
      ...publicationFields(input),
      ...manualFrontMatterFields(input),
      ...(input.docType === 'technical_volume' ? { volume: input.volume, signatureType: 'none' as const } : {}),
    },

    paragraphs: input.docType === 'tm_ietm_front_matter' ? [] : isTechnicalPublication(input.docType) || input.docType === 'business_letter' ? publicationParagraphs(input) :
      (input.paragraphs?.length ? input.paragraphs : [{ text: '', level: 0 }])
        .map((p) => ({ ...p, level: p.level ?? 0 })) as Paragraph[],
    endItems: input.publication?.endItems ?? [],
    publicationTables: Object.fromEntries(Object.entries(input.publication?.tables ?? {}).map(([key, rows]) =>
      [key, rows.map((row) => ({ ...row, values: Object.fromEntries(Object.entries(row.values).filter((entry): entry is [string, string] => entry[1] !== undefined)) }))])),

    references: (input.references ?? []).map((r, i) => ({
      letter: endorsement?.startingReferenceLetter ? referenceLetterAt(referenceOffset + i) : r.letter ?? referenceLetterAt(i),
      title: r.title,
      ...(r.url ? { url: r.url } : {}),
    })),
    enclosures: input.docType === 'tm_ietm_front_matter' ? [] : isTechnicalPublication(input.docType) ? publicationEnclosures(input) : (input.enclosures ?? []).map((e) => ({ title: e.title, ...(e.marking ? { marking: e.marking } : {}) })),
    copyTos: (input.copyTo ?? []).map((text) => ({ text })),
    distributions: (input.distribution ?? []).map((text) => ({ text })),
  };
}
