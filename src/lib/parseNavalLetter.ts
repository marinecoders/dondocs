/**
 * Best-effort parser: the text lines of an existing naval letter → the fields
 * DonDocs' editor holds. It reverses the format the app renders — the SECNAV
 * M-5216.5 header block (From/To/Via/Subj/Ref/Encl), the identification symbols
 * (SSIC / serial / date), the numbered-paragraph tree, and the signature name.
 *
 * It is deliberately forgiving and never throws: a letter that doesn't follow
 * the format yields whatever fields were recognizable (often just the body),
 * and the import flow shows the result for review before anything is written.
 * Pure and leaf so it can be unit-tested independently of PDF text extraction.
 */

import type { PortionMarking } from '@/types/document';
import { referenceLetterAt, referenceLetterIndex } from './referenceLetters';
import { readRecipientListHeading } from './recipientListHeading';

export interface ParsedLetter {
  /** Action addressees in the trailing Distribution list. */
  distributions?: string[];
  department?: string;
  unitLine1?: string;
  unitLine2?: string;
  unitAddress?: string;
  ssic?: string;
  serial?: string;
  date?: string;
  from?: string;
  to?: string;
  via?: string;
  subject?: string;
  /** Reference titles in order, with source labels when they differ from (a), (b), and so on. */
  references: string[];
  referenceLabels?: string[];
  /** Explicit printed labels for the endorsement upload, only when dependable. */
  sourceFacts?: { basicLetterId?: string; lastReferenceIndex?: number; lastEnclosureNumber?: number };
  /** Enclosure titles in order; numbering is positional in the store. */
  enclosures: string[];
  /** "Copy to" recipients, one per entry. */
  copyTos: string[];
  paragraphs: { text: string; level: number; portionMarking?: PortionMarking }[];
  signature?: { first: string; middle: string; last: string };
}

// The labels that open a header field. Longer/aliased spellings first so
// "Subject" matches before a naive "Subj" prefix test would.
// Leading `\s*` tolerates indentation: pandoc renders the header block of a
// DOCX letter as a grid table, so labels arrive indented ("  From:  …") rather
// than at the line start.
const HEADER_LABELS: { key: 'from' | 'to' | 'via' | 'subject' | 'ref' | 'encl'; re: RegExp }[] = [
  { key: 'from', re: /^\s*from\s*:/i },
  { key: 'to', re: /^\s*to\s*:/i },
  { key: 'via', re: /^\s*via\s*:/i },
  { key: 'subject', re: /^\s*subj(?:ect)?\s*:/i },
  { key: 'ref', re: /^\s*ref(?:erence)?\s*:/i },
  { key: 'encl', re: /^\s*encl(?:osure)?\s*:/i },
];

// A grid-table rule line, e.g. "  ------- ----------------". Pandoc draws the
// letterhead, identification, and From/To/Subj blocks of a DOCX letter as grid
// tables; these separator rows are layout, not content, and must be dropped
// before parsing or they get swept into a field value. A blank line (no dashes)
// is NOT a separator — those carry paragraph structure and are kept.
const GRID_SEPARATOR = /^[\s\-+|]*$/;
function isGridSeparator(line: string): boolean {
  return GRID_SEPARATOR.test(line) && (line.match(/-/g)?.length ?? 0) >= 3;
}

// A line that ends the letter body — the trailing blocks the editor holds
// separately (Copy to / Distribution) must not be swept in as paragraphs.
const BODY_TERMINATORS = /^(copy\s*to|distribution|blind\s*copy|bcc)\s*:/i;

/** Strip the "Label:" prefix, returning the value on that line. */
function afterColon(line: string): string {
  const i = line.indexOf(':');
  return i === -1 ? '' : line.slice(i + 1).trim();
}

/** Which header label (if any) this line opens. */
function headerLabelOf(line: string): (typeof HEADER_LABELS)[number]['key'] | null {
  for (const label of HEADER_LABELS) if (label.re.test(line)) return label.key;
  return null;
}

// Paragraph label → SECNAV nesting level (Ch 7 ¶13a): 1. / a. / (1) / (a) / …
// Order matters — (1) must be tested before 1. so a paren item isn't read as
// arabic. `text` is the paragraph with its label stripped.
const PARAGRAPH_LABELS: { level: number; re: RegExp }[] = [
  { level: 3, re: /^\(([a-z])\)\s+(.*)$/ }, // (a)
  { level: 2, re: /^\((\d+)\)\s+(.*)$/ }, // (1)
  { level: 1, re: /^([a-z])\.\s+(.*)$/ }, // a.
  { level: 0, re: /^(\d+)\.\s+(.*)$/ }, // 1.
];

// The body of a naval letter always opens at a top-level arabic paragraph
// ("1."). A "(b)" or "a." at the start of a line inside the header is a Ref/
// Encl list marker, not the body — so only "N." ends the header block.
const BODY_START_RE = /^\d+\.\s+/;

// A portion mark leads the paragraph text after its number label, per SECNAV
// M-5216.5 / DoDM 5200.01: "1.  (S) The text…". Captured so an imported
// classified letter keeps its per-paragraph markings, not just the banner.
const PORTION_MARK_RE = /^\((U|CUI|FOUO|C|S|TS)\)\s+(.*)$/;

/** Peel a leading "(S)" portion mark off paragraph text, if present. */
function splitPortionMark(text: string): { text: string; portionMarking?: PortionMarking } {
  const m = text.match(PORTION_MARK_RE);
  return m ? { portionMarking: m[1] as PortionMarking, text: m[2] } : { text };
}

/** If the line opens a numbered paragraph, its level, text, and portion mark. */
function paragraphStartOf(
  line: string
): { level: number; text: string; portionMarking?: PortionMarking } | null {
  const trimmed = line.trim();
  for (const { level, re } of PARAGRAPH_LABELS) {
    const m = trimmed.match(re);
    if (m) return { level, ...splitPortionMark(m[2]) };
  }
  return null;
}

// Split a Ref/Encl value into its items. The list may run inline
// ("(a) Foo (b) Bar") or across lines, each item marked "(a)" / "(1)".
function splitLabeledItems(raw: string): string[] {
  const items = raw
    .split(/\((?:[a-z]|\d+)\)/i)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return items;
}

/** Read continued reference lists without treating an arbitrary title acronym
 * in parentheses as a list marker. Confirm the next ordinal before splitting. */
function splitReferenceItems(raw: string): Pick<ParsedLetter, 'references' | 'referenceLabels'> {
  const markers = /(?:^|\s)\(([a-z]{1,12}|a\d+)\)(?=\s)/gi;
  const first = markers.exec(raw);
  if (!first || first.index !== 0) return { references: splitLabeledItems(raw) };
  let ordinal = referenceLetterIndex(first[1]);
  if (ordinal === undefined) return { references: splitLabeledItems(raw) };
  const references: string[] = [], labels: string[] = [];
  let start = markers.lastIndex, label = first[1].toLowerCase();
  let continued = ordinal > 0;
  const capture = (end: number) => {
    const title = raw.slice(start, end).replace(/\s+/g, ' ').trim();
    if (title) {
      references.push(title);
      labels.push(label);
    }
  };
  for (const marker of raw.matchAll(markers)) {
    if (referenceLetterIndex(marker[1]) !== ordinal + 1) continue;
    capture(marker.index);
    label = marker[1].toLowerCase();
    start = marker.index + marker[0].length;
    ordinal++;
    continued ||= ordinal >= 26;
  }
  if (!continued) return { references: splitLabeledItems(raw) };
  capture(raw.length);
  return {
    references,
    ...(labels.some((value, index) => value !== referenceLetterAt(index)) ? { referenceLabels: labels } : {}),
  };
}

// Initials + SURNAME, e.g. "R. L. SMITH" or "P. W. McNALLY" (prefix surnames
// keep their internal capital). Rank/title are never on this line (SECNAV ¶14a).
const SIGNATURE_RE = /^([A-Z])\.\s*(?:([A-Z])\.\s*)?([A-Z][A-Za-z']+)$/;

function parseSignature(line: string): ParsedLetter['signature'] | null {
  const m = line.trim().match(SIGNATURE_RE);
  if (!m) return null;
  // Two-initial form → first, middle, last. One-initial form → first, last.
  return m[2]
    ? { first: m[1], middle: m[2], last: m[3] }
    : { first: m[1], middle: '', last: m[3] };
}

// SSIC: a standalone 4–5 digit code (optionally with a subcode like 5216.5).
const SSIC_RE = /^\d{4,5}(?:\.\d+)?$/;
// Serial: "Ser 1710/024", "Ser 024", or a bare "1710/024".
const SERIAL_RE = /^(?:ser\s+)?((?:[a-z\d][a-z\d.-]*\/(?:ts|s|c)?)?\d+)$/i;
// Military date "4 Jan 26" / "15 January 2025", or "January 4, 2026".
const DATE_RE =
  /^(?:\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})$/;

/**
 * Parse the identification block (SSIC / serial / date) that sits above the
 * "From:" line. Scans only the pre-header region so a number inside the body
 * can't be mistaken for an SSIC.
 */
function parseIdentification(preHeader: string[]): Pick<ParsedLetter, 'ssic' | 'serial' | 'date'> {
  const out: Pick<ParsedLetter, 'ssic' | 'serial' | 'date'> = {};
  // The block prints top-to-bottom as SSIC, serial, date. Claim the SSIC line
  // first; the next number is the serial *by position*, even when it is itself
  // four digits (DonDocs prints a bare "0042", not "Ser 0042") — which a
  // shape-only test would otherwise reject as another SSIC.
  for (const raw of preHeader) {
    const line = raw.trim();
    if (!line) continue;
    if (!out.ssic && SSIC_RE.test(line)) {
      out.ssic = line;
      continue;
    }
    if (!out.serial) {
      const m = line.match(SERIAL_RE);
      if (m) {
        out.serial = m[1];
        continue;
      }
    }
    if (!out.date && DATE_RE.test(line)) out.date = line;
  }
  return out;
}

const SOURCE_REFERENCE = /^\(([a-z]{1,12}|a\d+)\)\s+\S/i;
const SOURCE_ENCLOSURE = /^\(([1-9]\d*)\)\s+\S/;

function lastPrintedLabel(
  lines: readonly string[],
  pattern: RegExp,
  indexOf: (label: string) => number | undefined,
  expectedCount: number,
): number | undefined {
  const [first, ...rest] = lines.filter(Boolean);
  const label = first?.match(pattern)?.[1];
  if (!label) return undefined;
  let last = indexOf(label);
  if (!Number.isSafeInteger(last) || last === undefined) return undefined;
  let count = 1;
  for (const line of rest) {
    const marker = line.match(pattern)?.[1];
    if (!marker) continue; // A wrapped title has no independent label.
    const next = indexOf(marker);
    if (next !== last + 1 || !Number.isSafeInteger(next)) return undefined;
    last = next;
    count++;
  }
  // A second marker within a single printed line could be an inline
  // citation or an item. Leave that sequence for the author to confirm.
  return count === expectedCount ? last : undefined;
}

export function parseNavalLetter(rawText: string, options: { printedSource?: boolean } = {}): ParsedLetter {
  const lines = rawText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((l) => !isGridSeparator(l));

  const result: ParsedLetter = { references: [], enclosures: [], copyTos: [], paragraphs: [] };

  // ── 1. Header block (first From:/To:/…: line onward) ──
  // With no recognizable header the whole document is body; bodyStart = 0 and
  // the header loop is skipped, but paragraphs and the signature are still read.
  const firstHeaderIdx = lines.findIndex((l) => headerLabelOf(l) !== null);
  let bodyStart = firstHeaderIdx === -1 ? 0 : lines.length;

  if (firstHeaderIdx !== -1) {
    const preHeader = lines.slice(0, firstHeaderIdx);
    Object.assign(result, parseIdentification(preHeader));

    // Walk the header, accumulating each field's value across continuation lines.
    const fields: Record<string, string[]> = {};
    let current: string | null = null;
    let afterGap = false;

    for (let i = firstHeaderIdx; i < lines.length; i++) {
      const line = lines[i];
      const label = headerLabelOf(line);
      if (label) {
        const value = afterColon(line);
        if (options.printedSource && label === 'subject' && fields.subject?.[0] === value) continue;
        current = label;
        afterGap = false;
        fields[label] = [value];
        continue;
      }
      // The first top-level "N." paragraph ends the header and starts the body.
      // (A "(b)"/"a." line here is a Ref/Encl list item, not the body.)
      if (current && BODY_START_RE.test(line.trim())) {
        bodyStart = i;
        break;
      }
      // Blank lines don't close a field (values may wrap); non-label content
      // continues the current field.
      const text = line.trim();
      if (!text) { afterGap = true; continue; }
      if (options.printedSource && afterGap) {
        // A repeated page number is not a heading continuation. A fresh
        // unlabelled block after a paragraph gap is the unnumbered body.
        if (/^\d{1,5}$/.test(text)) continue;
        const nextItem = current === 'ref' && SOURCE_REFERENCE.test(text)
          || current === 'encl' && SOURCE_ENCLOSURE.test(text);
        if (!nextItem) { bodyStart = i; break; }
      }
      afterGap = false;
      if (current) fields[current].push(text);
    }

    const joinField = (key: string) =>
      (fields[key] ?? []).map((s) => s.trim()).filter(Boolean).join(' ').trim() || undefined;

    result.from = joinField('from');
    result.to = joinField('to');
    result.subject = joinField('subject');
    // Via is one addressee per line — the generator re-adds the "(1)/(2)"
    // numbering, so strip the source's markers and store newline-separated,
    // never a single "(1) X (2) Y" line that would render un-numbered.
    if (fields.via) {
      const vias = splitLabeledItems(fields.via.join(' '));
      result.via = vias.length ? vias.join('\n') : undefined;
    }
    if (fields.ref) Object.assign(result, splitReferenceItems(fields.ref.filter(Boolean).join(' ')));
    if (fields.encl) result.enclosures = splitLabeledItems(fields.encl.join(' '));
    if (options.printedSource) {
      const header = preHeader.map(line => line.trim()).filter(Boolean).join(' ');
      const inheritedId = /\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+(?:st|nd|rd|th))\s+endorsement\s+on\s+(.+)$/i.exec(header)?.[1];
      result.sourceFacts = {
        basicLetterId: inheritedId,
        lastReferenceIndex: lastPrintedLabel(fields.ref ?? [], SOURCE_REFERENCE, referenceLetterIndex, result.references.length),
        lastEnclosureNumber: lastPrintedLabel(fields.encl ?? [], SOURCE_ENCLOSURE, Number, result.enclosures.length),
      };
    }
  }

  // ── 2. Body paragraphs + signature (always, header or not) ──
  result.paragraphs = collectParagraphs(lines, bodyStart);
  result.signature = findSignature(lines, bodyStart) ?? undefined;
  result.copyTos = parseTrailingRecipients(lines, /^copy\s*to\s*:/i);
  const distributions = parseTrailingRecipients(lines, /^distribution\s*:/i);
  if (distributions.length) result.distributions = distributions;

  return result;
}

/**
 * Collect one recipient per line from the named trailing block. Stop before
 * another field so Distribution and Copy to remain distinct.
 */
function parseTrailingRecipients(lines: string[], label: RegExp): string[] {
  const start = lines.findIndex((line) => label.test(line.trim()));
  if (start === -1) return [];
  const recipients: string[] = [];
  const first = readRecipientListHeading(afterColon(lines[start]).trim());
  if (first.recipient) recipients.push(first.recipient);
  let collecting = first.continuation !== 'forward';
  let continued = first.continuation === 'continued';
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      collecting = false;
      continue;
    }
    if (BODY_TERMINATORS.test(line)) {
      if (!label.test(line)) break;
      const heading = readRecipientListHeading(afterColon(line).trim());
      if (heading.continuation !== 'continued') break;
      collecting = continued = true;
      if (heading.recipient) recipients.push(heading.recipient);
      continue;
    }
    if (!collecting) continue;
    if (headerLabelOf(line)) break;
    // PDF extraction puts the running page numeral at the end of a sheet.
    if (/^\d+$/.test(line) && (continued || i + 1 < lines.length) && !lines[i + 1]?.trim()) continue;
    recipients.push(line);
  }
  return recipients;
}

/**
 * Collect numbered paragraphs from `start` to the signature/terminator/EOF.
 * A line without a label continues the current paragraph (wrapped text);
 * levels are emitted as-is and the store clamps any illegal jump.
 */
function collectParagraphs(lines: string[], start: number): ParsedLetter['paragraphs'] {
  const paras: ParsedLetter['paragraphs'] = [];
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (BODY_TERMINATORS.test(line.trim())) break;
    if (parseSignature(line)) break; // reached the signature block
    const p = paragraphStartOf(line);
    if (p) {
      paras.push({ text: p.text.trim(), level: p.level, ...(p.portionMarking && { portionMarking: p.portionMarking }) });
    } else if (line.trim() && paras.length > 0) {
      // Continuation of the paragraph above — rejoin the wrapped line.
      paras[paras.length - 1].text = `${paras[paras.length - 1].text} ${line.trim()}`.trim();
    }
  }
  return paras;
}

/** The last signature-shaped line at/after `bodyStart` (the closing signer). */
function findSignature(lines: string[], bodyStart: number): ParsedLetter['signature'] | null {
  const trailingStart = lines.findIndex((line, i) => i >= bodyStart && BODY_TERMINATORS.test(line.trim()));
  for (let i = (trailingStart === -1 ? lines.length : trailingStart) - 1; i >= bodyStart; i--) {
    const sig = parseSignature(lines[i]);
    if (sig) return sig;
  }
  return null;
}
