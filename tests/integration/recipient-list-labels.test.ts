import { describe, expect, it, onTestFinished } from 'vitest';
import { pdfjs } from 'react-pdf';
import { readFile } from 'node:fs/promises';
import { renderTaggedCorrespondence } from '@/services/pdf/accessibility/render';
import { validateGeneratedTaggedPdf } from '@/services/pdf/accessibility/validate';
import { TAGGED_MAIN_FILE } from '@/services/latex/renderDocument';
import { parseLetterFile } from '@/lib/importLetter';
import { compileFixture, compileGeneratedFixture } from '../_helpers/compileLatex';
import { buildBaseline } from '../_helpers/compileMatrix';
import { pdfTextLayout } from '../_helpers/pdfTextLayout';
import { hasPdfToolchain } from '../_helpers/pdfToolchain';

const marker = (index: number) => `RECIPIENT ${String(index).padStart(3, '0')}`;
const wrappedRecipient = ' This recipient line includes a long office title and several supporting offices under the same activity for readiness and correspondence records. It also includes three associated commands for training records and exercise coordination.';

function listFixture() {
  const source = buildBaseline('naval_letter');
  source.formData.subject = 'RECIPIENT LIST PAGINATION';
  source.formData.sigFirst = 'Closure';
  source.formData.sigMiddle = '';
  source.formData.sigLast = 'Closingmarker';
  source.formData.signatureType = 'none';
  source.references = [];
  source.enclosures = [];
  source.paragraphs = Array.from({ length: 15 }, (_, i) => ({ level: 0, text: `Body text sample ${i}` }));
  source.copyTos = [];
  source.distributions = [];
  return source;
}

describe.skipIf(!hasPdfToolchain)('SECNAV ch. 7 §15 recipient page transitions', () => {
  it.each([1, 3])('sets the short Copy to heading and %s recipient rows on consecutive baselines', async count => {
    const source = listFixture();
    source.documentMode = 'compliant';
    source.paragraphs = source.paragraphs.slice(0, 1);
    const recipients = ['AUDIT ARCHIVE', 'EXERCISE RECORDS', 'TRAINING LIAISON'].slice(0, count);
    source.copyTos = recipients.map(text => ({ text }));
    const result = await compileFixture(source);
    expect(result.ok, result.logTail).toBe(true);
    const { boxes } = await pdfTextLayout(result.pdfBytes!);
    const from = boxes.find(box => box.text.startsWith('From:'))!;
    const to = boxes.find(box => box.text.startsWith('To:'))!;
    const rows = ['Copy to:', ...recipients].map(text => boxes.find(box => box.text === text)!);
    for (const [index, row] of rows.slice(1).entries()) {
      expect(row.page).toBe(rows[0].page);
      expect((rows[index].bottom + rows[index].top) / 2 - (row.bottom + row.top) / 2).toBeCloseTo(from.top - to.top, 1);
    }
  });

  it.each([
    { label: 'Copy to:', startOnNextPage: false },
    { label: 'Copy to:', startOnNextPage: true },
    { label: 'Distribution:', startOnNextPage: true },
  ])('$label starts on the next page only when needed ($startOnNextPage)', async ({ label, startOnNextPage }) => {
    const source = listFixture();
    const recipients = Array.from({ length: 84 }, (_, i) => ({ text: marker(i) }));
    if (startOnNextPage) {
      recipients[0].text += wrappedRecipient;
    }
    if (label === 'Copy to:') source.copyTos = recipients;
    else source.distributions = recipients;

    const result = await compileFixture(source);
    expect(result.ok, result.logTail).toBe(true);
    const { boxes, collisions } = await pdfTextLayout(result.pdfBytes!);
    const headings = boxes.filter(box => box.text.startsWith(label));
    expect(headings.map(box => [box.page, box.text.replace('’', "'")])).toEqual([
      [1, startOnNextPage ? `${label} (see next page)` : label],
      [2, `${label} (Cont'd)`],
      [3, `${label} (Cont'd)`],
    ]);
    const signature = boxes.find(box => box.text === 'C. CLOSINGMARKER')!;
    expect(signature.page).toBe(1);
    expect(headings[0].top).toBeLessThan(signature.bottom);

    const printedRecipients = boxes.filter(box => /^RECIPIENT \d{3}/.test(box.text));
    expect(printedRecipients.map(box => box.text.slice(0, marker(0).length))).toEqual(recipients.map((_, i) => marker(i)));
    expect(printedRecipients[0].page).toBe(startOnNextPage ? 2 : 1);
    expect(printedRecipients.at(-1)!.page).toBe(3);
    for (const box of [...headings, ...printedRecipients]) {
      expect(box.left, box.text).toBeCloseTo(72, 0);
      expect(box.bottom, box.text).toBeGreaterThanOrEqual(71);
      expect(box.top, box.text).toBeLessThanOrEqual(721);
    }
    expect(collisions).toEqual([]);
  }, 120_000);

  it('keeps every line of an entry taller than a page and reimports it as one recipient', async () => {
    const source = listFixture();
    source.paragraphs = source.paragraphs.slice(0, 1);
    const markers = Array.from({ length: 99 }, (_, i) => `LONG${String(i).padStart(3, '0')}`);
    const longRecipient = markers.map(key => `${key} Local train and port office for this letter and the public file.`).join(' ');
    const expected = [longRecipient, 'NEXT OFFICE', '42'];
    source.copyTos = expected.map(text => ({ text }));

    const result = await compileFixture(source);
    expect(result.ok, result.logTail).toBe(true);
    const { boxes, collisions } = await pdfTextLayout(result.pdfBytes!);
    expect(boxes.flatMap(box => box.text.match(/LONG\d{3}/g) ?? [])).toEqual(markers);
    expect(boxes.find(box => box.text.includes(markers.at(-1)!))!.page).toBeGreaterThan(1);
    expect(boxes.some(box => box.page > 1 && box.text.startsWith('Copy to: (Cont'))).toBe(true);
    expect(collisions).toEqual([]);
    const worker = pdfjs.GlobalWorkerOptions.workerSrc;
    pdfjs.GlobalWorkerOptions.workerSrc = import.meta.resolve('pdfjs-dist/build/pdf.worker.mjs');
    onTestFinished(() => { pdfjs.GlobalWorkerOptions.workerSrc = worker; });
    const actual = await parseLetterFile(new File([Uint8Array.from(result.pdfBytes!)], 'continued.pdf', { type: 'application/pdf' }));
    expect(actual.parsed.copyTos).toEqual(expected);
  }, 120_000);

  it('retains list semantics when the heading becomes a forward cue in tagged PDF', async () => {
    const source = listFixture();
    source.copyTos = Array.from({ length: 84 }, (_, i) => ({ text: marker(i) }));
    source.copyTos[0].text += wrappedRecipient;
    const seal = await readFile('public/attachments/dow-seal.png');
    const pdf = await renderTaggedCorrespondence(source, {
      referenceDate: new Date('2026-01-15T12:00:00Z'),
      signal: new AbortController().signal,
      read: () => { throw new Error('Unexpected attachment read'); },
      async loadSeal() { return seal; },
      async compile(files) {
        const tex = Object.fromEntries(Object.entries(files).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
        tex['main.tex'] = tex[TAGGED_MAIN_FILE];
        const result = await compileGeneratedFixture(tex, { 'attachments/dow-seal.png': seal }, 'naval_letter');
        expect(result.ok, result.logTail).toBe(true);
        return result.pdfBytes!;
      },
    });
    const validation = await validateGeneratedTaggedPdf(pdf);
    expect(validation.pages).toBe(3);
    expect(validation.associatedChunks).toBeGreaterThan(84);
    const { boxes } = await pdfTextLayout(pdf);
    expect(boxes.filter(box => box.text.startsWith('Copy to:')).map(box => box.text.replace('’', "'"))).toEqual([
      'Copy to: (see next page)', "Copy to: (Cont'd)", "Copy to: (Cont'd)",
    ]);
  }, 120_000);
});
