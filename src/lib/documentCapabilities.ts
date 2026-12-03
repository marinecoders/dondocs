import { configuredBatchMapping } from './configuredFormBatch';
import type { DocumentSnapshot } from '@/stores/historyStore';
import { DOC_TYPE_CONFIG, FORM_TYPE_LABELS, type DocumentMode } from '@/types/document';
import { compileFormDefinition } from '@/services/forms/model';
import { copyCapturedSession, type CapturedDocument } from './capturedDocument';
import { isSecnavDirective } from './directiveFormats';

export type CapabilityRequest =
  | { readonly operation: 'export'; readonly target: 'pdf' | 'docx' | 'tex'; readonly texMode?: 'configuration' | 'flat'; readonly wordEnclosurePages?: boolean }
  | { readonly operation: 'preview' | 'batch'; readonly target: 'pdf' }
  | { readonly operation: 'share'; readonly target: 'link' };

export type FormDefinitionState =
  | { readonly status: 'not-loaded' | 'loading' | 'failed' }
  | { readonly status: 'loaded'; readonly definition: unknown };

export type CapabilitySubject = { readonly documentMode: DocumentMode } & (
  | { readonly kind: 'correspondence'; readonly docType: string }
  | { readonly kind: 'builtin-form'; readonly formType: string }
  | { readonly kind: 'configured-form'; readonly formType: string; readonly definition: FormDefinitionState }
);

export type CapabilityReason =
  | 'invalid-request' | 'invalid-subject' | 'invalid-mode' | 'unknown-document-type' | 'unknown-form-type'
  | 'definition-not-loaded' | 'definition-load-failed' | 'invalid-definition' | 'definition-mismatch'
  | 'pdf-only' | 'fixed-layout-directive' | 'replacement-pages-pdf' | 'word-pdf-features' | 'word-publication-features' | 'configured-form-batch' | 'tex-configuration-only' | 'share-separate-assets';

export type CapabilityResult =
  | { readonly status: 'supported' }
  | { readonly status: 'partial' | 'unsupported' | 'invalid-data' | 'not-ready'; readonly reason: CapabilityReason; readonly message: string };

const supported: CapabilityResult = Object.freeze({ status: 'supported' });
function result(status: Exclude<CapabilityResult['status'], 'supported'>, reason: CapabilityReason, message: string): CapabilityResult {
  return Object.freeze({ status, reason, message });
}
function validRequest(request: CapabilityRequest): boolean {
  if (!request || typeof request !== 'object') return false;
  switch (request.operation) {
    case 'export': return ['pdf', 'docx', 'tex'].includes(request.target)
      && (request.texMode === undefined || request.target === 'tex' && ['configuration', 'flat'].includes(request.texMode))
      && (request.wordEnclosurePages === undefined || request.target === 'docx' && typeof request.wordEnclosurePages === 'boolean');
    case 'preview': case 'batch': return request.target === 'pdf';
    case 'share': return request.target === 'link';
    default: return false;
  }
}

/** Format/operation availability, independent of engine readiness, content checks, or output geometry. */
export function resolveCapabilities(subject: CapabilitySubject, request: CapabilityRequest): CapabilityResult {
  if (!validRequest(request)) return result('invalid-data', 'invalid-request', 'This operation has an invalid output target.');
  if (!subject || typeof subject !== 'object') return result('invalid-data', 'invalid-subject', 'Choose a supported document or form.');
  if (subject.documentMode !== 'compliant' && subject.documentMode !== 'custom') {
    return result('invalid-data', 'invalid-mode', 'Choose compliant or custom mode.');
  }
  if (subject.kind === 'correspondence') {
    if (typeof subject.docType !== 'string' || !Object.hasOwn(DOC_TYPE_CONFIG, subject.docType)) {
      return result('invalid-data', 'unknown-document-type', 'Choose a supported document type.');
    }
    if (subject.documentMode === 'compliant' && isSecnavDirective(subject.docType) && request.operation === 'export' && request.target !== 'pdf') {
      return result('unsupported', 'fixed-layout-directive', 'Compliant SECNAV issuance requires fixed-layout PDF so DonDocs can verify the page limit. Use Custom mode for an editable draft in Word or LaTeX.');
    }
    if (subject.docType === 'change_transmittal' && request.target === 'docx') {
      const replacementPages = 'Use PDF output to carry replacement pages with their original numbering.';
      if (request.wordEnclosurePages) return result('unsupported', 'replacement-pages-pdf', replacementPages);
      return result('partial', 'word-pdf-features', `Word exports the editable transmittal draft. ${replacementPages}`);
    }
    if (DOC_TYPE_CONFIG[subject.docType].publication) {
      if (request.target === 'tex' && request.operation === 'export' && request.texMode === 'flat') {
        return result('unsupported', 'tex-configuration-only', 'This publication uses LaTeX configuration fragments. The flat LaTeX export is unavailable.');
      }
      if (request.target === 'docx') return result('partial', 'word-publication-features', 'Editable publication output supports native text, tables and PNG/JPEG figures where the format includes them. Pagination depends on the Word renderer. Publication signing and original PDF graphics use the separate PDF workflow.');
    }
    if (request.target === 'docx') return result('partial', 'word-pdf-features', 'Word embeds one signature image in supported correspondence, with an explicit signer on dual-signer documents, and PNG/JPEG business-letter figures. Dual-signer and information-memo image placement is Word-only. Reference titles with safe URLs remain linked in Word. PDF enclosure pages stay separate by default; browser Word export can optionally include them as page images. Certificate signatures and interactive PDF fields remain in the originals.');
    if (request.target === 'tex' && !(request.operation === 'export' && request.texMode === 'flat')) {
      return result('partial', 'tex-configuration-only', 'Exports LaTeX configuration fragments; a standalone project also needs templates and assets.');
    }
  } else if (subject.kind === 'builtin-form' || subject.kind === 'configured-form') {
    if (typeof subject.formType !== 'string' || !subject.formType
      || (subject.kind === 'builtin-form' ? !Object.hasOwn(FORM_TYPE_LABELS, subject.formType) : Object.hasOwn(FORM_TYPE_LABELS, subject.formType))) {
      return result('invalid-data', 'unknown-form-type', 'Choose a supported form type.');
    }
    if (request.target === 'docx' || request.target === 'tex') {
      return result('unsupported', 'pdf-only', 'This form exports to PDF.');
    }
    if (subject.kind === 'configured-form') {
      const availability = subject.definition;
      if (!availability || typeof availability !== 'object') return result('invalid-data', 'invalid-definition', 'The selected form definition is invalid.');
      if (availability.status === 'not-loaded' || availability.status === 'loading') {
        return result('not-ready', 'definition-not-loaded', 'Load the selected form definition before continuing.');
      }
      if (availability.status === 'failed') {
        return result('not-ready', 'definition-load-failed', 'The selected form definition could not be loaded. Retry loading it.');
      }
      if (availability.status !== 'loaded') return result('invalid-data', 'invalid-definition', 'The selected form definition is invalid.');
      try {
        const definition = compileFormDefinition(availability.definition);
        if (definition.formId !== subject.formType) {
          return result('invalid-data', 'definition-mismatch', 'The loaded definition does not match the selected form.');
        }
        if (definition.pages.some(page => !page.sha256)) {
          return result('invalid-data', 'invalid-definition', 'The selected form definition is missing template page checksums.');
        }
        if (request.operation === 'batch') {
          const mapping = configuredBatchMapping({ definition, answers: {}, rows: {}, answerRevision: 0 });
          if (mapping.issues.length) return result('unsupported', 'configured-form-batch', mapping.issues.join(' '));
        }
      } catch {
        return result('invalid-data', 'invalid-definition', 'The selected form definition is invalid or uses an unsupported version.');
      }
    }
  } else return result('invalid-data', 'invalid-subject', 'Choose a supported document or form.');

  return supported;
}

/** Resolve from an issued revision without reading the active editor or fetching a catalog. */
export function capturedCapabilities(captured: CapturedDocument, request: CapabilityRequest): CapabilityResult {
  const session = copyCapturedSession(captured);
  const documentMode = session.documentMode;
  switch (captured.kind) {
    case 'correspondence': return resolveCapabilities({ kind: captured.kind, documentMode, docType: session.docType }, request);
    case 'builtin-form': return resolveCapabilities({ kind: captured.kind, documentMode, formType: session.formType }, request);
    case 'configured-form': return resolveCapabilities({
      kind: captured.kind, documentMode, formType: session.formType,
      definition: { status: 'loaded', definition: session.genericForm?.definition },
    }, request);
  }
}

/** Resolve only the selected document; no catalog fetch or editor-store dependency. */
export function documentCapabilities(document: Pick<DocumentSnapshot, 'documentMode' | 'docType' | 'documentCategory' | 'formType'> & { genericForm?: { readonly definition: unknown } }, request: CapabilityRequest): CapabilityResult {
  if (document.documentCategory !== 'forms') return resolveCapabilities({ kind: 'correspondence', documentMode: document.documentMode, docType: document.docType }, request);
  const formType = document.formType ?? 'navmc_10274';
  if (Object.hasOwn(FORM_TYPE_LABELS, formType)) return resolveCapabilities({ kind: 'builtin-form', documentMode: document.documentMode, formType }, request);
  return resolveCapabilities({ kind: 'configured-form', documentMode: document.documentMode, formType, definition: document.genericForm ? { status: 'loaded', definition: document.genericForm.definition } : { status: 'not-loaded' } }, request);
}
export function capabilityAvailable(capability: CapabilityResult): boolean {
  return capability.status === 'supported' || capability.status === 'partial';
}
