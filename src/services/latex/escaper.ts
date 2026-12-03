/**
 * Map non-ASCII symbols to LaTeX commands that render with the FONTS WE BUNDLE.
 *
 * Why this exists: the offline SwiftLaTeX engine ships a curated 85-file font
 * set (Computer Modern + Times + Courier). `textcomp` is loaded, which routes
 * symbols like `§` (U+00A7) to the TS1 ("text companion") encoding. But the TS1
 * Computer Modern metrics (`tcrm*.tfm`) are NOT in the bundle, so a single `§`
 * — e.g. a routine "5 U.S.C. § 552a" citation — makes pdfTeX abort with
 * `Font TS1/cmr/m/n/12=tcrm1200 ... Metric (TFM) file not found` and produces
 * NO PDF at all. (On the deployed site the engine would try to fetch the
 * missing metric and 404; on air-gap it fails outright.)
 *
 * Each mapping below targets a glyph in a font we DO ship:
 *   - § ¶ † ‡ use the EXPLICIT math-mode symbols (`\ensuremath{\mathsection}`
 *     etc.), which draw from `cmsy` (bundled). The text-mode shorthands
 *     (`\S`, `\P`, `\dag`, `\ddag`) must NOT be used here: on the modern
 *     LaTeX kernel the bundle ships (textcomp integrated, 2020+), they
 *     expand to `\textsection`/`\textparagraph`/… whose DEFAULT encoding is
 *     TS1 — landing on the exact missing-`tcrm*.tfm` crash this map exists
 *     to prevent. Verified empirically: a Times doc with `\S{}` loads
 *     `ts1ptm.fd` + requests TS1 fonts; `\ensuremath{\mathsection}` loads
 *     only `cmsy10`.
 *   - `\ensuremath{...}` symbols (°, ×, ÷, ±, µ, •, ·) come from cmsy/cmmi.
 *   - `\textcircled{c}` composes a circle (cmsy `\bigcirc`) + letter from the
 *     base font — verified to load no TS1 fonts.
 *   - Smart quotes / dashes / ellipsis map to their classic ASCII-LaTeX forms.
 *
 * Anything NOT mapped here that is also non-ASCII and not a letter/combining
 * mark is dropped by the fail-safe in `applyLatexSymbolFallback` — better to
 * lose one exotic glyph than to fatal the whole compile. Letters (incl.
 * accented: é, ü, ñ …) are preserved; inputenc composes them from the base
 * font. Extend SYMBOL_REPLACEMENTS as new symbols are reported — and when you
 * do, prove the new form requests no TS1 fonts (see
 * tests/integration/latex-compile-no-ts1.test.ts).
 *
 * NOTE: this is for the PDF (SwiftLaTeX) path only. The DOCX/pandoc path
 * (flat-generator.ts) handles Unicode natively and must NOT use this.
 */
const SYMBOL_REPLACEMENTS: Array<[RegExp, string]> = [
  [/§/g, '\\ensuremath{\\mathsection}'],   // § section sign (cmsy, NOT \S — TS1)
  [/¶/g, '\\ensuremath{\\mathparagraph}'], // ¶ pilcrow (cmsy, NOT \P — TS1)
  [/†/g, '\\ensuremath{\\dagger}'],        // † dagger (cmsy, NOT \dag — TS1)
  [/‡/g, '\\ensuremath{\\ddagger}'],       // ‡ double dagger (cmsy, NOT \ddag — TS1)
  [/©/g, '\\textcircled{c}'], // © copyright
  [/®/g, '\\textcircled{r}'], // ® registered
  [/™/g, '\\textsuperscript{TM}'], // ™ trademark
  [/°/g, '\\ensuremath{^\\circ}'], // ° degree
  [/±/g, '\\ensuremath{\\pm}'],    // ± plus-minus
  [/×/g, '\\ensuremath{\\times}'], // × multiplication
  [/÷/g, '\\ensuremath{\\div}'],   // ÷ division
  [/µ/g, '\\ensuremath{\\mu}'],    // µ micro
  [/•/g, '\\ensuremath{\\bullet}'], // • bullet
  [/·/g, '\\ensuremath{\\cdot}'],  // · middle dot
  [/¹/g, '\\textsuperscript{1}'], // ¹ superscript one
  [/²/g, '\\textsuperscript{2}'], // ² superscript two
  [/³/g, '\\textsuperscript{3}'], // ³ superscript three
  [/½/g, '1/2'],              // ½ vulgar fraction
  [/¼/g, '1/4'],              // ¼ vulgar fraction
  [/¾/g, '3/4'],              // ¾ vulgar fraction
  [/€/g, 'EUR '],             // € no bundled glyph; text fallback beats deletion
  [/…/g, '\\ldots{}'],        // … ellipsis
  [/–/g, '--'],               // – en dash
  [/—/g, '---'],              // — em dash
  [/‘/g, '`'],                // ' left single quote
  [/’/g, "'"],                // ' right single quote / apostrophe
  [/“/g, '``'],               // " left double quote
  [/”/g, "''"],               // " right double quote
];

/**
 * Apply the bundled-font symbol map, then a fail-safe that strips any remaining
 * non-ASCII that is not a letter or combining mark — so an unmapped symbol can
 * never hard-fail the compile. Must run AFTER the special-char escaping phase
 * (the replacements introduce `\` and `{}` that must not be re-escaped).
 */
function applyLatexSymbolFallback(text: string): string {
  let out = text;
  for (const [re, rep] of SYMBOL_REPLACEMENTS) {
    out = out.replace(re, rep);
  }
  // Unicode separators (NBSP U+00A0, thin/figure spaces, line/para seps —
  // ubiquitous in Word/Outlook paste) become a regular space rather than
  // being deleted: deleting them silently fused words ("ref (a)\u{00A0}para 4"
  // -> "ref (a)para 4"). A vertical tab or form feed separates words the same
  // way; Word uses the vertical tab for a soft line break.
  out = out.replace(/[\p{Zs}\p{Zl}\p{Zp}\v\f]/gu, ' ');
  // Variation selectors and the enclosing keycap are combining marks, but
  // pdfTeX cannot render them. Do not leave them behind when the unsupported
  // emoji/CJK base is stripped below; keep ordinary Latin combining accents.
  // This bounded-font fallback is not used by the Unicode DOCX path.
  out = out.replace(/[\p{Variation_Selector}\u20E3]/gu, '');
  // Fail-safe: drop any remaining character the offline font set cannot
  // render, so a stray glyph can never fatal the compile. Kept: ASCII, and
  // the Latin ranges the bundled fonts + the kernel's UTF-8 handling cover —
  // Latin-1 Supplement through Latin Extended-B (U+00C0–U+024F) and Latin
  // Extended Additional (U+1E00–U+1EFF, Vietnamese), plus combining marks.
  // NOT kept: Greek/Cyrillic/CJK/Hangul/Arabic letters — they are \p{L} but
  // pdfTeX throws "Unicode character ... not set up for use with LaTeX"
  // (a fatal, no-PDF error), so the earlier letters-are-safe premise was
  // wrong for non-Latin scripts. Stripping them keeps the compile alive.
  // Control characters are ASCII but just as fatal, so they go too, apart from
  // the tab and line endings TeX reads as whitespace.
  out = out.replace(/[^\p{ASCII}\u00C0-\u024F\u1E00-\u1EFF\p{M}]|(?![\t\n\r])\p{Cc}/gu, '');
  return out;
}

/** New output families must report text the bundled PDF fonts would discard. */
export function containsUnsupportedLatexText(text: string): boolean {
  return [...new Set(text.normalize('NFC'))].some(character => applyLatexSymbolFallback(character) === '');
}

/**
 * Escape special LaTeX characters (with placeholder support)
 */
export function escapeLatex(str: string | undefined | null): string {
  if (!str) return '';

  // First, extract and protect placeholders before escaping
  // Use keys without special chars (no underscores - they conflict with underline pattern)
  const placeholderMap: Record<string, string> = {};
  let placeholderIndex = 0;
  const protectedStr = str.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (_match, name) => {
    const key = `ZZZVARPLACEHOLDER${placeholderIndex++}ZZZ`;
    placeholderMap[key] = name;
    return key;
  });

  // Escape LaTeX special chars
  // ORDER MATTERS: Replacements that introduce { } (like {\char36}, \textbackslash{})
  // must come AFTER the { and } escaping, or their braces get re-escaped.
  // Phase 1: Escape \ first (must be first to avoid double-escaping)
  // Phase 2: Escape simple chars that don't introduce braces
  // Phase 3: Escape { and } from the original text
  // Phase 4: Replacements that introduce new { } (safe now — won't be re-escaped)
  // codeql[js/incomplete-sanitization]: false positive — sentinel pattern
  // (Phase 1 below) escapes all `\` from input before subsequent replaces add their own.
  let result = protectedStr
    .replace(/\\/g, 'ZZZTEXTBACKSLASHZZZ')
    .replace(/&/g, '\\&')
    .replace(/%/g, '\\%')
    .replace(/#/g, '\\#')
    .replace(/_/g, '\\_')
    .replace(/\$/g, 'ZZZDOLLARZZZ')
    .replace(/~/g, 'ZZZTILDEZZZ')
    .replace(/\^/g, 'ZZZCARETZZZ')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/ZZZTEXTBACKSLASHZZZ/g, '\\textbackslash{}')
    .replace(/ZZZDOLLARZZZ/g, '{\\char36}')
    .replace(/ZZZTILDEZZZ/g, '\\textasciitilde{}')
    .replace(/ZZZCARETZZZ/g, '\\textasciicircum{}');

  // Phase 5: map non-ASCII symbols (§, ¶, ©, °, …) to bundled-font LaTeX so a
  // single such character can't fatal the offline compile. Runs after escaping
  // because it introduces `\` and `{}` that must not be re-escaped.
  result = applyLatexSymbolFallback(result);

  // Restore placeholders with highlighted LaTeX rendering
  // Escape underscores in the placeholder name for LaTeX text mode
  for (const [key, name] of Object.entries(placeholderMap)) {
    // codeql[js/incomplete-sanitization]: false positive — `name` is captured
    // from /\{\{([A-Za-z0-9_]+)\}\}/, which cannot contain `\`.
    const escapedName = name.replace(/_/g, '\\_');
    result = result.replace(key, `\\fcolorbox{orange}{yellow!30}{\\textsf{\\small ${escapedName}}}`);
  }

  return result;
}

/**
 * Wrap subject line at specified character limit without breaking words
 * Per SECNAV M-5216.5: Subject lines should wrap at approximately 57 characters
 * Returns array of lines that can be joined with LaTeX line breaks
 */
export function wrapSubjectLine(str: string | undefined | null, maxLength: number = 57): string[] {
  if (!str) return [];

  const lines: string[] = [];
  let i = 0;

  while (i < str.length) {
    let chunk = str.substring(i, i + maxLength);

    // Don't break words - find last space if we're not at the end
    if (i + maxLength < str.length && str[i + maxLength] !== ' ' && chunk.includes(' ')) {
      const lastSpaceIndex = chunk.lastIndexOf(' ');
      if (lastSpaceIndex > -1) {
        chunk = chunk.substring(0, lastSpaceIndex);
        i += chunk.length + 1; // +1 to skip the space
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

function flowWord(word: string, underlined = false): string {
  const style = (text: string) => underlined ? `\\uline{${text}}` : text;
  const whole = style(escapeLatex(word));
  // A placeholder is a single colored box. Keep its syntax and contents intact.
  if (word.length < 16 || /\{\{[A-Za-z0-9_]+\}\}/.test(word)) return whole;
  const glyphs = word.match(/\P{M}\p{M}*|\p{M}+/gu) ?? [];
  const broken = glyphs.map(glyph => escapeLatex(glyph)).filter(Boolean).map(style).join('\\allowbreak{}');
  return `\\dondocsFlowWord{${whole}}{${broken}}`;
}

/** Literal PDF text. Styles never place a phrase or explicit line break in an hbox. */
export function formatPdfLine(line: string, underlined = false): string {
  const words = line.trim().match(/\S+/gu) ?? [];
  return words.map(word => flowWord(word, underlined)).join(underlined ? '\\dondocsUnderlineSpace{}' : ' ');
}

/**
 * Keep the existing soft layout convention, with further breaks by actual
 * glyph width inside the paragraph column. Underline each word so neither
 * explicit breaks nor later line wrapping are trapped in a fixed box.
 */
export function formatSubjectForLatex(subject: string | undefined | null, underlined = false): string {
  return wrapSubjectLine(subject).map(line => formatPdfLine(line, underlined)).join('\\newline ');
}

/**
 * Format address line (From/To) for LaTeX with proper wrapping and escaping
 * Uses same wrapping logic as subject but for address fields
 */
export function formatAddressForLatex(address: string | undefined | null, maxLength: number = 57): string {
  return wrapAddressLines(address, maxLength).map(line => formatPdfLine(line)).join('\\newline ');
}

/** Preserve recipient boundaries before wrapping within each typed row. */
export function wrapAddressLines(address: string | undefined | null, maxLength = 57): string[] {
  if (!address?.trim()) return [];
  return address.trim().split(/\r\n?|\n/).flatMap(line =>
    line.trim() ? wrapSubjectLine(line.trim(), maxLength) : ['']);
}

/**
 * Escape URL for LaTeX before embedding it in `\href{...}{...}`.
 *
 * Threat model: the URL has been validated by `safeUrl()` (allowed
 * scheme, scheme injection prevented), but `safeUrl` preserves the
 * user-typed form including LaTeX-active characters. If we don't
 * escape them here, a URL like `https://example.com/has\xyzzy123`
 * compiles to `\href{https://example.com/has\xyzzy123}{link}` and
 * xelatex throws `! Undefined control sequence` on `\xyzzy123` —
 * a denial-of-service via a single user-supplied reference URL.
 *
 * Active chars in `\href` URL argument:
 *   `\` — LaTeX command introducer (THE main DoS vector)
 *   `%` — comment marker (eats rest of line)
 *   `#` — parameter substitution
 *   `&` — alignment tab
 *   `{` `}` — group delimiters (mismatch breaks compile)
 *   `$` — math mode toggle
 *   `^` `~` — superscript / non-breaking space (special in some macro contexts)
 *
 * `_` is NOT escaped: hyperref's `\href` detokenizes the URL argument,
 * so a literal `_` in the URL renders fine without escape (verified
 * with xelatex). Escaping `_` here would actually break URLs like
 * `https://example.com/my_path` because the URL string would contain
 * `\_` which xelatex would see as a literal-underscore command, but
 * `hyperref` would then encode the `\` as `%5C` in the link target —
 * silently corrupting every legitimate URL with an underscore.
 *
 * Order matters: backslash MUST be escaped first via the sentinel
 * pattern (same trick as `escapeLatex`). Otherwise the `\` we
 * introduce for `\&`, `\%`, etc. would itself match the backslash
 * regex and double-escape.
 */
export function escapeLatexUrl(url: string | undefined | null): string {
  if (!url) return '';
  // codeql[js/incomplete-sanitization]: false positive — sentinel pattern
  // (Phase 1 below) escapes all `\` from input before subsequent replaces add their own.
  return url
    // Phase 1: backslash → sentinel (so the escape `\` below don't recurse).
    .replace(/\\/g, 'ZZZURLBACKSLASHZZZ')
    // Phase 2: chars that don't introduce new `\`.
    .replace(/&/g, '\\&')
    .replace(/%/g, '\\%')
    .replace(/#/g, '\\#')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    // Phase 3: chars whose escape introduces `\` — safe now since backslash
    // matching is on the sentinel, not a real `\`.
    .replace(/\$/g, 'ZZZURLDOLLARZZZ')
    .replace(/\^/g, 'ZZZURLCARETZZZ')
    .replace(/~/g, 'ZZZURLTILDEZZZ')
    // Phase 4: finalize sentinels to their LaTeX-safe forms.
    .replace(/ZZZURLBACKSLASHZZZ/g, '\\textbackslash{}')
    .replace(/ZZZURLDOLLARZZZ/g, '\\$')
    .replace(/ZZZURLCARETZZZ/g, '\\^{}')
    .replace(/ZZZURLTILDEZZZ/g, '\\~{}');
}

/**
 * Convert rich text markers to LaTeX commands
 * **bold** -> \textbf{bold}
 * *italic* -> \textit{italic}
 * __underline__ -> \uline{underline}
 * Enclosure (1) -> \enclref{1} (clickable link when hyperlinks enabled)
 * enclosure (1) -> \enclref{1}
 * Encl (1) -> \enclref{1}
 */
export function convertRichTextToLatex(text: string): string {
  let result = text;

  // Bold: **text**
  result = result.replace(/\*\*(.+?)\*\*/g, '\\textbf{$1}');

  // Italic: *text* (but not **)
  result = result.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '\\textit{$1}');

  // Underline: __text__
  // The inner group uses [^_]+? (not .+?) so a run of 3+ raw underscores
  // (fill-in-the-blank lines like `Signature: __________`) doesn't get
  // partially consumed as `\uline{_}` and produce a corrupted PDF.
  // See variable-chip-editor.tsx for the matching editor-side fix and
  // issue #14 for full context.
  // A run of 3+ is a fill-in blank. Take it whole, so its last two can't open a marker.
  result = result.replace(/_{3,}|__([^_]+?)__/g, (run, inner) => inner ? `\\uline{${inner}}` : run);

  // Enclosure references: "Enclosure (1)", "enclosure (1)", "Encl (1)", "encl (1)"
  // These get converted to \enclref{1} which creates clickable hyperlinks when enabled
  result = result.replace(/[Ee]nclosure\s*\((\d+)\)/g, '\\enclref{$1}');
  result = result.replace(/[Ee]ncl\s*\((\d+)\)/g, '\\enclref{$1}');

  // Also support "reference (a)" -> \ref{a} for document references
  // Note: \ref{} in our LaTeX template creates clickable links to references
  result = result.replace(/\bref(?:erence)?\s*\(([a-z]+|a\d+)\)/gi, (_match, label: string) => `\\reflink{${label.toLowerCase()}}`);

  return result;
}

/**
 * Convert batch placeholders {{NAME}} to highlighted LaTeX display
 * Shows placeholders with yellow background so they're visible in preview
 */
export function highlightPlaceholders(text: string): string {
  // Match {{PLACEHOLDER_NAME}} pattern (case insensitive)
  return text.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (_match, name) => {
    // Escape underscores in the placeholder name for LaTeX text mode.
    // codeql[js/incomplete-sanitization]: false positive — `name` is captured
    // from /[A-Za-z0-9_]+/ above, which cannot contain `\`.
    const escapedName = name.replace(/_/g, '\\_');
    // Render as highlighted box with the placeholder name
    return `\\fcolorbox{orange}{yellow!30}{\\textsf{\\small ${escapedName}}}`;
  });
}

/**
 * Convert newlines to LaTeX line breaks so input line breaks appear in the
 * PDF and the Word export alike.
 *
 * Blank lines need special care: naively converting each `\n` to `\\`
 * turns a pasted blank line (`\n\n`) into a source line containing ONLY
 * `\\` — and main.tex sets `\raggedright` (standard for naval
 * correspondence), under which a standalone `\\` is a fatal
 * `! LaTeX Error: There's no line here to end.` (verified by bisecting a
 * failing fixture down to exactly that line, then reproducing with
 * article + \raggedright). So:
 *   - leading/trailing newline runs are trimmed (a `\\` butted against
 *     the paragraph edges adds nothing and risks the same error), and
 *   - interior blank-line runs become `\\[\baselineskip]` — one line
 *     break plus one blank line's worth of space, preserving the visual
 *     gap the user typed while never emitting a standalone `\\`
 *     (raggedright-safe, verified by compile).
 * Replace newline runs in one pass so literal user text is never a sentinel.
 */
export function latexLineBreaks(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/^\n+|\n+$/g, '')
    .replace(/\n+/g, run => run.length > 1 ? '\\\\[\\baselineskip]\n' : '\\\\\n')
    // A `*` opening the next line is read as `\\*`, so it disappears with no
    // error. `{}` ends that scan.
    .replace(/\\\\\n([ \t]*)\*/g, '\\\\\n$1{}*')
    // A line break whose next line opens with `[` is read as `\\`'s optional
    // vertical-space argument, so the user's bracket is swallowed and the
    // compile dies on "Missing number, treated as zero". The default body
    // placeholder starts with `[`, so pressing Enter above it was enough.
    // `{}` ends the optional-argument scan. TeX skips spaces during that scan,
    // and pandoc reads the bracket as an argument and deletes the text, even
    // after a blank line. The `[` inside the emitted `\\[\baselineskip]` is on
    // the same line as its `\\`, so this pattern cannot match it.
    .replace(/(\\\\(?:\[\\baselineskip\])?\n[ \t]*)\[/g, '$1{}[');
}

/**
 * Keep the spaces an author typed between words, up to two; a longer run prints
 * as two. TeX and pandoc each collapse a run to one, so every export writes the
 * pair in a form it will keep. Leading and trailing spaces are left alone.
 *
 * A tab or Unicode space counts as a space. A run can also straddle the edge of
 * bold, italic or underline: turning bold off after `Purpose. ` and pressing
 * Space stores `**Purpose. ** Next`. Those spaces move outside the mark first, so
 * both sides count as one run and PDF and Word agree on it.
 */
export function keepTypedSpaces(latex: string, twoSpaces = '\\ \\ '): string {
  return latex
    .replace(/([\t\p{Z}]+)(\}+)/gu, '$2$1')
    .replace(/((?:\\(?:textbf|textit|uline)\{)+)([\t\p{Z}]+)/gu, '$2$1')
    // A mark that held only spaces is empty now, and would split the run.
    .replace(/(?:\\(?:textbf|textit|uline)\{)+\}+/g, '')
    .replace(/(?<=\S)[\t\p{Z}]{2,}(?=\S)/gu, twoSpaces);
}

/**
 * Escape LaTeX and convert rich text markers
 */
export function processBodyText(text: string): string {
  return renderBodyText(text, false);
}

export function processCorrespondenceBodyText(text: string): string {
  return renderBodyText(text, true);
}

function renderBodyText(text: string, breakIdentifiers: boolean): string {
  // Normalize Windows (\r\n) and old-Mac (\r) line endings to \n FIRST.
  // The newline→`\\` conversion below replaces only `\n`; a surviving `\r`
  // reaches the .tex output, where TeX treats it as a line ending too. A
  // pasted blank line with CRLF (`\r\n\r\n` — typical of Windows/NMCI
  // clipboards) then becomes a REAL empty source line (a paragraph break)
  // followed by a line containing only `\\` — which is exactly
  // `! LaTeX Error: There's no line here to end.` and a dead compile.
  // With pure-LF input this cannot happen (every \n is consumed by the
  // conversion), so normalizing here fully closes the failure.
  // Compile-level proof: tests/integration/latex-compile-crlf-paragraph.test.ts
  let normalized = text.replace(/\r\n?/g, '\n');
  const identifiers = new Map<string, string>();
  let identifierPrefix = 'ZZZPDFIDENTIFIER';
  if (breakIdentifiers) {
    while (normalized.includes(identifierPrefix)) identifierPrefix += 'X';
    // Do not claim placeholders or the paired underscores used for emphasis.
    normalized = normalized.replace(/\{\{[A-Za-z0-9_]+\}\}|[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}.:/+@-]|(?<!_)_(?!_)){15,}/gu, word => {
      if (word.startsWith('{{')) return word;
      const key = `${identifierPrefix}${identifiers.size}ZZZ`;
      identifiers.set(key, word);
      return key;
    });
  }

  // First, extract and protect placeholders before escaping
  // Use keys without special chars (no underscores - they conflict with underline pattern)
  const placeholderMap: Record<string, string> = {};
  let placeholderIndex = 0;
  const protectedText = normalized.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (_match, name) => {
    const key = `ZZZVARPLACEHOLDER${placeholderIndex++}ZZZ`;
    placeholderMap[key] = name;
    return key;
  });

  // Convert any legacy LaTeX formatting commands to markdown markers
  // (backward compatibility for previously saved content from old editor)
  let converted = protectedText;
  let prev = '';
  while (prev !== converted) {
    prev = converted;
    converted = converted
      .replace(/\\textbf\{([^{}]*)\}/g, '**$1**')
      .replace(/\\textit\{([^{}]*)\}/g, '*$1*')
      .replace(/\\underline\{([^{}]*)\}/g, '__$1__');
  }

  // Now escape LaTeX special chars (but not our markers)
  // ORDER MATTERS: Use placeholders for replacements that introduce { }
  // so they don't get re-escaped by the { } escaping step.
  // codeql[js/incomplete-sanitization]: false positive — sentinel pattern
  // (first replace) escapes all `\` from input before subsequent replaces add their own.
  let result = converted
    .replace(/\\/g, 'ZZZTEXTBACKSLASHZZZ')
    .replace(/&/g, '\\&')
    .replace(/%/g, '\\%')
    .replace(/#/g, '\\#')
    .replace(/\$/g, 'ZZZDOLLARZZZ')
    .replace(/~/g, 'ZZZTILDEZZZ')
    .replace(/\^/g, 'ZZZCARETZZZ')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/ZZZTEXTBACKSLASHZZZ/g, '\\textbackslash{}')
    .replace(/ZZZDOLLARZZZ/g, '{\\char36}')
    .replace(/ZZZTILDEZZZ/g, '\\textasciitilde{}')
    .replace(/ZZZCARETZZZ/g, '\\textasciicircum{}');

  // Note: `_` and `*` are NOT escaped here — they carry the rich-text markers
  // (`*italic*`, `**bold**`, `__underline__`) that convertRichTextToLatex reads
  // further down. It consumes the paired forms; a lone `_` survives and is
  // escaped immediately after that call, since only pairs are markers.

  // Map non-ASCII symbols (§, ¶, ©, °, …) to bundled-font LaTeX so a single
  // such character in a paragraph can't fatal the offline compile. Runs after
  // escaping (it introduces `\` and `{}`) but before the rich-text marker
  // conversion, which only touches `*` / `_` markers.
  result = applyLatexSymbolFallback(result);

  result = latexLineBreaks(result);

  // Then convert rich text markers
  result = convertRichTextToLatex(result);

  // Escape whatever underscores are LEFT.
  //
  // The escaping pass above deliberately skips `_` because `__text__` is the
  // underline marker. But only the PAIRED form is a marker — a lone `_` in
  // `user_id` or `report_final.docx` means nothing here, and reaching LaTeX raw
  // it opens math mode: `! Missing $ inserted.` and no PDF at all. Ordinary
  // correspondence is full of them (snake_case, filenames, email locals), so
  // every one of those exports was failing.
  //
  // Running after the marker conversion is what makes this safe: a real
  // `__text__` has already become `\uline{text}`, and the commands that
  // conversion introduces contain no underscores. Anything still here is
  // literal — including a run like `Signature: __________`, which the
  // `[^_]+?` inner group intentionally leaves alone and which now renders as
  // the fill-in line the user typed instead of killing the compile.
  //
  // Compile-level proof: tests/integration/latex-compile-underscore.test.ts
  //
  // codeql[js/incomplete-sanitization]: false positive — this introduces a `\`
  // deliberately, and it cannot be paired with a user-supplied one: the sentinel
  // pass far above already turned every input backslash into
  // `\textbackslash{}`, so the only backslashes present at this point are ones
  // this function emitted. Locked by the neutralisation test in
  // tests/unit/escaper-underscore.test.ts.
  result = result.replace(/_/g, '\\_');

  // Restore placeholders with highlighted LaTeX rendering
  // Escape underscores in the placeholder name for LaTeX text mode
  for (const [key, name] of Object.entries(placeholderMap)) {
    // codeql[js/incomplete-sanitization]: false positive — `name` is captured
    // from /\{\{([A-Za-z0-9_]+)\}\}/, which cannot contain `\`.
    const escapedName = name.replace(/_/g, '\\_');
    result = result.replace(key, `\\fcolorbox{orange}{yellow!30}{\\textsf{\\small ${escapedName}}}`);
  }

  if (identifiers.size) {
    const tagged = `${identifierPrefix}\\d+ZZZ`;
    // Restore the complete identifier after escaping and rich text parsing.
    // An underlined identifier needs break points outside the underline box.
    result = result.replace(new RegExp(`\\\\uline\\{(${tagged})\\}|(${tagged})`, 'g'),
      (_match, underlined, plain) => flowWord(identifiers.get(underlined ?? plain)!, !!underlined));
  }
  return keepTypedSpaces(result);
}
