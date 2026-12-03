import { describe, expect, it } from 'vitest';
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { inspectAssemblyPdf } from '@/services/pdf/assemblyPdf';
import { mergeEnclosures } from '@/services/pdf/mergeEnclosures';
import { pdfTextLayout } from '../_helpers/pdfTextLayout';

async function letter(): Promise<Uint8Array> {
  const source = await PDFDocument.create();
  source.addPage().drawText('BASIC LETTER');
  return source.save();
}

describe('correspondence enclosure composition', () => {
  it('fits wide, rotated and tall source pages in the default border style', async () => {
    const source = await PDFDocument.create();
    for (const [index, [width, height, rotation]] of [
      [792, 612, 0], [612, 792, 90], [612, 792, 270], [792, 1224, 0],
    ].entries()) {
      const page = source.addPage([width, height]);
      page.setRotation(degrees(rotation));
      for (const [name, x, y] of [
        ['BL', 10, 15], ['BR', width - 55, 15], ['TL', 10, height - 20], ['TR', width - 55, height - 20],
      ] as const) page.drawText(`${name}${index}`, { x, y, size: 12 });
    }
    const bytes = new Uint8Array(await source.save());
    const result = await mergeEnclosures(await letter(), [{ number: 1, title: 'Shapes', data: bytes.buffer }]);
    expect(result.errors).toEqual([]);
    const { boxes } = await pdfTextLayout(result.pdfBytes);
    for (let index = 0; index < 4; index++) {
      const marks = boxes.filter(box => box.page === index + 2 && /^(BL|BR|TL|TR)\d$/.test(box.text));
      expect(marks.map(box => box.text).sort()).toEqual(['BL', 'BR', 'TL', 'TR'].map(mark => mark + index));
      expect(marks.every(box => box.left >= 0 && box.bottom >= 0 && box.right <= 612 && box.top <= 792)).toBe(true);
    }
  });

  it.each(['border', 'fit', 'fullpage'] as const)('embeds the rotated visible crop and translates its offset in %s style', async pageStyle => {
    const source = await PDFDocument.create();
    const page = source.addPage([600, 740]);
    page.setMediaBox(40, 50, 600, 740);
    page.setCropBox(130, 140, 420, 580);
    page.setRotation(degrees(270));
    page.drawText('OUTSIDE CROP', { x: 44, y: 54 });
    page.drawText('VISIBLE CENTER', { x: 269, y: 415 });
    const bytes = new Uint8Array(await source.save());
    const result = await mergeEnclosures(await letter(), [{ number: 1, title: 'Cropped image', data: bytes.buffer, pageStyle }]);
    expect(result.errors).toEqual([]);
    const output = await PDFDocument.load(result.pdfBytes);
    const resources = output.getPage(1).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
    const embedded = resources.lookup(resources.keys()[0]);
    if (!(embedded instanceof PDFRawStream)) throw new Error('Expected an embedded page stream');
    const numbers = (key: string) => embedded.dict.lookup(PDFName.of(key), PDFArray)
      .asArray().map(value => (value as PDFNumber).asNumber());
    expect(numbers('BBox')).toEqual([130, 140, 550, 720]);
    expect(numbers('Matrix')).toEqual([1, 0, 0, 1, -130, -140]);
    const { boxes } = await pdfTextLayout(result.pdfBytes);
    expect(boxes.some(box => box.page === 2 && box.text === 'VISIBLE CENTER')).toBe(true);
  });

  it('accepts a blank sheet between readable enclosure pages and retains its order', async () => {
    const source = await PDFDocument.create();
    source.addPage().drawText('FIRST SOURCE');
    source.addPage();
    source.addPage().drawText('LAST SOURCE');
    const bytes = new Uint8Array(await source.save());
    await expect(inspectAssemblyPdf(bytes)).resolves.toMatchObject({ pageCount: 3, pageImages: false });
    const result = await mergeEnclosures(await letter(), [{ number: 1, title: 'Three sheets', data: bytes.buffer }]);
    expect(result.errors).toEqual([]);
    expect((await PDFDocument.load(result.pdfBytes)).getPageCount()).toBe(4);
    const { boxes } = await pdfTextLayout(result.pdfBytes);
    expect(boxes.filter(box => box.text.endsWith('SOURCE')).map(box => box.page)).toEqual([2, 4]);
    expect(boxes.filter(box => box.page === 3).map(box => box.text)).toEqual(expect.arrayContaining(['2', 'Enclosure (1)']));
  });

  it('numbers only the later sheets of each correspondence enclosure, including an optional cover', async () => {
    const source = await PDFDocument.create();
    source.addPage().drawText('ATTACHED CONTENT');
    source.addPage().drawText('MORE CONTENT');
    const bytes = new Uint8Array(await source.save());
    const result = await mergeEnclosures(await letter(), [
      { number: 1, title: 'First attachment', data: bytes.buffer },
      { number: 2, title: 'Second attachment', data: bytes.buffer },
      { number: 3, title: 'Third attachment', data: bytes.buffer, hasCoverPage: true },
    ]);
    expect(result.errors).toEqual([]);
    const { boxes } = await pdfTextLayout(result.pdfBytes);
    expect(boxes.filter(box => /^\d$/.test(box.text)).map(box => [box.page, box.text]))
      .toEqual([[3, '2'], [5, '2'], [7, '2'], [8, '3']]);
    expect(boxes.filter(box => box.text.startsWith('Enclosure (')).map(box => box.page)).toEqual([2, 3, 4, 5, 6, 7, 8]);
  });
});
