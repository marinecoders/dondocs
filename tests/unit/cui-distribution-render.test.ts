// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { DOMParser } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { describe, it, expect } from 'vitest';
import { renderPdf } from '../../companion/render';
import { toStore, type LetterInput } from '../../companion/letterInput';
import { cuiDesignationLines } from '@/services/docx/pageFurniture';
import { postProcessDocx } from '@/services/docx/pandoc-converter';
import { generateFlatLatex } from '@/services/latex/flat-generator';
import { pdfTextLayout } from '../_helpers/pdfTextLayout';

// The vendored SwiftLaTeX engine and browser template bundle are used here,
// not native TeX or tex/ sources. This runs in the normal npm test CI gate.
const correspondenceTypes = [
  'naval_letter', 'standard_letter', 'business_letter', 'multiple_address_letter',
  'joint_letter', 'same_page_endorsement', 'new_page_endorsement',
  'mfr', 'mf', 'plain_paper_memorandum', 'letterhead_memorandum',
  'standard_memorandum', 'joint_memorandum', 'executive_memorandum',
  'action_memorandum', 'information_memorandum', 'decision_memorandum',
  'executive_correspondence', 'moa', 'mou',
] as const;

const statements = {
  A: 'DISTRIBUTION STATEMENT A: Approved for public release: distribution is unlimited.',
  B: 'DISTRIBUTION STATEMENT B: Distribution authorized to U.S. Government agencies.',
  C: 'DISTRIBUTION STATEMENT C: Distribution authorized to U.S. Government agencies and their contractors.',
  D: 'DISTRIBUTION STATEMENT D: Distribution authorized to Department of Defense and U.S. DoD contractors only.',
  E: 'DISTRIBUTION STATEMENT E: Distribution authorized to DoD Components only.',
  F: 'DISTRIBUTION STATEMENT F: Further distribution only as directed or higher DoD authority.',
};
const bodyText = 'Fictional training correspondence.';
const referencePath = new URL('../../public/lib/pandoc/reference.docx', import.meta.url);

function input(docType: string, statement = 'F', level = 'cui'): LetterInput {
  return {
    docType, subject: 'DISTRIBUTION VERIFICATION', from: 'Commanding Officer', to: 'Commanding General',
    classification: { level, pocEmail: 'training@example.test', cui: { controlledBy: 'Test Command', category: 'CTI', distStatement: statement } },
    references: [{ title: 'Reference verification' }],
    enclosures: [{ title: 'Enclosure verification' }],
    paragraphs: [{ text: bodyText }],
  };
}

async function verifyWordFooter({ docType, formData }: ReturnType<typeof toStore>, expected: string) {
  const classLevel = formData.classLevel ?? 'unclassified';
  const reference = new Blob([new Uint8Array(await readFile(referencePath))]);
  const blob = await postProcessDocx(reference, { docType, classLevel, pageNumbering: 'simple',
    cuiDesignation: cuiDesignationLines(formData, classLevel) });
  const document = await JSZip.loadAsync(await blob.arrayBuffer());
  const read = async (part: string) => new DOMParser().parseFromString(await document.file(`word/${part}.xml`)!.async('string'), 'application/xml');
  const text = async (part: string) => Array.from((await read(part)).getElementsByTagName('w:t'), node => node.textContent);
  expect(await text('footer1')).toEqual(['Controlled by: Test Command', 'CUI Category: CTI', expected, 'POC: training@example.test', 'CUI']);
  expect(await text('footer2')).toEqual(['CUI']);
  expect(await text('document')).not.toContain(expected);
}

async function verifyStatement(request: LetterInput, expected: string) {
  const { boxes } = await pdfTextLayout(await renderPdf(request));
  const start = boxes.findIndex(b => b.text.includes('DISTRIBUTION STATEMENT'));
  const body = boxes.findIndex(b => b.text.includes(bodyText));
  // The first body bullet can be a separate PDF text item. Treat it as the
  // start of the body block and measure the gap against the body text itself.
  const startsBullet = (text: string) => /^•(?:\s|$)/.test(text);
  const next = boxes.findIndex(b => /\b(?:Ref|References?):/.test(b.text) || startsBullet(b.text) || b.text.includes(bodyText));
  expect(start, 'the PDF must label the statement').toBeGreaterThanOrEqual(0);
  expect(body, 'the body must follow the statement').toBeGreaterThan(start);
  expect(next, 'the next document block must follow the statement').toBeGreaterThan(start);
  const statement = boxes.slice(start, next);
  expect(statement.map(b => b.text).join(' ').replace(/\s+/g, ' ')).toBe(expected);
  expect(boxes.filter(b => b.text.includes('DISTRIBUTION STATEMENT'))).toHaveLength(1);
  const previous = boxes[start - 1];
  expect(previous, 'the statement must follow the CUI designation block').toBeDefined();
  expect(previous.page).toBe(statement[0].page);
  expect(previous.bottom - statement[0].top, 'the statement must start its own paragraph').toBeGreaterThan(6);
  const nextBlock = startsBullet(boxes[next].text) ? boxes[body] : boxes[next];
  for (const line of statement) {
    expect(line.page).toBe(nextBlock.page);
    expect(line.left).toBeGreaterThanOrEqual(71);
    expect(line.right).toBeLessThanOrEqual(541);
    // Ending the paragraph must put the next block below every line, with a blank line.
    expect(line.bottom - nextBlock.top).toBeGreaterThan(6);
  }
  // Standalone TeX keeps the designation in the source. Word emits it through
  // the first-page furniture after conversion.
  const store = toStore(request, {});
  expect(generateFlatLatex(store, undefined, 'tex')).toContain(expected);
  await verifyWordFooter(store, expected);
}

describe('CUI distribution statements in rendered correspondence', () => {
  it.each(correspondenceTypes)('%s gives statement F its own labelled paragraph', async docType => {
    await verifyStatement(input(docType), statements.F);
  }, 60_000);

  it.each(['A', 'B', 'C', 'D', 'E'] as const)('prints the full wording for %s in PDF and Word', async letter => {
    await verifyStatement(input('naval_letter', letter), statements[letter]);
  }, 60_000);

  it('preserves a supplied full statement without expanding its first letter', async () => {
    const statement = 'DISTRIBUTION STATEMENT F: Further distribution only as directed by Test Command (6 November 2026) or higher DoD authority.';
    await verifyStatement(input('naval_letter', statement), statement);
  }, 60_000);

  it.each([
    ['cui', ''], ['unclassified', 'F'], ['secret', 'F'],
  ])('omits the statement for level %s and selection %j', async (level, statement) => {
    const { boxes } = await pdfTextLayout(await renderPdf(input('naval_letter', statement, level)));
    expect(boxes.map(b => b.text).join(' ')).not.toMatch(/DISTRIBUTION STATEMENT|Distribution Statement|Further distribution/);
    expect(boxes.some(b => b.text.includes('Ref:'))).toBe(true);
  }, 60_000);
});
