import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { generateAllLatexFiles } from '@/services/latex/generator';
import { finishCorrespondencePdf } from '@/services/pdf/finishCorrespondencePdf';
import { useDocumentStore } from '@/stores/documentStore';
import { buildBaseline } from '../_helpers/compileMatrix';
import { correspondenceRenderer } from '../_helpers/correspondenceRender';
import { pdfTextLayout, type PdfTextBox } from '../_helpers/pdfTextLayout';

const render = correspondenceRenderer();

async function assertField(bytes: Uint8Array, fieldName: string, signer: PdfTextBox) {
  const pdf = await PDFDocument.load(bytes);
  const widget = pdf.getForm().getSignature(fieldName).acroField.getWidgets()[0];
  const { x, y } = widget.getRectangle();
  expect(widget.P()).toBe(pdf.getPage(signer.page - 1).ref);
  expect(Math.abs(x - signer.left)).toBeLessThan(4);
  expect(y).toBeGreaterThan(signer.bottom + 4);
  expect(y).toBeLessThan(signer.top + 18);
}

describe('template-owned correspondence PDF signing fields', () => {
  it.each(['naval_letter', 'standard_letter', 'multiple_address_letter', 'business_letter'] as const)(
    'anchors the %s field at the signing block when its name also occurs in the body', async docType => {
      const input = buildBaseline(docType);
      Object.assign(input.formData, { sigFirst: 'Casey', sigMiddle: 'E', sigLast: 'Garcia', signatureType: 'digital' });
      input.paragraphs = [{ text: 'C. E. GARCIA reviewed the synthetic training material before it was forwarded.', level: 0 }];
      const result = await finishCorrespondencePdf(await render(input), docType, input.formData, generateAllLatexFiles(input), input.paragraphs);
      expect(result.errors).toEqual([]);
      const { boxes } = await pdfTextLayout(result.pdfBytes);
      const signed = boxes.find(box => box.text === 'C. E. GARCIA');
      expect(signed).toBeDefined();
      expect(boxes.some(box => /GARCIA reviewed/.test(box.text))).toBe(true);
      await assertField(result.pdfBytes, 'Signature1', signed!);
    }, 60_000,
  );

  it('positions the field above the visible accented signer name', async () => {
    const input = buildBaseline('naval_letter');
    Object.assign(input.formData, { sigFirst: 'Casey', sigMiddle: 'E', sigLast: 'García', signatureType: 'digital' });
    const { pdfBytes } = await finishCorrespondencePdf(await render(input), input.docType, input.formData, generateAllLatexFiles(input), input.paragraphs);
    const { boxes } = await pdfTextLayout(pdfBytes);
    // The TeX font can emit the accented letter as separate PDF text items.
    const signed = boxes.find(box => box.text.startsWith('C. E. GARC'));
    expect(signed).toBeDefined();
    await assertField(pdfBytes, 'Signature1', signed!);
  }, 60_000);

  it('keeps an endorsement field off the prepended letter and appended enclosure', async () => {
    const input = buildBaseline('new_page_endorsement');
    input.formData.signatureType = 'digital';
    const attachment = await PDFDocument.create();
    attachment.addPage().drawText('J. A. DOE', { x: 82, y: 690 });
    const bytes = new Uint8Array(await attachment.save());
    input.formData.basicLetterFile = { name: 'basic.pdf', size: bytes.byteLength, data: bytes.buffer };
    const generated = { ...generateAllLatexFiles(input), enclosures: [{ number: 1, title: 'Appendix', data: bytes.buffer }] };
    const { pdfBytes, errors } = await finishCorrespondencePdf(await render(input), input.docType, input.formData, generated, input.paragraphs);
    expect(errors).toEqual([]);
    const { boxes } = await pdfTextLayout(pdfBytes);
    const signers = boxes.filter(box => box.text === 'J. A. DOE');
    expect(signers.map(box => box.page)).toEqual([1, 2, 3]);
    await assertField(pdfBytes, 'Signature1', signers[1]);
  }, 60_000);

  it.each(['moa', 'mou'] as const)('keeps each %s signing field over its own abbreviated signer', async docType => {
    const input = buildBaseline(docType);
    Object.assign(input.formData, { juniorSigName: 'Julie North', seniorSigName: 'Sophie West', signatureType: 'digital' });
    const { pdfBytes } = await finishCorrespondencePdf(await render(input), docType, input.formData, generateAllLatexFiles(input), input.paragraphs);
    const { boxes } = await pdfTextLayout(pdfBytes);
    for (const [name, field] of [['J. NORTH', 'JuniorSignature'], ['S. WEST', 'SeniorSignature']]) {
      const signer = boxes.find(box => box.text === name);
      expect(signer).toBeDefined();
      await assertField(pdfBytes, field, signer!);
    }
  }, 60_000);

  it('omits a standalone Information Memorandum field even for an older draft with digital signing', async () => {
    const input = buildBaseline('information_memorandum');
    input.formData.signatureType = 'digital';
    const { pdfBytes } = await finishCorrespondencePdf(await render(input), input.docType, input.formData, generateAllLatexFiles(input), input.paragraphs);
    const pdf = await PDFDocument.load(pdfBytes);
    expect(pdf.getForm().getFields()).toHaveLength(0);
    expect((await pdfTextLayout(pdfBytes)).boxes.some(box => /^FROM:/.test(box.text))).toBe(true);
  }, 60_000);

  it('clears the letter signing style when the author changes to Information Memorandum', () => {
    const prior = useDocumentStore.getState();
    try {
      prior.setDocType('naval_letter');
      prior.setField('signatureType', 'digital');
      prior.setDocType('information_memorandum');
      expect(useDocumentStore.getState().docType).toBe('information_memorandum');
      expect(useDocumentStore.getState().formData.signatureType).toBe('none');
    } finally {
      useDocumentStore.setState(prior);
    }
  });

  it('retains the signature image style that Word places on the Information Memorandum FROM line', () => {
    const prior = useDocumentStore.getState();
    try {
      prior.setDocType('naval_letter');
      prior.setField('signatureType', 'image');
      prior.setDocType('information_memorandum');
      expect(useDocumentStore.getState().formData.signatureType).toBe('image');
    } finally {
      useDocumentStore.setState(prior);
    }
  });
});
