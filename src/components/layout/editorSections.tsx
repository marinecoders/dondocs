import { directiveAddressIssues, directiveFormatting, directiveIssues, isDirective } from '@/lib/directiveFormats';
import { DirectiveDetailsSection } from '@/components/editor/DirectiveDetailsSection';
import { staffPaperIssues } from '@/lib/staffPapers';
import { StaffPaperDetailsSection } from '@/components/editor/StaffPaperDetailsSection';
import { resolveLetterheadMode } from '@/lib/letterheadMode';
import { VolumeSupplementSection } from '@/components/editor/VolumeSupplementSections';
import { VolumeDetailsSection, VolumeOutlineSection, VolumeBodySection } from '@/components/editor/VolumeSections';
import { publicationVolumeErrors } from '@/lib/publicationVolume';
import type { Distribution, DocumentData, EndItem } from '@/types/document';
import { MANUAL_SECTION_IDS } from '@/data/techpub/manualFrontMatter';
import { manualFrontMatterFindings } from '@/lib/manualFrontMatterValidation';
import { ManualFrontMatterSection } from '@/components/editor/ManualFrontMatterSections';
import { sl3ExportErrors } from '@/lib/sl3Preflight';
import { sl4ExportErrors, sl4ErrorSection, SL4_SECTION_IDS } from '@/lib/sl4Preflight';
import { Sl4CoverSection, Sl4PrefaceSection, Sl4CagesSection, Sl4PartsSection, Sl4IllustrationsSection, Sl4IndexesSection, Sl4RevisionsSection } from '@/components/editor/Sl4Sections';
import { sl3ErrorSection, SL3_ERROR_BEARING_IDS } from '@/lib/sl3EditorErrors';
import { Sl3CoverSection, Sl3DetailsSection, Sl3InventorySection, Sl3IllustrationsSection } from '@/components/editor/Sl3Sections';
import { Users, ClipboardList } from 'lucide-react';
import { formErrorSections } from '@/services/forms/model';
import { useMemo, type ReactNode } from 'react';
import { useDocumentStore } from '@/stores/documentStore';
import { useFormStore } from '@/stores/formStore';
import { configFormOutline, useFormConfigFor } from '@/services/formRegistry';
import type { FormConfig, FormValues } from '@/types/formConfig';
import { LetterheadSection } from '@/components/editor/LetterheadSection';
import { AddressingSection } from '@/components/editor/AddressingSection';
import { ITypeCoverSection } from '@/components/editor/ITypeCoverSection';
import { PublicationTablesSection } from '@/components/editor/PublicationTablesSection';
import { ClassificationSection } from '@/components/editor/ClassificationSection';
import { SignatureSection } from '@/components/editor/SignatureSection';
import { Sl3SignatureSection } from '@/components/editor/Sl3SignatureSection';
import { ReferencesManager } from '@/components/editor/ReferencesManager';
import { EnclosuresManager } from '@/components/editor/EnclosuresManager';
import { BlockParagraphsEditor } from '@/components/editor/BlockParagraphsEditor';
import { AcronymCheck } from '@/components/editor/AcronymCheck';
import { ParagraphStructureCheck } from '@/components/editor/ParagraphStructureCheck';
import { CopyToManager } from '@/components/editor/CopyToManager';
import { DistributionManager } from '@/components/editor/DistributionManager';
import { EndorsementBasicLetterSection, type CountBasicLetterPages } from '@/components/editor/EndorsementBasicLetterSection';
import { MOASection } from '@/components/editor/MOASection';
import { JointLetterSection } from '@/components/editor/JointLetterSection';
import { JointMemoSection } from '@/components/editor/JointMemoSection';
import { ExecutiveMemoSection } from '@/components/editor/ExecutiveMemoSection';
import { DOC_TYPE_CONFIG, type DocTypeConfig, type FormType } from '@/types/document';
import { unfilled } from '@/lib/requiredField';

/**
 * Ordered editor sections per document type, plus each section's renderer.
 * One source of truth for both FormPanel and the navigation rail. The section
 * set varies by config.uiMode.
 */
import { getEditorSections, getFormSections, type EditorSection } from '@/lib/editorSections';

/**
 * Section list derivation for the current document, shared by FormPanel (which
 * renders the sections) and EditorSidebar (the outline rail) so the two can't
 * drift out of sync.
 */
export function useEditorSections(): {
  sections: EditorSection[];
  config: DocTypeConfig;
  isFormsMode: boolean;
  formType: FormType;
} {
  const documentCategory = useDocumentStore((s) => s.documentCategory);
  const formType = useDocumentStore((s) => s.formType);
  const docType = useDocumentStore((s) => s.docType);
  const config = DOC_TYPE_CONFIG[docType] || DOC_TYPE_CONFIG.naval_letter;
  const isFormsMode = documentCategory === 'forms';
  // Config-driven forms carry their outline in form.json; null for the
  // built-in forms and while the config loads (the rail fills in when it does).
  const formConfig = useFormConfigFor(formType);
  const sections = useMemo(
    () => [
      ...(isFormsMode
        ? formConfig
          ? configFormOutline(formConfig).map((e) => ({ id: e.id, label: e.label, icon: e.kind === 'rowGroup' ? Users : ClipboardList }))
          : getFormSections(formType)
        : getEditorSections(config, docType)),
    ],
    [isFormsMode, formType, docType, formConfig] // eslint-disable-line react-hooks/exhaustive-deps
  );
  return { sections, config, isFormsMode, formType };
}

/**
 * Per-section error predicates for the rail. A section errors only when a
 * hard-required field is unfilled (empty or a bracketed placeholder like
 * [SUBJECT]); there's no positive "complete" counterpart. Surfaced only after
 * an export attempt, gated on uiStore.validationVisible.
 */
interface SectionErrorInput extends Pick<Partial<DocumentData>, 'docType' | 'directiveNumber' | 'directiveChangeNumber' | 'directiveCancellation' | 'officeCode'
  | 'preparedBy' | 'staffDecisionStyle' | 'staffDecisionOptions' | 'staffDecisionOfficials' | 'coordinationEntries' | 'coordinationLayout'> {
  volume?: DocumentData['volume'];
  manualFrontMatter?: DocumentData['manualFrontMatter'];
  sl3?: DocumentData['sl3'];
  sl4?: DocumentData['sl4'];
  shortTitle?: string;
  pcn?: string;
  nomenclature?: string;
  date?: string;
  publicationSigningDate?: string;
  controllingOffice?: string;
  pocEmail?: string;
  letterheadMode?: DocumentData['letterheadMode'];
  windowEnvelope?: import('@/lib/windowEnvelope').WindowEnvelopeLayout;
  salutation?: string;
  businessSubjectOnly?: boolean;
  mfrFileCopy?: boolean;
  unitLine1?: string;
  from?: string;
  to?: string;
  subject?: string;
  sigLast?: string;
}


/**
 * The hard-required correspondence sections — the ids getSectionError can flag.
 * The rail dots, the readiness meter, and getSectionError all key off this one
 * list so a section can't be "required" in one place and optional in another.
 * Keep in lockstep with the cases in getSectionError below.
 */
export const ERROR_BEARING_IDS = [
  'letterhead', 'addressing', 'body', 'signature', 'executive', 'joint_memo', 'sl3-cover', 'directive', 'staff-paper',
] as const;

export function errorBearingIds(config: DocTypeConfig): readonly string[] {
  if (config === DOC_TYPE_CONFIG.technical_volume) return ['volume-details', 'volume-outline', 'volume-body'];
  if (config === DOC_TYPE_CONFIG.tm_ietm_front_matter) return MANUAL_SECTION_IDS;
  if (config === DOC_TYPE_CONFIG.sl4) return SL4_SECTION_IDS;
  return config === DOC_TYPE_CONFIG.sl3 ? SL3_ERROR_BEARING_IDS : ERROR_BEARING_IDS;
}

/** Run the complete SL-3 preflight once per update, rather than once per section. */
export function missingEditorSections(ids: readonly string[], formData: SectionErrorInput, paragraphs: { text?: string }[], config: DocTypeConfig, endItems: EndItem[] = [], distributions: readonly Distribution[] = []): string[] {
  if (config === DOC_TYPE_CONFIG.tm_ietm_front_matter) {
    const missing = new Set(manualFrontMatterFindings({ docType: 'tm_ietm_front_matter', formData }).map(finding => finding.section));
    return ids.filter(id => missing.has(id as typeof MANUAL_SECTION_IDS[number]));
  }
  if (config === DOC_TYPE_CONFIG.sl4) {
    const missing = new Set(sl4ExportErrors({ docType: 'sl4', formData, paragraphs: paragraphs as import('@/types/document').Paragraph[], endItems }).map(sl4ErrorSection));
    return ids.filter((id) => missing.has(id));
  }
  if (config === DOC_TYPE_CONFIG.sl3) {
    const missing = new Set(sl3ExportErrors({
      docType: 'sl3', formData, paragraphs: paragraphs as import('@/types/document').Paragraph[], endItems,
    }).map(sl3ErrorSection));
    return ids.filter((id) => missing.has(id));
  }
  return ids.filter((id) => getSectionError(id, formData, paragraphs, config, endItems, distributions));
}

export function getSectionError(
  id: string,
  formData: SectionErrorInput,
  paragraphs: { text?: string }[],
  config: DocTypeConfig,
  endItems: EndItem[] = [],
  distributions: readonly Distribution[] = [],
): boolean {
  if (config === DOC_TYPE_CONFIG.technical_volume) return id === 'volume-details' ? unfilled(formData.subject) : publicationVolumeErrors(formData.volume, paragraphs as import('@/types/document').Paragraph[]).length > 0;
  if (config === DOC_TYPE_CONFIG.tm_ietm_front_matter) return manualFrontMatterFindings({ docType: 'tm_ietm_front_matter', formData }).some(finding => finding.section === id);
  if (config === DOC_TYPE_CONFIG.sl4) return sl4ExportErrors({ docType: 'sl4', formData, paragraphs: paragraphs as import('@/types/document').Paragraph[], endItems }).some((message) => sl4ErrorSection(message) === id);
  if (config === DOC_TYPE_CONFIG.sl3) return sl3ExportErrors({
    docType: 'sl3', formData, paragraphs: paragraphs as import('@/types/document').Paragraph[], endItems,
  }).some((message) => sl3ErrorSection(message) === id);
  switch (id) {
    case 'directive': return directiveIssues(formData.docType ?? '', formData).length > 0;
    case 'staff-paper': return staffPaperIssues(formData.docType ?? '', formData).length > 0;
    case 'letterhead':
      // Don't flag a missing letterhead when the doc type allows plain paper
      // (optionalLetterhead, e.g. MFR/MF per SECNAV Ch. 10).
      return config.letterhead === true && !config.optionalLetterhead && !['preprinted', 'plain'].includes(resolveLetterheadMode(config, formData)) && unfilled(formData.unitLine1);
    case 'addressing': {
      if (isDirective(formData.docType ?? '')) return directiveAddressIssues(formData).length > 0;
      // Only flag fields the doc type actually exposes. "From" renders only for
      // fromTo types; "To" renders for fromTo OR the business-letter
      // recipientAddress block. MFR / memos-for-the-record (fromTo:false, no
      // recipientAddress) show neither, so requiring them stamped a permanent,
      // unclearable error dot on the Heading section; business letters (no From)
      // got the same on the From check.
      const fromError = config.fromTo && !(config === DOC_TYPE_CONFIG.naval_letter && formData.windowEnvelope === 'standard') ? unfilled(formData.from) : false;
      // "To" also carries the Memorandum For addressee — the doc type renders a
      // dedicated required field for its "MEMORANDUM FOR [addressee]" title line.
      const distributed = config === DOC_TYPE_CONFIG.multiple_address_letter && distributions.some(recipient => !unfilled(recipient.text));
      const toError = !distributed && (
        (config.fromTo || config.recipientAddress || config.memoTitle === 'MEMORANDUM FOR')
          ? unfilled(formData.to)
          : false);
      const headingError = config === DOC_TYPE_CONFIG.business_letter && formData.windowEnvelope === 'salutation'
        ? unfilled(formData.salutation)
        : !(config === DOC_TYPE_CONFIG.mfr && formData.mfrFileCopy)
          && (config.uiMode !== 'business' || config === DOC_TYPE_CONFIG.business_letter && (formData.windowEnvelope === 'subject' || formData.businessSubjectOnly === true)) && unfilled(formData.subject);
      return fromError || toError || headingError;
    }
    case 'body':
      return !paragraphs.some((p) => !unfilled(p.text));
    case 'signature':
      return unfilled(formData.sigLast);
    case 'executive':
    case 'joint_memo':
      // The executive- and joint-memo heading sections render a required
      // Subject (bound to formData.subject, same as the 'addressing' check).
      // Without this they fell through to default:false and never flagged an
      // empty subject. The field is rendered, so the dot stays clearable.
      return unfilled(formData.subject);
    default:
      return false;
  }
}

/**
 * Per-group error predicate for the NAVMC forms; the forms-mode counterpart
 * of getSectionError. Same "hard-required field unfilled" rule; ids match
 * getFormSections.
 */
interface FormSectionErrorInput {
  // NAVMC 10274 (6105 counseling)
  from?: string;
  to?: string;
  natureOfAction?: string;
  // NAVMC 11811 (Administrative Remarks / Page 11)
  lastName?: string;
  firstName?: string;
  edipi?: string;
  remarksText?: string;
  remarksTextRight?: string;
}

export function getFormSectionError(
  formType: FormType,
  id: string,
  form: FormSectionErrorInput
): boolean {
  if (formType === 'navmc_10274') {
    switch (id) {
      case 'addressing':
        return unfilled(form.from) || unfilled(form.to);
      case 'content':
        return unfilled(form.natureOfAction);
      default:
        return false;
    }
  }
  if (formType === 'navmc_118_11') {
    switch (id) {
      case 'marine':
        return unfilled(form.lastName) || unfilled(form.firstName) || unfilled(form.edipi);
      case 'content':
        // 11811 has a two-column remarks layout; either column alone is valid.
        return unfilled(form.remarksText) && unfilled(form.remarksTextRight);
      default:
        return false;
    }
  }
  return false;
}

/** Per-form section ids that getFormSectionError validates (forms counterpart of ERROR_BEARING_IDS). */
export const FORM_ERROR_BEARING_IDS: Partial<Record<FormType, string[]>> = {
  navmc_10274: ['addressing', 'content'],
  navmc_118_11: ['marine', 'content'],
};

export interface DocumentCompleteness {
  /** Hard-required sections present in this document. */
  required: number;
  /** Of those, how many have no outstanding error. */
  complete: number;
  /** complete / required — 0 when nothing is required yet. */
  ratio: number;
  /** Every required section satisfied (and there is at least one). */
  isReady: boolean;
  /** Ids of the still-incomplete required sections. */
  missing: string[];
}

export function completenessFrom(requiredIds: string[], isError: (id: string) => boolean): DocumentCompleteness {
  const missing = requiredIds.filter(isError);
  const required = requiredIds.length;
  const complete = required - missing.length;
  return {
    required,
    complete,
    ratio: required ? complete / required : 0,
    isReady: required > 0 && missing.length === 0,
    missing,
  };
}

/**
 * "How done is this config form" — every required field filled, with each
 * required radio group counted ONCE.
 *
 * A radio group is one question. The author marks the group mandatory and the
 * AcroForm /Ff bit is inherited by every kid, so counting the kids separately
 * demanded that all three options be picked at the same time — mutually
 * exclusive by construction, so the form could never reach ready and the meter
 * sat permanently short.
 *
 * Exported for its own test: the hook below cannot be called outside React.
 */
export function configFormCompleteness(
  config: FormConfig | null | undefined,
  values: FormValues | undefined,
): DocumentCompleteness {
  const filled = (key: string) => {
    const v = values?.[key];
    return !(v === undefined || v === '' || v === false);
  };
  // One unit per requirement: a grouped radio contributes its group, everything
  // else contributes itself. A field key can never collide with a `group:` id —
  // harvested keys are camelCase with no punctuation.
  const units = new Map<string, string[]>();
  for (const [key, f] of Object.entries(config?.fields ?? {})) {
    if (!f.required || f.type === 'signature') continue;
    const id = f.type === 'radio' && f.group ? `group:${f.group}` : key;
    units.set(id, [...(units.get(id) ?? []), key]);
  }
  return completenessFrom([...units.keys()], (id) => !(units.get(id) ?? []).some(filled));
}

/**
 * Single source of truth for "how done is this document," derived from the same
 * getSectionError / getFormSectionError rules the rail dots use — so the
 * readiness meter and the rail can never disagree.
 */
export function useDocumentCompleteness(): DocumentCompleteness {
  const { sections, config, isFormsMode, formType } = useEditorSections();
  const formData = useDocumentStore((s) => s.formData);
  const docType = useDocumentStore((s) => s.docType);
  const documentMode = useDocumentStore((s) => s.documentMode);
  const paragraphs = useDocumentStore((s) => s.paragraphs);
  const endItems = useDocumentStore((s) => s.endItems);
  const distributions = useDocumentStore((s) => s.distributions);
  const navmc10274 = useFormStore((s) => s.navmc10274);
  const navmc11811 = useFormStore((s) => s.navmc11811);
  // Config-driven forms carry `required` on the fields the author marked
  // mandatory; the meter tracks how many are filled.
  const instance = useDocumentStore(s => s.genericForm);
  const idKey = sections.map((s) => s.id).join(',');
  return useMemo(() => {
    const ids = idKey ? idKey.split(',') : [];
    if (isFormsMode) {
      if (formType === 'navmc_10274' || formType === 'navmc_118_11') {
        const data = formType === 'navmc_10274' ? navmc10274 : navmc11811;
        const required = (FORM_ERROR_BEARING_IDS[formType] ?? []).filter((id) => ids.includes(id));
        return completenessFrom(required, (id) => getFormSectionError(formType, id, data));
      }
      if (instance?.definition.formId === formType) {
        const d = instance.definition;
        const errors = formErrorSections(instance);
        const required = d.sections.filter(s => s.fields.some(key => d.fields[key]?.requiredAt === 'export')).map(s => s.id);
        for (const [key, group] of Object.entries(d.rowGroups ?? {})) if (instance.rows[key]?.length && Object.values(group.columns).some(f => f.requiredAt === 'export')) required.push(key);
        if (!required.length && !errors.length) return { required: 0, complete: 0, ratio: 1, isReady: true, missing: [] };
        return completenessFrom([...new Set([...required, ...errors])], key => errors.includes(key));
      }
      return completenessFrom([], () => false);
    }
    const required = ids.filter((id) => errorBearingIds(config).includes(id));
    const missing = new Set(missingEditorSections(required, directiveFormatting(docType, documentMode, formData), paragraphs, config, endItems, distributions));
    return completenessFrom(required, (id) => missing.has(id));
  }, [idKey, isFormsMode, formType, navmc10274, navmc11811, formData, docType, documentMode, paragraphs, config, instance, endItems, distributions]);
}

export function renderEditorSection(id: string, config: DocTypeConfig, countBasicLetterPages?: CountBasicLetterPages): ReactNode {
  switch (id) {
    case 'volume-glossary': return <VolumeSupplementSection kind="glossary" />;
    case 'volume-changes': return <VolumeSupplementSection kind="changes" />;
    case 'volume-details': return <VolumeDetailsSection />;
    case 'volume-outline': return <VolumeOutlineSection />;
    case 'volume-body': return <VolumeBodySection />;
    case 'manual-publication':
    case 'manual-items':
    case 'manual-notices':
    case 'manual-authentication': return <ManualFrontMatterSection section={id} />;
    case 'sl4-cover': return <Sl4CoverSection />;
    case 'sl4-preface': return <Sl4PrefaceSection />;
    case 'sl4-cages': return <Sl4CagesSection />;
    case 'sl4-parts': return <Sl4PartsSection />;
    case 'sl4-figures': return <Sl4IllustrationsSection />;
    case 'sl4-indexes': return <Sl4IndexesSection />;
    case 'sl4-revisions': return <Sl4RevisionsSection />;
    case 'directive':
      return <DirectiveDetailsSection />;
    case 'staff-paper':
      return <StaffPaperDetailsSection />;
    case 'letterhead':
      return <LetterheadSection />;
    case 'addressing':
      return <AddressingSection config={config} />;
    case 'basic':
      return <EndorsementBasicLetterSection countPages={countBasicLetterPages} />;
    case 'sl3-cover': return <Sl3CoverSection />;
    case 'sl3-details': return <Sl3DetailsSection />;
    case 'sl3-inventory': return <Sl3InventorySection />;
    case 'sl3-figures': return <Sl3IllustrationsSection />;
    case 'cover':
      return <ITypeCoverSection />;
    case 'tables':
      return <PublicationTablesSection />;
    case 'classification':
      return <ClassificationSection />;
    case 'body':
      return (
        <div className="space-y-3">
          <BlockParagraphsEditor />
          <ParagraphStructureCheck />
          <AcronymCheck />
        </div>
      );
    case 'references':
      return <ReferencesManager />;
    case 'enclosures':
      return <EnclosuresManager />;
    case 'copyto':
      return <CopyToManager />;
    case 'distribution':
      return <DistributionManager />;
    case 'signature':
      if (config === DOC_TYPE_CONFIG.sl4) return <Sl3SignatureSection publication="SL-4" />;
      return config === DOC_TYPE_CONFIG.sl3
        ? <Sl3SignatureSection />
        : <SignatureSection config={config} />;
    case 'moa':
      return <MOASection />;
    case 'joint':
      return <JointLetterSection />;
    case 'joint_memo':
      return <JointMemoSection />;
    case 'executive':
      return <ExecutiveMemoSection />;
    default:
      return null;
  }
}
