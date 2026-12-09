/**
 * Regression (#839): SECNAV M-5216.5 App C ¶1b calls for a 1-inch seal 0.5in
 * from the top and left edges. Both exports place a 1in image box there, so
 * the visible seal has to fill the image exactly: the DoW seals carried ~4%
 * transparent margins (and a white halo outside the ring) that printed a
 * ~0.92in seal set in from the edge, and Word sized every seal at 1.09in to
 * make up for it, oversizing the DoD seal, which had none.
 */
import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import sharp from 'sharp';
import { generateFlatLatex } from '@/services/latex/flat-generator';

const SEALS = ['dow-seal.png', 'dow-seal-bw.png', 'dod-seal.png', 'dod-seal-bw.png'];

/** Where the printed ring starts, in pixels from the image edge, along a line through the centre. */
function edgeInset(line: number[]): number {
  const half = Math.max(...line.slice(0, line.length / 20)) / 2;
  const i = line.findIndex(ink => ink >= half);
  const before = i ? line[i - 1] : 0;
  return i + 0.5 - (line[i] - half) / (line[i] - before);
}

describe('letterhead seal measures one inch (#839)', () => {
  it.each(SEALS)('%s prints edge to edge of its image', async (file) => {
    const image = sharp(join(import.meta.dirname, '../../public/attachments', file));
    // pdfTeX derives the 1in scale from the PNG's resolution; 96 dpi is the one
    // that lands on exactly 72bp (72 dpi gives 71.997bp, none 71.988bp).
    expect((await image.metadata()).density).toBe(96);
    const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    expect([width, height]).toEqual([1024, 1024]);
    // Darkness on white paper: a white halo is invisible, so it does not count.
    const ink = (x: number, y: number) => {
      const i = (y * width + x) * 4;
      return (1 - Math.min(data[i], data[i + 1], data[i + 2]) / 255) * (data[i + 3] / 255);
    };
    const n = Array.from({ length: width }, (_, i) => i);
    const row = n.map(x => ink(x, height / 2)), column = n.map(y => ink(width / 2, y));
    for (const line of [row, row.toReversed(), column, column.toReversed()]) {
      expect(edgeInset(line)).toBeLessThanOrEqual(0.5);
    }
  });

  it('sizes the Word seal at 1in', () => {
    const tex = generateFlatLatex({
      docType: 'naval_letter',
      formData: { unitLine1: 'TEST UNIT', subject: 'TEST', letterheadColor: 'black' } as never,
      references: [],
      enclosures: [],
      paragraphs: [{ text: 'body', level: 0 }],
      copyTos: [],
      distributions: [],
    });
    expect(tex).toContain('\\includegraphics[width=1in]{dow-seal-bw.png}');
  });
});
