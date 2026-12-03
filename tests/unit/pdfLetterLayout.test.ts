import { expect, it } from 'vitest';
import { parsedLetterSession } from '@/lib/importLetter';
import { readPdfAgreement, readPdfRecipientLists } from '@/lib/pdfLetterLayout';
import type { PdfLetterLine, PdfLetterPage, PositionedItem } from '@/lib/pdfText';
import { parseNavalLetter } from '@/lib/parseNavalLetter';

function line(text: string, baseline: number, left = 72, right = left + text.length * 6): PdfLetterLine {
  return { text, baseline, left, right, height: 12, parts: [{ str: text, x: left, y: baseline, height: 12, width: right - left }] };
}
function paired(junior: string, senior: string, baseline: number) {
  const first = line(junior, baseline, 72);
  const second = line(senior, baseline, 300);
  const parts: readonly PositionedItem[] = [...first.parts, ...second.parts];
  return { ...first, text: junior + senior, parts };
}
const page = (...lines: PdfLetterLine[]): PdfLetterPage => ({ lines, left: 0, width: 612 });

it('finds a forwarded plain Copy to heading across pages alongside a continued Distribution', () => {
  const result = readPdfRecipientLists([
    page(line('Distribution:', 680), line('NORTH OFFICE', 666)),
    page(line('Subj: ROUTING', 720), line("Distribution: (Cont'd)", 695), line('42', 681), line('Copy to: (see next page)', 625)),
    page(line('Subj: ROUTING', 720), line('Copy to:', 695), line('84 OFFICE', 680), line('LIAISON OFFICE', 666)),
    page(line('Subj: ROUTING', 720), line('Copy to: (Cont’d)', 695), line('84', 680)),
  ]);
  expect(result).toEqual({ copyTos: ['84 OFFICE', 'LIAISON OFFICE', '84'], distributions: ['NORTH OFFICE', '42'] });
});

it('joins a full-width wrapped row and an indented single-spaced continuation while retaining distinct numeric and named recipients', () => {
  const result = readPdfRecipientLists([page(
    line('Distribution:', 700), line('A very long organization name printed through most of the line', 672, 72, 498),
    line('with a continuation', 658), line('42 FIELD OFFICE', 616), line('84', 602),
    line('Copy to:', 530), line('Office with a hanging indent', 516), line('in the document', 502, 87),
    line('42 days after receipt', 488, 87), line('Adjacent office with no indent', 474), line('Another distinct office', 460),
  )]);
  expect(result.distributions).toEqual(['A very long organization name printed through most of the line with a continuation', '42 FIELD OFFICE', '84']);
  expect(result.copyTos).toEqual(['Office with a hanging indent in the document 42 days after receipt', 'Adjacent office with no indent', 'Another distinct office']);
});

it('keeps a pending Copy to continuation when Distribution precedes it on the next page', () => {
  const { copyTos, distributions } = readPdfRecipientLists([
    page(line('Copy to:', 680), line('FIRST COPY OFFICE', 666), line('Copy to: (see next page)', 600)),
    page(line('Distribution:', 680), line('ACTION OFFICE', 666), line('Copy to:', 638), line('SECOND COPY OFFICE', 624)),
  ]);
  expect(copyTos).toEqual(['FIRST COPY OFFICE', 'SECOND COPY OFFICE']);
  expect(distributions).toEqual(['ACTION OFFICE']);
});

it.each([['moa', 'AGREEMENT'], ['mou', 'UNDERSTANDING']])('maps both %s parties, sender symbols and signers into a reissuable draft', (kind, heading) => {
  const { fields, body, unresolved } = readPdfAgreement([page(
    paired('1700', '1510', 660), paired('Ser 71/003', 'Ser REVIEW/21/006', 646), paired('1 Dec 26', '2 Dec 26', 632),
    line(`MEMORANDUM OF ${heading}`, 608), line('BETWEEN', 594), line('SENIOR TRAINING OFFICE', 580),
    line('AND', 566), line('JUNIOR TRAINING OFFICE', 552), line('Subj: TWO PARTIES', 530),
    line('Ref: (a) Brief', 500), line('1. First body paragraph.', 472), line('2. Second body paragraph.', 444),
    paired('E. J. BRAMBLE', 'E. M. STONECROP', 370), paired('Commander', 'Captain', 356), paired('Records Chief', 'Coordination Director', 342),
  )]);
  expect(unresolved).toEqual([]);
  const session = parsedLetterSession({ ...parseNavalLetter(body!), agreementFields: fields }, kind);
  expect(session.paragraphs.map(paragraph => paragraph.text)).toEqual(['First body paragraph.', 'Second body paragraph.']);
  expect(session.formData).toMatchObject({
    moaSubject: 'TWO PARTIES', seniorCommandName: 'SENIOR TRAINING OFFICE', juniorCommandName: 'JUNIOR TRAINING OFFICE',
    seniorSSIC: '1510', juniorSSIC: '1700', seniorSerial: 'REVIEW/21/006', juniorSerial: '71/003', seniorDate: '2 Dec 26', juniorDate: '1 Dec 26',
    seniorSigName: 'E. M. STONECROP', juniorSigName: 'E. J. BRAMBLE', seniorSigRank: 'Captain', juniorSigRank: 'Commander',
    seniorSigTitle: 'Coordination Director', juniorSigTitle: 'Records Chief',
  });
});

it('surfaces layout it cannot attribute to agreement fields', () => {
  const result = readPdfAgreement([page(
    line('MEMORANDUM OF AGREEMENT', 680), line('SINGLE COMMAND', 648), line('Subj: TRAINING', 618),
    line('1. First body paragraph.', 586), line('Unreadable signers', 550),
  )]);
  expect(result.unresolved).toContain('SINGLE COMMAND');
  expect(result.unresolved).toContain('Unreadable signers');
});

it('recognizes a signature-only continuation before an appended PDF with its own numbered text', () => {
  const result = readPdfAgreement([
    page(paired('1700', '1510', 660), line('MEMORANDUM OF AGREEMENT', 608), line('BETWEEN', 594),
      line('SENIOR OFFICE', 580), line('AND', 566), line('JUNIOR OFFICE', 552), line('Subj: TWO PARTIES', 530),
      line('1. Body before the signature page.', 472)),
    page(line('Subj: TWO PARTIES', 710), paired('E. J. BRAMBLE', 'E. M. STONECROP', 620),
      paired('Commander', 'Captain', 606), paired('Records Chief', 'Coordination Director', 592)),
    page(line('1. Numbered attachment content.', 650)),
  ]);
  expect(result.unresolved).toEqual([]);
  expect(parseNavalLetter(result.body!).paragraphs.map(paragraph => paragraph.text)).toEqual(['Body before the signature page.']);
  expect(result.fields).toMatchObject({ juniorSigName: 'E. J. BRAMBLE', seniorSigName: 'E. M. STONECROP', juniorSigRank: 'Commander', seniorSigTitle: 'Coordination Director' });
});
