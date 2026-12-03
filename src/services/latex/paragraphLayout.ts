import type { DocTypeConfig } from '@/types/document';
import { toTitleCase } from '@/lib/titleCase';
import { subparagraphIndentIn, type LabelFont } from './subparagraphIndent';

/** Absolute offsets from the left margin; renderers choose their own markup. */
export function resolveParagraphLayout(level: number, ancestors: readonly string[], config: DocTypeConfig, font: LabelFont, fontSizePt: number) {
  const business = config.uiMode === 'business' && !config.compliance.numberedParagraphs;
  const firstLineIndentIn = business || (config.headquartersMemo && !config.compliance.numberedParagraphs)
    ? (level + 1) * 0.5 : subparagraphIndentIn(ancestors, font, fontSizePt);
  return Object.freeze({ firstLineIndentIn, continuationIndentIn: business && level > 0 ? firstLineIndentIn : 0, spaceBeforePt: 12 });
}

export function paragraphHasLabel(level: number, config: DocTypeConfig): boolean {
  return config.compliance.numberedParagraphs || (level > 0 && !!(config.compliance.numberedSubparagraphs || config.headquartersMemo));
}

/** Add the run-in period only when the heading actually needs one. */
export function paragraphHeading(header: string, followedByBody: boolean) {
  const normalized = header.trim().replace(/\s+/g, ' ');
  const text = toTitleCase(followedByBody ? normalized.replace(/(?<!\.)\.$/, '') : normalized);
  const punctuation = followedByBody && !/[.,:;!?…]$/.test(text) ? '.' : '';
  return { text, punctuation };
}
