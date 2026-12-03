import { beforeEach, describe, expect, it, vi } from 'vitest';

// Keep the actual parser and detectors; only file extraction needs a stand-in.
vi.mock('@/lib/pdfText', () => ({ extractPdfLetterText: vi.fn() }));

import { parseLetterText, parseLetterFile, hasParsedContent, parsedLetterSession } from '@/lib/importLetter';
import { generateAllLatexFiles } from '@/services/latex/generator';
import { extractPdfLetterText } from '@/lib/pdfText';
import { WORD_NS, wordImportFixture, wordParagraph } from '../_helpers/wordImportFixture';
import { installWordXmlDom } from '../_helpers/wordXmlDom';
installWordXmlDom();

const letter = `UNCLASSIFIED
5216
Ser 1000/001
12 Nov 26

From: Example sender
To: Example recipient
Via: Example reviewer
Subj: SAMPLE LETTER IMPORT
Ref: (a) Sample reference
Encl: (1) Sample enclosure

1. First sample paragraph.
   a. Sample subparagraph.
2. Second sample paragraph.

A. B. EXAMPLE

Copy to:
Example copy recipient`;

beforeEach(() => vi.resetAllMocks());

describe('shared letter-text import pipeline', () => {
  it.each(['\n', '\r\n', '\r'])('recognizes separate editable fields with %j line endings', (lineEnding) => {
    const result = parseLetterText(letter.replace(/\n/g, lineEnding));
    expect(result.parsed).toEqual({
      ssic: '5216', serial: '1000/001', date: '12 Nov 26',
      from: 'Example sender', to: 'Example recipient', via: 'Example reviewer',
      subject: 'SAMPLE LETTER IMPORT',
      references: ['Sample reference'], enclosures: ['Sample enclosure'],
      paragraphs: [
        { text: 'First sample paragraph.', level: 0 },
        { text: 'Sample subparagraph.', level: 1 },
        { text: 'Second sample paragraph.', level: 0 },
      ],
      signature: { first: 'A', middle: 'B', last: 'EXAMPLE' },
      copyTos: ['Example copy recipient'],
    });
    expect(result.detection).toMatchObject({ docType: 'naval_letter', confidence: 'high' });
    expect(result.classification).toMatchObject({ classLevel: 'unclassified', found: true });
    expect(hasParsedContent(result.parsed)).toBe(true);
    expect(extractPdfLetterText).not.toHaveBeenCalled();
  });

  it.each([['naval_letter', 'aa'], ['new_page_endorsement', 'aa'], ['new_page_endorsement', 'a0']])(
    'preserves imported continuation labels in a %s, including %s',
    (docType, continued) => {
      const source = parseLetterText(`From: Example sender\nTo: Example recipient\nSubj: TRAINING\nRef:\n(z) First source\n(${continued}) Second source\n\n1. See reference (${continued}).`);
      const session = parsedLetterSession(source.parsed, docType);
      expect(session.references).toEqual([{ letter: 'z', title: 'First source' }, { letter: continued, title: 'Second source' }]);
      expect(session.paragraphs[0].text).toBe(`See reference (${continued}).`);
      if (docType === 'new_page_endorsement') expect(session.formData.startingReferenceLetter).toBe('z');
      const files = generateAllLatexFiles(session).texFiles;
      expect(files['references.tex']).toContain(`\\lastrefitem{${continued}}{Second source}`);
      expect(files['body.tex']).toContain(`\\reflink{${continued}}`);
    },
  );

  it.each(['', ' \r\n\t ', 'Some text without recognizable letter structure.'])('does not import unrecognized input: %j', (text) => {
    expect(hasParsedContent(parseLetterText(text).parsed)).toBe(false);
  });

  it('uses the existing document-type detection for pasted text', () => {
    expect(parseLetterText('MEMORANDUM FOR THE RECORD\n\n1. Sample body.').detection)
      .toMatchObject({ docType: 'mfr', confidence: 'high' });
  });

  it('produces the same result for pasted text and text extracted from a PDF', async () => {
    vi.mocked(extractPdfLetterText).mockResolvedValue({ body: letter, markings: '' });
    expect(await parseLetterFile(new File(['%PDF'], 'sample.pdf', { type: 'application/pdf' })))
      .toEqual(parseLetterText(letter));
  });

  it('detects a PDF footer marking without adding it to the recipients', async () => {
    vi.mocked(extractPdfLetterText).mockResolvedValue({ body: letter, markings: 'SECRET' });
    const result = await parseLetterFile(new File(['%PDF'], 'marked.pdf'));
    expect(result.classification.classLevel).toBe('secret');
    expect(result.parsed.copyTos).toEqual(['Example copy recipient']);
  });

  it('keeps the opening letter format and sender fields when an attached PDF has an agreement title', async () => {
    const attachment = 'MEMORANDUM OF AGREEMENT\nBETWEEN\nEXERCISE OFFICES';
    const pages = [letter, attachment].map(page => ({ width: 612, left: 0,
      lines: page.split('\n').filter(Boolean).map((text, index) => ({ text, left: 72, right: 200, baseline: 720 - index * 14, height: 12, parts: [] })),
    }));
    vi.mocked(extractPdfLetterText).mockResolvedValue({ body: `${letter}\n\n${attachment}`, markings: '', pages });
    const result = await parseLetterFile(new File(['%PDF'], 'letter-with-agreement.pdf'));
    expect(result.detection.docType).toBe('naval_letter');
    expect(result.pdfAgreement).toBeUndefined();
    expect(result.parsed).toMatchObject({ ssic: '5216', serial: '1000/001', date: '12 Nov 26',
      signature: { first: 'A', middle: 'B', last: 'EXAMPLE' } });
  });

  it.each(['pdf', 'docx'])('loads all action addressees from a %s separately from Copy to', async (format) => {
    const recipients = ['Command Alpha', 'Command Bravo', 'Command Charlie', 'Command Delta', 'Command Echo'];
    const text = `${letter}\n\nDistribution: ${recipients.join('\n')}`;
    vi.mocked(extractPdfLetterText).mockResolvedValue({ body: text, markings: '' });
    const contents = format === 'docx'
      ? (await wordImportFixture(text.split('\n').map(wordParagraph).join(''))).buffer as ArrayBuffer
      : '%PDF';

    const { parsed } = await parseLetterFile(new File([contents], `distribution.${format}`));
    const session = parsedLetterSession(parsed, 'multiple_address_letter');
    expect(session.distributions).toEqual(recipients.map(recipient => ({ text: recipient })));
    expect(session.copyTos).toEqual([{ text: 'Example copy recipient' }]);
    expect(session.formData.subject).toBe('SAMPLE LETTER IMPORT');
    expect(session.paragraphs.some(paragraph => paragraph.text === 'First sample paragraph.')).toBe(true);
  });

  it('recognizes the subject table of a Word letter addressed only by Distribution', async () => {
    const rows = [['From:', 'Training Office'], ['', ''], ['Subj:', 'TRAINING RECORD']];
    const grid = rows.map(row => `<w:tr>${row.map(cell => `<w:tc>${wordParagraph(cell)}</w:tc>`).join('')}</w:tr>`).join('');
    const bytes = await wordImportFixture(`<w:tbl>${grid}</w:tbl>` +
      ['1. Training body.', 'A. B. EXAMPLE', 'Distribution:', 'Regional Training Office'].map(wordParagraph).join(''));
    const { parsed } = await parseLetterFile(new File([bytes.buffer as ArrayBuffer], 'distribution.docx'));
    expect(parsed).toMatchObject({ from: 'Training Office', subject: 'TRAINING RECORD', distributions: ['Regional Training Office'] });
    expect(parsed.to).toBeUndefined();
    expect(parsed.paragraphs.map(paragraph => paragraph.text)).toEqual(['Training body.']);
  });

  it('keeps DOCX header/footer markings in classification detection', async () => {
    const body = letter.replace('UNCLASSIFIED\n', '');
    const bytes = await wordImportFixture(body.split('\n').map(wordParagraph).join(''), { 'word/header1.xml': `<w:hdr xmlns:w="${WORD_NS}">${wordParagraph('UNCLASSIFIED')}</w:hdr>` });
    const result = await parseLetterFile(new File([bytes.buffer as ArrayBuffer], 'sample.docx'));
    const { paragraphs: _paragraphs, ...fields } = parseLetterText(body).parsed;
    expect(result.parsed).toMatchObject(fields);
    expect(result.parsed.paragraphs.some(paragraph => paragraph.text === 'First sample paragraph.')).toBe(true);
    expect(result.classification).toMatchObject({ classLevel: 'unclassified', found: true });
    expect(parseLetterText(body).classification.found).toBe(false);
  });

  it('rejects an unreadable header instead of silently omitting possible markings', async () => {
    const bytes = await wordImportFixture(letter.split('\n').map(wordParagraph).join(''), { 'word/header1.xml': '<w:hdr><' });
    await expect(parseLetterFile(new File([bytes.buffer as ArrayBuffer], 'sample.docx'))).rejects.toThrow();
  });
});
