import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { compileDocxFixture } from '../_helpers/compileDocx';
import { compileFixture } from '../_helpers/compileLatex';
import { buildBaseline } from '../_helpers/compileMatrix';
import { pdfTextLayout } from '../_helpers/pdfTextLayout';

async function wordBody(source: ReturnType<typeof buildBaseline>) {
  const word = await compileDocxFixture(source);
  expect(word.ok, word.log).toBe(true);
  return (await JSZip.loadAsync(word.docxBytes!)).file('word/document.xml')!.async('string');
}

it('places the advisory before the Word break and retains the continuation caption and recipients', async () => {
  const source = buildBaseline('naval_letter');
  source.formData.wordCopyToNewPage = true;
  source.copyTos = [{ text: 'Training Office' }, { text: 'Records Office' }];
  expect(await wordBody(source)).toMatch(/Copy to: \(see next page\).*<w:br w:type="page"\/>.*Copy to: \(Cont.?.d\).*Training Office.*Records Office/s);
});

it('moves a short acknowledgement to a separately identified page on request', async () => {
  const source = buildBaseline('naval_letter');
  Object.assign(source.formData, { appendEndorsement: true, appendEndorsementOnNewPage: true,
    ssic: '5216', subject: 'TRAINING APPOINTMENT', endorsementSigLast: 'REVIEWER', endorsementBody: 'Acknowledged.' });
  expect(await wordBody(source)).toMatch(/<w:br w:type="page"\/>.*FIRST ENDORSEMENT.*on Commanding Officer.*Subj:.*TRAINING APPOINTMENT.*Acknowledged.*REVIEWER/s);
  const pdf = await compileFixture(source);
  expect(pdf.ok, pdf.logTail).toBe(true);
  const { boxes } = await pdfTextLayout(pdf.pdfBytes!);
  expect(boxes.find(line => line.text.includes('FIRST ENDORSEMENT'))?.page).toBe(2);
});
