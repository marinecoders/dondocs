import { afterEach, expect, it, vi } from 'vitest';
import { loadBrowserOfficeFonts, loadLocalOfficeFonts, OFFICE_FONT_CONTENT_TYPE, OFFICE_FONT_FILES } from '@/services/officeFonts';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('loads production assets only when enabled and confines requests to the application origin', async () => {
  vi.stubEnv('DEV', false);
  vi.stubEnv('BASE_URL', '/don/');
  vi.stubGlobal('location', new URL('https://office.example/don/'));
  const fetchFonts = vi.fn(async () => new Response(new Uint8Array([1]), { headers: { 'Content-Type': OFFICE_FONT_CONTENT_TYPE } }));
  vi.stubGlobal('fetch', fetchFonts);
  expect(loadBrowserOfficeFonts()).toBeUndefined();
  expect(fetchFonts).not.toHaveBeenCalled();
  vi.stubEnv('VITE_DEPLOYED_OFFICE_FONTS', '1');
  const source = await loadBrowserOfficeFonts();
  expect(source?.readFace('times', 'regular')).toEqual(new Uint8Array([1]));
  expect(fetchFonts).toHaveBeenCalledWith('https://office.example/don/__office_fonts/office-ptmr.ttf',
    { credentials: 'same-origin', redirect: 'error', cache: 'no-store' });
  vi.stubEnv('BASE_URL', 'https://other.example/');
  expect(() => loadBrowserOfficeFonts()).toThrow('application origin');
});

it('shares one font load, retries a failed load, and gives renderers independent buffers', async () => {
  const headers = { 'Content-Type': OFFICE_FONT_CONTENT_TYPE };
  const fetchFont = vi.fn(async () => new Response(new Uint8Array([12, 34]), { headers }));
  vi.stubGlobal('fetch', fetchFont);
  vi.stubEnv('VITE_LOCAL_OFFICE_FONTS', '0');
  expect(loadLocalOfficeFonts()).toBeUndefined();
  expect(fetchFont).not.toHaveBeenCalled();

  vi.stubEnv('VITE_LOCAL_OFFICE_FONTS', '1');
  fetchFont.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const failed = loadLocalOfficeFonts();
  expect(loadLocalOfficeFonts()).toBe(failed);
  await expect(failed).rejects.toThrow('Could not load local PDF font asset');

  fetchFont.mockResolvedValueOnce(new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }));
  await expect(loadLocalOfficeFonts()).rejects.toThrow('Could not load local PDF font asset');

  fetchFont.mockResolvedValueOnce(new Response(null, { headers }));
  await expect(loadLocalOfficeFonts()).rejects.toThrow('Could not load local PDF font asset');

  const retry = loadLocalOfficeFonts();
  expect(loadLocalOfficeFonts()).toBe(retry);
  const source = await retry;
  if (!source) throw new Error('Expected an enabled font source');
  expect(fetchFont).toHaveBeenCalledTimes(OFFICE_FONT_FILES.length * 4);
  const rendererBytes = source.readFace('times', 'bold');
  rendererBytes.fill(0);
  structuredClone(rendererBytes, { transfer: [rendererBytes.buffer] });
  expect(source.readFace('times', 'bold')).toEqual(new Uint8Array([12, 34]));
});
