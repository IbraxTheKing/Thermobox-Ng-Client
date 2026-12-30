#!/usr/bin/env node
// Packs a plugin folder into a .tbplugin archive, and prints the entry of its repository index.
//
//   npm run plugin:pack -- docs/plugins/examples/summary [dist/plugins]
//   → dist/plugins/ax.ibr.example.summary-1.0.0.tbplugin, its SHA-256, its index.json entry
//     (with a download base URL: its icon too, beside the archive)
//
// docs/plugins.md: the format of a plugin and of a repository.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { zipSync } from 'fflate';

import { readPlan } from '../src/app/plugins/plugin-engine.ts';

const [dir, out = 'dist/plugins', base = ''] = process.argv.slice(2);
if (!dir) {
  console.error('usage: npm run plugin:pack -- <plugin folder> [output folder] [download base URL]');
  process.exit(1);
}
const root = resolve(dir);
const manifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));
for (const k of ['id', 'name', 'version']) if (!manifest[k]) throw new Error(`plugin.json: ${k} missing`);

const files = {};
(function walk(d) {
  for (const name of readdirSync(d)) {
    if (name.startsWith('.')) continue;
    const p = join(d, name);
    if (statSync(p).isDirectory()) walk(p);
    else files[relative(root, p).split(sep).join('/')] = new Uint8Array(readFileSync(p));
  }
})(root);
// Without code (view.json): checked whole, as the clients do when installing it
if (manifest.view) {
  if (!files[manifest.view]) throw new Error(`${manifest.view} missing`);
  readPlan(new TextDecoder().decode(files[manifest.view]));
} else if (!files[manifest.main ?? 'main.js']) throw new Error(`${manifest.main ?? 'main.js'} missing`);

// Always the same bytes for the same files (fixed dates): the SHA-256 only changes with them
const zip = zipSync(Object.fromEntries(Object.entries(files).sort().map(([k, v]) => [k, [v, { mtime: new Date('2026-01-01T00:00:00Z') }]])), { level: 9 });
mkdirSync(out, { recursive: true });
const file = `${manifest.id}-${manifest.version}.tbplugin`;
writeFileSync(join(out, file), zip);
const sha256 = createHash('sha256').update(zip).digest('hex');

// Its icon beside the archive, for the repositories (Plugins › Parcourir shows it before installing).
// Not an SVG: GitHub (raw.githubusercontent.com) serves them as text, no image shows
let icon;
const iconPath = manifest.icon && files[manifest.icon] ? manifest.icon : null;
if (iconPath && base) {
  const ext = iconPath.slice(iconPath.lastIndexOf('.') + 1).toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) {
    const iconFile = `${manifest.id}-${manifest.version}.${ext}`;
    writeFileSync(join(out, iconFile), files[iconPath]);
    icon = `${base}${iconFile}`;
  }
}

// Its banner (what it looks like) beside it too, same formats
let banner;
const bannerPath = manifest.banner && files[manifest.banner] ? manifest.banner : null;
if (bannerPath && base) {
  const ext = bannerPath.slice(bannerPath.lastIndexOf('.') + 1).toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) {
    const bannerFile = `${manifest.id}-${manifest.version}-banner.${ext}`;
    writeFileSync(join(out, bannerFile), files[bannerPath]);
    banner = `${base}${bannerFile}`;
  }
}

const entry = {
  id: manifest.id,
  name: manifest.name,
  version: manifest.version,
  description: manifest.description,
  author: manifest.author,
  icon,
  banner,
  minClient: manifest.minClient,
  permissions: manifest.permissions ?? [],
  platforms: manifest.platforms,
  categories: manifest.categories,
  // Without code, it runs in both; with code, in this client only
  clients: manifest.view ? ['angular', 'native'] : ['angular'],
  download: `${base || 'https://…/'}${file}`,
  sha256,
};
console.log(`${join(out, file)} (${zip.length} bytes)\nSHA-256 ${sha256}\n\nEntry of index.json:\n${JSON.stringify(entry, null, 2)}`);
