import { pdfjs } from 'react-pdf';
import { HARDENED_PDF_OPTIONS } from '@/components/pdf/pdfConfig';
import { classificationBannerLevel } from './detectClassification';

/**
 * Extract text from a PDF as ordered lines, in the browser, from the pdf.js
 * already bundled for the preview (same worker, same CVE-2024-4367 hardening).
 * Nothing leaves the tab — consistent with the app's offline/air-gap posture.
 *
 * pdf.js hands back positioned text *fragments*, not lines: a line rendered in
 * two fonts arrives as two items, and items aren't guaranteed left-to-right.
 * So we regroup by vertical position — items whose baseline Y is within a
 * tolerance form one line, sorted left-to-right — and read a paragraph break
 * from a larger-than-normal vertical gap. That reconstruction is what lets the
 * naval-letter parser see "From:", "Subj:", and "1." as whole lines again.
 *
 * Text-layer only: a scanned/image PDF has no text to extract and yields an
 * empty result. Scanned-document import has a separate explicit OCR flow.
 */

export interface PositionedItem {
  str: string;
  x: number;
  y: number;
  height: number;
  width?: number;
}

export interface PdfLetterLine {
  text: string;
  baseline: number;
  left: number;
  right: number;
  height: number;
  parts: readonly PositionedItem[];
}

export interface PdfLetterPage { lines: PdfLetterLine[]; width: number; left: number }

const combiningMarks: Readonly<Record<string, string>> = {
  '`': '\u0300', '´': '\u0301', 'ˆ': '\u0302', '˜': '\u0303', '¯': '\u0304', '˘': '\u0306', '˙': '\u0307',
  '¨': '\u0308', '˚': '\u030a', '˝': '\u030b', 'ˇ': '\u030c', '¸': '\u0327', '˛': '\u0328',
};

export function joinPdfLetterFragments(parts: readonly PositionedItem[]): string {
  let text = '';
  for (const [index, current] of parts.entries()) {
    const previous = parts[index - 1];
    const mark = combiningMarks[text.at(-1) ?? ''];
    // pdfTeX prints a spacing accent over its letter, then moves back to the
    // letter origin. pdf.js separates the overlapping glyphs into fragments.
    // Keep ordinary spacing accents, including the same characters in prose.
    if (mark && previous?.width && current.x >= previous.x
      && Math.abs(current.y - previous.y) < 1 && previous.x + previous.width - current.x > 1) {
      const base = Array.from(current.str)[0];
      const letter = base === 'ı' ? 'i' : base === 'ȷ' ? 'j' : base;
      if (letter && /^\p{L}$/u.test(letter)) {
        const combined = (letter + mark).normalize('NFC');
        if (Array.from(combined).length === 1) {
          text = text.slice(0, -1) + combined + current.str.slice(base.length);
          continue;
        }
      }
    }
    text += current.str;
  }
  return text;
}

// Two fragments belong to the same line when their baselines sit within this
// fraction of the text height — enough to absorb sub/superscript jitter without
// merging adjacent lines.
const LINE_TOLERANCE_RATIO = 0.5;

/** Group positioned fragments on one page into left-to-right lines, top-down.
 *  Exported for unit testing without a live pdf.js document. */
export function itemsToLines(
  items: PositionedItem[], keepParagraphGaps = false, includeLine?: (text: string, baseline: number, left: number) => boolean,
): string[] {
  return positionedLines(items, keepParagraphGaps).flatMap(line => !line ? ['']
    : !includeLine || includeLine(line.text, line.baseline, line.parts[0].x) ? [line.text] : []);
}

function positionedLines(items: PositionedItem[], keepParagraphGaps: boolean, letter = false): (PdfLetterLine | null)[] {
  if (items.length === 0) return [];
  // Top-to-bottom (PDF Y grows upward), then left-to-right within a line.
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);

  const lines: (PdfLetterLine | null)[] = [];
  let bucket: PositionedItem[] = [sorted[0]];
  let bucketY = sorted[0].y;
  const medianHeight = sorted[0].height || 10;

  const flush = () => {
    const parts = bucket.sort((a, b) => a.x - b.x);
    const text = (letter ? joinPdfLetterFragments(parts) : parts.map(it => it.str).join('')).replace(/\s+/g, ' ').trimEnd();
    const visible = parts.filter(part => part.str.trim());
    lines.push({ text, baseline: bucketY, left: visible[0]?.x ?? parts[0].x,
      right: visible.reduce((right, part) => Math.max(right, part.x + (part.width ?? 0)), bucket[0].x),
      height: visible[0]?.height || medianHeight, parts });
  };

  for (let i = 1; i < sorted.length; i++) {
    const it = sorted[i];
    const tol = Math.max(medianHeight, it.height || medianHeight) * LINE_TOLERANCE_RATIO;
    if (Math.abs(it.y - bucketY) <= tol) {
      bucket.push(it);
    } else {
      flush();
      const lineHeight = Math.max(bucket[0].height || 10, it.height || 10);
      if (keepParagraphGaps && bucketY - it.y > lineHeight * 1.8) lines.push(null);
      bucket = [it];
      bucketY = it.y;
    }
  }
  flush();
  return lines;
}

/**
 * Read every page of a PDF (given as bytes) into text lines. Pages are joined
 * with a blank line so the parser sees page breaks as paragraph boundaries.
 * Returns `''` for a PDF with no text layer.
 */
export async function extractPdfText(
  data: Uint8Array | ArrayBuffer,
  options: { printedSource?: boolean } = {},
): Promise<string> {
  const { body } = await readPdfText(data, options);
  return body;
}

/** Retain recognized footer markings for classification without sending them to the letter parser. */
export function extractPdfLetterText(data: Uint8Array | ArrayBuffer, signal?: AbortSignal) {
  return readPdfText(data, { separateLetterFooters: true, signal });
}

/** Read the final printed folio when the centered footer numbers agree. */
export function extractPdfPrintedSource(data: Uint8Array | ArrayBuffer) {
  return readPdfText(data, { printedSource: true });
}

async function readPdfText(
  data: Uint8Array | ArrayBuffer,
  options: { printedSource?: boolean; separateLetterFooters?: boolean; signal?: AbortSignal },
): Promise<{ body: string; markings: string; lastPrintedPage?: number; pages?: PdfLetterPage[] }> {
  options.signal?.throwIfAborted();
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const doc = await pdfjs.getDocument({ data: bytes, ...HARDENED_PDF_OPTIONS }).promise;
  try {
    const pageLines: string[][] = [];
    const pages: PdfLetterPage[] = [];
    const footers = new Set<string>();
    const pageOffsets = new Set<number>();
    let lastPrintedPage: number | undefined;
    for (let n = 1; n <= doc.numPages; n++) {
      options.signal?.throwIfAborted();
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const items: PositionedItem[] = content.items
        .filter((it): it is Extract<typeof it, { str: string }> => 'str' in it)
        .map((it) => ({
          str: it.str,
          x: it.transform[4],
          y: it.transform[5],
          height: Math.abs(it.transform[3]) || it.height || 10,
          width: it.width,
        }));
      const footerBoundary = page.view[1] + 54;
      const separateFooters = options.separateLetterFooters && page.rotate === 0;
      const readPageNumber = options.printedSource && page.rotate === 0;
      const pageCenter = (page.view[0] + page.view[2]) / 2;
      const positioned = positionedLines(items, !!options.printedSource, options.separateLetterFooters).filter(line => {
        if (!line || !separateFooters && !readPageNumber) return true;
        const { text, baseline, left } = line;
        // Standard letter body text belongs above the bottom inch. Treat
        // only recognizable pagination or markings in the footer as furniture.
        if (baseline > footerBoundary) return true;
        const value = text.trim();
        if (readPageNumber && baseline >= page.view[1] && Math.abs(left - pageCenter) <= 24 && /^\d+$/.test(value)) {
          const num = Number(value);
          if (Number.isSafeInteger(num) && num > 0) {
            pageOffsets.add(num - n);
            if (n === doc.numPages) lastPrintedPage = num;
          }
        }
        if (!separateFooters) return true;
        if (classificationBannerLevel(value)) {
          footers.add(value);
          return false;
        }
        return !/^\d+(?:\s*(?:of|\/)\s*\d+)?$/i.test(value);
      });
      const lines = positioned.map(line => line?.text ?? '');
      if (options.separateLetterFooters) pages.push({ left: page.view[0], width: page.view[2] - page.view[0], lines: positioned.filter((line): line is PdfLetterLine => !!line?.text.trim()) });
      page.cleanup();
      if (options.printedSource && n === 1 && !lines.some(line => line.trim())) return { body: '', markings: '' };
      pageLines.push(lines);
    }
    options.signal?.throwIfAborted();
    return {
      body: pageLines.map(lines => lines.join('\n')).join('\n\n').trim(),
      markings: [...footers].join('\n'),
      ...(options.separateLetterFooters ? { pages } : {}),
      ...(lastPrintedPage !== undefined && lastPrintedPage >= doc.numPages && pageOffsets.size === 1 ? { lastPrintedPage } : {}),
    };
  } finally {
    // Free the worker-side document; a leaked handle keeps the PDF in memory.
    await doc.destroy();
  }
}
