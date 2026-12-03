import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { readWordDocument } from '@/services/docx/import/readWord';
import { expect, it } from 'vitest';
import { compileDocxFixture } from '../_helpers/compileDocx';
import { compileFixture } from '../_helpers/compileLatex';
import { buildBaseline } from '../_helpers/compileMatrix';
import { pdfTextLayout } from '../_helpers/pdfTextLayout';

async function wordBody(source: ReturnType<typeof buildBaseline>) {
  const word = await compileDocxFixture(source);
  expect(word.ok, word.log).toBe(true);
  const xml = await (await JSZip.loadAsync(word.docxBytes!)).file('word/document.xml')!.async('string');
  return { xml, bytes: word.docxBytes! };
}

it('places the advisory before the Word break and retains the continuation caption and recipients', async () => {
  const source = buildBaseline('naval_letter');
  source.formData.wordCopyToNewPage = true;
  source.copyTos = [{ text: 'Training Office' }, { text: 'Records Office' }];
  const { bytes, xml } = await wordBody(source);
  expect(xml).toMatch(/Copy to: \(see next page\).*<w:br w:type="page"\/>.*Copy to: \(Cont.?.d\).*Training Office.*Records Office/s);
  const imported = await readWordDocument(bytes, 'continuation.docx');
  expect(imported.headerFields.copyTos).toEqual(['Training Office', 'Records Office']);
  expect(imported.blocks.map(block => block.plainText).join(' ')).not.toMatch(/see next page|Cont['’]d/);
});

it('preserves standalone and leading numeric recipients as literal paragraph text', async () => {
  const source = buildBaseline('naval_letter');
  const distribution = ['NW02 Dist Before', '42', '42 OFFICE', 'NW02 Dist After'];
  const copyTo = ['NW02 Copy Before', '84', '84 OFFICE', 'NW02 Copy After'];
  source.distributions = distribution.map(text => ({ text }));
  source.copyTos = copyTo.map(text => ({ text }));
  const { xml } = await wordBody(source);
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const text = Array.from(document.getElementsByTagName('w:p'), paragraph => paragraph.textContent);
  const fromDistribution = text.slice(text.indexOf('Distribution:')).filter(Boolean);
  expect(fromDistribution).toEqual(['Distribution:', ...distribution, 'Copy to:', ...copyTo]);
});

it('moves a short acknowledgement to a separately identified page on request', async () => {
  const source = buildBaseline('naval_letter');
  Object.assign(source.formData, { appendEndorsement: true, appendEndorsementOnNewPage: true,
    ssic: '5216', subject: 'TRAINING APPOINTMENT', endorsementSigLast: 'REVIEWER', endorsementBody: 'Acknowledged.' });
  expect((await wordBody(source)).xml).toMatch(/<w:br w:type="page"\/>.*FIRST ENDORSEMENT.*on Commanding Officer.*Subj:.*TRAINING APPOINTMENT.*Acknowledged.*REVIEWER/s);
  const pdf = await compileFixture(source);
  expect(pdf.ok, pdf.logTail).toBe(true);
  const { boxes } = await pdfTextLayout(pdf.pdfBytes!);
  expect(boxes.find(line => line.text.includes('FIRST ENDORSEMENT'))?.page).toBe(2);
});
