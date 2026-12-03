import { pdfjs } from 'react-pdf';
import { expect, it } from 'vitest';
import { readBasicLetterPdf } from '@/lib/basicLetterPdf';
import { compileFixture } from '../_helpers/compileLatex';
import { buildBaseline } from '../_helpers/compileMatrix';
import { hasPdfToolchain } from '../_helpers/pdfToolchain';

it.skipIf(!hasPdfToolchain)('reads original identifiers and numbered continuations from an exported PDF', async () => {
  pdfjs.GlobalWorkerOptions.workerSrc = import.meta.resolve('pdfjs-dist/build/pdf.worker.mjs');
  const source = buildBaseline('new_page_endorsement');
  source.formData = {
    ...source.formData, subject: 'ORIGINAL TRAINING PLAN', ssic: '5216', serial: 'S-3/0123',
    basicLetterId: 'Training Office ltr 5216 Ser 007 of 4 Jan 26', endorsementOrdinal: 'SECOND',
    startingReferenceLetter: 'aa', startingEnclosureNumber: 5, startingPageNumber: 5, pageNumbering: 'simple', signatureType: 'none',
  };
  source.references = [{ letter: 'aa', title: 'Prior reference AA' }, { letter: 'ab', title: 'Prior reference AB' }];
  source.enclosures = [{ title: 'Prior enclosure five' }, { title: 'Prior enclosure six' }];
  source.paragraphs = [{ text: 'Previous endorsement body.', level: 0 }];
  const result = await compileFixture(source);
  expect(result.ok, result.logTail).toBe(true);
  expect(await readBasicLetterPdf(Uint8Array.from(result.pdfBytes!).buffer)).toEqual({
    ssic: '5216', subject: 'ORIGINAL TRAINING PLAN',
    basicLetterId: 'Training Office ltr 5216 Ser 007 of 4 Jan 26',
    startingReferenceLetter: 'ac', startingEnclosureNumber: 7, startingPageNumber: 6,
  });
}, 60_000);
