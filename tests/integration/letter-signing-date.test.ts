import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { compileDocxFixture } from '../_helpers/compileDocx';
import { compileFixture } from '../_helpers/compileLatex';
import { buildBaseline } from '../_helpers/compileMatrix';
import { pdfTextLayout } from '../_helpers/pdfTextLayout';

it.each([false, true])('keeps the date only when the draft is ready to be dated, dateAtSigning=%s', async dateAtSigning => {
  const source = buildBaseline('naval_letter');
  const date = '28 Oct 26';
  Object.assign(source.formData, { dateAtSigning, date });
  const [pdf, word] = await Promise.all([compileFixture(source), compileDocxFixture(source)]);
  expect(pdf.ok, pdf.logTail).toBe(true);
  expect(word.ok, word.log).toBe(true);
  const xml = await (await JSZip.loadAsync(word.docxBytes!)).file('word/document.xml')!.async('string');
  const { boxes } = await pdfTextLayout(pdf.pdfBytes!);
  expect(xml.includes(date)).toBe(!dateAtSigning);
  expect(boxes.some(line => line.text === date)).toBe(!dateAtSigning);
  expect(source.formData.date).toBe(date);
});
