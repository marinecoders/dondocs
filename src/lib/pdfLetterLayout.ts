import { classificationBannerLevel } from './detectClassification';
import { joinPdfLetterFragments, type PdfLetterLine, type PdfLetterPage } from './pdfText';
import { readRecipientListHeading } from './recipientListHeading';
import type { DocumentData } from '@/types/document';

const routingHeading = /^(copy\s*to|distribution)\s*:\s*(.*)$/i;
type RoutingField = 'copyTos' | 'distributions';

/** A continued sheet repeats its heading. A forward cue can precede the first
 * plain heading on the next sheet. Keep each field and each page segment owned
 * by its heading, even when both lists occur on one page. */
export function readPdfRecipientLists(pages: readonly PdfLetterPage[]): Record<RoutingField, string[]> {
  const recipients: Record<RoutingField, string[]> = { copyTos: [], distributions: [] };
  const started = new Set<RoutingField>();
  const forward = new Map<RoutingField, number>();
  const lastRow = new Map<RoutingField, { page: number; left: number }>();
  for (const [pageIndex, page] of pages.entries()) {
    let active: RoutingField | undefined;
    let continued = false;
    let rows: PdfLetterLine[] = [];
    const flush = () => {
      if (!active || !rows.length) return;
      const separatedRows = rows.some((line, index) => index > 0 && rows[index - 1].baseline - line.baseline > line.height * 1.8);
      const prior = continued ? lastRow.get(active) : undefined;
      const nextSheet = prior?.page === pageIndex - 1;
      let rowLeft = nextSheet ? prior.left : rows[0].left - page.left;
      for (const [index, line] of rows.entries()) {
        const previous = rows[index - 1];
        // Long first lines and close baselines support a soft wrap when this
        // segment also shows a wider gap between actual recipient rows.
        const gap = previous ? previous.baseline - line.baseline : Infinity;
        const compact = gap <= line.height * 1.45;
        const extendsToMargin = previous && previous.right >= page.left + page.width * 0.75;
        const indented = line.left - page.left - rowLeft > line.height / 2;
        const startsWithNumber = /^\d+(?:\s|$)/.test(line.text.trim());
        const target = recipients[active];
        // A split row keeps its hanging indent across a continued heading.
        const wrapsAcrossPages = index === 0 && nextSheet && indented;
        // Two table segments from one oversized row can also meet mid-page.
        const continuesIndent = previous && Math.abs(line.left - previous.left) <= line.height / 2 && gap <= line.height * 1.8;
        const wrapsOnPage = indented && (compact || continuesIndent) || compact && separatedRows && extendsToMargin && !startsWithNumber;
        if (wrapsAcrossPages || wrapsOnPage) {
          target[target.length - 1] += ` ${line.text.trim()}`;
        } else {
          target.push(line.text.trim());
          rowLeft = line.left - page.left;
        }
      }
      lastRow.set(active, { page: pageIndex, left: rowLeft });
      rows = [];
    };
    for (const line of page.lines) {
      const value = line.text.trim();
      const label = routingHeading.exec(value);
      if (label) {
        flush();
        const field: RoutingField = /^copy/i.test(label[1]) ? 'copyTos' : 'distributions';
        const heading = readRecipientListHeading(label[2]);
        const resumed = forward.get(field) === pageIndex - 1;
        if (heading.continuation === 'forward') forward.set(field, pageIndex);
        else forward.delete(field);
        active = heading.continuation === 'forward' || started.has(field) && !resumed && heading.continuation !== 'continued' ? undefined : field;
        continued = heading.continuation === 'continued' && !heading.recipient;
        if (active) {
          started.add(active);
          if (heading.recipient) recipients[active].push(heading.recipient);
        }
        continue;
      }
      if (!active) continue;
      if (/^(?:from|to|via|subj(?:ect)?|ref(?:erence)?|encl(?:osure)?|blind\s*copy|bcc)\s*:/i.test(value)) {
        flush();
        active = undefined;
      } else if (!(classificationBannerLevel(value) && line.left > page.left + page.width / 4)) {
        rows.push(line);
      }
    }
    flush();
  }
  return recipients;
}

const ssicPattern = /^\d{4,5}(?:\.\d+)?$/;
const serialPattern = /^Ser\s+(\S(?:.*\S)?)$/i;
const datePattern = /^(?:\d{1,2}\s+[A-Z]{3,9}\s+\d{2,4}|[A-Z]{3,9}\s+\d{1,2},?\s+\d{4})$/i;
const typedName = /^(?:\p{L}\.\s*)+\p{L}[\p{L}\p{M}'’.-]*(?:\s+[\p{L}\p{M}'’.-]+)*$/u;
const titlePattern = /^memorandum of (agreement|understanding)$/i;

function columns(line: PdfLetterLine, divider: number): [string, string] {
  const read = (right: boolean) => joinPdfLetterFragments(line.parts.filter(part => (part.x >= divider) === right)).trim();
  return [read(false), read(true)];
}

export interface PdfAgreement {
  fields: Partial<Pick<DocumentData, 'seniorCommandName' | 'seniorSSIC' | 'seniorSerial' | 'seniorDate' | 'seniorSigName' | 'seniorSigRank' | 'seniorSigTitle' |
    'juniorCommandName' | 'juniorSSIC' | 'juniorSerial' | 'juniorDate' | 'juniorSigName' | 'juniorSigRank' | 'juniorSigTitle'>>;
  body?: string;
  unresolved: string[];
}

/** Identify the two-column sender and typed closing used in MOA/MOU PDFs.
 * The senior party is named first in the title and signs in the right column. */
export function readPdfAgreement(pages: readonly PdfLetterPage[]): PdfAgreement {
  const fields: PdfAgreement['fields'] = {}, unresolved: string[] = [];
  const firstPage = pages[0];
  const first = firstPage?.lines ?? [];
  const title = first.findIndex(line => titlePattern.test(line.text.trim()));
  const subject = first.findIndex((line, index) => index > title && /^subj(?:ect)?\s*:/i.test(line.text.trim()));
  if (title === -1 || subject === -1) return { fields, unresolved: ['The agreement heading and subject could not be reliably separated.'] };
  const middle = first.slice(title + 1, subject).map(line => line.text.trim());
  const and = middle.findIndex(line => /^and$/i.test(line));
  if (/^between$/i.test(middle[0] ?? '') && and > 1 && and < middle.length - 1) {
    fields.seniorCommandName = middle.slice(1, and).join(' ');
    fields.juniorCommandName = middle.slice(and + 1).join(' ');
  } else {
    unresolved.push('The two parties could not be reliably identified.', ...middle);
  }

  const senderLines = first.slice(0, title).map(line => columns(line, firstPage.left + firstPage.width * 0.37));
  for (const [column, party] of (['junior', 'senior'] as const).entries()) {
    for (const values of senderLines) {
      const value = values[column];
      if (ssicPattern.test(value)) fields[`${party}SSIC`] = value;
      else if (serialPattern.test(value)) fields[`${party}Serial`] = value.replace(serialPattern, '$1');
      else if (datePattern.test(value)) fields[`${party}Date`] = value;
    }
    if (!fields[`${party}SSIC`] && !fields[`${party}Serial`] && !fields[`${party}Date`]) unresolved.push(`The ${party} sender symbols could not be identified.`);
  }

  const numbered = /^\s*\d+\.\s+/;
  const bodyLines: string[] = [];
  let sawNumberedBody = false;
  for (const [pageIndex, page] of pages.entries()) {
    const lines = pageIndex === 0 ? first.slice(subject) : page.lines.filter(line => line.text.trim() !== first[subject].text.trim());
    const divider = page.left + page.width * 0.44;
    const lastNumbered = lines.reduce((last, line, index) => numbered.test(line.text) ? index : last, -1);
    sawNumberedBody ||= lastNumbered >= 0;
    // Attachments can follow the agreement. Identify a closing against the
    // body on its own page, before interpreting any following PDF pages.
    const closing = sawNumberedBody ? lines.findIndex((line, index) => index > lastNumbered
      && (pageIndex === pages.length - 1 || index === 0 || lines[index - 1].baseline - line.baseline >= line.height * 2)
      && columns(line, divider).every(value => typedName.test(value))) : -1;
    for (let index = 0; index < (closing < 0 ? lines.length : closing); index++) bodyLines.push(lines[index].text);
    if (closing === -1) {
      continue;
    }
    const names = columns(lines[closing], divider);
    const trailing = lines.findIndex((line, index) => index > closing && (routingHeading.test(line.text.trim())
      || lines[index - 1].baseline - line.baseline > line.height * 2));
    const captions = lines.slice(closing + 1, trailing < 0 ? undefined : trailing)
      .filter(line => !classificationBannerLevel(line.text.trim())).map(line => columns(line, divider));
    for (const [column, party] of (['junior', 'senior'] as const).entries()) {
      fields[`${party}SigName`] = names[column];
      const lines = captions.map(row => row[column]).filter(Boolean);
      if (lines.length >= 2) {
        fields[`${party}SigRank`] = lines[0];
        fields[`${party}SigTitle`] = lines.slice(1).join(' ');
      } else if (lines.length === 1) {
        unresolved.push(`Check whether the ${party} signature caption is a rank or title.`, lines[0]);
      }
    }
    return { fields, unresolved, body: bodyLines.join('\n') };
  }
  const lastNumbered = bodyLines.reduce((last, line, index) => numbered.test(line) ? index : last, -1);
  unresolved.push('The two typed signatures could not be reliably separated. Check the final body paragraph against the source.',
    ...bodyLines.slice(lastNumbered + 1).slice(-8));
  return { fields, unresolved, body: bodyLines.join('\n') };
}
