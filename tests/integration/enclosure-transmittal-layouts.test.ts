import { expect, it } from 'vitest';
import JSZip from 'jszip';
import { buildBaseline } from '../_helpers/compileMatrix';
import { compileFixture, formatFailure } from '../_helpers/compileLatex';
import { compileDocxFixture, formatDocxFailure } from '../_helpers/compileDocx';
import { pdfTextLayout } from '../_helpers/pdfTextLayout';
import { CUI_TRANSMITTAL_NOTE } from '@/lib/enclosureMarkings';
import { postProcessDocx } from '@/services/docx/pandoc-converter';
import { cuiDesignationLines } from '@/services/docx/pageFurniture';

it.each(['business_letter', 'executive_correspondence'] as const)('prints a confirmed transmittal note on custom %s PDF and Word faces', async docType => {
  const source = buildBaseline(docType);
  source.documentMode = 'custom';
  Object.assign(source.formData, { classLevel: 'cui', cuiTransmittalNote: true, cuiControlledBy: 'Synthetic Office', cuiCategory: 'PRVCY', cuiDissemination: 'NOFORN' });
  source.enclosures = [{ title: 'Controlled appendix', marking: { classLevel: 'cui' } }];
  source.paragraphs = [{ level: 0, text: 'Synthetic public transmittal body.' }];
  const pdf = await compileFixture(source);
  expect(pdf.ok, formatFailure('custom transmittal', pdf)).toBe(true);
  const text = (await pdfTextLayout(pdf.pdfBytes!)).boxes.filter(box => box.page === 1).map(box => box.text).join(' ');
  expect(text).toContain(CUI_TRANSMITTAL_NOTE);
  expect(text).toContain('CUI Category: PRVCY');
  expect(text).toContain('Limited Dissemination Control: NOFORN');
  expect(text).not.toContain('CUI//');
  const word = await compileDocxFixture(source);
  expect(word.ok, formatDocxFailure('custom transmittal', word)).toBe(true);
  const output = await postProcessDocx(new Blob([new Uint8Array(word.docxBytes!)]), {
    ...source.formData, docType, cuiDesignation: cuiDesignationLines(source.formData, 'cui'),
  });
  const zip = await JSZip.loadAsync(await output.arrayBuffer());
  const xml = await zip.file('word/document.xml')!.async('string');
  const wordText = [...xml.matchAll(/<w:t\b[^>]*>([^<]*)<\/w:t>/g)].map(match => match[1]).join('');
  const firstFooter = await zip.file('word/footer1.xml')!.async('string');
  const continuationFooter = await zip.file('word/footer2.xml')!.async('string');
  expect(wordText).toContain(CUI_TRANSMITTAL_NOTE);
  for (const line of ['CUI Category: PRVCY', 'Limited Dissemination Control: NOFORN']) {
    expect(firstFooter).toContain(line);
    expect(wordText).not.toContain(line);
    expect(continuationFooter).not.toContain(line);
  }
});
