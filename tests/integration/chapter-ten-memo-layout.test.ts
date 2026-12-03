import { execFileSync } from 'node:child_process';
import mammoth from 'mammoth';
import { describe, expect, it } from 'vitest';
import { taggedCorrespondenceIssues } from '@/services/pdf/accessibility/preflight';
import { compileDocxFixture } from '../_helpers/compileDocx';
import { compileFixture } from '../_helpers/compileLatex';
import { buildBaseline } from '../_helpers/compileMatrix';

async function rendered(source: ReturnType<typeof buildBaseline>) {
  const [pdf, docx] = await Promise.all([compileFixture(source), compileDocxFixture(source)]);
  expect(pdf.ok, pdf.logTail).toBe(true);
  expect(docx.ok, docx.log).toBe(true);
  return [
    execFileSync('pdftotext', ['-layout', '-', '-'], { input: pdf.pdfBytes!, encoding: 'utf8' }),
    (await mammoth.extractRawText({ buffer: Buffer.from(docx.docxBytes!) })).value,
  ];
}

function memo(type: 'mfr' | 'plain_paper_memorandum' | 'decision_memorandum') {
  const source = buildBaseline(type);
  Object.assign(source.formData, {
    date: '23 Nov 26', letterheadMode: 'preprinted', signatureType: 'none',
    sigFirst: 'Quinn', sigMiddle: 'R', sigLast: 'EXAMPLE', sigTitle: 'Records Officer',
  });
  source.references = [];
  source.enclosures = [];
  return source;
}

describe('Chapter 10 memorandum layouts', () => {
  it.each(['', 'TRAINING RECORD'])('prints the MFR subject only when supplied: %j', async subject => {
    const source = memo('mfr');
    Object.assign(source.formData, { subject, underlineSubject: true });
    for (const text of await rendered(source)) {
      expect(text).toContain('23 Nov 26');
      expect(text).toContain('Records Officer');
      expect(text).not.toMatch(/From:\s*$/mi);
      expect(text.includes('Subj:')).toBe(Boolean(subject));
      if (subject) expect(text).toContain(subject);
    }
  }, 60_000);

  it('uses the file-copy layout even when a standalone subject is saved', async () => {
    const source = memo('mfr');
    Object.assign(source.formData, { mfrFileCopy: true, subject: 'STANDALONE SUBJECT', underlineSubject: true });
    expect(taggedCorrespondenceIssues(source)).toEqual([]);
    for (const text of await rendered(source)) {
      expect(text).not.toMatch(/Subj:|STANDALONE SUBJECT/);
      expect(text).toContain('23 Nov 26');
      expect(text).toContain('Records Officer');
    }
  }, 60_000);

  it('keeps separate addressees and via routing in the plain-paper memorandum', async () => {
    const source = memo('plain_paper_memorandum');
    Object.assign(source.formData, { to: 'Training Office\nOperations Office', via: 'Routing Office A\nRouting Office B' });
    for (const text of await rendered(source)) {
      expect(text).toContain('23 Nov 26');
      expect(text).toMatch(/Training Office[^\S\n]*\n\s*Operations Office/);
      expect(text).toMatch(/Via:\s*\(1\)\s*Routing Office A\s+\(2\)\s*Routing Office B/);
    }
  }, 60_000);

  it.each([true, false])('places the three Chapter 10 decision choices after the signer for a single addressee: %s', async single => {
    const source = memo('decision_memorandum');
    source.formData.to = single ? 'Training Officer' : 'Training Officer\nOperations Officer';
    for (const text of await rendered(source)) {
      expect(text.match(/23 Nov 26/g)).toHaveLength(1);
      const signer = text.search(/Q\.\s*R\.\s*EXAMPLE/);
      expect(signer).toBeGreaterThanOrEqual(0);
      if (!single) {
        expect(text).not.toContain(' DECISION:');
        continue;
      }
      const heading = text.indexOf('TRAINING OFFICER DECISION:');
      expect(heading).toBeGreaterThan(signer);
      const tail = text.slice(heading).split('\n').map(line => line.replace(/^\s*_*/, '').trim());
      expect(tail.filter(line => ['Approved', 'Disapproved', 'Other'].includes(line)))
        .toEqual(['Approved', 'Disapproved', 'Other']);
    }
  }, 60_000);
});
