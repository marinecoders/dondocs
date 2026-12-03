import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName } from 'pdf-lib';
import sharp from 'sharp';
import { renderTaggedCorrespondence } from '@/services/pdf/accessibility/render';
import { validateGeneratedTaggedPdf } from '@/services/pdf/accessibility/validate';
import { generateAllLatexFiles } from '@/services/latex/generator';
import { TAGGED_MAIN_FILE } from '@/services/latex/renderDocument';
import { compileGeneratedFixture } from '../_helpers/compileLatex';
import { hasPdfToolchain } from '../_helpers/pdfToolchain';

describe.skipIf(!hasPdfToolchain)('tagged correspondence layouts', () => {
  it.each([
    { letterheadMode: 'full', channels: 3, colorType: 2 },
    { letterheadMode: 'title-only', channels: 3, colorType: 2 },
    { letterheadMode: 'title-only', channels: 4, colorType: 6 },
    { letterheadMode: 'title-only', channels: 1, colorType: 0 },
  ] as const)('delivers figures with $channels channels and their alternate text on $letterheadMode stationery', async ({ letterheadMode, channels, colorType }) => {
    const width = 60, height = 27;
    const pixels = Buffer.from(Array.from({ length: width * height * channels }, (_, i) => Math.floor(i / channels) % width + (i % channels) * 64));
    const encoder = sharp(pixels, { raw: { width, height, channels } });
    if (channels === 1) encoder.toColourspace('b-w');
    const data = new Uint8Array(await encoder.png({ adaptiveFiltering: true }).toBuffer());
    expect(data[25]).toBe(colorType);
    const type = 'image/png';
    const fileRef = { id: 'att_diagram', name: 'diagram.png', size: data.length, type };
    const altText = 'Alternating bands of color';
    const source: Parameters<typeof renderTaggedCorrespondence>[0] = {
      docType: 'naval_letter',
      formData: { date: '21 Nov 26', subject: 'TRAINING ILLUSTRATION', from: 'Training Staff', to: 'Training Office',
        unitLine1: 'SYNTHETIC TITLE', unitAddress: 'UNIT ADDRESS', letterheadMode, signatureType: 'none' },
      paragraphs: [
        { level: 0, text: 'Review the drawing below.' },
        { level: 0, text: 'Training figure caption', figure: { placement: 'body', type, width, height, altText, fileRef } },
      ],
      references: [], enclosures: [], distributions: [], copyTos: [],
    };
    const date = new Date('2026-11-21T12:00:00Z');
    const generated = generateAllLatexFiles(source, undefined, date);
    const seal = letterheadMode === 'full' ? await readFile('public/attachments/dow-seal.png') : null;
    const assets: Record<string, Uint8Array> = { [generated.figures[0].file]: data };
    if (seal) assets['attachments/dow-seal.png'] = seal;
    const normal = await compileGeneratedFixture(generated.texFiles, assets, source.docType);
    expect(normal.ok, normal.logTail).toBe(true);
    const tagged = await renderTaggedCorrespondence(source, {
      referenceDate: date,
      signal: new AbortController().signal,
      read: id => {
        expect(id).toBe(fileRef.id);
        return { ...fileRef, data: data.buffer };
      },
      loadSeal: async () => {
        if (!seal) throw new Error('Artless stationery must not load an image');
        return seal;
      },
      async compile(files) {
        const tex = Object.fromEntries(Object.entries(files).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
        const images = Object.fromEntries(Object.entries(files).filter((entry): entry is [string, Uint8Array] => entry[1] instanceof Uint8Array));
        tex['main.tex'] = tex[TAGGED_MAIN_FILE];
        const result = await compileGeneratedFixture(tex, images, source.docType);
        expect(result.ok, result.logTail).toBe(true);
        return result.pdfBytes!;
      },
    });
    expect((await validateGeneratedTaggedPdf(tagged)).figures).toBe(1);
    const pdf = await PDFDocument.load(tagged);
    const figure = pdf.context.enumerateIndirectObjects().map(([, object]) => object).find(object =>
      object instanceof PDFDict && object.get(PDFName.of('S')) === PDFName.of('Figure')) as PDFDict;
    expect(figure.lookup(PDFName.of('Alt'), PDFHexString).decodeText()).toBe(altText);
    const taggedPath = join(normal.workDir, 'tagged.pdf');
    await writeFile(taggedPath, tagged);
    const measured = spawnSync('pdftotext', [taggedPath, '-'], { encoding: 'utf8' });
    expect(measured.status, measured.stderr).toBe(0);
    expect(measured.stdout).toContain('Training figure caption');
    for (const [file, prefix] of [['main.pdf', 'original'], ['tagged.pdf', 'tagged']]) {
      const rendered = spawnSync('pdftoppm', ['-r', '72', '-png', '-singlefile', join(normal.workDir, file), join(normal.workDir, prefix)], { encoding: 'utf8' });
      expect(rendered.status, rendered.stderr).toBe(0);
    }
    expect(await readFile(join(normal.workDir, 'tagged.png'))).toEqual(await readFile(join(normal.workDir, 'original.png')));
  }, 60_000);

  it.each([
    { docType: 'naval_letter', letterheadMode: 'title-only', to: 'Training Office', distribute: false },
    { docType: 'naval_letter', letterheadMode: 'preprinted', to: 'Training Office', distribute: false },
    { docType: 'multiple_address_letter', letterheadMode: 'title-only', to: 'Training Office\nField Office', distribute: false },
    { docType: 'multiple_address_letter', letterheadMode: 'preprinted', to: '', distribute: true },
    { docType: 'multiple_address_letter', letterheadMode: 'full', to: 'Training Officers', distribute: true },
    { docType: 'plain_paper_memorandum', letterheadMode: 'preprinted', to: 'Training Officers', distribute: false },
    { docType: 'plain_paper_memorandum', letterheadMode: 'full', to: 'Training Officers', distribute: true },
    { docType: 'letterhead_memorandum', letterheadMode: 'full', to: 'Training Officers', distribute: false },
    { docType: 'letterhead_memorandum', letterheadMode: 'title-only', to: 'Training Officers', distribute: false },
    { docType: 'letterhead_memorandum', letterheadMode: 'preprinted', to: 'Training Officers', distribute: true },
  ] as const)('preserves printed content for $docType on $letterheadMode stock', async ({ docType, letterheadMode, to, distribute }) => {
    const plainMemo = docType === 'plain_paper_memorandum';
    const isMemo = plainMemo || docType === 'letterhead_memorandum';
    const sealRequired = letterheadMode === 'full' && !plainMemo;
    const source: Parameters<typeof renderTaggedCorrespondence>[0] = {
      docType,
      formData: { date: '21 Nov 26', subject: 'TAGGED STATIONERY', from: 'Training Staff', to,
        unitLine1: 'SYNTHETIC TITLE', unitAddress: 'UNIT ADDRESS', letterheadMode, signatureType: 'none',
        inReplyTo: true, ...(isMemo ? { ssic: '5216', serial: 'TEST', via: 'First Office\nSecond Office', showSubjectOnContinuation: true, pageNumbering: 'simple' } : {}), sigFirst: 'Alex', sigLast: 'Example', sigRank: 'Captain', sigTitle: 'Training Officer' },
      paragraphs: [
        { level: 0, text: 'Review the table below.' },
        { level: 0, text: 'Training table', bodyTable: { rows: [['Role', 'Activity'], ['Assignment', 'Status'],
          ...Array.from({ length: 48 }, (_, index) => [`ROW${index}`, 'Training review'])], headerRows: 2 } },
      ],
      references: [], enclosures: [], distributions: distribute ? [{ text: 'Distribution Staff' }] : [], copyTos: [{ text: 'Training Copy' }],
    };
    const date = new Date('2026-11-21T12:00:00Z');
    const seal = sealRequired ? await readFile('public/attachments/dow-seal.png') : null;
    const assets: Record<string, Uint8Array> = seal ? { 'attachments/dow-seal.png': seal } : {};
    const normal = await compileGeneratedFixture(generateAllLatexFiles(source, undefined, date).texFiles, assets, source.docType);
    expect(normal.ok, normal.logTail).toBe(true);
    const tagged = await renderTaggedCorrespondence(source, {
      referenceDate: date,
      signal: new AbortController().signal,
      read: () => { throw new Error('Unexpected attachment read'); },
      loadSeal: async () => {
        if (!seal) throw new Error('Artless stationery must not load an image');
        return seal;
      },
      async compile(files) {
        const tex = Object.fromEntries(Object.entries(files).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
        tex['main.tex'] = tex[TAGGED_MAIN_FILE];
        const result = await compileGeneratedFixture(tex, assets, source.docType);
        expect(result.ok, result.logTail).toBe(true);
        return result.pdfBytes!;
      },
    });
    const validation = await validateGeneratedTaggedPdf(tagged);
    expect(validation.associatedChunks).toBeGreaterThan(98);
    expect(validation.columnHeaders).toBe(4);
    const pdf = await PDFDocument.load(tagged);
    const table = pdf.context.enumerateIndirectObjects().map(([, object]) => object).find(object =>
      object instanceof PDFDict && object.get(PDFName.of('S')) === PDFName.of('Table')) as PDFDict;
    const groups = table.lookup(PDFName.of('K'), PDFArray);
    expect(groups.size()).toBe(2);
    for (const [index, role, count] of [[0, 'THead', 2], [1, 'TBody', 48]] as const) {
      const group = groups.lookup(index, PDFDict);
      expect(group.get(PDFName.of('S'))).toBe(PDFName.of(role));
      expect(group.lookup(PDFName.of('K'), PDFArray).size()).toBe(count);
    }
    const taggedPath = join(normal.workDir, 'tagged.pdf');
    await writeFile(taggedPath, tagged);
    const logical = spawnSync('pdfinfo', ['-struct-text', taggedPath], { encoding: 'utf8' });
    expect(logical.status, logical.stderr).toBe(0);
    expect(logical.stdout).toMatch(/THead[\s\S]+"Role"[\s\S]+"Activity"[\s\S]+"Assignment"[\s\S]+"Status"[\s\S]+TBody[\s\S]+"ROW0"[\s\S]+"ROW47"/);
    expect(logical.stdout.match(/"Assignment"/g)).toHaveLength(1);
    const measured = spawnSync('pdftotext', [taggedPath, '-'], { encoding: 'utf8' });
    expect(measured.status, measured.stderr).toBe(0);
    expect(measured.stdout.includes('SYNTHETIC TITLE')).toBe(!plainMemo && letterheadMode !== 'preprinted');
    expect(measured.stdout.includes('UNIT ADDRESS')).toBe(sealRequired);
    expect(measured.stdout.includes('Distribution Staff')).toBe(distribute);
    expect(measured.stdout.includes('To:')).toBe(!!to);
    if (isMemo) {
      expect(measured.stdout).toMatch(/MEMORANDUM[\s\S]+From:[\s\S]+To:[\s\S]+Via:[\s\S]+First Office[\s\S]+Second Office[\s\S]+Subj:/);
      expect(measured.stdout).toContain('5216');
    }
    for (const [file, prefix] of [['main.pdf', 'original'], ['tagged.pdf', 'tagged']]) {
      const rendered = spawnSync('pdftoppm', ['-r', '72', '-png', join(normal.workDir, file), join(normal.workDir, prefix)], { encoding: 'utf8' });
      expect(rendered.status, rendered.stderr).toBe(0);
    }
    const files = await readdir(normal.workDir);
    const originals = files.filter(file => /^original-\d+\.png$/.test(file));
    expect(files.filter(file => /^tagged-\d+\.png$/.test(file))).toHaveLength(originals.length);
    expect(originals.length).toBeGreaterThan(1);
    for (const original of originals) {
      expect(await readFile(join(normal.workDir, original.replace('original-', 'tagged-')))).toEqual(await readFile(join(normal.workDir, original)));
    }
  }, 60_000);
});
