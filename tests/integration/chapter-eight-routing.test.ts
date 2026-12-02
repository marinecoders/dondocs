import { spawnSync } from 'node:child_process';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { compileFixture, formatFailure } from '../_helpers/compileLatex';
import { compileDocxFixture, formatDocxFailure } from '../_helpers/compileDocx';
import { buildBaseline } from '../_helpers/compileMatrix';
import { pdfTextLayout } from '../_helpers/pdfTextLayout';

const available = ['pdflatex', 'pandoc'].every(command => spawnSync(command, ['--version']).status === 0);

describe.skipIf(!available)('Chapter 7 and 8 letter addressing', () => {
  it.each([4, 5])('places %i action addressees in the correct block in PDF and Word', async count => {
    const store = buildBaseline('multiple_address_letter');
    const recipients = Array.from({ length: count }, (_, i) =>
      `RECIPIENT${i + 1} Commanding Officer, Northern Regional Training and Exercise Coordination Division`);
    Object.assign(store.formData, {
      to: recipients.join('\r\n'), sigFirst: 'Avery', sigLast: 'Sender', sigRank: 'Major', sigTitle: 'Training Officer',
      officeCode: 'QA', serial: '0123', ssic: '5987',
    });
    store.distributions = [];
    store.copyTos = [{ text: 'INFORMATION COPY' }];
    const [native, word] = await Promise.all([compileFixture(store), compileDocxFixture(store)]);
    expect(native.ok, formatFailure('Chapter 8 PDF', native)).toBe(true);
    expect(word.ok, formatDocxFailure('Chapter 8 DOCX', word)).toBe(true);
    const { boxes } = await pdfTextLayout(native.pdfBytes!);
    const pdf = boxes.map(box => box.text).join(' ');
    const docx = await (await JSZip.loadAsync(word.docxBytes!)).file('word/document.xml')!.async('string');
    for (const output of [pdf, docx]) {
      expect(output).toContain('A. SENDER');
      expect(output).not.toMatch(/Major|Training Officer/);
      expect(output).toContain('Ser QA/0123');
      for (let i = 1; i <= count; i++) expect(output.match(new RegExp(`RECIPIENT${i}\\b`, 'g'))).toHaveLength(1);
      if (count === 4) expect(output).toMatch(/To:.*RECIPIENT1.*RECIPIENT4.*A\. SENDER/s);
      else {
        expect(output).not.toMatch(/\bTo:/);
        expect(output).toMatch(/A\. SENDER.*Distribution:.*RECIPIENT1.*RECIPIENT5.*Copy to:.*INFORMATION COPY/s);
      }
    }
    const serial = boxes.find(box => box.text === 'Ser QA/0123')!;
    expect(serial.right).toBeGreaterThan(500);
    expect(store.formData.to).toBe(recipients.join('\r\n'));
    expect(store.distributions).toEqual([]);
  }, 60_000);

  it.each([false, true])('sets the naval sender block at right with a valid date-to-From gap, reply=%s', async inReplyTo => {
    const store = buildBaseline('naval_letter');
    Object.assign(store.formData, { inReplyTo, ssic: '5987', officeCode: 'QA', serial: '0123', date: '18 Nov 26' });
    const native = await compileFixture(store);
    expect(native.ok, formatFailure('Chapter 7 PDF', native)).toBe(true);
    const { boxes } = await pdfTextLayout(native.pdfBytes!);
    const serial = boxes.find(box => box.text === 'Ser QA/0123')!;
    const date = boxes.find(box => box.text === '18 Nov 26')!;
    const from = boxes.find(box => box.text.startsWith('From:'))!;
    expect(serial.right).toBeGreaterThan(500);
    expect(from.left).toBeCloseTo(72, 0);
    expect(date.top - from.top).toBeGreaterThan(19);
    expect(date.top - from.top).toBeLessThan(34);
    expect(boxes.some(box => box.text === 'IN REPLY REFER TO')).toBe(inReplyTo);
  });
});
