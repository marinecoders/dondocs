import { saveGeneratedPdf } from './generatedPdfMetadata';
import { PDFDocument } from 'pdf-lib';
import { debug } from '@/lib/debug';
import { assertAssemblyPagesReadable, loadAssemblyPdf, type AssemblyPdfSource, type PdfImageCopyReason } from './assemblyPdf';
import { addSignatureFieldToPage } from './signatureFieldCore';

/**
 * Assemble an endorsement onto the basic letter it endorses.
 *
 * An endorsement is written on correspondence that comes up the chain: you
 * receive a letter, endorse it, and forward the assembly. The letter's pages
 * come first, the endorsement after — because a new-page endorsement's pages
 * "continue the sequence of numbers from ... the basic letter" (SECNAV M-5216.5
 * Ch 9, Fig 9-2 body): the letter is pages 1..N and the endorsement N+1, which
 * only reads correctly with the letter physically first.
 *
 * (Fig 9-3, "Assembly of an Endorsement", is a *suggested* physical routing
 * stack — envelopes, file copies, via copies — and it places the current
 * endorsement on top of the basic letter. That is a mailing/filing convenience
 * for a stack of loose papers, not the pagination of a single bound PDF, so it
 * does not govern the page order here.)
 *
 * New-page only, by design. Ch 9 ¶1 makes a new-page endorsement always valid
 * ("If not, use a new-page endorsement"); same-page is the optional space-saver.
 * DonDocs cannot reliably place text on the signature page of a letter it did
 * not generate, so it does not try — it appends the endorsement on its own
 * page(s), which is always correct.
 */

/**
 * The export/preview gate, extracted so it is testable on its own: assemble
 * only for a new-page endorsement with a letter actually attached. A same-page
 * endorsement is typed onto the letter's own signature page — assembly (which
 * appends the endorsement on its own page) would silently turn it into a
 * new-page document — and a stale attachment on any other doc type must never
 * assemble either.
 */
export function shouldAssembleBasicLetter(
  docType: string,
  formData: { basicLetterFile?: { data: ArrayBuffer } } | undefined
): boolean {
  return docType === 'new_page_endorsement' && !!formData?.basicLetterFile?.data;
}

export interface AssembleResult {
  /** The combined PDF: basic-letter pages, then endorsement pages. */
  pdfBytes: Uint8Array;
  /** How many pages the basic letter contributed (endorsement starts after). */
  basicLetterPageCount: number;
  ok: true;
}

export interface AssembleFailure {
  /** The endorsement unchanged — never a silently dropped export. */
  pdfBytes: Uint8Array;
  ok: false;
  /** Human-readable reason the upload could not be assembled. */
  error: string;
}

function toUint8(data: Uint8Array | ArrayBuffer): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

/**
 * Validate an uploaded basic letter without assembling it — run at attach time
 * so an unreadable PDF is rejected with feedback right in the form. Readable
 * permission-protected PDFs use a separate rendered copy. (The preview deliberately
 * falls back silently on a bad letter to avoid a modal per recompile, so attach
 * is the one place the user reliably sees the problem.)
 */
export async function validateBasicLetter(
  data: Uint8Array | ArrayBuffer
): Promise<{ ok: true; pageCount: number; pageImages?: boolean; imageCopyReason?: PdfImageCopyReason } | { ok: false; error: string }> {
  const result = await loadBasicLetter(data);
  if ('error' in result) return { ok: false, error: result.error };
  // Copy only a readable unencrypted source or the separate rendered derivative.
  try {
    const scratch = await PDFDocument.create();
    await scratch.copyPages(result.pdf, result.pdf.getPageIndices());
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'The PDF’s pages could not be copied (it may be encrypted).',
    };
  }
  return { ok: true, pageCount: result.pdf.getPageCount(), ...(result.pageImages ? { pageImages: true, imageCopyReason: result.imageCopyReason } : {}) };
}

/**
 * Validate the uploaded basic letter before copying it. Blank separator sheets
 * are valid when the document otherwise contains readable page content.
 */
async function loadBasicLetter(
  data: Uint8Array | ArrayBuffer, signal?: AbortSignal, retainEmptySignatureSlots = false,
): Promise<AssemblyPdfSource | { error: string }> {
  try {
    const loaded = await loadAssemblyPdf(toUint8(data), signal, { retainEmptySignatureSlots });
    if (loaded.pdf.getPageCount() === 0) return { error: 'The basic-letter PDF has no pages.' };
    await assertAssemblyPagesReadable(loaded.pdf, signal);
    return loaded;
  } catch (err) {
    signal?.throwIfAborted();
    return { error: err instanceof Error ? err.message : 'The basic-letter PDF could not be read.' };
  }
}

/**
 * Prepend the basic letter to the endorsement. On any problem with the upload,
 * returns the endorsement unchanged with `ok: false` and a reason — the caller
 * surfaces it rather than shipping a half-assembled or silently dropped export.
 */
export async function assembleEndorsement(
  endorsementPdfBytes: Uint8Array,
  basicLetterData: Uint8Array | ArrayBuffer, signal?: AbortSignal
): Promise<AssembleResult | AssembleFailure> {
  const basic = await loadBasicLetter(basicLetterData, signal, true);
  if ('error' in basic) {
    debug.error('AssembleEndorsement', 'Basic letter rejected:', basic.error);
    return { pdfBytes: endorsementPdfBytes, ok: false, error: basic.error };
  }

  try {
    const endorsement = await PDFDocument.load(endorsementPdfBytes);
    const out = await PDFDocument.create();
    const author = endorsement.getAuthor();
    if (author !== undefined) out.setAuthor(author);

    const basicPages = await out.copyPages(basic.pdf, basic.pdf.getPageIndices());
    for (const page of basicPages) out.addPage(page);

    const endorsementPages = await out.copyPages(endorsement, endorsement.getPageIndices());
    for (const page of endorsementPages) out.addPage(page);

    // Put the imported slots in a distinct namespace so the generated
    // endorsement can still add its own Signature1 field.
    const names = new Set<string>();
    for (const slot of basic.emptySignatureSlots ?? []) {
      signal?.throwIfAborted();
      const label = `Basic letter: ${slot.name}`;
      let name = label;
      for (let index = 2; names.has(name); index++) name = `${label} (${index})`;
      names.add(name);
      addSignatureFieldToPage(out, basicPages[slot.pageIndex], slot.rect, name);
    }

    const pdfBytes = await saveGeneratedPdf(out, { updateFieldAppearances: false });
    return { pdfBytes, basicLetterPageCount: basic.pdf.getPageCount(), ok: true };
  } catch (err) {
    signal?.throwIfAborted();
    const error = err instanceof Error ? err.message : 'Assembly failed.';
    debug.error('AssembleEndorsement', 'Assembly failed:', error);
    return { pdfBytes: endorsementPdfBytes, ok: false, error };
  }
}
