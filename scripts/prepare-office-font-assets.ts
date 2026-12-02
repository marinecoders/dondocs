import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { readLocalOfficeFontAssets } from './localOfficeFontAssets.ts';

const directory = process.argv[2];
if (!directory || !isAbsolute(directory)) throw new Error('Supply an absolute output directory for authorized font assets.');
const assets = readLocalOfficeFontAssets();
// A new directory prevents replacing another deployment's font assets.
mkdirSync(directory, { mode: 0o700 });
for (const [name, bytes] of Object.entries(assets)) writeFileSync(join(directory, name), bytes, { mode: 0o600 });
