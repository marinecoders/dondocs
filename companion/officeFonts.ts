import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { OFFICE_FONT_FILES, OfficeFontSource, type OfficeFontAssets } from '../src/services/officeFonts';

const chapterTwelve = new Set([
  'executive_correspondence', 'executive_memorandum', 'standard_memorandum', 'action_memorandum', 'information_memorandum',
]);

export async function loadCompanionOfficeFonts(docType: string, directory = process.env.DONDOCS_OFFICE_FONT_ASSET_DIR) {
  if (!directory || !chapterTwelve.has(docType)) return;
  if (!isAbsolute(directory)) throw new Error('DONDOCS_OFFICE_FONT_ASSET_DIR must be an absolute path.');
  const files = await Promise.all(OFFICE_FONT_FILES.map(async name => {
    const file = await readFile(join(directory, name)).catch(() => undefined);
    if (!file?.byteLength) throw new Error(`Could not load configured PDF font asset ${name}.`);
    return [name, new Uint8Array(file)] as const;
  }));
  return new OfficeFontSource(Object.fromEntries(files) as OfficeFontAssets);
}
