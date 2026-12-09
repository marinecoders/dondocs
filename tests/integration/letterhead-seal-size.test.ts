import { spawnSync } from 'node:child_process';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNodeEngine, loadAssets } from '../../companion/nodeEngine';
import { createBlankSession, prepareSessionState } from '@/stores/documentStore';
import { captureDocumentRevision, copyCapturedDocument } from '@/lib/capturedDocument';
import { projectRenderedDocument } from '@/lib/renderedDocument';
import { generateAllLatexFiles } from '@/services/latex/generator';
import { compileDocument, prepareEngine } from '@/services/latex/renderDocument';
import { compileDocxFixture, formatDocxFailure } from '../_helpers/compileDocx';
import { buildBaseline } from '../_helpers/compileMatrix';
import { pdfImages } from '../_helpers/pdfImages';

const available = spawnSync('pandoc', ['--version']).status === 0;
const variants = ['dow', 'dod'].flatMap(sealType => ['blue', 'black'].map(letterheadColor => ({ sealType, letterheadColor })));

// SECNAV M-5216.5 App C ¶1b: a 1-inch seal, 0.5in from the top and left edges (#839).
// The seal images fill their canvas, so the image box is the printed seal.
describe('letterhead seal size', () => {
  let engine: Awaited<ReturnType<typeof createNodeEngine>>;
  beforeAll(async () => { engine = await createNodeEngine(); prepareEngine(engine, await loadAssets()); }, 60_000);
  afterAll(async () => { await engine?.dispose(); });

  it.each(variants)('places the $sealType $letterheadColor PDF seal at exactly 1in from 0.5in', async (seal) => {
    const session = createBlankSession(undefined, 'naval_letter');
    Object.assign(session.formData, { unitLine1: 'HEADQUARTERS', unitAddress: '123 MAIN STREET, ARLINGTON, VA 22201',
      subject: 'Seal size', from: 'Commanding Officer', to: 'Distribution List', classLevel: 'unclassified', sigLast: 'Test', ...seal });
    session.paragraphs = [{ text: 'Body.', level: 0 }];
    const captured = captureDocumentRevision({ documentId: 'seal', epoch: 0, editSequence: 0, capturedAt: 0 }, prepareSessionState(session));
    const pdf = await compileDocument(engine, generateAllLatexFiles(copyCapturedDocument(projectRenderedDocument(captured)).document).texFiles);
    const [image] = (await pdfImages(pdf, 1)).filter(painted => painted.width === 1024);
    expect(image.left).toBe(36);
    expect(image.right).toBe(108);
    expect(image.top).toBe(792 - 36);
    expect(image.bottom).toBe(792 - 108);
  }, 60_000);

  it.skipIf(!available).each(variants)('sizes the $sealType $letterheadColor Word seal at 1in', async (seal) => {
    const store = buildBaseline('naval_letter');
    Object.assign(store.formData, seal);
    const result = await compileDocxFixture(store);
    expect(result.ok, formatDocxFailure('letterhead seal', result)).toBe(true);
    const xml = await (await JSZip.loadAsync(result.docxBytes!)).file('word/document.xml')!.async('string');
    const letterhead = xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/)![0];
    expect(letterhead).toMatch(/<wp:extent cx="914400" cy="914400"\s*\/>/);
  }, 60_000);
});
