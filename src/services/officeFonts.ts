import { documentFontName, type DocumentFontFamily } from './fonts.ts';

function face<Stem extends string>(stem: Stem, postScriptName: string, suffix: string) {
  return { metric: `${stem}8r`, postScriptName, suffix, program: `office-${stem}.ttf`, virtual: `${stem}8t.vf` } as const;
}

const families = {
  times: {
    name: documentFontName('times'),
    faces: {
      regular: face('ptmr', 'TimesNewRomanPSMT', ''),
      bold: face('ptmb', 'TimesNewRomanPS-BoldMT', ' Bold'),
      italic: face('ptmri', 'TimesNewRomanPS-ItalicMT', ' Italic'),
      boldItalic: face('ptmbi', 'TimesNewRomanPS-BoldItalicMT', ' Bold Italic'),
    },
  },
  courier: {
    name: documentFontName('courier'),
    faces: {
      regular: face('pcrr', 'CourierNewPSMT', ''),
      bold: face('pcrb', 'CourierNewPS-BoldMT', ' Bold'),
      italic: face('pcrro', 'CourierNewPS-ItalicMT', ' Italic'),
      boldItalic: face('pcrbo', 'CourierNewPS-BoldItalicMT', ' Bold Italic'),
    },
  },
} as const;

type OfficeFontStyle = keyof typeof families.times.faces;

export const OFFICE_FONT_FACES = Object.values(families).flatMap(({ name, faces }) =>
  Object.values(faces).map(entry => ({ ...entry, diskName: `${name}${entry.suffix}.ttf` })),
);

export const OFFICE_FONT_URL = '/__local_office_fonts/';
export const DEPLOYED_OFFICE_FONT_DIRECTORY = '__office_fonts/';
const chapterTwelve = new Set([
  'executive_correspondence', 'executive_memorandum', 'standard_memorandum', 'action_memorandum', 'information_memorandum',
]);
export function usesChapterTwelveOfficeFonts(docType: string): boolean {
  return chapterTwelve.has(docType);
}
export const OFFICE_FONT_CONTENT_TYPE = 'application/octet-stream';
export const OFFICE_FONT_ENCODING = 'office-8r.enc';
export const OFFICE_FONT_UNICODE = 'office-glyphtounicode.tex';
export const OFFICE_FONT_FILES = [
  OFFICE_FONT_UNICODE,
  OFFICE_FONT_ENCODING,
  ...OFFICE_FONT_FACES.flatMap(({ program, virtual }) => [program, virtual]),
] as const;

type OfficeFontFile = typeof OFFICE_FONT_FILES[number];
export type OfficeFontAssets = Readonly<Record<OfficeFontFile, Uint8Array>>;

/** A renderer receives its own bytes. It can retain or transfer them independently. */
export class OfficeFontSource {
  readonly #assets: OfficeFontAssets;

  constructor(assets: OfficeFontAssets) {
    this.#assets = structuredClone(assets);
  }

  read(file: OfficeFontFile): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.#assets[file]);
  }

  readFace(family: DocumentFontFamily, style: OfficeFontStyle): Uint8Array<ArrayBuffer> {
    return this.read(families[family].faces[style].program);
  }
}

const sources = new Map<string, Promise<OfficeFontSource>>();

function loadOfficeFonts(directory: string, options?: RequestInit): Promise<OfficeFontSource> {
  const previous = sources.get(directory);
  if (previous) return previous;
  const source = Promise.all(OFFICE_FONT_FILES.map(async filename => {
    const response = await fetch(directory + filename, options);
    const error = `Could not load local PDF font asset ${filename}.`;
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!response.ok || contentType !== OFFICE_FONT_CONTENT_TYPE) throw new Error(error);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.byteLength) throw new Error(error);
    return [filename, bytes] as const;
  })).then(entries => new OfficeFontSource(Object.fromEntries(entries) as OfficeFontAssets)).catch(error => {
    sources.delete(directory);
    throw error;
  });
  sources.set(directory, source);
  return source;
}

export function loadLocalOfficeFonts(): Promise<OfficeFontSource> | undefined {
  if (!import.meta.env?.DEV || import.meta.env.VITE_LOCAL_OFFICE_FONTS !== '1') return undefined;
  return loadOfficeFonts(OFFICE_FONT_URL);
}

/** Deployment-provided assets live outside the distributed application. */
export function loadBrowserOfficeFonts(): Promise<OfficeFontSource> | undefined {
  const local = loadLocalOfficeFonts();
  if (local || import.meta.env?.VITE_DEPLOYED_OFFICE_FONTS !== '1') return local;
  const directory = new URL((import.meta.env.BASE_URL || '/') + DEPLOYED_OFFICE_FONT_DIRECTORY, location.href);
  if (directory.origin !== location.origin) throw new Error('PDF font assets must be served on the application origin.');
  return loadOfficeFonts(directory.href, { credentials: 'same-origin', redirect: 'error', cache: 'no-store' });
}
