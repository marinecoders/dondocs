import type { PDFDocument, PDFFont } from 'pdf-lib';
import { base64ToUint8Array } from '@/lib/encoding';
import { embedPdfFont } from './fonts';

const characterSets = new WeakMap<PDFFont, Set<number>>();

export function missingNavmcGlyph(font: PDFFont, text: string): string | undefined {
  let coverage = characterSets.get(font);
  if (!coverage) {
    coverage = new Set(font.getCharacterSet());
    characterSets.set(font, coverage);
  }
  for (const character of text.normalize()) {
    if (!'\r\n\t'.includes(character) && !coverage.has(character.codePointAt(0)!)) return character;
  }
}

export async function embedNavmcUnicodeFont(pdf: PDFDocument): Promise<PDFFont> {
  // Unmodified Liberation Serif 2.1.5 (SIL OFL). It is metrically compatible
  // with Times New Roman. Keep it out of the ordinary Times-only export path.
  const [{ default: fontkit }, { default: inline }] = await Promise.all([
    import('@pdf-lib/fontkit'),
    import('./assets/LiberationSerif-Regular.ttf?inline'),
  ]);
  pdf.registerFontkit(fontkit);
  return pdf.embedFont(base64ToUint8Array(inline.slice(inline.indexOf(',') + 1)), { subset: true });
}

export function assertNavmcFontText(font: PDFFont, text: string): void {
  const missing = missingNavmcGlyph(font, text);
  if (missing) {
    const codepoint = missing.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
    throw new Error(`The selected PDF font cannot print U+${codepoint}.`);
  }
}

export async function embedNavmcFormFont(pdf: PDFDocument, text: string, regular?: PDFFont): Promise<PDFFont> {
  const font = regular ?? await embedPdfFont(pdf, 'times');
  if (!missingNavmcGlyph(font, text)) return font;
  const fallback = await embedNavmcUnicodeFont(pdf);
  assertNavmcFontText(fallback, text);
  return fallback;
}
