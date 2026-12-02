/**
 * Render a document headlessly through the SAME core the browser uses.
 *
 * The point of this file is what it does NOT contain: no ordering, no preload
 * list, no prefix stripping. All of that is `prepareEngine` / `compileDocument`,
 * shared with the app. What is here is the host-specific part — start the
 * engine, read the assets off disk.
 */
import { publicationExportErrors, isTechnicalPublication } from '../src/lib/publicationPreflight';
import { loadFigureFiles } from '../src/services/latex/figureAssets';
import { normalizeCuiRegistryMarkings } from '../src/lib/cuiRegistryMarkings';
import { correspondencePortions } from '../src/lib/renderedDocument';
import { deriveOverallClassLevel } from '../src/lib/overallClassification';
import { assemblePublicationPdf } from './publicationPdf';
import { attachment } from './publicationInput';
import { ImageInputError, inspectRasterImage, supportsCorrespondenceSignatureImage } from '../src/services/docx/imageAssets';
import { generateAllLatexFiles } from '@/services/latex/generator';
import { prepareEngine, compileDocument, LatexCompileError } from '@/services/latex/renderDocument';
import { createNodeEngine, loadAssets } from './nodeEngine';
import { toStore, type CompanionDefaults, type LetterInput } from './letterInput';
import { loadCompanionOfficeFonts } from './officeFonts';

export type { LetterInput } from './letterInput';

/**
 * The first line TeX marked as an error.
 *
 * `LatexCompileError.message` says only "LaTeX compilation failed (status N)".
 * The cause sits in the log and reads plainly enough to pass through as-is:
 * `File 'memorandum.tex' not found`. Bounded, because this rides back in a tool
 * result.
 */
export function firstTexError(log: string): string {
  const line = log.split('\n').find((l) => l.startsWith('!'));
  return line ? line.replace(/^!\s*/, '').trim().slice(0, 200) : '';
}

export async function renderPdf(
  input: LetterInput,
  defaults: CompanionDefaults = {},
  { signal }: { signal?: AbortSignal } = {},
): Promise<Uint8Array> {
  const store = toStore(input, defaults);
  if (deriveOverallClassLevel(store.formData.classLevel, correspondencePortions(store)) === 'cui') {
    store.formData = normalizeCuiRegistryMarkings(store.formData);
  }
  if (store.formData.signatureType === 'image' && !supportsCorrespondenceSignatureImage(store.docType)) {
    throw new ImageInputError('Uploaded images on dual-signer documents and information memoranda require Word output. PDF output cannot place this image.');
  }
  const errors = publicationExportErrors(store);
  if (errors.length) throw new Error(errors.join('\n'));
  const engine = await createNodeEngine();
  // Abort disposes the engine, which rejects the compile in flight; nothing
  // keeps spinning after the caller has stopped waiting. The signal may have
  // fired while the engine was still starting.
  if (signal?.aborted) { await engine.dispose(); throw new Error('render aborted'); }
  signal?.addEventListener('abort', () => { void engine.dispose(); }, { once: true });
  try {
    const [assets, officeFonts] = await Promise.all([loadAssets(), loadCompanionOfficeFonts(store.docType)]);
    if (signal?.aborted) throw new Error('render aborted');
    prepareEngine(engine, { ...assets, officeFonts });
    const generated = generateAllLatexFiles(store);
    const files: Record<string, string | Uint8Array> = { ...generated.texFiles };
    if (generated.signatureImage) files['attachments/signature.png'] = generated.signatureImage;
    if (isTechnicalPublication(input.docType) || input.docType === 'business_letter') {
      await loadFigureFiles(files, generated.figures, async id => {
        const bytes = Buffer.from(attachment(input, id).dataBase64, 'base64');
        if (input.docType === 'business_letter') {
          const figure = generated.figures.find(figure => figure.ref.id === id)!;
          await inspectRasterImage(bytes, figure.file.endsWith('.jpg') ? 'image/jpeg' : 'image/png');
        }
        return bytes;
      });
    }
    const pdf = await compileDocument(engine, files);
    return isTechnicalPublication(input.docType) ? await assemblePublicationPdf(pdf, generated, store) : pdf;
  } catch (err) {
    // Here rather than in each transport: neither front door should have to know
    // what TeX is. `needsReset` keeps its sentinel — that one is matched, not read.
    if (err instanceof LatexCompileError && !err.needsReset) {
      const cause = firstTexError(err.log);
      if (cause) { throw new Error(`${err.message}: ${cause}`, { cause: err }); }
    }
    throw err;
  } finally {
    await engine.dispose();
  }
}
