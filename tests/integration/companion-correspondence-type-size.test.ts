import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { validate } from '../../companion/handler';
import { letterSchema } from '../../companion/letterSchema';
import { renderPdf } from '../../companion/render';
import { renderDocx } from '../../companion/renderDocx';
import { pdfTextLayout } from '../_helpers/pdfTextLayout';

const text = 'AuditFontWitness measures the chosen body size.';
const letter = {
  docType: 'naval_letter', subject: 'BODY SIZE CHECK', from: 'Training Office',
  to: 'Training Officer', paragraphs: [{ text }],
};

it('honors 11-point correspondence body text in Companion PDF and Word', async () => {
  const sizes = [undefined, '10pt', '11pt', '12pt'] as const;
  const widths: number[] = [];
  for (const fontSize of sizes) {
    const request = letterSchema.parse({ ...letter, fontSize });
    expect(validate(request)).toEqual([]);
    const [pdf, word] = await Promise.all([renderPdf(request), renderDocx(request)]);
    const { boxes } = await pdfTextLayout(pdf);
    const body = boxes.find(box => box.text.includes(text));
    expect(body).toBeDefined();
    widths.push(body!.right - body!.left);
    const zip = await JSZip.loadAsync(word);
    const xml = await zip.file('word/styles.xml')!.async('string');
    const defaults = xml.match(/<w:docDefaults>[\s\S]*?<\/w:docDefaults>/)?.[0];
    const halfPoints = 2 * Number.parseInt(fontSize ?? '12pt', 10);
    expect(defaults).toMatch(new RegExp(`<w:sz w:val="${halfPoints}"\\s*/>`));
    const documentXml = await zip.file('word/document.xml')!.async('string');
    const bodyParagraph = documentXml.split('</w:p>').find(paragraph => paragraph.includes(text));
    expect(bodyParagraph).toBeDefined();
    expect(bodyParagraph).not.toMatch(/<w:sz\b/);
  }
  expect(widths[0]).toBeCloseTo(widths[3], 3);
  expect(widths[2] / widths[3]).toBeCloseTo(11 / 12, 2);
  expect(widths[1] / widths[3]).toBeCloseTo(10 / 12, 2);
}, 45_000);

it('rejects sizes not allowed for the requested correspondence type', () => {
  const request = letterSchema.parse({ ...letter, docType: 'action_memorandum', fontSize: '11pt' });
  expect(validate(request)).toContain('fontSize for action_memorandum must be one of: 12pt.');
});
