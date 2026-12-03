import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { generateFlatLatex } from '@/services/latex/flat-generator';
import { buildBaseline } from '../_helpers/compileMatrix';
import { correspondenceRenderer } from '../_helpers/correspondenceRender';
import { pdfTextLayout, type PdfTextBox } from '../_helpers/pdfTextLayout';

const normalizeSpaces = (value: string) => value.replace(/\s+/g, ' ').trim();
const compact = (value: string) => value.replace(/\s/g, '');
const pageText = (boxes: PdfTextBox[], page: number) => normalizeSpaces(
  boxes.filter(box => box.page === page).map(box => box.text).join(' '),
);

function expectWithinRightMargin(boxes: PdfTextBox[]) {
  // This fixture uses US Letter and a one-inch right margin. Allow a small
  // tolerance for pdfTeX points versus physical PDF points.
  expect(Math.max(...boxes.map(box => box.right))).toBeLessThanOrEqual(541);
}

describe('correspondence PDF text flow', () => {
  const render = correspondenceRenderer();

  it.each([false, true])('keeps all subject words on first and continuation pages with underline=%s', async underlineSubject => {
    const subject = 'Coordination for Records Transfer and Review of Personnel Case Documentation';
    const store = buildBaseline('naval_letter');
    Object.assign(store.formData, { subject, underlineSubject, showSubjectOnContinuation: true });
    store.paragraphs = Array.from({ length: 11 }, () => ({
      level: 0, text: 'Coordinate the next scheduled review and keep the personnel file current. '.repeat(9),
    }));
    const { boxes } = await pdfTextLayout(await render(store));
    for (const page of [1, 2]) expect(pageText(boxes, page)).toContain(subject.toUpperCase());
    expectWithinRightMargin(boxes);
  }, 60_000);

  it.each(['WQ'.repeat(28), 'WOUNDED WARRIOR WORKFORCE MANAGEMENT, AWARDS, AND MENTORING'])('fits the subject %s without clipping', async subject => {
    const store = buildBaseline('naval_letter');
    Object.assign(store.formData, { subject, underlineSubject: false });
    const { boxes } = await pdfTextLayout(await render(store));
    expect(compact(pageText(boxes, 1))).toContain(compact(subject));
    expectWithinRightMargin(boxes);
  }, 60_000);

  it('wraps a long run-in heading and leaves the following paragraph visible', async () => {
    const header = 'Annual Review Procedures for Regional Access Management, Records Inventory, and Required Training Documentation';
    const body = 'SENTINEL The regional office will review and record the changes before sending the final instructions.';
    const store = buildBaseline('naval_letter');
    store.paragraphs = [{ header, text: body, level: 0 }];
    const { boxes } = await pdfTextLayout(await render(store));
    expect(pageText(boxes, 1)).toContain(`${header}. ${body}`);
    expectWithinRightMargin(boxes);
  }, 60_000);

  it('preserves the characters of long From, To, Via and body identifiers', async () => {
    const digest = (field: string) => createHash('sha512').update(field).digest('hex');
    const store = buildBaseline('naval_letter');
    Object.assign(store.formData, { from: digest('From'), to: digest('To'), via: digest('Via') });
    store.paragraphs = [
      { level: 0, text: `VERIFY ${digest('plain')}.` },
      { level: 0, text: `VERIFY __${digest('underline')}__ AFTERHASH.` },
    ];
    const { boxes } = await pdfTextLayout(await render(store));
    const text = compact(pageText(boxes, 1));
    for (const field of ['From', 'To', 'Via', 'plain', 'underline']) expect(text).toContain(digest(field));
    expect(text).toContain('AFTERHASH.');
    expectWithinRightMargin(boxes);
  }, 60_000);

  it('preserves run-in heading punctuation in PDF and Word source', async () => {
    const store = buildBaseline('naval_letter');
    store.paragraphs = [
      { level: 0, header: 'Scope:', text: 'This paragraph describes the scope.' },
      { level: 0, header: 'Where to File?', text: 'File at the designated office.' },
      { level: 0, header: 'Deadline.', text: 'Complete the filing today.' },
      { level: 0, header: 'U.S.', text: '' },
    ];
    const { boxes } = await pdfTextLayout(await render(store));
    const text = pageText(boxes, 1);
    expect(text).toContain('Scope: This paragraph');
    expect(text).toContain('Where to File? File at');
    expect(text).toContain('Deadline. Complete the filing');
    expect(text).toContain('U.S.');
    const word = generateFlatLatex(store);
    expect(word).toContain('\\uline{Scope:} This paragraph');
    expect(word).toContain('\\uline{Where to File?} File at');
    expect(word).toContain('\\uline{Deadline}. Complete the filing');
    expect(word).toContain('\\uline{U.S.}');
  }, 60_000);
});
