import { spawnSync } from 'node:child_process';
import { DOMParser } from '@xmldom/xmldom';
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { renderDocx } from '../../companion/renderDocx';
import { resolveContinuationSubject, resolvePageNumbering } from '@/lib/pageNumbering';
import { postProcessDocx } from '@/services/docx/pandoc-converter';
import { generateDocumentTex } from '@/services/latex/generator';
import { buildBaseline } from '../_helpers/compileMatrix';
import { compileDocxFixture, formatDocxFailure } from '../_helpers/compileDocx';

const hasPandoc = spawnSync('pandoc', ['--version']).status === 0;
const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const subject = 'COORDINATION AND TRAINING REQUIREMENTS FOR ALL PERSONNEL ON THE NEXT ROTATION';
const paragraphs = Array.from({ length: 40 }, (_, index) => ({
  level: 0, text: `BODY${index} This synthetic paragraph tests multi-page correspondence.`,
}));

it('requires continuation furniture only where the compliant basic-letter format calls for it', () => {
  for (const name of ['naval_letter', 'standard_letter', 'multiple_address_letter', 'joint_letter']) {
    expect(resolvePageNumbering(name, 'compliant', 'none')).toBe('simple');
    expect(resolveContinuationSubject(name, 'compliant', false)).toBe(true);
    expect(resolveContinuationSubject(name, 'custom', false)).toBe(false);
  }
  expect(resolveContinuationSubject('business_letter', 'compliant', true)).toBe(false);
  expect(resolveContinuationSubject('same_page_endorsement', 'compliant', false)).toBe(false);
  const store = buildBaseline('naval_letter');
  store.formData.subject = subject;
  store.formData.showSubjectOnContinuation = false;
  expect(generateDocumentTex({ ...store, documentMode: 'compliant' })).toContain('\\setContinuationSubject{');
  expect(generateDocumentTex({ ...store, documentMode: 'custom' })).not.toContain('\\setContinuationSubject{');
});

describe.skipIf(!hasPandoc)('basic-letter Word continuation', () => {
  async function getParts(bytes: Uint8Array) {
    const zip = await JSZip.loadAsync(bytes);
    const read = (path: string) => zip.file(`word/${path}`)!.async('string');
    return {
      body: await read('document.xml'), first: await read('header1.xml'), later: await read('header2.xml'),
      firstFooter: await read('footer1.xml'), laterFooter: await read('footer2.xml'),
      firstRelationships: await read('_rels/header1.xml.rels'),
    };
  }

  it.each(['browser post-processor', 'Companion default', 'Companion explicitly numbered'] as const)('%s separates the seal and continuation text and numbers page 2', async surface => {
    let bytes: Uint8Array;
    if (surface !== 'browser post-processor') {
      bytes = await renderDocx({ docType: 'naval_letter', subject, paragraphs,
        unit: { name: 'TEST STATIONERY', letterheadMode: 'full' },
        signature: { first: 'Dana', last: 'BROWN' },
        pageNumbering: surface === 'Companion explicitly numbered' ? 'simple' : undefined,
      });
    } else {
      const store = buildBaseline('naval_letter');
      store.formData.subject = subject;
      store.paragraphs = paragraphs;
      const fixture = await compileDocxFixture(store);
      expect(fixture.ok, formatDocxFailure(surface, fixture)).toBe(true);
      const blob = await postProcessDocx(new Blob([Uint8Array.from(fixture.docxBytes!)]), {
        docType: store.docType, ...store.formData,
        showSubjectOnContinuation: resolveContinuationSubject(store.docType, 'compliant', false),
        pageNumbering: resolvePageNumbering(store.docType, 'compliant', 'none'),
      });
      bytes = new Uint8Array(await blob.arrayBuffer());
    }
    const { body, first, later, firstFooter, laterFooter, firstRelationships } = await getParts(bytes);
    const document = new DOMParser().parseFromString(body, 'text/xml');
    const margins = document.getElementsByTagNameNS(wordNamespace, 'pgMar');
    expect(margins).toHaveLength(1);
    expect(margins.item(0)?.getAttributeNS(wordNamespace, 'top')).toBe('1440');
    expect(margins.item(0)?.getAttributeNS(wordNamespace, 'header')).toBe('720');
    expect(body).toContain('BODY39');
    expect(body).not.toContain('<w:drawing>');
    const sealId = first.match(/\br:embed="([^"]+)"/)?.[1];
    expect(sealId).toBeTruthy();
    expect(firstRelationships).toContain(`Id="${sealId}"`);
    expect(first).not.toContain(subject);
    expect(later).not.toContain('<w:drawing>');
    expect(later).toContain(subject);
    expect(later).toContain('w:before="720"');
    expect(firstFooter).not.toContain(' PAGE ');
    expect(laterFooter).toContain(' PAGE ');
  }, 120_000);
});
