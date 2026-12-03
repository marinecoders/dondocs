import { PDFDocument, StandardFonts } from 'pdf-lib';
import { pdfjs } from 'react-pdf';
import { beforeAll, expect, it } from 'vitest';
import { missingBasicLetterPdfFields, readBasicLetterPdf } from '@/lib/basicLetterPdf';

beforeAll(() => {
  pdfjs.GlobalWorkerOptions.workerSrc = import.meta.resolve('pdfjs-dist/build/pdf.worker.mjs');
});

async function makePdf(pages: string[][], folios: number[] = []): Promise<ArrayBuffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  for (const [pageIndex, lines] of pages.entries()) {
    const page = pdf.addPage([612, 792]);
    page.drawRectangle({ x: 50, y: 50, width: 20, height: 20 });
    lines.forEach((text, index) => {
      if (text) page.drawText(text, { x: 72, y: 715 - index * 14, size: 12, font });
    });
    const folio = folios[pageIndex];
    if (folio !== undefined) page.drawText(String(folio), { x: 303, y: 36, size: 12, font });
  }
  return Uint8Array.from(await pdf.save()).buffer;
}

const opening = ['5216', 'Ser S-3/0123', '15 Jan 26', '', 'From: Commanding Officer', 'To: Regional Director', 'Subj: TRAINING RECORDS'];

it('reads SSIC, subject, the actual command serial and continued labels from a real text-layer PDF', async () => {
  const data = await makePdf([
    [...opening, 'Ref: (z) Final single-letter reference', '', '1'],
    ['Subj: TRAINING RECORDS', '', '(aa) Reference on page two', '(ab) Final original reference',
      'Encl: (5) Original first listed enclosure', '(6) Original second listed enclosure', '',
      '1. This describes the training records.'],
  ]);
  const originalBytes = data.slice(0);
  expect(await readBasicLetterPdf(data)).toEqual({
    ssic: '5216', subject: 'TRAINING RECORDS',
    basicLetterId: 'Commanding Officer ltr 5216 Ser S-3/0123 of 15 Jan 26',
    startingReferenceLetter: 'ac', startingEnclosureNumber: 7,
  });
  expect(data.byteLength).toBe(originalBytes.byteLength);
  expect(new Uint8Array(data)).toEqual(new Uint8Array(originalBytes));
});

it.each([{ folios: [7, 8], next: 9 }, { folios: [7, 4], next: null }, { folios: [7], next: null }])(
  'inherits the basic letter and checks the printed sequence $folios', async ({ folios, next }) => {
    const content = [...opening];
    content.splice(4, 0, 'SECOND ENDORSEMENT on Office ltr 5216 Ser 001 of 4 Jan 26', '');
    const data = await makePdf([[...content, 'Ref: (z) Only prior reference', 'Encl: (12) Attachment', '', '1. Body'], ['Continuation.']], folios);
    expect(await readBasicLetterPdf(data)).toMatchObject({
      basicLetterId: 'Office ltr 5216 Ser 001 of 4 Jan 26', startingReferenceLetter: 'aa', startingEnclosureNumber: 13,
      startingPageNumber: next,
    });
  });

it('leaves ambiguous counters and non-text openings for author entry', async () => {
  const data = await makePdf([
    [...opening, 'Ref: (a) First reference', '(e) Uncertain label', 'Encl: Unnumbered enclosure',
      '', 'This is an unnumbered body outside the headings.'],
  ]);
  const details = await readBasicLetterPdf(data);
  expect(details).toMatchObject({ ssic: '5216', subject: 'TRAINING RECORDS' });
  expect(details.startingReferenceLetter).toBeUndefined();
  expect(details.startingEnclosureNumber).toBeUndefined();
  const inline = await readBasicLetterPdf(await makePdf([
    [...opening, 'Ref: (z) First text (aa) Second text', 'Encl: (5) First text (6) Second text', '', '1. Body'],
  ]));
  expect(inline.startingReferenceLetter).toBeUndefined();
  expect(inline.startingEnclosureNumber).toBeUndefined();
  expect(await readBasicLetterPdf(await makePdf([[], opening]))).toEqual({});
});

it('keeps every manually entered field and fills placeholders only', () => {
  const metadata = { ssic: '5216', subject: 'Source subject', basicLetterId: 'Source ID', startingReferenceLetter: 'ab', startingEnclosureNumber: 12 };
  expect(missingBasicLetterPdfFields(metadata, {
    ssic: '1000', subject: '[SUBJECT]', basicLetterId: 'Manual ID', startingReferenceLetter: 'z', startingEnclosureNumber: 1,
  })).toEqual({ subject: 'Source subject' });
});
