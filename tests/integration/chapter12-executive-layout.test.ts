import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { toStore } from '../../companion/letterInput';
import { renderDocx } from '../../companion/renderDocx';
import { postProcessDocx } from '@/services/docx/pandoc-converter';
import { compileDocxFixture } from '../_helpers/compileDocx';
import { buildBaseline } from '../_helpers/compileMatrix';
import { compileFixture, type TestStore } from '../_helpers/compileLatex';
import { pdfTextLayout } from '../_helpers/pdfTextLayout';

async function pdfLayout(source: TestStore) {
  const pdf = await compileFixture(source);
  expect(pdf.ok, pdf.logTail).toBe(true);
  return (await pdfTextLayout(pdf.pdfBytes!)).boxes;
}

async function wordPackage(source: TestStore) {
  const word = await compileDocxFixture(source);
  expect(word.ok, word.log).toBe(true);
  const blob = await postProcessDocx(new Blob([Uint8Array.from(word.docxBytes!)]), { ...source.formData, docType: source.docType });
  return JSZip.loadAsync(await blob.arrayBuffer());
}

const documentXml = (zip: JSZip) => zip.file('word/document.xml')!.async('string');

const toolsAvailable = ['pdflatex', 'pandoc'].every(tool => spawnSync(tool, ['--version']).status === 0);
const libreOffice = process.env.DONDOCS_CORRESPONDENCE_PRINT_LIBREOFFICE;

async function printWord(zip: JSZip) {
  const directory = await mkdtemp(join(tmpdir(), 'dondocs-ch12-print-'));
  const file = join(directory, 'memo.docx');
  try {
    await writeFile(file, await zip.generateAsync({ type: 'uint8array' }));
    const profile = pathToFileURL(join(directory, 'profile')).href;
    execFileSync(libreOffice!, [`-env:UserInstallation=${profile}`, '--headless', '--convert-to', 'pdf', '--outdir', directory, file], { timeout: 20_000 });
    return (await pdfTextLayout(await readFile(join(directory, 'memo.pdf')))).boxes;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe.skipIf(!toolsAvailable)('Chapter 12 executive layouts', () => {
  it('keeps the final Action Memo text with a non-splitting signer row in both Word exporters', async () => {
    const input = {
      docType: 'action_memorandum', subject: 'SIGNER BLOCK', to: 'Training Office', from: 'Review Office',
      paragraphs: [{ text: 'First training bullet.' }, { text: 'Final training bullet.' }],
      coordination: 'TAB B', preparedBy: 'Alex Example',
      signature: { first: 'Casey', last: 'Signer', rank: 'Colonel', title: 'Training Director' },
    };
    const [browser, companion] = await Promise.all([
      wordPackage(toStore(input)),
      renderDocx(input).then(bytes => JSZip.loadAsync(bytes)),
    ]);
    for (const zip of [browser, companion]) {
      const xml = await documentXml(zip);
      const rows = [...xml.matchAll(/<w:tr(?:\s[^>]*)?>[\s\S]*?<\/w:tr>/g)];
      const row = rows.find(match => match[0].includes('DonDocsActionSignature'))?.[0];
      expect(row).toMatch(/<w:trPr><w:cantSplit\/>/);
      expect(row).toMatch(/Casey SIGNER[\s\S]*Colonel[\s\S]*Training Director/);
      expect(row).toMatch(/Casey SIGNER[\s\S]*?<\/w:p>[\s\S]*?Colonel[\s\S]*?<\/w:p>[\s\S]*?Training Director/);
      const paragraphs = [...xml.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].map(match => match[0]);
      const paragraphWith = (label: string) => paragraphs.find(paragraph => paragraph.includes(label));
      expect(paragraphWith('First training bullet.')).not.toContain('DonDocsClosingTail');
      expect(paragraphWith('Final training bullet.')).toMatch(/<w:keepNext\/>[\s\S]*DonDocsClosingTail/);
      expect(paragraphWith('COORDINATION:')).toContain('<w:keepNext/>');
      expect(paragraphWith('Alex Example')).not.toContain('<w:keepNext/>');
    }
  });

  it('keeps an unsigned Companion letter undated and starts the close at the center', async () => {
    const input = {
      docType: 'executive_correspondence',
      unit: { name: 'LETTERHEAD PROBE' },
      to: 'Director of Training', subject: 'Executive letter layout', complimentaryClose: 'Sincerely,',
      signature: { first: 'Casey', last: 'Signer' }, paragraphs: [{ text: 'The training report is enclosed.' }],
      enclosures: [{ title: 'Final training report' }],
    };
    const store = toStore(input);
    expect(store.formData.date).toBe('');
    expect(toStore({ ...input, date: 'May 16, 2018' }).formData.date).toBe('May 16, 2018');
    const [boxes, word] = await Promise.all([pdfLayout(store), renderDocx(input)]);
    expect(boxes.find(box => box.text.includes('Sincerely'))?.left).toBeCloseTo(306, 0);
    expect(boxes.find(box => box.text.includes('Final training report'))?.bottom).toBeLessThan(boxes.find(box => /SIGNER/.test(box.text))!.bottom);
    const xml = await documentXml(await JSZip.loadAsync(word));
    expect(xml).toContain('Final training report');
    expect(xml).toMatch(/Enclosure:[\s\S]*Final training report/);
    expect(xml).not.toMatch(/Encl:/);
  });

  it.each(['standard_memorandum', 'executive_memorandum'] as const)('prints letterhead and closing attachments for %s', async (type) => {
    const source = buildBaseline(type);
    Object.assign(source.formData, { fontSize: '12pt', fontFamily: 'times', letterheadMode: 'full', date: 'October 17, 2026',
      unitLine1: 'STATIONERY PROBE', memorandumFor: 'DIRECTOR OF TRAINING', attnLine: 'ATTENTION PROBE', throughLine: 'THROUGH PROBE',
    });
    source.enclosures = [{ title: 'Closing attachment probe' }];
    source.references = [{ letter: 'a', title: 'First reference probe' }, { letter: 'b', title: 'Second reference probe' }];
    const plainSource = { ...source, formData: { ...source.formData, letterheadMode: 'plain' as const } };
    const [full, plain, word, plainWord] = await Promise.all([pdfLayout(source), pdfLayout(plainSource), wordPackage(source), wordPackage(plainSource)]);
    expect(full.some(box => box.text.includes('STATIONERY PROBE'))).toBe(true);
    expect(plain.some(box => box.text.includes('STATIONERY PROBE'))).toBe(false);
    expect(plain.find(box => box.text.includes('October 17'))!.bottom - full.find(box => box.text.includes('October 17'))!.bottom).toBeCloseTo(72, 0);
    for (const boxes of [full, plain]) {
      const page = boxes.map(box => box.text).join(' ');
      for (const field of ['ATTENTION PROBE', 'THROUGH PROBE', 'References:', 'Attachment:', 'Closing attachment probe']) expect(page).toContain(field);
      expect(page.indexOf('Attachment:')).toBeGreaterThan(page.indexOf('DOE'));
    }
    expect(await documentXml(word)).toMatch(/STATIONERY PROBE[\s\S]*ATTENTION PROBE[\s\S]*THROUGH PROBE[\s\S]*References:[\s\S]*Attachment:[\s\S]*Closing attachment probe/);
    expect(await documentXml(plainWord)).not.toContain('STATIONERY PROBE');
  });

  it.each(['action_memorandum', 'information_memorandum'] as const)('%s carries its own routing and bullet body', async (type) => {
    const source = buildBaseline(type);
    Object.assign(source.formData, {
      unitLine1: 'MEMO STATIONERY PROBE', letterheadMode: 'full', memorandumFor: 'SECRETARY OF THE NAVY', from: 'Alex Reviewer, Director',
      coordination: 'TAB D', preparedBy: 'Casey Writer, 555-0147',
    });
    source.paragraphs = [{ level: 0, text: 'First bullet statement.' }, { level: 0, text: 'Second bullet statement.' }];
    source.enclosures = [{ title: 'Attached training record' }, { title: 'Attached request' }];
    const [pdf, word] = await Promise.all([pdfLayout(source), wordPackage(source)]);
    const text = pdf.map(box => box.text).join(' ');
    const xml = await documentXml(word);
    for (const field of ['MEMO STATIONERY PROBE', 'FOR:', 'FROM:', 'Alex Reviewer', 'COORDINATION:', 'TAB D', 'Attachments:', 'Prepared by:', 'Casey Writer']) {
      expect(text).toContain(field);
      expect(xml).toContain(field);
    }
    expect(text).not.toContain('MEMORANDUM FOR');
    expect(xml.match(/<w:numPr>/g)).toHaveLength(2);
    const body = pdf.filter(box => /bullet statement/.test(box.text));
    expect(body).toHaveLength(2);
    expect(body[0].bottom - body[1].bottom).toBeGreaterThan(22);
    if (type === 'information_memorandum') {
      expect(text).not.toContain('DOE');
      expect(xml).not.toContain('DOE');
    }
  });

  it.each([
    ['action_memorandum', 'compliant', true, true],
    ['action_memorandum', 'custom', true, true],
    ['information_memorandum', 'compliant', true, true],
    ['information_memorandum', 'custom', true, true],
    ['action_memorandum', 'compliant', true, false],
    ['information_memorandum', 'compliant', false, true],
  ] as const)('%s %s retains the elected recipient lists (%s/%s)', async (type, mode, copy, distribute) => {
    const source = buildBaseline(type);
    source.documentMode = mode;
    source.copyTos = copy ? [{ text: 'NW02 Copy Alpha' }, { text: 'NW02 Copy Bravo' }] : [];
    source.distributions = distribute ? [{ text: 'NW02 Action Alpha' }, { text: 'NW02 Action Bravo' }] : [];
    const xml = await documentXml(await wordPackage(source));
    for (const [enabled, label, first, second] of [
      [copy, 'Copy to:', 'NW02 Copy Alpha', 'NW02 Copy Bravo'],
      [distribute, 'Distribution:', 'NW02 Action Alpha', 'NW02 Action Bravo'],
    ] as const) {
      for (const value of [label, first, second]) expect(xml.split(value)).toHaveLength(enabled ? 2 : 1);
      if (enabled) expect(xml).toMatch(new RegExp(`${label}.*${first}.*${second}`, 's'));
    }
  });

  it.each([16, 17])('preserves %i action recipients without counting copy recipients', async (count) => {
    const source = buildBaseline('standard_memorandum');
    const recipients = Array.from({ length: count }, (_, index) => 'TRAINING DIRECTOR ' + String(index + 1).padStart(2, '0'));
    source.formData.memorandumFor = recipients.join('\n');
    source.copyTos = [{ text: 'COPY RECIPIENT' }];
    source.enclosures = [{ title: 'Attachment placed before distribution' }];
    source.paragraphs = Array.from({ length: 7 }, (_, index) => ({ level: 0, text: `Trial paragraph ${index + 1}. The originating office sent this document to every listed training director for review before final publication.` }));
    const [boxes, word] = await Promise.all([pdfLayout(source), wordPackage(source)]);
    const text = boxes.map(box => box.text).join(' ');
    const xml = await documentXml(word);
    if (count === 16) {
      expect(text).not.toContain('SEE DISTRIBUTION');
      expect(xml).not.toContain('SEE DISTRIBUTION');
      for (const recipient of recipients) {
        expect(text).toContain(recipient);
        expect(xml).toContain(recipient);
      }
    } else {
      expect(text).toContain('MEMORANDUM FOR: SEE DISTRIBUTION');
      expect(xml).toContain('MEMORANDUM FOR: SEE DISTRIBUTION');
      const list = boxes.filter(box => /^(?:DISTRIBUTION:|Training Director \d+)/.test(box.text));
      expect(list).toHaveLength(count + 1);
      expect(new Set(list.map(box => box.page)).size).toBe(1);
      expect(list[0].page).toBeGreaterThan(1);
      expect(xml).toMatch(/Attachment placed before distribution[\s\S]*DISTRIBUTION:[\s\S]*Training Director 17/);
      expect(xml.match(/<w:keepLines\/>/g)?.length).toBeGreaterThanOrEqual(count + 1);
    }
  });

  it.each([5, 8, 9])('spaces a single physical %i-line paragraph', async (lines) => {
    const source = buildBaseline('standard_memorandum');
    source.paragraphs = [{ level: 0, text: Array.from({ length: lines }, (_, index) => `LINEPROBE${index + 1} records the paragraph test.`).join('\n') }];
    const [boxes, word] = await Promise.all([pdfLayout(source), wordPackage(source)]);
    const linesOut = boxes.filter(box => /LINEPROBE/.test(box.text));
    expect(linesOut).toHaveLength(lines);
    const baseline = linesOut[0].bottom - linesOut[1].bottom;
    const double = lines <= 8;
    expect(baseline).toBeGreaterThan(double ? 25 : 10);
    expect(baseline).toBeLessThan(double ? 32 : 18);
    expect((await documentXml(word)).includes('w:line="480" w:lineRule="auto"')).toBe(double);
  });

  it('keeps each paragraph single-spaced when the memorandum has more than one', async () => {
    const source = buildBaseline('standard_memorandum');
    source.paragraphs = [0, 1].map(index => ({ level: 0, text: `BODYPROBE${index} first line.\nLINEPROBE${index} second line.` }));
    const [boxes, word] = await Promise.all([pdfLayout(source), wordPackage(source)]);
    const bodyStart = boxes.find(box => box.text.includes('BODYPROBE0'))!;
    const bodyEnd = boxes.find(box => box.text.includes('LINEPROBE0'))!;
    expect(bodyStart.bottom - bodyEnd.bottom).toBeGreaterThan(12);
    expect(bodyStart.bottom - bodyEnd.bottom).toBeLessThan(17);
    expect(await documentXml(word)).not.toContain('w:line="480"');
  });

  it.each(['standard_memorandum', 'information_memorandum', 'action_memorandum'] as const)('%s places page two at the prescribed footer distance', async (type) => {
    const source = buildBaseline(type);
    source.formData.pageNumbering = 'simple';
    source.paragraphs = Array.from({ length: 48 }, (_, index) => ({ level: 0, text: `FOOTERPROBE ${index + 1}. The office will review the next filing and assign two reviewers.` }));
    const [boxes, word] = await Promise.all([pdfLayout(source), wordPackage(source)]);
    const number = boxes.find(box => box.page === 2 && box.text === '2');
    expect(number).toBeDefined();
    expect((number!.left + number!.right) / 2).toBeCloseTo(306, 0);
    const isAction = type === 'action_memorandum';
    expect(Math.abs(number!.bottom - (isAction ? 36 : 72))).toBeLessThan(5);
    expect(boxes.some(box => box.page === 1 && box.text === '1')).toBe(false);
    expect(await documentXml(word)).toContain(`w:footer="${isAction ? 720 : 1440}"`);
    expect(await word.file('word/footer1.xml')!.async('string')).not.toContain(' PAGE ');
    expect(await word.file('word/footer2.xml')!.async('string')).toContain(' PAGE ');
    if (libreOffice) {
      const printed = await printWord(word);
      const printedNumber = printed.find(box => box.text === '2' && box.page === 2);
      expect(printedNumber).toBeDefined();
      expect((printedNumber!.left + printedNumber!.right) / 2).toBeCloseTo(306, 0);
      expect(Math.abs(printedNumber!.bottom - (isAction ? 36 : 72))).toBeLessThan(5);
      const lastBodyLine = printed.filter(box => box.page === 2 && box.text.includes('FOOTERPROBE')).at(-1)!;
      expect(lastBodyLine.bottom - printedNumber!.bottom).toBeGreaterThan(22);
    }
  }, 30_000);
});
