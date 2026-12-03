// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import JSZip from 'jszip';
import { renderDocx } from '../../companion/renderDocx';
import { renderPdf } from '../../companion/render';
import type { LetterInput } from '../../companion/letterInput';

const hasPandoc = spawnSync('pandoc', ['--version']).status === 0;
const cases = [
  { size: 'letter', level: 'secret', marking: 'SECRET' },
  { size: '5x7', level: 'secret', marking: 'SECRET' },
  { size: '7x9', level: 'cui', marking: 'CUI' },
  { size: '5x7', level: 'unclassified', marking: 'SECRET', portion: 'S' },
] as const;

describe.skipIf(!hasPandoc)('companion Word classification banners', () => {
  it.each(cases)('$size $level retains first and continuation banners and valid section order', async test => {
    const input: LetterInput = {
      docType: 'executive_correspondence', subject: 'SYNTHETIC TRAINING DOCUMENT',
      unit: { name: 'TRAINING COMMAND', letterheadMode: 'preprinted', stationerySize: test.size },
      classification: { level: test.level }, signature: { last: 'EXAMPLE' },
      paragraphs: Array.from({ length: 25 }, (_, index) => ({ level: 0,
        text: `Training paragraph ${index + 1}. Synthetic content exercises page furniture and contains no classified information.`,
        ...('portion' in test ? { portionMarking: test.portion } : {}),
      })),
    };
    const zip = await JSZip.loadAsync(await renderDocx(input));
    for (const path of ['word/header1.xml', 'word/header2.xml', 'word/footer1.xml', 'word/footer2.xml']) {
      expect(await zip.file(path)?.async('string'), path).toContain(`<w:t>${test.marking}</w:t>`);
    }
    const xml = await zip.file('word/document.xml')!.async('string');
    const section = xml.match(/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/)![0];
    expect(section).toContain('<w:titlePg');
    expect(section.indexOf('<w:headerReference')).toBeLessThan(section.indexOf('<w:pgSz'));
    expect(section.indexOf('<w:footerReference')).toBeLessThan(section.indexOf('<w:pgSz'));
    const relationships = await zip.file('word/_rels/document.xml.rels')!.async('string');
    const types = await zip.file('[Content_Types].xml')!.async('string');
    for (const part of ['header1.xml', 'header2.xml', 'footer1.xml', 'footer2.xml']) {
      expect(relationships).toContain(`Target="${part}"`);
      expect(types).toContain(`PartName="/word/${part}"`);
    }
    expect(xml).toContain('Training paragraph 25.');
  });

  it.each(['cui', 'unclassified'] as const)('adds the designation to the first footer for %s correspondence with CUI portions', async level => {
    const input: LetterInput = {
      docType: 'naval_letter', subject: 'DESIGNATION INDICATOR PAGE EXERCISE',
      classification: { level, pocEmail: 'training@example.com', cui: { controlledBy: 'Training & Records <Office>', category: 'PRVCY', dissemination: 'FEDCON' } },
      paragraphs: Array.from({ length: 28 }, (_, index) => ({ text: `DESIG${index} Synthetic body paragraph with a portion marking.`, portionMarking: 'CUI' })),
    };
    const zip = await JSZip.loadAsync(await renderDocx(input));
    const first = await zip.file('word/footer1.xml')!.async('string');
    const continuation = await zip.file('word/footer2.xml')!.async('string');
    const body = await zip.file('word/document.xml')!.async('string');
    const lines = ['Controlled by: Training &amp; Records &lt;Office&gt;', 'CUI Category: PRVCY', 'Limited Dissemination Control: FEDCON', 'POC: training@example.com'];
    for (const line of lines) {
      expect(first).toContain(line);
      expect(continuation).not.toContain(line);
      expect(body).not.toContain(line);
    }
    for (const part of ['header1', 'header2', 'footer1', 'footer2']) {
      expect(await zip.file(`word/${part}.xml`)!.async('string')).toContain('<w:t>CUI</w:t>');
    }
  });

  it('retains the entire supplied distribution statement and contact in the issued first-page footer', async () => {
    const statement = 'DISTRIBUTION STATEMENT F: Further distribution only as directed by Training & Records Office (6 November 2026) or higher DoD authority.';
    const bytes = await renderDocx({ docType: 'naval_letter', subject: 'DISTRIBUTION VERIFICATION',
      classification: { level: 'cui', pocEmail: 'training@example.test', cui: { controlledBy: 'Training Command', category: 'CTI', distStatement: statement } },
      paragraphs: [{ text: 'Synthetic body for the distribution statement check.' }],
    });
    const zip = await JSZip.loadAsync(bytes);
    const first = await zip.file('word/footer1.xml')!.async('string');
    expect(first).toContain(`<w:t xml:space="preserve">${statement.replace('&', '&amp;')}</w:t>`);
    expect(first).toContain('POC: training@example.test');
    for (const part of ['document', 'footer2']) {
      const xml = await zip.file(`word/${part}.xml`)!.async('string');
      expect(xml).not.toMatch(/DISTRIBUTION STATEMENT F|training@example\.test/);
    }
  });

  it('keeps issued Word footer XML valid when imported contact fields contain a control character', async () => {
    const bytes = await renderDocx({ docType: 'naval_letter', subject: 'WORD FOOTER TEXT',
      classification: { level: 'cui', cui: { controlledBy: 'Records\u000BOffice & Training \u{1F680}' } },
      paragraphs: [{ text: 'Fictional training text.' }],
    });
    const zip = await JSZip.loadAsync(bytes);
    const footer = await zip.file('word/footer1.xml')!.async('string');
    expect(footer).toContain('Controlled by: Records\uFFFDOffice &amp; Training \u{1F680}');
    expect(footer).not.toContain('\u000B');
  });
});

it.each([renderPdf, renderDocx])('rejects unrecognized CUI controls before invoking the companion renderer', async render => {
  const input: LetterInput = {
    docType: 'naval_letter', subject: 'SYNTHETIC TRAINING DOCUMENT',
    classification: { level: 'cui', cui: { category: 'PRVCY', dissemination: 'NOFRN' } },
    paragraphs: [{ text: 'Fictional public training text.' }],
  };
  await expect(render(input)).rejects.toThrow('Review CUI dissemination controls');
});
