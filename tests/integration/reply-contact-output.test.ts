import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { compileDocxFixture } from '../_helpers/compileDocx';
import { compileFixture } from '../_helpers/compileLatex';
import { buildBaseline } from '../_helpers/compileMatrix';
import { pdfTextLayout } from '../_helpers/pdfTextLayout';
import { toStore } from '../../companion/letterInput';

it('retains an explicit reply contact in Word and PDF without using the marking address', async () => {
  const source = buildBaseline('naval_letter');
  Object.assign(source.formData, { replyContactName: 'Training Desk', replyContactPhone: '555-0101',
    replyContactEmail: 'reply@example.test', pocEmail: 'marking-only@example.test', classLevel: 'unclassified' });
  const previous = structuredClone(source.paragraphs);
  const word = await compileDocxFixture(source);
  const pdf = await compileFixture(source);
  expect(word.ok, word.log).toBe(true);
  expect(pdf.ok, pdf.logTail).toBe(true);
  const xml = await (await JSZip.loadAsync(word.docxBytes!)).file('word/document.xml')!.async('string');
  const rendered = (await pdfTextLayout(pdf.pdfBytes!)).boxes.map(line => line.text).join(' ');
  for (const text of [xml, rendered]) {
    expect(text).toMatch(/Point of contact:.*Training Desk.*555-0101.*reply@example\.test/s);
    expect(text).not.toContain('marking-only@example.test');
    expect(text.match(/reply@example\.test/g)).toHaveLength(1);
  }
  expect(source.paragraphs).toEqual(previous);
});

it('maps the Companion reply contact separately from the marking contact', () => {
  const store = toStore({ docType: 'naval_letter', subject: 'Training', replyContact: { email: 'reply@example.test' } });
  expect(store.formData.replyContactEmail).toBe('reply@example.test');
  expect(store.formData.pocEmail).not.toBe('reply@example.test');
});
