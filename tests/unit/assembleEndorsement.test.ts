/**
 * The endorsement is assembled onto the basic letter it endorses: the uploaded
 * letter's pages first, the endorsement after — a new-page endorsement
 * continues the basic letter's page numbers (SECNAV M-5216.5 Ch 9), so the
 * letter reads first. These pin the order, the page count, and that a bad
 * upload fails loudly with the endorsement returned unchanged — never a
 * silently dropped export.
 */
import { describe, it, expect } from 'vitest';
import { PDFDict, PDFDocument, PDFName, StandardFonts, rgb } from 'pdf-lib';
import { addSignatureFieldToPage } from '@/services/pdf/signatureFieldCore';
import {
  assembleEndorsement,
  validateBasicLetter,
  shouldAssembleBasicLetter,
} from '@/services/pdf/assembleEndorsement';

/** A PDF whose pages each carry a unique word, so order is checkable. */
async function makePdf(words: string[], author?: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (author) doc.setAuthor(author);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const word of words) {
    const page = doc.addPage([612, 792]);
    page.drawText(word, { x: 72, y: 700, size: 24, font, color: rgb(0, 0, 0) });
  }
  return doc.save();
}

/** Read the drawn word off each page via pdf-lib is not possible directly, so
 *  compare page counts and re-load to confirm structural integrity. */
async function pageCount(bytes: Uint8Array): Promise<number> {
  return (await PDFDocument.load(bytes)).getPageCount();
}

describe('assembleEndorsement', () => {
  it('puts the basic letter first and the endorsement after', async () => {
    const letter = await makePdf(['LETTER-1', 'LETTER-2', 'LETTER-3'], 'Basic Letter Author');
    const retained = letter.slice();
    const endorsement = await makePdf(['ENDORSEMENT'], 'Endorsement Author');

    const result = await assembleEndorsement(endorsement, letter);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.basicLetterPageCount).toBe(3);
    // 3 letter pages + 1 endorsement page.
    const output = await PDFDocument.load(result.pdfBytes, { updateMetadata: false });
    expect(output.getPageCount()).toBe(4);
    expect(output.getCreator()).toBe('DonDocs');
    expect(output.getProducer()).toBe('DonDocs (pdf-lib)');
    expect(output.getAuthor()).toBe('Endorsement Author');
    expect(letter).toEqual(retained);
  });

  // Page counts alone can't see a reversed concatenation — a flip once slipped
  // through this file green because every count stays identical either way.
  // Distinct page sizes make the order itself observable: letter pages are
  // letter-size, the endorsement page is deliberately 1pt narrower.
  it('really is letter-then-endorsement, not just the right page count', async () => {
    const sizedPdf = async (words: string[], width: number) => {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      for (const word of words) {
        const page = doc.addPage([width, 792]);
        page.drawText(word, { x: 72, y: 700, size: 24, font, color: rgb(0, 0, 0) });
      }
      return doc.save();
    };
    const result = await assembleEndorsement(
      await sizedPdf(['ENDORSEMENT'], 611),
      await sizedPdf(['LETTER-1', 'LETTER-2'], 612)
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const merged = await PDFDocument.load(result.pdfBytes);
    const widths = merged.getPages().map((p) => Math.round(p.getSize().width));
    expect(widths).toEqual([612, 612, 611]);
  });

  it('handles a single-page basic letter', async () => {
    const result = await assembleEndorsement(await makePdf(['E']), await makePdf(['L']));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.basicLetterPageCount).toBe(1);
    expect(await pageCount(result.pdfBytes)).toBe(2);
  });

  it('recreates a registered empty basic-letter signature on its copied page without importing other widgets', async () => {
    const letter = await PDFDocument.load(await makePdf(['LETTER-1', 'LETTER-2']));
    const signingPage = letter.getPage(1);
    addSignatureFieldToPage(letter, signingPage, [310, 250, 455, 285], 'Signature1');
    addSignatureFieldToPage(letter, signingPage, [310, 190, 455, 230], 'Constrained signature');
    addSignatureFieldToPage(letter, signingPage, [310, 140, 455, 180], 'Signature with action');
    const annotations = signingPage.node.Annots()!;
    annotations.lookup(1, PDFDict).set(PDFName.of('Lock'), letter.context.obj({ Action: 'All' }));
    annotations.lookup(2, PDFDict).set(PDFName.of('A'), letter.context.obj({ S: 'Named', N: 'NextPage' }));
    annotations.push(letter.context.register(letter.context.obj({
      Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: 'Unregistered', Rect: [310, 90, 455, 130], F: 4,
    })));
    const original = new Uint8Array(await letter.save({ updateFieldAppearances: false }));
    expect(await validateBasicLetter(original)).toMatchObject({ ok: true, pageCount: 2 });

    const result = await assembleEndorsement(await makePdf(['ENDORSEMENT']), original);
    expect(result.ok).toBe(true);
    const output = await PDFDocument.load(result.pdfBytes);
    const fields = output.getForm().getFields();
    expect(fields.map(field => field.getName())).toEqual(['Basic letter: Signature1']);
    const widget = fields[0].acroField.getWidgets()[0];
    const copied = output.getPage(1);
    expect(widget.P()).toBe(copied.ref);
    expect(widget.getRectangle()).toEqual({ x: 310, y: 250, width: 145, height: 35 });
    expect(copied.node.Annots()?.asArray()).toEqual([fields[0].ref]);
    expect(output.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
    const freshPage = output.getPage(2);
    addSignatureFieldToPage(output, freshPage, [310, 250, 455, 285], 'Signature1');
    expect(output.getForm().getFields().map(field => field.getName())).toEqual(['Basic letter: Signature1', 'Signature1']);
    expect((await PDFDocument.load(original)).getForm().getFields().map(field => field.getName()))
      .toEqual(['Signature1', 'Constrained signature', 'Signature with action']);
  });

  it('rejects an unreadable upload and returns the endorsement unchanged', async () => {
    const endorsement = await makePdf(['ENDORSEMENT']);
    const garbage = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04]); // not a PDF

    const result = await assembleEndorsement(endorsement, garbage);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBeTruthy();
    // The endorsement is handed back byte-for-byte, not dropped or truncated.
    expect(result.pdfBytes).toBe(endorsement);
  });

  it('rejects a PDF with no usable pages', async () => {
    const empty = await (await PDFDocument.create()).save();
    const result = await assembleEndorsement(await makePdf(['E']), empty);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // Either "no pages" or "page 1 is empty" — both are valid rejections; the
    // point is a page-less letter never assembles silently.
    expect(result.error).toMatch(/no pages|empty|corrupt/i);
  });

  it('accepts an ArrayBuffer as well as a Uint8Array', async () => {
    const letter = await makePdf(['L']);
    const buf = letter.slice().buffer;
    const result = await assembleEndorsement(await makePdf(['E']), buf);
    expect(result.ok).toBe(true);
  });
});

// Attach-time validation: the upload handler rejects a bad file before it is
// persisted, so the preview's silent fallback can only ever hide bytes that
// were valid when attached — never a file that was broken from the start.
describe('validateBasicLetter', () => {
  it('accepts a readable PDF and reports its page count', async () => {
    const result = await validateBasicLetter(await makePdf(['A', 'B']));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pageCount).toBe(2);
  });

  it('rejects bytes that are not a PDF', async () => {
    const result = await validateBasicLetter(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBeTruthy();
  });

  it('rejects a page-less PDF', async () => {
    const empty = await (await PDFDocument.create()).save();
    const result = await validateBasicLetter(empty);
    expect(result.ok).toBe(false);
  });
});

// The export/preview gate, now pure and testable — an integration test used to
// claim to guard this without ever invoking it.
describe('shouldAssembleBasicLetter', () => {
  const file = { basicLetterFile: { data: new ArrayBuffer(8) } };

  it('assembles a new-page endorsement with a letter attached', () => {
    expect(shouldAssembleBasicLetter('new_page_endorsement', file)).toBe(true);
  });

  it('never assembles a same-page endorsement — it lives ON the letter, not after it', () => {
    expect(shouldAssembleBasicLetter('same_page_endorsement', file)).toBe(false);
  });

  it('never assembles a stale attachment on another doc type', () => {
    expect(shouldAssembleBasicLetter('naval_letter', file)).toBe(false);
  });

  it('no letter, no assembly', () => {
    expect(shouldAssembleBasicLetter('new_page_endorsement', {})).toBe(false);
    expect(shouldAssembleBasicLetter('new_page_endorsement', undefined)).toBe(false);
  });
});
