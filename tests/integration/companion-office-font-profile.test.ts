import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { renderPdf } from '../../companion/render';

it.skipIf(!process.env.DONDOCS_OFFICE_FONT_ASSET_DIR)('embeds the configured Times New Roman in Chapter 12 Companion output', async () => {
  const bytes = await renderPdf({ docType: 'standard_memorandum', subject: 'Training record', memorandumFor: 'Training Office',
    date: 'December 2, 2026', paragraphs: [{ text: 'Training output with the authorized font.' }] });
  const directory = await mkdtemp(join(tmpdir(), 'dondocs-office-font-proof-'));
  try {
    const file = join(directory, 'memo.pdf');
    await writeFile(file, bytes);
    const fonts = execFileSync('pdffonts', [file], { encoding: 'utf8' });
    expect(fonts).toMatch(/TimesNewRomanPSMT\s+TrueType\s+[^\n]*yes/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('rejects an invalid configured pack for a Chapter 12 export', async () => {
  vi.stubEnv('DONDOCS_OFFICE_FONT_ASSET_DIR', '/missing/office-fonts');
  try {
    await expect(renderPdf({ docType: 'standard_memorandum', subject: 'Training record' })).rejects.toThrow('configured PDF font asset');
  } finally {
    vi.unstubAllEnvs();
  }
});
