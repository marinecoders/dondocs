import { directiveAuthorityRows, directiveFormatting, isDirective, isMarineDirective } from '@/lib/directiveFormats';
import { directiveLayout } from './directiveLayout';
import { isStaffPaper } from '@/lib/staffPapers';
import { staffPaperLayout } from './staffPaperLayout';
import { usesDlaLetterhead } from '@/lib/dlaLetterhead';
import { correspondenceStationery, assertStationerySupport } from '@/lib/stationery';
import { additionalJointCommands, assertJointLetterCommandSupport } from '@/lib/jointLetterCommands';
import { resolveLetterheadMode } from '@/lib/letterheadMode';
import { cuiTransmittalNote } from '@/lib/enclosureMarkings';
import { windowEnvelopeLayout, windowEnvelopeRows, type WindowEnvelopeLayout } from '@/lib/windowEnvelope';
import { headquartersDistributionTitle, headquartersRecipients } from '@/lib/headquartersMemo';
import { toTitleCase } from '@/lib/titleCase';
import { renderBodyTable } from './bodyTable';
import { assertRichBlockShape } from '@/lib/bodyTable';
import { closingTailStart, hasBottomSignature, printableCorrespondenceParagraphs } from '@/lib/correspondenceClosing';
import { resolveParagraphLayout, paragraphHasLabel, paragraphHeading } from './paragraphLayout';
import { documentOutputConfig, jointMemoHeading } from '@/lib/documentOutputConfig';
/**
 * Flat LaTeX Generator for Pandoc DOCX Conversion
 *
 * Produces one .tex file without template includes. Graphics use named files.
 *
 * Key pandoc-compatible patterns used throughout:
 * - tabularX{XcX} for centered content (pandoc ignores \begin{center})
 * - tabularX{Xr} for right-aligned content (pandoc ignores \begin{flushright})
 * - tabular for address/ref/encl blocks with proper column alignment
 * - \mbox{label} to protect numbered labels from pandoc's list detection
 * - Blank lines between paragraphs (pandoc ignores \\[Xpt])
 * - Shared 12pt paragraph/subparagraph gaps; preserve format-specific spacing
 * - \newline for line breaks within a paragraph
 */

import { abbreviatedFullSignatoryName } from '@/lib/signatoryName';
import { agreementParagraphs } from './agreementLayout';
import { jointSignatories, signatureAuthorityLine, signaturePosition, supportsActingSignature } from '@/lib/signingAuthority';
import type { DocumentData, Reference, Enclosure, Paragraph, CopyTo, Distribution, DocTypeConfig } from '@/types/document';
import { composeSenderSymbol } from './senderSymbol';
import { decisionMemoAddressee } from './decisionMemo';
import { businessLetterClosing, businessLetterIdentification, businessLetterRank } from './businessLetter';
import { keepTypedSpaces, latexLineBreaks, wrapAddressLines } from './escaper';
import { LAYOUT, TEXT_WIDTH_IN } from '@/services/docx/layout-config';
import { composeBasicLetterId, enclosureStartNumber, pageStartNumber } from '@/lib/endorsement';
import { paragraphMark, delimitParagraphMark, isUnderlinedLevel } from './paragraphLabel';
import { ancestorLabelsPerParagraph, headquartersAddressIndentIn, textWidthMilliEm, type LabelFont } from './subparagraphIndent';
import { assertAppendedEndorsementsAddressed, resolveAppendedEndorsements } from '@/lib/appendedEndorsement';
import { splitAddressForLetterhead } from '@/lib/unitAddress';
import { formatViaLines } from '@/lib/viaLines';
import { actionAddresseeLines, routeActionAddressees } from '@/lib/actionAddressees';
import { wordCopyToPageTypes } from '@/lib/correspondencePageBreaks';
import { withReplyContact } from '@/lib/replyContact';
import { leavesDateForSigning } from '@/lib/letterSigningDate';
import { deriveOverallClassLevel } from '@/lib/overallClassification';
import { documentDistributionStatement } from './distributionStatement';
import { safeUrl } from '@/lib/url-safety';
import { assertWordSignatureSigner, docxFigureFile, imageExtent, signatureExtent } from '@/services/docx/imageAssets';

interface DocumentStore {
  docType: string;
  referenceLinkTarget?: 'docx' | 'tex';
  wordProofreadBookmarks?: ReadonlyMap<string, number>;
  documentMode?: import('@/types/document').DocumentMode;
  formData: Partial<DocumentData>;
  references: Reference[];
  enclosures: Enclosure[];
  paragraphs: Paragraph[];
  copyTos: CopyTo[];
  distributions: Distribution[];
}

// --- Utility functions ---

/**
 * Every LaTeX special and what it becomes.
 *
 * `$` is `\$`, not the `{\char36}` the PDF escaper uses. That form exists to
 * dodge SwiftLaTeX's TS1 font encoding requirement, and it came across with the
 * rest of this table — but pandoc does not understand the primitive and drops
 * it, so every `$` outside body text went missing from the Word export.
 * Nothing generated here is compiled by SwiftLaTeX; it goes to pandoc, or to a
 * user who downloads the flat source and compiles it with a real LaTeX, where
 * `\$` is equally correct.
 */
const LATEX_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\textbackslash{}',
  '&': '\\&',
  '%': '\\%',
  '#': '\\#',
  '_': '\\_',
  '$': '\\$',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
  '{': '\\{',
  '}': '\\}',
  // A word gap, as in the PDF. Pandoc would delete these and fuse the words.
  '\v': ' ',
  '\f': ' ',
  // Pandoc removes the other control characters, but not this one.
  '\x7f': '',
};

/**
 * Body text escapes two characters differently.
 *
 * `_` is absent on purpose: `__text__` is the underline marker convertRichText
 * consumes further down, so escaping it here would kill the markup. `$` stays
 * `\$` because body text is not subject to the tabular path's encoding concern.
 */
const BODY_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\textbackslash{}',
  '&': '\\&',
  '%': '\\%',
  '#': '\\#',
  '$': '\\$',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
  '{': '\\{',
  '}': '\\}',
  '\v': ' ',
  '\f': ' ',
  '\x7f': '',
};

/**
 * Build a single-pass escaper from a table.
 *
 * One pass is the point. The previous chained form replaced each special in
 * turn, so a replacement that introduced `{ }` — `\textbackslash{}` — was then
 * caught by the later `{ }` step and came out `\textbackslash\{\}`, which
 * pandoc renders as a literal `\{}`. Sentinels papered over that ordering, at
 * the cost of a string a user could type and have substituted.
 *
 * Replacing every special in a single traversal makes the whole class of bug
 * unrepresentable: output is never rescanned, so nothing can escape twice.
 * The character class is derived from the table's own keys, so the two cannot
 * drift apart.
 *
 * Keys must be single characters. Every one-character key is safe to prefix
 * with `\` inside a class, punctuation included; a two-character key would not
 * be, since `'bc'` becomes `[\bc]` and `\b` there means backspace.
 */
function buildEscaper(map: Readonly<Record<string, string>>) {
  const pattern = new RegExp(`[${Object.keys(map).map((ch) => `\\${ch}`).join('')}]`, 'g');
  return (str: string | undefined | null): string =>
    str ? str.replace(pattern, (ch) => map[ch]) : '';
}

const escapeFlat = buildEscaper(LATEX_ESCAPES);

/** Escape for use inside tabular cells. User CONTENT ampersands must be
 * escaped (\&) — the old "& is the column separator" rationale applied to
 * the table SYNTAX our code emits, not to cell text. Unescaped, a unit name
 * like "H&S Battalion" became a phantom alignment tab that corrupted the
 * DOCX table (the PDF path always escaped it). */
const escapeTabular = buildEscaper(LATEX_ESCAPES);

/** Escape body paragraph text — see BODY_ESCAPES for the two differences. */
const escapeBody = buildEscaper(BODY_ESCAPES);

/** Convert rich text markers to standard LaTeX */
function convertRichText(text: string): string {
  let result = text;
  result = result.replace(/\*\*(.+?)\*\*/g, '\\textbf{$1}');
  result = result.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '\\textit{$1}');
  // [^_]+? (not .+?) — see escaper.ts and variable-chip-editor.tsx for
  // the matching change. Prevents `__________` fill-in-the-blank runs
  // from being partially consumed into `\uline{_}` markup. Issue #14.
  // A run of 3+ is a fill-in blank. Take it whole, so its last two can't open a marker.
  result = result.replace(/_{3,}|__([^_]+?)__/g, (run, inner) => inner ? `\\uline{${inner}}` : run);

  // Enclosure references: "Enclosure (1)", "enclosure (1)", "Encl (1)" → \enclref{1}
  result = result.replace(/[Ee]nclosure\s*\((\d+)\)/g, '\\enclref{$1}');
  result = result.replace(/[Ee]ncl\s*\((\d+)\)/g, '\\enclref{$1}');

  // Reference cross-links: "Reference (a)", "ref (a)" → \reflink{a}
  result = result.replace(/\bref(?:erence)?\s*\(([a-z]+|a\d+)\)/gi, (_match, label: string) => `\\reflink{${label.toLowerCase()}}`);

  return result;
}

/** Process body text: escape LaTeX specials, handle placeholders, then convert rich text */
function processText(text: string): string {
  // Extract and protect {{PLACEHOLDER}} before escaping
  const placeholderMap: Record<string, string> = {};
  let placeholderIndex = 0;
  let result = text.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (_match, name) => {
    const key = `ZZZVARPLACEHOLDER${placeholderIndex++}ZZZ`;
    placeholderMap[key] = name;
    return key;
  });

  result = escapeBody(result);
  // Pandoc drops the [\baselineskip] gap, so spell the blank line out as two
  // breaks around a non-breaking space; an empty line between them would vanish.
  result = latexLineBreaks(result).replace(/\\\\\[\\baselineskip\]/g, '\\\\ ~\\\\');

  // Convert rich text markers
  result = convertRichText(result);

  // Restore placeholders with highlighted LaTeX rendering
  // The Lua filter converts \fcolorbox to bold {{NAME}} for DOCX
  for (const [key, name] of Object.entries(placeholderMap)) {
    // codeql[js/incomplete-sanitization]: false positive — `name` is captured
    // from /\{\{([A-Za-z0-9_]+)\}\}/, which cannot contain `\`.
    const escapedName = name.replace(/_/g, '\\_');
    result = result.replace(key, `\\fcolorbox{orange}{yellow!30}{\\textsf{\\small ${escapedName}}}`);
  }

  // A non-breaking space, then an ordinary one a line can still wrap at.
  return keepTypedSpaces(result, '~ ');
}

function capitalizeWord(word: string | undefined): string {
  if (!word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/** Underline entire header text using ulem's \uline for proper positioning. */
function underlineWords(text: string): string {
  return `\\uline{${text}}`;
}



function abbreviateName(first: string | undefined, middle: string | undefined, last: string | undefined): string {
  const parts: string[] = [];
  if (first) parts.push(`${first[0].toUpperCase()}.`);
  if (middle) parts.push(`${middle[0].toUpperCase()}.`);
  if (last) parts.push(last.toUpperCase());
  return parts.join(' ');
}

function buildFullName(first: string | undefined, middle: string | undefined, last: string | undefined): string {
  return [capitalizeWord(first), capitalizeWord(middle), last?.toUpperCase() || ''].filter(Boolean).join(' ');
}

/** Generate paragraph label per SECNAV Ch 7 ¶13, Figure 7-8.
 * Levels 0-3: 1./a./(1)/(a) — plain
 * Levels 4-7: same pattern but underlined (spec levels 5-8) */
/**
 * A paragraph label, ready to drop into the .tex.
 *
 * `\mbox` keeps pandoc from reading a label like "1." at the start of a line as
 * an ordered-list marker; the Lua filter unwraps it again for DOCX. It wraps the
 * counter only, so the period and parentheses stay outside it — which is also
 * what puts the underline on just the counter, per Fig 7-8.
 */
function getParagraphLabel(level: number, count: number): string {
  const mark = paragraphMark(level, count);
  if (!isUnderlinedLevel(level)) {
    return `\\mbox{${delimitParagraphMark(level, mark)}}`;
  }
  // Underlined levels put the punctuation outside both the \uline and the
  // \mbox: Fig 7-8 underlines the counter alone, and keeping the \mbox content
  // to exactly `\uline{1}` is what lets the Lua filter recognise and unwrap it.
  return delimitParagraphMark(level, `\\mbox{\\uline{${mark}}}`);
}

function calculateLabels(paragraphs: Paragraph[]): string[] {
  const labels: string[] = [];
  const counters = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const para of paragraphs) {
    for (let i = para.level + 1; i < 8; i++) counters[i] = 0;
    counters[para.level]++;
    labels.push(getParagraphLabel(para.level, counters[para.level]));
  }
  return labels;
}

function getDepartmentName(dept: string | undefined): string {
  switch (dept) {
    case 'usmc': return 'UNITED STATES MARINE CORPS';
    case 'navy': return 'DEPARTMENT OF THE NAVY';
    case 'dod': return 'DEPARTMENT OF DEFENSE';
    default: return 'UNITED STATES MARINE CORPS';
  }
}

// --- Section builders (pandoc-friendly) ---

function getFontPackage(fontFamily: string): string {
  switch (fontFamily) {
    case 'courier':
      return '\\usepackage{courier}\n\\renewcommand{\\familydefault}{\\ttdefault}';
    case 'times':
    default:
      return '\\usepackage{mathptmx}'; // Times New Roman equivalent
  }
}

function buildPreamble(data: Partial<DocumentData>, docType: string): string {
  const stock = correspondenceStationery(docType, data);
  const fontSize = data.fontSize || '12pt';
  const fontFamily = data.fontFamily || 'times';

  // PMS 288 navy blue per MCO 5216.20B Section 2, para 1.a
  const letterheadColor = data.letterheadColor === 'black' ? 'black' : 'navyblue';
  const colorDef = letterheadColor === 'navyblue'
    ? '\\definecolor{navyblue}{RGB}{0,32,91}'
    : ''; // black is a built-in color

  return `\\documentclass[${fontSize}]{article}
\\usepackage[margin=1in${stock.small ? `,paperwidth=${stock.width}in,paperheight=${stock.height}in` : ''}]{geometry}
\\usepackage{fancyhdr}
\\usepackage{tabularx}
\\usepackage{graphicx}
\\usepackage{setspace}
\\usepackage{xcolor}
\\usepackage[hidelinks]{hyperref}
% Keep Word layout markers inert when this intermediate file is compiled as TeX.
% Deferring definitions preserves them for pandoc's raw-command Lua filter.
\\AtBeginDocument{%
\\providecommand{\\dondocstitleletterhead}{}%
\\providecommand{\\dondocsaddressbreak}{\\newline}%
\\providecommand{\\dondocsactionsignature}{}%
\\providecommand{\\dondocssenderwidth}[1]{}%
\\providecommand{\\dondocsreplycaption}[1]{{\\fontsize{5pt}{6pt}\\selectfont IN REPLY REFER TO}}%
\\providecommand{\\dondocshangindent}[1]{}%
\\providecommand{\\dondocsfirstindent}[1]{}%
\\providecommand{\\dondocsindent}[1]{}%
\\providecommand{\\dondocsmemoindent}[2]{}%
\\providecommand{\\dondocsmemodistribution}[1]{}%
\\providecommand{\\dondocsmemodoublespace}{}%
\\providecommand{\\dondocsclosingtail}{}%
\\providecommand{\\dondocsrecipientheading}[1]{}%
\\providecommand{\\dondocssignatureend}{}%
\\providecommand{\\dondocsackstart}{}%
\\providecommand{\\dondocsacktail}[1]{}%
\\providecommand{\\dondocsacksignature}[1]{}%
\\providecommand{\\dondocsacksignaturespace}{\\vspace{3\\baselineskip}}%
}
${getFontPackage(fontFamily)}
${colorDef}
\\singlespacing
\\pagestyle{fancy}
\\fancyhf{}
\\renewcommand{\\headrulewidth}{0pt}
\\setlength{\\parindent}{0pt}
\\setlength{\\parskip}{0pt}
`;
}

function buildClassificationHeaders(data: Partial<DocumentData>, paragraphs: Paragraph[], resolvedLevel?: string): string {
  // Banner = max(document level, highest portion mark) — same chokepoint as
  // the PDF path (SECNAV M-5216.5 / DoDM 5200.01 Vol 2).
  const classLevel = resolvedLevel ?? deriveOverallClassLevel(data.classLevel, paragraphs);
  if (!classLevel || classLevel === 'unclassified') return '';

  let marking: string;
  if (classLevel === 'cui') marking = 'CUI';
  else if (classLevel === 'custom' && data.customClassification) marking = data.customClassification;
  else {
    const map: Record<string, string> = {
      confidential: 'CONFIDENTIAL',
      secret: 'SECRET',
      top_secret: 'TOP SECRET',
      top_secret_sci: 'TOP SECRET//SCI',
    };
    marking = map[classLevel] || '';
  }

  if (!marking) return '';

  return `\\fancyhead[C]{\\textbf{${escapeFlat(marking)}}}
\\fancyfoot[C]{\\textbf{${escapeFlat(marking)}}}
`;
}

function buildPageNumbering(docType: string, data: Partial<DocumentData>): string {
  const style = data.pageNumbering || 'none';
  if (style === 'none') return '\\pagenumbering{gobble}\n';
  // The Ch 9 page continuation, gated to endorsement types exactly like the
  // reference/enclosure continuations — this was previously ungated, so a
  // startingPageNumber left behind by an endorsement silently offset ANY
  // doc type's pages in the Word export.
  const start = pageStartNumber(docType, data.startingPageNumber);
  const startPage = start > 1 ? `\\setcounter{page}{${start}}\n` : '';
  // SECNAV: no page number on the FIRST page of a document — but a continued
  // sequence is not a first page: Fig 9-2 prints the number on the
  // endorsement's own sheet ("2"), so suppression only applies when the
  // sequence actually starts at 1.
  const suppressFirst = startPage ? '' : '\\thispagestyle{plain}\n';
  // Use right footer to avoid conflict with classification markings in center footer
  return `\\fancypagestyle{plain}{\\fancyhf{}}\n${suppressFirst}\\fancyfoot[R]{\\thepage}\n${startPage}`;
}

/** Centered letterhead using tabularX (pandoc renders center alignment in DOCX) */
function buildLetterhead(data: Partial<DocumentData>, config: DocTypeConfig, docType: string, trailingSpace = true): string {
  const mode = resolveLetterheadMode(config, data);
  if (mode === 'plain') return '';
  if (mode === 'preprinted') return '\\vspace{90pt}\n\n';
  if (mode === 'title-only') {
    const color = data.letterheadColor === 'black' ? 'black' : 'navyblue';
    return `\\noindent
\\begin{tabularx}{\\textwidth}{@{}XcX@{}}
 & \\dondocstitleletterhead{}\\textcolor{${color}}{\\textbf{${escapeTabular(data.unitLine1)}}} & \\\\
\\end{tabularx}

\\vspace{77pt}
`;
  }
  const dla = usesDlaLetterhead(docType, data);
  const dept = dla ? 'DEFENSE LOGISTICS AGENCY' : getDepartmentName(data.department);
  const line = (value?: string) => escapeTabular(dla ? value?.toUpperCase() : value);
  const unit1 = line(data.unitLine1);
  const unit2 = data.unitLine2?.trim() ? line(data.unitLine2) : '';

  // Split `unitAddress` into letterhead lines via the shared helper
  // (single source of truth — generator.ts uses the same).
  const { line1: addr1, line2: addr2 } = splitAddressForLetterhead(data.unitAddress || '');

  // Determine seal filename: {sealType}-seal{-bw if black}.png
  const sealType = dla ? 'dod' : data.sealType || 'dow';
  const bwSuffix = data.letterheadColor === 'black' ? '-bw' : '';
  const sealFile = `${sealType}-seal${bwSuffix}.png`;

  // Per SECNAV M-5216.5 App C §2a (Computer Generated Letterhead):
  //   Department line: 10pt bold, colored (PMS 288 navy blue or black)
  //   Activity/unit name: 8pt, colored (NOT bold — App C §1d(2))
  //   Address lines: 8pt, colored
  const color = data.letterheadColor === 'black' ? 'black' : 'navyblue';

  // Build center-column content using \newline for line breaks within a cell.
  // NOTE: We cannot use a nested \begin{tabular}{c} here because pandoc
  // flattens nested tables into separate blocks, breaking the 3-column layout.
  // Font size commands: \fontsize{size}{baselineskip}\selectfont
  const lines: string[] = [];
  const headingSize = dla ? '12pt' : '10pt';
  const headingBaseline = dla ? '13pt' : '11pt';
  const detailSize = dla ? '10pt' : '8pt';
  const detailBaseline = dla ? '10.5pt' : '9pt';
  lines.push(`{\\fontsize{${headingSize}}{${headingBaseline}}\\selectfont\\textcolor{${color}}{\\textbf{${dept}}}}`);
  lines.push(`{\\fontsize{${detailSize}}{${detailBaseline}}\\selectfont\\textcolor{${color}}{${unit1}}}`);
  if (unit2) lines.push(`{\\fontsize{${detailSize}}{${detailBaseline}}\\selectfont\\textcolor{${color}}{${unit2}}}`);
  lines.push(`{\\fontsize{${detailSize}}{${detailBaseline}}\\selectfont\\textcolor{${color}}{${line(addr1)}}}`);
  if (addr2) lines.push(`{\\fontsize{${detailSize}}{${detailBaseline}}\\selectfont\\textcolor{${color}}{${line(addr2)}}}`);
  const centerContent = lines.join(' \\newline\n');

  // 3-column layout: seal | centered org text | right spacer (mirrors seal width)
  // Equal left/right fixed columns center the org text on the full page width.
  // The Lua filter detects this as a letterhead table (Image in first cell)
  // and forces AlignCenter on the middle column for DOCX output.
  const sealColIn = (LAYOUT.letterhead.sealCol * TEXT_WIDTH_IN).toFixed(2);
  return `\\noindent
\\begin{tabularx}{\\textwidth}{@{}p{${sealColIn}in}@{}X@{}p{${sealColIn}in}@{}}
\\includegraphics[width=1.09in]{${sealFile}} & ${centerContent} & \\\\
\\end{tabularx}

${trailingSpace ? '\\vspace{12pt}' : ''}
`;
}

const LEFT_ALIGNED_SENDER_TYPES = new Set(['naval_letter', 'standard_letter', 'multiple_address_letter']);

/** Ch 7 §2(3): position the sender block on the right and align its rows under the SSIC. */
function buildLetterSenderSymbols(data: Partial<DocumentData>): string {
  const symbols = [data.ssic, composeSenderSymbol(data.officeCode, data.serial), data.date]
    .filter((value): value is string => !!value?.trim());
  if (!symbols.length && !data.inReplyTo) return '';

  const font = bodyFont(data);
  const size = bodySizePt(data);
  const width = Math.min(TEXT_WIDTH_IN * 72, Math.max(72,
    Math.ceil(Math.max(0, ...symbols.map(symbol => textWidthMilliEm(symbol, font) * size / 1000)) + 2)));
  const widthFraction = Math.round(width / (TEXT_WIDTH_IN * 72) * 10_000);
  const reply = data.inReplyTo ? ['\\dondocsreplycaption{}'] : [];
  const rows = [...reply, ...symbols.map(escapeTabular)].map((value, index) =>
    `${index === 0 ? `\\dondocssenderwidth{${widthFraction}}` : ''} & ${value} \\\\`).join('\n');

  return `\\noindent\n\\begin{tabular}{@{}p{${TEXT_WIDTH_IN * 72 - width}pt}@{}p{${width}pt}@{}}\n${rows}\n\\end{tabular}\n\n\\vspace{12pt}\n`;
}

function buildSSICBlock(data: Partial<DocumentData>, directive?: ReturnType<typeof directiveLayout>): string {
  const items: string[] = [];
  // Heads the sender's symbols, as in the PDF (SECNAV M-5216.5 ¶7-2.3, App C ¶3.a).
  if (!directive && data.inReplyTo) items.push('IN REPLY REFER TO');
  if (directive?.cancellation) items.push(directive.cancellation);
  if (directive?.reference) items.push(directive.reference);
  if (!directive && data.ssic) items.push(escapeTabular(data.ssic));
  // The originator's code shares this line with the serial, so compose the two
  // the way the PDF path does — otherwise Word and PDF disagree about the
  // sender's symbols (SECNAV M-5216.5 Ch 7 para 2a(2)).
  const senderSymbol = directive ? data.officeCode : composeSenderSymbol(data.officeCode, data.serial);
  if (senderSymbol) items.push(escapeTabular(senderSymbol));
  if (data.date) items.push(escapeTabular(data.date));

  if (items.length === 0) return '';

  const rows = items.map(item => ` & ${item} \\\\`).join('\n');
  return `\\noindent
\\begin{tabularx}{\\textwidth}{@{}Xr@{}}
${rows}
\\end{tabularx}

\\vspace{12pt}
`;
}

/** Wrap text at a character limit without breaking words (for Subject/From/To lines).
 * Per SECNAV M-5216.5 subject lines wrap at ~57 characters. */
function wrapText(str: string, maxLength: number = 57): string[] {
  if (!str) return [];
  const lines: string[] = [];
  let i = 0;
  while (i < str.length) {
    let chunk = str.substring(i, i + maxLength);
    if (i + maxLength < str.length && str[i + maxLength] !== ' ' && chunk.includes(' ')) {
      const lastSpace = chunk.lastIndexOf(' ');
      if (lastSpace > -1) {
        chunk = chunk.substring(0, lastSpace);
        i += chunk.length + 1;
      } else {
        i += maxLength;
      }
    } else {
      i += maxLength;
    }
    lines.push(chunk.trim());
  }
  return lines;
}

/** Escape and wrap a tabular cell value, joining wrapped lines with \\newline */
function escapeTabularWrapped(str: string | undefined | null, maxLength: number = 57): string {
  if (!str) return '';
  const wrapped = wrapText(str, maxLength);
  return wrapped.map(l => escapeTabular(l)).join(' \\newline\n');
}

function escapeAddressWrapped(value: string | undefined | null): string {
  return wrapAddressLines(value).map(line => escapeTabular(line)).join('\\dondocsaddressbreak{}');
}

/** Conditionally wrap subject text in \\uline{} based on the underlineSubject flag. */
function maybeUnderline(text: string, underline: boolean | undefined): string {
  return underline ? `\\uline{${text}}` : text;
}

/** Strip trailing \\\\ (with optional spacing param) from the last row of a tabular
 * to avoid creating an empty row at the bottom. Matches the PDF template fix
 * where trailing \tabularnewline was removed before \end{tabular}. */
function trimLastRow(rows: string[]): string {
  if (rows.length === 0) return '';
  const result = [...rows];
  result[result.length - 1] = result[result.length - 1].replace(/ \\\\(\[-?\d+pt\])?$/, '');
  return result.join('\n');
}

/** Address block (From/To/Via/Subj) using tabular for proper alignment.
 * Colon spacing per SECNAV Ch 7: From=2sp, To=6sp, Via=5sp, Subj=3sp */
function buildAddressBlock(data: Partial<DocumentData>, config: DocTypeConfig, separateTo = false): string {
  const rows: string[] = [];

  if (config.fromTo) {
    if (data.from) rows.push(`From:\\hspace{2\\fontdimen2\\font} & ${escapeAddressWrapped(data.from)} \\\\`);
    const recipients = separateTo ? actionAddresseeLines(data.to) : data.to ? [data.to] : [];
    recipients.forEach((recipient, i) => rows.push(`${i === 0 ? 'To:\\hspace{6\\fontdimen2\\font} ' : ''}& ${escapeAddressWrapped(recipient)} \\\\`));
  }

  if (config.via && data.via?.trim()) {
    // formatViaLines applies the Ch 9 ¶2 numbering — single source shared
    // with the PDF path (generator.ts), so the two outputs cannot drift.
    const viaLines = formatViaLines(data.via);
    for (let i = 0; i < viaLines.length; i++) {
      if (i === 0) {
        rows.push(`Via:\\hspace{5\\fontdimen2\\font} & ${escapeAddressWrapped(viaLines[i])} \\\\`);
      } else {
        rows.push(` & ${escapeAddressWrapped(viaLines[i])} \\\\`);
      }
    }
  }

  // skipSubject is the same-page endorsement's default, not a prohibition.
  // Ch 9: the author "may omit" the subject when the whole page is photocopied.
  const wantsSubject = !config.skipSubject || !!data.includeEndorsementSubject;
  if (data.subject && wantsSubject) {
    // 12pt space before Subj (matches PDF's \tabularnewline[12pt] in templates)
    // Use explicit empty spacer row because pandoc ignores \\[12pt] row spacing
    if (rows.length > 0) {
      rows.push(`& \\\\`);
    }
    rows.push(`Subj:\\hspace{3\\fontdimen2\\font} & ${maybeUnderline(escapeTabularWrapped(data.subject?.toUpperCase()), data.underlineSubject)} \\\\`);
  }

  if (rows.length === 0) return '';

  return `\\noindent
\\begin{tabular}{@{}l@{}p{5.75in}@{}}
${trimLastRow(rows)}
\\end{tabular}

`;
}

/**
 * Marks a Ref:/Encl: entry for a hanging indent, so a title too long for one
 * line wraps under its own text instead of under the "(a)" designator.
 *
 * Ch 7 ¶10c: "line the second line under the first word after the heading."
 * Figure 7-1 measures it out, and its Encl: block shows the designator column
 * is where a NEW entry starts — precisely where a runover must not.
 *
 * 0.28in is what the PDF measures out to — it derives the hang per entry with
 * \settowidth on the designator plus its two spaces, which lands at 20pt.
 *
 * Word will not get exactly that. The Lua filter carries the distance as a run
 * of marker characters at six per inch, so the value quantizes: everything from
 * roughly 0.25in to 0.41in becomes two markers, i.e. 480 twips (0.333in). That
 * is the closest representable step to the PDF's 0.278in, and it is a shared
 * limitation of all three indent macros rather than anything specific here.
 */
const ENTRY_HANG = '\\dondocshangindent{0.28in}';

/** References using tabular for proper hanging-indent alignment.
 * Colon spacing per SECNAV Ch 7 ¶10c: Ref=4sp */
function buildReferences(references: Reference[], headquarters = false, target: 'docx' | 'tex' = 'docx'): string {
  if (references.length === 0) return '';

  const rows: string[] = [];
  const caption = headquarters ? (references.length > 1 ? 'References:' : 'Reference:') : 'Ref:';
  for (let i = 0; i < references.length; i++) {
    const ref = references[i];
    const label = headquarters && references.length === 1 ? '' : `(${escapeTabular(ref.letter)})~~`;
    const url = safeUrl(ref.url);
    // Pandoc consumes escaped characters directly; native hyperref treats
    // escaped underscores/accents as commands. Encode native URL delimiters
    // and non-ASCII UTF-8 bytes without double-encoding existing percent escapes.
    // Raw UTF-8 in a PDF URI literal is otherwise read as PDFDocEncoding.
    const link = url && (target === 'tex'
      ? url.replace(/[\\{}^]|[^\p{ASCII}]/gu, character => [...new TextEncoder().encode(character)]
        .map(byte => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`).join('')).replace(/[%#&]/g, character => `\\${character}`)
      : url.replace(/\\/g, '%5C').replace(/[%#&{}$^~_]/g, character => `\\${character}`));
    const title = link
      ? `\\href{${link}}{${escapeTabular(ref.title)}}`
      : escapeTabular(ref.title);
    if (i === 0) {
      rows.push(`${caption}\\hspace{4\\fontdimen2\\font} & ${label ? ENTRY_HANG : ''}${label}${title} \\\\`);
    } else {
      rows.push(` & ${ENTRY_HANG}${label}${title} \\\\`);
    }
  }

  // 12pt before Ref block (matches PDF's \vspace{12pt} in main.tex printReferences)
  return `\\vspace{12pt}
\\noindent
\\begin{tabular}{@{}l@{}p{5.75in}@{}}
${trimLastRow(rows)}
\\end{tabular}

`;
}

/** Enclosures using tabular for proper hanging-indent alignment.
 * Colon spacing per SECNAV Ch 7 ¶11b: Encl=3sp */
function buildEnclosures(enclosures: Enclosure[], startNumber = 1): string {
  if (enclosures.length === 0) return '';

  const rows: string[] = [];
  for (let i = 0; i < enclosures.length; i++) {
    const encl = enclosures[i];
    // `startNumber` lets an endorsement continue the basic letter's enclosure
    // numbering (Ch 9 ¶4); it is 1 for everything that opens its own sequence.
    const n = startNumber + i;
    if (i === 0) {
      rows.push(`Encl:\\hspace{3\\fontdimen2\\font} & ${ENTRY_HANG}(${n})~~${escapeTabular(encl.title)} \\\\`);
    } else {
      rows.push(` & ${ENTRY_HANG}(${n})~~${escapeTabular(encl.title)} \\\\`);
    }
  }

  // 12pt before Encl block (matches PDF's \vspace{12pt} in main.tex printEnclosureList)
  return `\\vspace{12pt}
\\noindent
\\begin{tabular}{@{}l@{}p{5.75in}@{}}
${trimLastRow(rows)}
\\end{tabular}

`;
}

/** Apply the same formal-list controls in every layout that can enable them. */
function buildFormalLists(store: DocumentStore, config: DocTypeConfig): string {
  const executive = config.uiMode === 'executive' || store.docType === 'executive_correspondence';
  return (config.compliance.allowReferences ? buildReferences(store.references, ['standard_memorandum', 'executive_memorandum'].includes(store.docType), store.referenceLinkTarget) : '')
    + (config.compliance.allowEnclosures && !executive ? buildEnclosures(store.enclosures, enclosureStartNumber(store.docType, store.formData.startingEnclosureNumber)) : '');
}

/** Body paragraphs using \mbox{} to protect labels from pandoc list detection.
 *
 * Indentation per SECNAV M-5216.5 Ch 7 ¶13:
 *   Standard: level 0 = flush left; each subparagraph's label aligns under
 *     its parent's text, so the step is the parent label's width (Figure 7-8)
 *   Business: level 0 = 0.5in first-line indent; subparagraphs += 0.5in per level
 */
/** The body face and size a document actually renders in, matching the
 *  defaults buildPreamble applies. The subparagraph indent depends on both,
 *  because it is measured from the width of the paragraph labels. */
function bodyFont(data: Partial<DocumentData> | undefined): LabelFont {
  return (data?.fontFamily || 'times') === 'courier' ? 'courier' : 'times';
}

function bodySizePt(data: Partial<DocumentData> | undefined): number {
  return parseFloat(data?.fontSize || '12pt') || 12;
}

/** Word lays out editable paragraphs on open. Estimate the line count with
 *  the document's nominal Times/Courier advances and real page measure. */
function shortHeadquartersParagraph(text: string, font: LabelFont, fontSize: number, firstIndent: number, width: number): boolean {
  const available = width * 72;
  const space = textWidthMilliEm(' ', font) * fontSize / 1000;
  const visible = text.trim().replace(/\*\*([^*]+)\*\*|\*([^*]+)\*|__([^_]+)__/g, '$1$2$3');
  let lines = 0;
  for (const authoredLine of visible.split(/\r\n?|\n/)) {
    let used = lines === 0 ? firstIndent * 72 : 0;
    let hasWord = false;
    lines++;
    for (const word of authoredLine.trim().split(/\s+/)) {
      let advance = textWidthMilliEm(word, font) * fontSize / 1000;
      if (hasWord && used + space + advance > available) {
        lines++;
        used = 0;
        hasWord = false;
      }
      if (hasWord) used += space;
      while (used + advance > available) {
        lines++;
        advance -= available - used;
        used = 0;
      }
      used += advance;
      hasWord = true;
    }
  }
  return lines <= 8;
}

function buildBody(store: DocumentStore, config: DocTypeConfig, paragraphs = store.paragraphs, mediaWidth = 6.5, mediaHeight = 5): string {
  const { docType, formData } = store;
  const font = bodyFont(formData), fontSizePt = bodySizePt(formData);
  if (paragraphs.length === 0) return '';

  // Figures have their own caption sequence. Exclude them from both body
  // counters and ancestor tracking so they cannot renumber or reparent text.
  const bodyParagraphs = paragraphs.filter(paragraph => !paragraph.figure && !paragraph.bodyTable);
  const labels = calculateLabels(bodyParagraphs);
  const ancestors = ancestorLabelsPerParagraph(labels, bodyParagraphs.map((p) => p.level));
  // Push-then-join across paragraphs (the cross-paragraph accumulator is
  // the one that grows unbounded — within a single paragraph the
  // accumulator stays small so we leave that alone).
  const bodyParts: string[] = [];
  const tailStart = docType === 'action_memorandum'
    ? paragraphs.reduce((last, paragraph, index) => {
        if (paragraph.figure || paragraph.bodyTable) return last;
        return paragraph.text.trim() || paragraph.header?.trim() ? index : last;
      }, -1)
    : closingTailStart(docType, paragraphs);
  let figureNumber = 0;
  let figureAssetIndex = 0;
  let bodyIndex = 0;
  let bodyTableIndex = 0;

  for (let i = 0; i < paragraphs.length; i++) {
    const para = paragraphs[i];
    assertRichBlockShape(para);
    if (para.bodyTable) {
      const caption = `${para.portionMarking ? `(${para.portionMarking}) ` : ''}${[para.header ? processText(para.header) : '', para.text ? processText(para.text) : ''].filter(Boolean).join(' ')}`;
      if (caption) bodyParts.push(`${caption}\n\n`);
      bodyParts.push(renderBodyTable(para.bodyTable, text => text.split('\n').map(line => processText(line)).join('\\newline '), { repeatHeaders: false, wordIndex: bodyTableIndex++ }));
      continue;
    }
    if (para.figure) {
      if (docType !== 'business_letter' && para.figure.placement !== 'body') throw new Error('Word figures are supported in business letters. This document family does not support Word figures yet.');
      const number = para.figure.placement === 'body' ? figureNumber : ++figureNumber;
      if (!para.figure.fileRef) throw new Error(`Figure ${number} has no image. Choose a PNG or JPEG before exporting Word.`);
      const path = docxFigureFile(++figureAssetIndex, para.figure.type, para.figure.name);
      if (/\.pdf$/i.test(path)) throw new Error(`Figure ${number} is a PDF. Choose a PNG or JPEG for Word export.`);
      const extent = imageExtent(para.figure.width ?? 0, para.figure.height ?? 0, mediaWidth, mediaHeight);
      const mark = para.figure.portionMarking ?? para.portionMarking;
      const graphic = `\\includegraphics[width=${extent.width.toFixed(4)}in,height=${extent.height.toFixed(4)}in,alt={${escapeFlat(para.figure.altText || para.text || `Figure ${number}`)}}]{${path}}`;
      const title = `${para.portionMarking ? `(${para.portionMarking}) ` : ''}${para.text}`;
      if (para.figure.placement === 'body') {
        const caption = `${para.portionMarking ? `(${para.portionMarking}) ` : ''}${[para.header ? processText(para.header) : '', para.text ? processText(para.text) : ''].filter(Boolean).join(' ')}`;
        bodyParts.push(`\\par\\vspace{12pt}\n${mark ? `(${escapeTabular(mark)})\\newline ` : ''}${graphic}${caption ? '\\newline ' + caption : ''}\n\n`);
        continue;
      }
      bodyParts.push(`\\vspace{12pt}\n\\begin{tabularx}{\\textwidth}{@{}c@{}}\n${mark ? `(${escapeTabular(mark)})\\newline ` : ''}${graphic}\\newline\\textbf{Figure ${number}. ${processText(title)}} \\\\\n\\end{tabularx}\n\n`);
      continue;
    }
    const label = paragraphHasLabel(para.level, config) ? labels[bodyIndex] : '';
    const headerText = para.header?.trim();
    const portionPrefix = para.portionMarking ? `(${para.portionMarking}) ` : '';
    const layout = resolveParagraphLayout(para.level, ancestors[bodyIndex], config, font, fontSizePt);
    bodyIndex++;
    const spacing = `\\vspace{${layout.spaceBeforePt}pt}`;

    let paraText = '';

    // Portion marking
    if (portionPrefix) paraText += portionPrefix;

    if (headerText) {
      const followedByBody = !!para.text.trim();
      const heading = paragraphHeading(headerText, followedByBody);
      paraText += `${underlineWords(escapeFlat(heading.text))}${heading.punctuation}${followedByBody ? ' ' : ''}`;
    }

    // Body text with rich text processing
    paraText += processText(para.text);

    const blockIndent = layout.continuationIndentIn;
    const indent = blockIndent || layout.firstLineIndentIn;
    const macro = blockIndent ? 'dondocsindent' : 'dondocsfirstindent';
    const indentCmd = indent > 0 ? `\\${macro}{${indent.toFixed(2)}in}` : '';
    const commentIndex = para.id ? store.wordProofreadBookmarks?.get(para.id) : undefined;
    const commentMarker = commentIndex === undefined ? '' : `\\dondocsproofread{${commentIndex}}`;
    const closingMarker = i === tailStart ? '\\dondocsclosingtail{}' : '';
    if (docType === 'action_memorandum' || docType === 'information_memorandum') {
      bodyParts.push(`\\vspace{12pt}\n\\begin{itemize}\n\\item ${commentMarker}${closingMarker}${paraText}\n\\end{itemize}\n\n`);
      continue;
    }
    const memoSpacing = config.headquartersMemo && paragraphs.length === 1 && para.level === 0
      && shortHeadquartersParagraph(`${portionPrefix}${headerText ? headerText + '. ' : ''}${para.text}`, font, fontSizePt, layout.firstLineIndentIn, mediaWidth)
      ? '\\dondocsmemodoublespace{}' : '';
    bodyParts.push(`${spacing}\n${indentCmd}${memoSpacing}${commentMarker}${closingMarker}${label ? `${label}~~` : ''}${paraText}\n\n`);
  }

  return bodyParts.join('');
}

/**
 * The appointee's acknowledgement below the letter's signature: a rule across
 * the page, the endorsement line, its own From/To, the body, and the signer.
 * Mirrors `\printAppendedEndorsement` in tex/main.tex — the two must produce
 * the same page, so a change here needs the same change there.
 */
function buildAppendedEndorsement(store: DocumentStore): string {
  return resolveAppendedEndorsements(store.docType, store.formData).map((ack) => {

  // \mbox{} protects the label from pandoc's list-marker detection, exactly as
  // the main body does — without it pandoc consumed the digit and the DOCX
  // rendered a bare "." where the PDF showed "1.".
  const body = ack.paragraphs
    .map((text, i) => `\\noindent ${i === Math.max(0, ack.paragraphs.length - 2) ? `\\dondocsacktail{${ack.ordinal}}` : ''}\\mbox{${i + 1}.}~~${keepTypedSpaces(escapeFlat(text), '~ ')}\n\n`)
    .join('');

  const signer = ack.signer;
  const onNewPage = ack.ordinal !== 'FIRST' || store.formData.appendEndorsementOnNewPage;

  // Ch 9 para 2.1a: the endorsement line sits below the date line, which the
  // same-page omission list does not cover (Fig 9-1 shows it). Serial is
  // optional; both stay blank when the appointee hand-dates at signature.
  //
  // tabularx{Xr} for the date and tabularx{X@{}l} for the signer, not \hfill
  // and \hspace*{3.25in}: dondocs.lua understands only \dondocsindent and drops
  // all other raw LaTeX, so both commands vanished — the DOCX left-aligned the
  // date and signed the appointee at the margin while the officer signed at
  // 3.25in. These are the idioms the letter's own date and signature use, and
  // the ones this file's header prescribes ("tabularX{Xr} for right-aligned
  // content"). The 0.5pt rule matches the DOCX endorsement divider below.
  const dateRows = [store.formData.ssic, ack.serial, ack.date]
    .filter(Boolean)
    .map((row) => ` & ${escapeTabular(row)} \\\\`)
    .join('\n');

  return `${onNewPage ? `\\newpage\n\n${buildLetterhead(store.formData, documentOutputConfig(store.docType, store.documentMode), store.docType)}\n` : '\\vspace{24pt}\n\n\\dondocsackstart\n'}
${onNewPage ? '' : `\\noindent
\\rule{\\textwidth}{0.5pt}

`}\\vspace{12pt}
\\noindent
\\begin{tabularx}{\\textwidth}{@{}Xr@{}}
${dateRows}
\\end{tabularx}

\\vspace{12pt}
\\noindent ${endorsementHeading(ack.ordinal, composeBasicLetterId(store), store.formData)}

\\vspace{12pt}
\\noindent
\\begin{tabular}{@{}l@{}p{5.75in}@{}}
From:\\hspace{2\\fontdimen2\\font} & ${escapeTabular(ack.from)} \\\\
To:\\hspace{6\\fontdimen2\\font} & ${escapeTabular(ack.to)} \\\\
\\end{tabular}

\\vspace{12pt}
\\noindent
\\begin{tabular}{@{}l@{}p{5.75in}@{}}
Subj:\\hspace{3\\fontdimen2\\font} & ${escapeTabular(store.formData.subject?.toUpperCase())} \\\\
\\end{tabular}

\\vspace{12pt}
${body}\\dondocsacksignaturespace
\\noindent
\\begin{tabularx}{\\textwidth}{@{}X@{}l@{}}
 & \\dondocsacksignature{${ack.ordinal}}${escapeTabular(signer)} \\\\
\\end{tabularx}

`;
  }).join('\n');
}

function closingEnd(docType: string): string {
  return hasBottomSignature(docType) || docType === 'action_memorandum' ? '\\dondocssignatureend\n\n' : '';
}

function signatureGraphic(data: Partial<DocumentData>): string {
  if (!data.signatureImage?.data) throw new Error('The signature image is missing. Reattach it before exporting Word.');
  const extent = signatureExtent(data.signatureImage.data);
  return `\\includegraphics[width=${extent.width.toFixed(4)}in,height=${extent.height.toFixed(4)}in,alt={Handwritten signature image}]{signature.png}`;
}

/** Single signature block positioned in right half using tabularX */
function buildSignature(data: Partial<DocumentData>, config: DocTypeConfig, docType: string): string {
  const sigStyle = config.signature;
  let name: string;
  if (sigStyle === 'abbrev') {
    name = abbreviateName(data.sigFirst, data.sigMiddle, data.sigLast);
  } else {
    name = buildFullName(data.sigFirst, data.sigMiddle, data.sigLast);
  }

  const sigRows: string[] = [];
  if (data.signatureType === 'image') sigRows.push(signatureGraphic(data));
  sigRows.push(escapeTabular(name));

  // Show rank/title unless config says name-only (e.g., standard_letter, plain_paper_memorandum)
  if (config.showSignatureRankTitle !== false && !config.headquartersMemo) {
    if (data.sigRank) sigRows.push(escapeTabular(data.sigRank));
  }
  const title = signaturePosition({ ...data, acting: data.acting && supportsActingSignature(docType) }, config);
  if (title) sigRows.push(escapeTabular(title));
  const authority = signatureAuthorityLine(data, supportsActingSignature(docType));
  if (authority) sigRows.push(escapeTabular(authority));

  // Keep all of an Action Memo signer’s lines in one movable Word row.
  const actionMemo = docType === 'action_memorandum';
  const rows = actionMemo
    ? ` & \\dondocsactionsignature{}${sigRows.filter(Boolean).join('\\par\n')} \\\\`
    : sigRows.map(row => ` & ${row} \\\\`).join('\n');
  const columns = actionMemo ? '@{}X@{}X@{}' : '@{}X@{}l@{}';

  const sigSpacing = config.signatureSpacing || '48pt';

  return `\\vspace{${sigSpacing}}
\\noindent
\\begin{tabularx}{\\textwidth}{${columns}}
${rows}
\\end{tabularx}

`;
}

/** Business letter signature (centered with complimentary close)
 * Per SECNAV Ch 11, Para 11-10-12: close and signature block centered */
function buildBusinessSignature(data: Partial<DocumentData>, centerStartWidth?: number, chapterEleven = false): string {
  if (centerStartWidth) {
    const columns = `@{}p{${centerStartWidth / 2}in}@{}p{${centerStartWidth / 2}in}@{}`;
    const rank = chapterEleven ? businessLetterRank(data.sigRank) : data.sigRank;
    const lines = [buildFullName(data.sigFirst, data.sigMiddle, data.sigLast), rank, data.sigTitle, signatureAuthorityLine(data)].filter((line): line is string => Boolean(line));
    const rows = lines.map(value => String.raw` & ${escapeTabularWrapped(value)} \\`);
    if (data.signatureType === 'image') rows.unshift(String.raw` & ${signatureGraphic(data)} \\`);
    if (!rows.length) rows.push(String.raw` & \\`);
    return String.raw`\vspace{24pt}
\noindent
\begin{tabular}{${columns}}
 & ${escapeTabularWrapped(data.complimentaryClose?.trim() || '')} \\
\end{tabular}

\vspace{48pt}
\noindent
\begin{tabular}{${columns}}
${trimLastRow(rows)}
\end{tabular}

`;
  }
  const name = buildFullName(data.sigFirst, data.sigMiddle, data.sigLast);
  const close = escapeTabular(data.complimentaryClose?.trim() || '');

  // Build centered signature rows
  const sigRows: string[] = [];
  if (data.signatureType === 'image') sigRows.push(signatureGraphic(data));
  sigRows.push(escapeTabular(name));
  if (data.sigRank) sigRows.push(escapeTabular(data.sigRank));
  if (data.sigTitle) sigRows.push(escapeTabular(data.sigTitle));
  const authority = signatureAuthorityLine(data);
  if (authority) sigRows.push(escapeTabular(authority));

  // Use tabularX{XcX} for centering (pandoc ignores \begin{center})
  const sig = `\\vspace{24pt}
\\noindent
\\begin{tabularx}{\\textwidth}{@{}XcX@{}}
 & ${close} & \\\\
\\end{tabularx}

\\vspace{48pt}
\\noindent
\\begin{tabularx}{\\textwidth}{@{}XcX@{}}
${trimLastRow(sigRows.map(r => ` & ${r} & \\\\`))}
\\end{tabularx}

`;
  return sig;
}

/** Dual signature block using tabularX with two columns.
 * MOA/MOU: overscored (horizontal rule above name) per SECNAV M-5216.5 Fig 10-5
 * Joint/Joint Memo: no overscoring per Ch 7 Fig 7-4 */
function buildDualSignature(data: Partial<DocumentData>, variant: 'moa' | 'joint' | 'joint_memo'): string {
  if (variant === 'joint' && additionalJointCommands(data).length) {
    assertJointLetterCommandSupport('joint_letter', data);
    const middle = additionalJointCommands(data)[0];
    const signers = jointSignatories(data, false);
    const rows = [
      [signers.juniorName.toUpperCase(), middle.signatureName.toUpperCase(), signers.seniorName.toUpperCase()],
      [signers.juniorTitle, middle.signatureTitle, signers.seniorTitle],
      [data.juniorActing ? 'Acting' : '', middle.acting ? 'Acting' : '', data.seniorActing ? 'Acting' : ''],
    ];
    return '\\vspace{48pt}\n' + threeCommandTable(rows);
  }
  // juniorRank/seniorRank only populate in the 'moa' branch (joint variants
  // don't carry rank); default to '' so the rank-row rendering below still
  // works on joint variants. juniorName/Title and seniorName/Title are
  // always assigned in both branches.
  let juniorName: string, juniorTitle: string;
  let seniorName: string, seniorTitle: string;
  let juniorRank = '';
  let seniorRank = '';

  if (variant === 'moa') {
    juniorName = abbreviatedFullSignatoryName(data.juniorSigName);
    juniorRank = data.juniorSigRank || '';
    juniorTitle = data.juniorSigTitle || '';

    seniorName = abbreviatedFullSignatoryName(data.seniorSigName);
    seniorRank = data.seniorSigRank || '';
    seniorTitle = data.seniorSigTitle || '';
  } else {
    const signers = jointSignatories(data, variant === 'joint_memo');
    juniorName = signers.juniorName.toUpperCase();
    juniorTitle = signers.juniorTitle;
    seniorName = signers.seniorName.toUpperCase();
    seniorTitle = signers.seniorTitle;
  }

  assertWordSignatureSigner({ docType: variant === 'moa' ? 'moa' : variant === 'joint' ? 'joint_letter' : 'joint_memorandum', formData: data, paragraphs: [] });
  const imageRow = data.signatureType === 'image'
    ? `${data.signatureImageSigner === 'junior' ? signatureGraphic(data) : ''} & ${data.signatureImageSigner === 'senior' ? signatureGraphic(data) : ''} \\\\`
    : undefined;

  // MOA/MOU: overscored signatures (rule above name)
  // Per SECNAV M-5216.5 Fig 10-5: junior LEFT (signs first), senior RIGHT (signs last)
  // Use p{3in}@{\hfill}p{3in} — same columns as SSIC/date block for alignment.
  // Name/rank/title cells use \centering to center text under the signature line.
  // Pandoc converts \centering in p{} cells to centered paragraph alignment in DOCX.
  if (variant === 'moa') {
    const sigLine = '\\_'.repeat(24); // ~2in signature line at 12pt
    const rows: string[] = [];

    if (imageRow) rows.push(imageRow);

    // Row 1: overscore lines (left-aligned within column, matching date alignment)
    rows.push(`${sigLine} & ${sigLine} \\\\`);

    // Remaining rows: centered text under each signature line
    rows.push(`\\centering ${escapeTabular(juniorName)} & \\centering ${escapeTabular(seniorName)} \\\\`);
    if (juniorRank || seniorRank) {
      rows.push(`\\centering ${escapeTabular(juniorRank)} & \\centering ${escapeTabular(seniorRank)} \\\\`);
    }
    if (juniorTitle || seniorTitle) {
      rows.push(`\\centering ${escapeTabular(juniorTitle)} & \\centering ${escapeTabular(seniorTitle)} \\\\`);
    }

    if (data.juniorActing || data.seniorActing) {
      rows.push(`\\centering ${data.juniorActing ? 'Acting' : ''} & \\centering ${data.seniorActing ? 'Acting' : ''} \\\\`);
    }

    return `\\vspace{48pt}
\\noindent
\\begin{tabular}{@{}p{3in}@{\\hfill}p{3in}@{}}
${trimLastRow(rows)}
\\end{tabular}

`;
  }

  // Joint/Joint Memo: no overscoring, separate rows for each sig field.
  // Per SECNAV M-5216.5 Ch 7 Fig 7-4: Two signature blocks side by side.
  // Uses p{2.75in} columns so pandoc constrains column width and wraps long text.
  // Each field (name, rank, each title line) is a separate table row so pandoc
  // reliably creates line breaks (pandoc ignores \newline inside p{} cells).
  // Title fields support multi-line input from the UI textarea — each \n-separated
  // line becomes its own row (e.g., "Captain, U.S. Navy\nCommanding Officer" → 2 rows).
  const rows: string[] = [];
  if (imageRow) rows.push(imageRow);
  rows.push(`${escapeTabular(juniorName)} & ${escapeTabular(seniorName)} \\\\`);

  if (juniorRank || seniorRank) {
    rows.push(`${escapeTabular(juniorRank)} & ${escapeTabular(seniorRank)} \\\\`);
  }

  // Split multi-line titles into separate rows
  const juniorTitleLines = juniorTitle ? juniorTitle.split('\n').filter(l => l.trim()) : [];
  const seniorTitleLines = seniorTitle ? seniorTitle.split('\n').filter(l => l.trim()) : [];
  const maxTitleLines = Math.max(juniorTitleLines.length, seniorTitleLines.length);
  for (let i = 0; i < maxTitleLines; i++) {
    const jLine = juniorTitleLines[i] || '';
    const sLine = seniorTitleLines[i] || '';
    rows.push(`${escapeTabular(jLine)} & ${escapeTabular(sLine)} \\\\`);
  }

  if (data.juniorActing || data.seniorActing) {
    rows.push(`${data.juniorActing ? 'Acting' : ''} & ${data.seniorActing ? 'Acting' : ''} \\\\`);
  }

  // Use p{3in}@{\hfill}p{3in} to match PDF template (joint_letter.tex \printSignature)
  // and stay consistent with the SSIC block layout above.
  return `\\vspace{48pt}
\\noindent
\\begin{tabular}{@{}p{3in}@{\\hfill}p{3in}@{}}
${trimLastRow(rows)}
\\end{tabular}

`;
}

// Keep the editable Word heading with the first addressee. Word repaginates
// the subsequent paragraphs after editing; the PDF's page labels depend on
// its final layout, which is not available to the DOCX generator.
function marginBlock(kind: 'CopyTo' | 'Distribution', label: string, entries: string[]): string {
  // Delimit the command so Pandoc cannot consume a leading number as its argument.
  const lines = entries.map(entry => `\\noindent{}${escapeTabular(entry)}\\par`).join('\n');
  return `\\vspace{12pt}
\\noindent \\dondocsrecipientheading{${kind}}${label}\\par
${lines}

`;
}

function buildCopyTo(copyTos: CopyTo[], newPage = false): string {
  if (copyTos.length === 0) return '';
  const recipients = copyTos.map(row => row.text);
  if (!newPage || !recipients.some(text => text.trim())) return marginBlock('CopyTo', 'Copy to:', recipients);
  return '\\vspace{12pt}\n\\noindent Copy to: (see next page)\\par\n\n\\newpage\n\n'
    + marginBlock('CopyTo', "Copy to: (Cont'd)", recipients.filter(text => text.trim()));
}

function buildDistribution(distributions: Distribution[]): string {
  if (distributions.length === 0) return '';
  return marginBlock('Distribution', 'Distribution:', distributions.map(row => row.text));
}


/** CUI marking block */
function buildCUIBlock(data: Partial<DocumentData>): string {
  if (data.classLevel !== 'cui') return '';

  let block = '\\vspace{24pt}\n\\noindent\n\\rule{\\textwidth}{0.5pt}\n\n';
  block += '\\textbf{CUI}\n\n';
  if (data.cuiControlledBy) block += `Controlled by: ${escapeFlat(data.cuiControlledBy)}\n\n`;
  if (data.cuiCategory) block += `CUI Category: ${escapeFlat(data.cuiCategory)}\n\n`;
  if (data.cuiDissemination) block += `Limited Dissemination Control: ${escapeFlat(data.cuiDissemination)}\n\n`;
  const statement = documentDistributionStatement(data);
  if (statement) block += `${escapeFlat(statement)}\n\n`;
  if (data.pocEmail) block += `POC: ${escapeFlat(data.pocEmail)}\n\n`;
  return block;
}

/** Classified marking block */
function buildClassifiedBlock(data: Partial<DocumentData>): string {
  if (!data.classLevel || data.classLevel === 'unclassified' || data.classLevel === 'cui' || data.classLevel === 'custom') return '';

  let block = '\\vspace{24pt}\n\\noindent\n\\rule{\\textwidth}{0.5pt}\n\n';
  if (data.classifiedBy) block += `Classified by: ${escapeFlat(data.classifiedBy)}\n\n`;
  if (data.derivedFrom) block += `Derived from: ${escapeFlat(data.derivedFrom)}\n\n`;
  if (data.declassifyOn) block += `Declassify on: ${escapeFlat(data.declassifyOn)}\n\n`;
  if (data.classReason) block += `Reason: ${escapeFlat(data.classReason)}\n\n`;
  if (data.classifiedPocEmail) block += `POC: ${escapeFlat(data.classifiedPocEmail)}\n\n`;
  return block;
}

/** Centered memo header using tabularX */
function buildMemoHeader(config: DocTypeConfig, data?: Partial<DocumentData>): string {
  let title = config.memoTitle || 'MEMORANDUM';
  // MF: addressee is embedded in the title ("MEMORANDUM FOR [addressee]")
  if (config.memoTitle === 'MEMORANDUM FOR' && data?.to) {
    title += ` ${escapeTabular(data.to)}`;
  }
  return `\\noindent
\\begin{tabularx}{\\textwidth}{@{}X@{}c@{}X@{}}
 & \\textbf{${title}} & \\\\
\\end{tabularx}

`;
}

function buildDecisionBlock(to?: string): string {
  const addressee = decisionMemoAddressee(to);
  if (!addressee) return '';
  const rule = '\\_'.repeat(24);
  const choices = ['Approved', 'Disapproved', 'Other'].map(choice => `\\noindent ${rule} ${choice}\n\n`);
  return `\\vspace{24pt}\n\\noindent ${escapeFlat(addressee.toUpperCase())} DECISION:\n\n${choices.join('')}`;
}

/** Centered MOA/MOU title using tabularX with \newline breaks.
 * NOTE: We must NOT use nested \begin{tabular}{c} here because pandoc
 * flattens nested tables into separate blocks, breaking the centered layout.
 * Instead we use \newline for line breaks within the center cell (same
 * pattern as buildLetterhead and buildMemoHeader). */
function buildMOATitle(data: Partial<DocumentData>, docType: string): string {
  const type = docType === 'mou' ? 'UNDERSTANDING' : 'AGREEMENT';
  const lines = [
    `\\textbf{MEMORANDUM OF ${type}}`,
    '\\textbf{BETWEEN}',
    `\\textbf{${escapeTabular(data.seniorCommandName?.toUpperCase())}}`,
    '\\textbf{AND}',
    `\\textbf{${escapeTabular(data.juniorCommandName?.toUpperCase())}}`,
  ];
  const centerContent = lines.join(' \\newline\n');

  // 12pt space before title (after SSIC block) and after title (before Subj)
  return `\\vspace{12pt}
\\noindent
\\begin{tabularx}{\\textwidth}{@{}X@{}c@{}X@{}}
 & ${centerContent} & \\\\
\\end{tabularx}

\\vspace{12pt}
`;
}

/** MOA dual SSIC blocks — junior on left, senior on right.
 * Per SECNAV M-5216.5: Junior command LEFT (signs first), Senior command RIGHT (signs last).
 * Matches signature block positioning and the fixed PDF templates (moa.tex/mou.tex). */
function buildMOASSICBlock(data: Partial<DocumentData>): string {
  // Junior command on LEFT (signs first)
  const leftItems: string[] = [];
  if (data.juniorSSIC) leftItems.push(escapeTabular(data.juniorSSIC));
  // Compose both sides the way the PDF templates do, or Word and PDF disagree
  // about this block on every joint/MOA document. The junior command has no
  // office code of its own — the document's officeCode belongs to the
  // originator, which is the senior side.
  const juniorSymbol = composeSenderSymbol(undefined, data.juniorSerial);
  if (juniorSymbol) leftItems.push(escapeTabular(juniorSymbol));
  if (data.juniorDate) leftItems.push(escapeTabular(data.juniorDate));

  // Senior command on RIGHT (signs last)
  const rightItems: string[] = [];
  if (data.seniorSSIC || data.ssic) rightItems.push(escapeTabular(data.seniorSSIC || data.ssic));
  const seniorSymbol = composeSenderSymbol(data.officeCode, data.seniorSerial || data.serial);
  if (seniorSymbol) rightItems.push(escapeTabular(seniorSymbol));
  if (data.seniorDate || data.date) rightItems.push(escapeTabular(data.seniorDate || data.date));

  const maxRows = Math.max(leftItems.length, rightItems.length);
  const rows: string[] = [];
  for (let i = 0; i < maxRows; i++) {
    rows.push(`${leftItems[i] || ''} & ${rightItems[i] || ''} \\\\`);
  }

  return `\\noindent
\\begin{tabular}{@{}p{3in}@{\\hfill}p{3in}@{}}
${trimLastRow(rows)}
\\end{tabular}

`;
}

/** Ch 9 §9-2(1)(b) starts an overlong heading's continuation with "on". */
function endorsementHeading(ordinal: string, id: string, data: Partial<DocumentData>): string {
  const opening = ordinal + ' ENDORSEMENT';
  if (!id) return escapeFlat(opening);
  const identifier = 'on ' + id;
  const width = textWidthMilliEm(opening + ' ' + identifier, bodyFont(data)) * bodySizePt(data) / 1000;
  const separator = width > 6.5 * 72 ? '\\newline ' : ' ';
  return escapeFlat(opening) + separator + escapeFlat(identifier);
}

function buildEndorsementHeader(docType: string, data: Partial<DocumentData>): string {
  // Per SECNAV M-5216.5 Ch 9 §2.1.b the endorsement line is:
  //   "[ORDINAL] ENDORSEMENT on [basic letter id]"
  //
  // Prefer the structured fields populated by the AddressingSection UI
  // (`endorsementOrdinal` dropdown + `basicLetterId` input). Fall back
  // to regex-parsing the subject for sessions saved before those fields
  // existed.
  let ordinal = data.endorsementOrdinal?.trim() || '';
  let basicLetterId = data.basicLetterId?.trim() || '';

  if (!ordinal || !basicLetterId) {
    const subjectText = data.subject || '';
    const match = subjectText.match(/^(.+?)\s+ENDORSEMENT(?:\s+on\s+(.+))?$/i);
    if (match) {
      if (!ordinal) ordinal = match[1].trim();
      if (!basicLetterId) basicLetterId = match[2]?.trim() || '';
    }
  }

  // Compose the endorsement line. Default to "FIRST ENDORSEMENT" when
  // nothing is set so the document still renders something coherent.
  const endorsementLine = endorsementHeading((ordinal || 'FIRST').toUpperCase(), basicLetterId, data);

  if (docType === 'same_page_endorsement') {
    // Serial and date sit right-aligned between the rule and the endorsement
    // line (Fig 9-1: "Ser 019/870" / "23 Apr 15"); \printDateAndTitle in
    // same_page_endorsement.tex is the PDF side of this block. tabularx{Xr},
    // not \hfill — dondocs.lua drops raw LaTeX it doesn't know (see
    // buildAppendedEndorsement). Serial is optional; both rows drop when the
    // endorser hand-dates at signature.
    const idRows = [data.serial, data.date]
      .filter(Boolean)
      .map((row) => ` & ${escapeTabular(row)} \\\\`)
      .join('\n');
    const idBlock = idRows
      ? `\\vspace{12pt}\n\\noindent\n\\begin{tabularx}{\\textwidth}{@{}Xr@{}}\n${idRows}\n\\end{tabularx}\n\n`
      : '';
    return `\\vspace{24pt}\n\\rule{\\textwidth}{0.5pt}\n\n${idBlock}\\vspace{12pt}\n${endorsementLine}\n\n\\vspace{12pt}\n`;
  }
  return `${endorsementLine}\n\n\\vspace{12pt}\n`;
}

/** All three-column blocks share command order: junior, additional, senior. */
function threeCommandTable(rows: string[][], escaped = false): string {
  const lines = rows.map(row => row.map(value => escaped ? value : escapeTabularWrapped(value)).join(' & ') + ' \\\\');
  return `\\noindent
\\begin{tabular}{@{}p{2in}@{\\hfill}p{2in}@{\\hfill}p{2in}@{}}
${trimLastRow(lines)}
\\end{tabular}

`;
}

/** Joint letterhead: centered stacked layout using tabularX.
 * Per SECNAV M-5216.5 Ch 7 Figure 7-4: Plain bond with typed command titles.
 * DEPARTMENT OF THE NAVY header, then senior command (top), junior command (below),
 * with optional common location. Matches the PDF template's joint_letter.tex layout. */
function buildJointLetterhead(data: Partial<DocumentData>, additional = false): string {
  // Joint letterheads are always black — per SECNAV M-5216.5 Ch 7 Fig 7-4,
  // joint letters use plain bond paper with typed (not printed/colored) command titles.
  // The joint letter UI has no color picker, so letterheadColor is irrelevant here.
  const lines: string[] = [];
  lines.push(`{\\fontsize{10pt}{11pt}\\selectfont\\textbf{DEPARTMENT OF THE NAVY}}`);

  // Senior command on top, junior below (per SECNAV)
  const seniorLine = data.jointSeniorName
    ? `${escapeTabular(data.jointSeniorName.toUpperCase())}${data.jointSeniorZip ? ` (${escapeTabular(data.jointSeniorZip)})` : ''}`
    : '';
  const juniorLine = data.jointJuniorName
    ? `${escapeTabular(data.jointJuniorName.toUpperCase())}${data.jointJuniorZip ? ` (${escapeTabular(data.jointJuniorZip)})` : ''}`
    : '';

  if (seniorLine) lines.push(`{\\fontsize{8pt}{9pt}\\selectfont ${seniorLine}}`);
  const middle = additional ? additionalJointCommands(data)[0] : undefined;
  if (middle?.name) lines.push(`{\\fontsize{8pt}{9pt}\\selectfont ${escapeTabular(middle.name.toUpperCase())}${middle.location ? ` (${escapeTabular(middle.location)})` : ''}}`);
  if (juniorLine) lines.push(`{\\fontsize{8pt}{9pt}\\selectfont ${juniorLine}}`);

  // Common location (e.g., "CAMP LEJEUNE, NC 28542")
  if (data.jointCommonLocation?.trim()) {
    lines.push(`{\\fontsize{8pt}{9pt}\\selectfont ${escapeTabular(data.jointCommonLocation.toUpperCase())}}`);
  }

  const centerContent = lines.join(' \\newline\n');

  // Use a centered tabularX layout (same pattern as standard letterhead but without seal)
  // One line of space after letterhead per SECNAV M-5216.5
  return `\\noindent
\\begin{tabularx}{\\textwidth}{@{}X@{}c@{}X@{}}
 & ${centerContent} & \\\\
\\end{tabularx}

\\vspace{12pt}
`;
}

/** Joint SSIC block: junior on left, senior on right.
 * Per SECNAV M-5216.5 Ch 7 Fig 7-4: Junior command SSIC/Serial/Date on LEFT,
 * Senior command Code/SSIC/Serial/Date on RIGHT.
 * PDF template uses DocumentSSIC/DocumentSerial/DocumentDate for senior side,
 * which map to data.ssic/data.serial/data.date. */
function buildJointSSICBlock(data: Partial<DocumentData>, additional = false): string {
  // Junior command on LEFT (signs first)
  const leftItems: string[] = [];
  if (data.jointJuniorCode) leftItems.push(escapeTabular(data.jointJuniorCode));
  if (data.jointJuniorSSIC) leftItems.push(escapeTabular(data.jointJuniorSSIC));
  // Fig 7-4 shows "Ser 02/318" on this line — the same code/serial fusion as a
  // single-command letter. The line above holds the command's short title
  // (NAVSUP/NAVSEA), which is a different field and stays as it is.
  const jointJuniorSymbol = composeSenderSymbol(undefined, data.jointJuniorSerial);
  if (jointJuniorSymbol) leftItems.push(escapeTabular(jointJuniorSymbol));
  if (data.jointJuniorDate) leftItems.push(escapeTabular(data.jointJuniorDate));

  // Senior command on RIGHT (signs last)
  const rightItems: string[] = [];
  if (data.jointSeniorCode) rightItems.push(escapeTabular(data.jointSeniorCode));
  if (data.ssic) rightItems.push(escapeTabular(data.ssic));
  const jointSeniorSymbol = composeSenderSymbol(data.officeCode, data.serial);
  if (jointSeniorSymbol) rightItems.push(escapeTabular(jointSeniorSymbol));
  if (data.date) rightItems.push(escapeTabular(data.date));

  const middle = additional ? additionalJointCommands(data)[0] : undefined;
  if (middle) {
    const middleItems = [middle.code, middle.ssic, composeSenderSymbol(undefined, middle.serial), middle.date].filter(Boolean);
    return threeCommandTable(Array.from({ length: Math.max(leftItems.length, middleItems.length, rightItems.length) }, (_, index) =>
      // Existing side items are already escaped.
      [leftItems[index] || '', escapeTabular(middleItems[index] || ''), rightItems[index] || '']), true);
  }
  const maxRows = Math.max(leftItems.length, rightItems.length);
  const rows: string[] = [];
  for (let i = 0; i < maxRows; i++) {
    rows.push(`${leftItems[i] || ''} & ${rightItems[i] || ''} \\\\`);
  }

  return `\\noindent
\\begin{tabular}{@{}p{3in}@{\\hfill}p{3in}@{}}
${trimLastRow(rows)}
\\end{tabular}

`;
}

/** Joint address block using tabular.
 * Colon spacing per SECNAV Ch 7: From=2sp, To=6sp, Subj=3sp */
function buildJointAddressBlock(data: Partial<DocumentData>): string {
  const rows: string[] = [];

  if (data.jointSeniorFrom) rows.push(`From:\\hspace{2\\fontdimen2\\font} & ${escapeTabularWrapped(data.jointSeniorFrom)} \\\\`);
  const middle = additionalJointCommands(data)[0];
  if (middle?.from) rows.push(` & ${escapeTabularWrapped(middle.from)} \\\\`);
  if (data.jointJuniorFrom) rows.push(` & ${escapeTabularWrapped(data.jointJuniorFrom)} \\\\`);
  if (data.jointTo) rows.push(`To:\\hspace{6\\fontdimen2\\font} & ${escapeTabularWrapped(data.jointTo)} \\\\`);
  formatViaLines(data.via).forEach((recipient, i) => rows.push(`${i === 0 ? 'Via:\\hspace{5\\fontdimen2\\font} ' : ''}& ${escapeAddressWrapped(recipient)} \\\\`));
  if (data.jointSubject) {
    // 12pt space before Subj (matches PDF's \tabularnewline[12pt] in templates)
    // Use explicit empty spacer row because pandoc ignores \\[12pt] row spacing
    if (rows.length > 0) {
      rows.push(`& \\\\`);
    }
    rows.push(`Subj:\\hspace{3\\fontdimen2\\font} & ${maybeUnderline(escapeTabularWrapped(data.jointSubject?.toUpperCase()), data.underlineSubject)} \\\\`);
  }

  if (rows.length === 0) return '';

  return `\\noindent
\\begin{tabular}{@{}l@{}p{5.75in}@{}}
${trimLastRow(rows)}
\\end{tabular}

`;
}

/** Recipient address for business letters (separate paragraphs) */
function buildRecipientAddress(data: Partial<DocumentData>): string {
  if (!data.to) return '';
  const lines = data.to.split(/\r?\n/).filter((l: string) => l.trim());
  // Recipient address as a single block with line breaks (not separate paragraphs)
  // Matches PDF template which uses \\ within \BusinessRecipientAddress
  const escaped = lines.map(l => escapeFlat(l.trim()));
  return `${latexLineBreaks(escaped.join('\n'))}\n\n`;
}

function buildSalutation(data: Partial<DocumentData>): string {
  const salutation = data.salutation?.trim();
  return salutation ? `${escapeFlat(salutation)}\n\n` : '';
}

/** Keep the optional note on the face of Word output, before body content. */
function buildTransmittalNote(store: DocumentStore): string {
  const note = cuiTransmittalNote(store.formData, store.paragraphs, store.enclosures, store.docType);
  return note ? `\\noindent ${escapeFlat(note)}\n\n` : '';
}

function buildWindowEnvelopeOpening(store: DocumentStore, config: DocTypeConfig, window: WindowEnvelopeLayout): string {
  const data = store.formData;
  const rows = windowEnvelopeRows(window, data);
  const letterhead = data.letterheadMode === 'preprinted' ? '' : buildLetterhead(data, config, store.docType, false);
  const underline = data.underlineSubject && window !== 'salutation';
  return letterhead + rows.map(({ top, text, kind, indent = 0 }) => {
    const value = escapeFlat(text);
    return `\\dondocswindowrow{${top}}{${indent}}${kind === 'heading' ? maybeUnderline(value, underline) : value}\n\n`;
  }).join('');
}

// --- Layout builders (one per uiMode) ---

function buildStandardLayout(store: DocumentStore, config: DocTypeConfig): string {
  const data = store.formData;
  let content = '';

  // Same-page endorsement: header comes first (no letterhead/SSIC)
  if (store.docType === 'same_page_endorsement') {
    content += buildEndorsementHeader(store.docType, data);
  }

  const window = windowEnvelopeLayout(store.docType, data);
  if (window) content += buildWindowEnvelopeOpening(store, config, window);
  else if (config.letterhead) content += buildLetterhead(data, config, store.docType);
  const directive = directiveLayout(store.docType, data, escapeFlat);
  if (!window && config.ssic) {
    content += LEFT_ALIGNED_SENDER_TYPES.has(store.docType)
      ? buildLetterSenderSymbols(data) : buildSSICBlock(data, directive);
  }
  if (directive) content += '\\noindent\\underline{' + directive.designation + '}\\par\n\n\\vspace{12pt}\n\n';

  // New-page endorsement: header comes AFTER letterhead/SSIC per SECNAV spec
  if (store.docType === 'new_page_endorsement') {
    content += buildEndorsementHeader(store.docType, data);
  }

  if (!window) content += buildAddressBlock(data, config, store.docType === 'multiple_address_letter');
  if (directive) {
    const authority = directiveAuthorityRows(data).map(([label, value]) => label + ' ' + escapeFlat(value));
    if (authority.length) content += '\\vspace{12pt}\n\\noindent ' + authority.join('\\newline\n') + '\\par\n\n';
  }
  content += buildReferences(store.references, false, store.referenceLinkTarget);
  content += buildEnclosures(
    store.enclosures,
    enclosureStartNumber(store.docType, store.formData.startingEnclosureNumber)
  );
  if (directive?.reports) content += '\\vspace{12pt}\n\\noindent Reports Required: ' + directive.reports + '\\par\n\n';
  content += buildTransmittalNote(store);
  content += buildBody(store, config);
  content += buildSignature(data, config, store.docType) + closingEnd(store.docType);
  // Between the signature and Distribution/Copy to — Ch 9 Figure 9-1 puts the
  // "Copy to:" block last on the sheet, below the endorsement.
  content += buildAppendedEndorsement(store);
  content += buildDistribution(store.distributions);
  content += buildCopyTo(store.copyTos, store.referenceLinkTarget === 'docx' && wordCopyToPageTypes.has(store.docType) && data.wordCopyToNewPage);

  return content;
}

function businessNotationTable(label: string, entries: string[], columnWidth: number): string {
  const rows = entries.map((entry, index) => `${index === 0 ? label : ''} & ${entry} \\\\`);
  return `\\vspace{12pt}
\\noindent
\\begin{tabular}{@{}p{${columnWidth}in}@{}p{${TEXT_WIDTH_IN - columnWidth}in}@{}}
${trimLastRow(rows)}
\\end{tabular}

`;
}

function buildBusinessNotations(store: DocumentStore): string {
  const count = store.enclosures.length;
  const closing = businessLetterClosing(store.formData, count);
  let content = '';
  if (count > 0 && closing.countOnly) {
    content += `\\vspace{12pt}\n\\noindent Enclosures (${count})\n\n`;
  } else if (count > 0) {
    const entries = store.enclosures.map(({ title }, index) => {
      const description = escapeTabular(title || 'Untitled');
      return count > 1 ? `${ENTRY_HANG}${index + 1}.~~${description}` : description;
    });
    content += businessNotationTable(`${closing.label}:`, entries, 0.9);
  }
  if (closing.separateMailing) {
    content += businessNotationTable('Separate Mailing:', [escapeTabular(closing.separateMailing)], 1.3);
  }
  return content;
}

function buildBusinessLayout(store: DocumentStore, config: DocTypeConfig): string {
  const data = store.formData;
  const stock = correspondenceStationery(store.docType, data);
  const isBusinessLetter = store.docType === 'business_letter';
  const window = windowEnvelopeLayout(store.docType, data);
  let content = '';

  // Executive correspondence (Ch 12) needs 2" top margin (1" geometry + 1" vspace)
  if (config.topSpacing && !stock.small) {
    content += `\\vspace*{${config.topSpacing}}\n`;
  }

  if (window) content += buildWindowEnvelopeOpening(store, config, window);
  else if (stock.small) {
    content += data.letterheadMode === 'title-only'
      ? `\\noindent\\hfill\n\\begin{tabular}{@{}c@{}}\n\\dondocstitleletterhead{}${escapeTabularWrapped(data.unitLine1 || '')} \\\\
\\end{tabular}\\hfill\\mbox{}\n\n\\vspace{12pt}\n`
      : '\\vspace{12pt}\n\n';
  } else if (config.letterhead) content += buildLetterhead(data, config, store.docType);

  // Chapter 11's prose puts the sender symbols flush left.
  const idRows = isBusinessLetter
    ? Object.values(businessLetterIdentification(data)).filter(Boolean).map(escapeTabular)
    : [config.ssic ? data.ssic : '', config.ssic ? data.serial : '', data.date].filter(Boolean).map(escapeTabular);
  if (!window && idRows.length > 0) {
    const mappedRows = idRows.map(item => `${item} \\\\`);
    // No trailing \vspace{12pt} — buildRecipientAddress (or pre-salutation space) provides the gap
    const column = stock.small ? stock.size === '7x9' ? 'c' : 'r' : 'l';
    const leading = stock.small ? '\\hfill ' : '';
    const trailing = stock.size === '7x9' ? '\\hfill\\mbox{}' : '';
    content += `\\noindent${leading}\n\\begin{tabular}{@{}${column}@{}}\n${trimLastRow(mappedRows)}\n\\end{tabular}${trailing}\n\n`;
  }

  if (!window) content += buildRecipientAddress(data);
  if (!window && isBusinessLetter && data.businessAttention?.trim()) {
    content += '\\noindent Attention: ' + escapeFlat(data.businessAttention.trim()) + '\n\n';
  }

  // Salutation — SECNAV Ch 11, Para 11-6
  if (!window && !(isBusinessLetter && data.businessSubjectOnly)) content += buildSalutation(data);

  // Optional subject line — SECNAV Ch 11, Para 11-7
  // Executive correspondence (Ch 12) uses Title Case, other business letters use ALL CAPS
  if (!window && data.subject && config.subjectPrefix) {
    const subjectText = store.docType === 'executive_correspondence'
      ? toTitleCase(data.subject)
      : data.subject.toUpperCase();
    content += `${config.subjectPrefix}${escapeFlat(subjectText)}\n\n`;
  }

  content += isBusinessLetter
    ? (config.compliance.allowReferences ? buildReferences(store.references, false, store.referenceLinkTarget) : '')
    : buildFormalLists(store, config);
  content += buildTransmittalNote(store);
  content += buildBody(store, config, store.paragraphs, stock.textWidth, Math.min(5, stock.textHeight - 1));
  content += buildBusinessSignature(data, isBusinessLetter || store.docType === 'executive_correspondence' ? stock.textWidth : undefined, isBusinessLetter) + closingEnd(store.docType);
  if (isBusinessLetter) content += buildBusinessNotations(store);
  else if (store.docType === 'executive_correspondence') content += buildExecutiveAttachments(store, 'Enclosure');
  content += buildDistribution(store.distributions);
  content += buildCopyTo(store.copyTos);

  return content;
}

function buildMemoLayout(store: DocumentStore, config: DocTypeConfig): string {
  const data = store.formData;
  let content = '';

  if (config.topSpacing) {
    content += `\\vspace*{${config.topSpacing}}\n`;
  }

  if (config.letterhead) content += buildLetterhead(data, config, store.docType);
  if (config.ssic) content += buildSSICBlock(store.docType === 'plain_paper_memorandum' ? { ...data, inReplyTo: false } : data);
  else if (store.docType === 'decision_memorandum') content += buildSSICBlock({ date: data.date });
  if (config.memoHeader) {
    content += buildMemoHeader(config, data);
    // 12pt after memo title (matches PDF's \par\vspace{12pt} in letterhead_memorandum.tex)
    content += '\\vspace{12pt}\n';
  }
  const addressing = store.docType === 'mfr' && data.mfrFileCopy ? { ...data, subject: '' } : data;
  content += buildAddressBlock(addressing, config, store.docType === 'plain_paper_memorandum');
  content += buildReferences(store.references, false, store.referenceLinkTarget);
  content += buildEnclosures(
    store.enclosures,
    enclosureStartNumber(store.docType, store.formData.startingEnclosureNumber)
  );
  content += buildTransmittalNote(store);
  content += buildBody(store, config);
  content += buildSignature(data, config, store.docType);
  if (config.hasDecisionBlock) content += buildDecisionBlock(data.to);
  content += closingEnd(store.docType);
  content += buildDistribution(store.distributions);
  content += buildCopyTo(store.copyTos);

  return content;
}

function buildMOALayout(store: DocumentStore, config: DocTypeConfig): string {
  const data = store.formData;
  let content = '';

  if (config.letterhead) content += buildLetterhead(data, config, store.docType);
  content += buildMOASSICBlock(data);
  content += buildMOATitle(data, store.docType);

  if (data.moaSubject) {
    content += `\\noindent
\\begin{tabular}{@{}l@{}p{5.75in}@{}}
Subj:\\hspace{3\\fontdimen2\\font} & ${maybeUnderline(escapeTabularWrapped(data.moaSubject?.toUpperCase()), data.underlineSubject)}
\\end{tabular}

`;
  }

  content += buildReferences(store.references, false, store.referenceLinkTarget);
  content += buildEnclosures(
    store.enclosures,
    enclosureStartNumber(store.docType, store.formData.startingEnclosureNumber)
  );
  content += buildTransmittalNote(store);
  content += buildBody(store, config, agreementParagraphs(store.paragraphs));
  content += buildDualSignature(data, 'moa') + closingEnd(store.docType);
  content += buildDistribution(store.distributions);
  content += buildCopyTo(store.copyTos);

  return content;
}

function buildJointLayout(store: DocumentStore, config: DocTypeConfig): string {
  const data = store.formData;
  let content = '';

  assertJointLetterCommandSupport('joint_letter', data);
  content += buildJointLetterhead(data, true);
  content += buildJointSSICBlock(data, true);
  // "JOINT LETTER" designation per SECNAV M-5216.5 Ch 7 Fig 7-4
  // 12pt before (matches PDF \par\vspace{12pt}), 12pt after (matches \\[12pt])
  content += '\\vspace{12pt}\n\\noindent JOINT LETTER\n\n\\vspace{12pt}\n';
  content += buildJointAddressBlock(data);
  content += buildReferences(store.references, false, store.referenceLinkTarget);
  content += buildEnclosures(
    store.enclosures,
    enclosureStartNumber(store.docType, store.formData.startingEnclosureNumber)
  );
  content += buildTransmittalNote(store);
  content += buildBody(store, config);
  content += buildDualSignature(data, 'joint') + closingEnd(store.docType);
  content += buildDistribution(store.distributions);
  content += buildCopyTo(store.copyTos);

  return content;
}

function buildJointMemoLayout(store: DocumentStore, config: DocTypeConfig): string {
  const data = store.formData;
  const { subject, to } = jointMemoHeading(data);
  let content = '';

  // Joint memorandum uses the same centered DON header as joint letter
  // (not the standard seal letterhead), per the PDF template's overridden \printLetterhead
  if (config.letterhead) content += buildJointLetterhead(data);
  // Dual SSIC blocks: junior LEFT, senior RIGHT (same as joint letter)
  content += buildJointSSICBlock(data);
  // 12pt before designation (matches PDF \par\vspace{12pt}), 12pt after (matches \\[12pt])
  content += '\\vspace{12pt}\n';
  content += buildMemoHeader(config);
  content += '\\vspace{12pt}\n';

  if (config.fromTo) {
    const rows: string[] = [];
    if (data.jointSeniorFrom) rows.push(`From: & ${escapeTabularWrapped(data.jointSeniorFrom)} \\\\`);
    if (data.jointJuniorFrom) rows.push(` & ${escapeTabularWrapped(data.jointJuniorFrom)} \\\\`);
    if (to) rows.push(`To: & ${escapeTabularWrapped(to)} \\\\`);
    // 12pt space before Subj (matches PDF's \tabularnewline[12pt] in templates)
    // Use explicit empty spacer row because pandoc ignores \\[12pt] row spacing
    if (subject) {
      if (rows.length > 0) {
        rows.push(`& \\\\`);
      }
      rows.push(`Subj: & ${maybeUnderline(escapeTabularWrapped(subject?.toUpperCase()), data.underlineSubject)} \\\\`);
    }

    if (rows.length > 0) {
      content += `\\noindent
\\begin{tabular}{@{}l@{\\hspace{1em}}p{5.5in}@{}}
${trimLastRow(rows)}
\\end{tabular}

`;
    }
  }

  content += buildReferences(store.references, false, store.referenceLinkTarget);
  content += buildEnclosures(
    store.enclosures,
    enclosureStartNumber(store.docType, store.formData.startingEnclosureNumber)
  );
  content += buildTransmittalNote(store);
  content += buildBody(store, config);
  content += buildDualSignature(data, 'joint_memo') + closingEnd(store.docType);
  content += buildDistribution(store.distributions);
  content += buildCopyTo(store.copyTos);

  return content;
}

// --- Executive memo layout builders ---

function buildExecutiveAttachments(store: DocumentStore, label = 'Attachment'): string {
  const entries = store.enclosures.map(({ title }) => escapeTabularWrapped(title || 'Untitled'));
  return entries.length
    ? `\\vspace{12pt}\n\\noindent ${label}${entries.length > 1 ? 's' : ''}:\\newline\n${entries.join('\\newline\n')}\n\n`
    : '';
}

/** Standard Memorandum layout (HqDON/OSD)
 * Per SECNAV M-5216.5 Ch 12 ¶2: MEMORANDUM FOR addressing, Title Case subject,
 * 12pt Times New Roman and a two-inch first-page text origin with letterhead. */
function buildStandardMemorandumLayout(store: DocumentStore, config: DocTypeConfig): string {
  const data = store.formData;
  let content = '';

  const mode = resolveLetterheadMode(config, data);
  content += buildLetterhead(data, config, store.docType, false);
  if (mode === 'full') content += '\\vspace{30pt}\n';

  // Date right-aligned
  if (data.date) {
    content += `\\noindent\n\\begin{tabularx}{\\textwidth}{@{}Xr@{}}\n & ${escapeTabular(data.date)} \\\\\n\\end{tabularx}\n\n`;
  }

  content += '\\vspace{12pt}\n';

  // MEMORANDUM FOR addressee
  const recipients = headquartersRecipients(data.memorandumFor);
  const multiple = recipients.length > 1;
  const distribute = recipients.length > 16;
  const addressTwips = Math.round(headquartersAddressIndentIn(data.memorandumFor ?? '', bodyFont(data), bodySizePt(data), multiple) * 1440);
  if (distribute) {
    content += '\\noindent MEMORANDUM FOR: SEE DISTRIBUTION\n\n';
  } else if (data.memorandumFor) {
    const addressee = multiple ? recipients.flat().join('\n') : data.memorandumFor;
    content += `\\noindent\\dondocsmemoindent{${addressTwips}}{0}MEMORANDUM FOR${multiple ? ':' : ''} ${escapeAddressWrapped(addressee)}\n\n`;
  }

  // Optional ATTN: line
  if (!distribute && data.attnLine?.trim()) {
    content += `\\noindent\\dondocsmemoindent{${addressTwips}}{1}(ATTN: ${escapeAddressWrapped(data.attnLine)})\n\n`;
  }

  // Optional THROUGH: line (ALL CAPS per Ch 12 ¶2k)
  if (data.throughLine?.trim()) {
    content += `\\noindent THROUGH: ${escapeFlat(data.throughLine.toUpperCase())}\n\n`;
  }

  content += '\\vspace{12pt}\n';

  // SUBJECT: in Title Case (NOT ALL CAPS per Ch 12 ¶2l)
  if (data.subject) {
    content += `\\noindent\n\\begin{tabular}{@{}l@{\\hspace{1em}}p{5.5in}@{}}\nSUBJECT: & ${maybeUnderline(escapeTabularWrapped(toTitleCase(data.subject)), data.underlineSubject)}\n\\end{tabular}\n\n`;
  }

  content += buildFormalLists(store, config);

  // Body paragraphs
  content += buildTransmittalNote(store);
  content += buildBody(store, config, printableCorrespondenceParagraphs(store.paragraphs));

  // Signature block (executive style: right half, no close)
  content += buildSignature(data, config, store.docType) + closingEnd(store.docType);
  content += buildExecutiveAttachments(store);
  if (distribute) {
    const entries = recipients.map((lines, index) => {
      const position = index === recipients.length - 1 ? 'L' : 'K';
      return `\\noindent\\dondocsmemodistribution{${position}}${escapeTabular(headquartersDistributionTitle(lines.join(' ')))}\n\n`;
    });
    content += `\\vspace{12pt}\n\\noindent\\dondocsmemodistribution{H}DISTRIBUTION:\n\n${entries.join('')}`;
  }
  content += buildCopyTo(store.copyTos);
  content += buildDistribution(store.distributions);

  return content;
}

/** Action Memorandum layout
 * Per SECNAV M-5216.5 Ch 12 ¶3: "ACTION MEMO" centered header,
 * FOR/FROM/SUBJECT, concise bullet statements */
function buildActionMemorandumLayout(store: DocumentStore, config: DocTypeConfig): string {
  const data = store.formData;
  let content = buildLetterhead(data, config, store.docType);

  // "ACTION MEMO" centered header
  content += `\\noindent\n\\begin{tabularx}{\\textwidth}{@{}X@{}c@{}X@{}}\n & \\textbf{ACTION MEMO} & \\\\\n\\end{tabularx}\n\n`;

  content += '\\vspace{12pt}\n';

  // Date right-aligned
  if (data.date) {
    content += `\\noindent\n\\begin{tabularx}{\\textwidth}{@{}Xr@{}}\n & ${escapeTabular(data.date)} \\\\\n\\end{tabularx}\n\n`;
  }

  content += '\\vspace{12pt}\n';

  if (data.memorandumFor) {
    content += `\\noindent FOR: ${escapeFlat(data.memorandumFor)}\n\n`;
  }

  content += '\\vspace{12pt}\n';

  // FROM: and SUBJECT: in tabular
  const rows: string[] = [];
  if (data.from) rows.push(`FROM: & ${escapeTabularWrapped(data.from)} \\\\`);
  if (data.subject) {
    rows.push(`& \\\\[-6pt]`);
    rows.push(`SUBJECT: & ${maybeUnderline(escapeTabularWrapped(toTitleCase(data.subject)), data.underlineSubject)} \\\\`);
  }
  if (rows.length > 0) {
    content += `\\noindent\n\\begin{tabular}{@{}l@{\\hspace{1em}}p{5.5in}@{}}\n${trimLastRow(rows)}\n\\end{tabular}\n\n`;
  }

  content += buildFormalLists(store, config);

  // Body paragraphs
  content += buildTransmittalNote(store);
  content += buildBody(store, config);

  // Coordination section
  if (data.coordination?.trim()) {
    content += `\\vspace{12pt}\n\\noindent COORDINATION: ${escapeAddressWrapped(data.coordination)}\n\n`;
  }

  // Signature block (executive style: right half, no close)
  content += buildSignature(data, config, store.docType) + closingEnd(store.docType);

  content += buildExecutiveAttachments(store);
  // Prepared by
  if (data.preparedBy?.trim()) {
    content += `\\vspace{24pt}\n\\noindent Prepared by: ${escapeFlat(data.preparedBy)}\n\n`;
  }

  content += buildDistribution(store.distributions);
  content += buildCopyTo(store.copyTos);
  return content;
}

/** Information Memorandum layout
 * Per SECNAV M-5216.5 Ch 12 ¶4: "INFO MEMO" centered header,
 * FOR/FROM/SUBJECT, no signature block (sender signs FROM line) */
function buildInfoMemorandumLayout(store: DocumentStore, config: DocTypeConfig): string {
  const data = store.formData;
  let content = buildLetterhead(data, config, store.docType);

  // "INFO MEMO" centered header
  content += `\\noindent\n\\begin{tabularx}{\\textwidth}{@{}X@{}c@{}X@{}}\n & \\textbf{INFO MEMO} & \\\\\n\\end{tabularx}\n\n`;

  content += '\\vspace{12pt}\n';

  // Date right-aligned
  if (data.date) {
    content += `\\noindent\n\\begin{tabularx}{\\textwidth}{@{}Xr@{}}\n & ${escapeTabular(data.date)} \\\\\n\\end{tabularx}\n\n`;
  }

  content += '\\vspace{12pt}\n';

  // FOR: / FROM: / SUBJECT: in tabular
  const rows: string[] = [];
  if (data.memorandumFor) rows.push(`FOR: & ${escapeTabularWrapped(data.memorandumFor)} \\\\`);
  if (data.from) {
    rows.push(`& \\\\[-6pt]`);
    rows.push(`FROM: & ${escapeTabularWrapped(data.from)}${data.signatureType === 'image' ? ` \\quad ${signatureGraphic(data)}` : ''} \\\\`);
  }
  if (data.subject) {
    rows.push(`& \\\\[-6pt]`);
    rows.push(`SUBJECT: & ${maybeUnderline(escapeTabularWrapped(toTitleCase(data.subject)), data.underlineSubject)} \\\\`);
  }
  if (rows.length > 0) {
    content += `\\noindent\n\\begin{tabular}{@{}l@{\\hspace{1em}}p{5.5in}@{}}\n${trimLastRow(rows)}\n\\end{tabular}\n\n`;
  }

  content += buildFormalLists(store, config);

  // Body paragraphs
  content += buildTransmittalNote(store);
  content += buildBody(store, config);

  // Coordination section
  if (data.coordination?.trim()) {
    content += `\\vspace{12pt}\n\\noindent COORDINATION: ${escapeAddressWrapped(data.coordination)}\n\n`;
  }

  // The sender signs on the FROM line.
  content += buildExecutiveAttachments(store);

  // Prepared by
  if (data.preparedBy?.trim()) {
    content += `\\vspace{24pt}\n\\noindent Prepared by: ${escapeFlat(data.preparedBy)}\n\n`;
  }

  content += buildDistribution(store.distributions);
  content += buildCopyTo(store.copyTos);
  return content;
}

// --- Main export ---

/**
 * Generate a flat LaTeX document that Pandoc can convert to DOCX.
 * The default preserves Pandoc URL escaping. Source exports use native TeX escaping.
 */
export function generateFlatLatex(store: DocumentStore, resolvedLevel?: string, target: 'docx' | 'tex' = 'docx',
  wordProofreadBookmarks?: ReadonlyMap<string, number>,
): string {
  store = withReplyContact(routeActionAddressees(store));
  if (leavesDateForSigning(store.docType, store.formData)) store = { ...store, formData: { ...store.formData, date: '' } };
  if (store.docType === 'technical_volume' || store.docType === 'tm_ietm_front_matter') {
    throw new Error('This publication uses configuration fragments and a native Word renderer.');
  }
  if (target === 'tex' && windowEnvelopeLayout(store.docType, store.formData)) throw new Error('Use configuration LaTeX for the window-envelope layout.');
  store = { ...store, referenceLinkTarget: target, wordProofreadBookmarks: target === 'docx' ? wordProofreadBookmarks : undefined };
  if (isDirective(store.docType)) store = { ...store, formData: {
    ...directiveFormatting(store.docType, store.documentMode, store.formData),
    to: isMarineDirective(store.docType) ? 'Distribution List' : '', via: '', showSubjectOnContinuation: false,
    appendEndorsement: false, additionalEndorsements: undefined,
  } };
  const data = store.formData;
  const config = documentOutputConfig(store.docType, store.documentMode);

  let tex = '';

  assertAppendedEndorsementsAddressed(store.docType, data);
  assertStationerySupport(store.docType, { ...data, ...(resolvedLevel ? { classLevel: resolvedLevel } : {}) }, store.paragraphs, store.documentMode);
  tex += buildPreamble(data, store.docType);
  tex += buildClassificationHeaders(data, store.paragraphs, resolvedLevel);
  tex += buildPageNumbering(store.docType, data);
  tex += '\n\\begin{document}\n\n';

  if (isStaffPaper(store.docType)) {
    const staff = staffPaperLayout(store.docType, data, escapeFlat, target === 'docx');
    tex += staff.heading;
    if (config.compliance.allowReferences) tex += buildReferences(store.references, false, target);
    tex += store.docType === 'coordination_page' ? staff.body
      : buildBody(store, config);
    tex += staff.closing;
  } else switch (config.uiMode) {
    case 'standard':
      tex += buildStandardLayout(store, config);
      break;
    case 'business':
      tex += buildBusinessLayout(store, config);
      break;
    case 'memo':
      tex += buildMemoLayout(store, config);
      break;
    case 'moa':
      tex += buildMOALayout(store, config);
      break;
    case 'joint':
      tex += buildJointLayout(store, config);
      break;
    case 'joint_memo':
      tex += buildJointMemoLayout(store, config);
      break;
    case 'executive':
      // Route to specific executive layout based on doc type
      if (store.docType === 'action_memorandum') {
        tex += buildActionMemorandumLayout(store, config);
      } else if (store.docType === 'information_memorandum') {
        tex += buildInfoMemorandumLayout(store, config);
      } else {
        // standard_memorandum (default executive)
        tex += buildStandardMemorandumLayout(store, config);
      }
      break;
    default:
      tex += buildStandardLayout(store, config);
      break;
  }

  if (target === 'tex') tex += buildCUIBlock(data);
  if (!isDirective(store.docType)) tex += buildClassifiedBlock(data);

  tex += '\n\\end{document}\n';

  if (target !== 'tex') return tex;
  const source = tex.replace(/\\dondocsbodytable\{\d+\}/g, '');
  return source.includes('\\includegraphics[')
    ? `% Place the referenced image files beside this source before compiling.\n${source}`
    : source;
}
