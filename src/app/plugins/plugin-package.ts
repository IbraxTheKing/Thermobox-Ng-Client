import { unzipSync } from 'fflate';

import { readPlan } from './plugin-engine';
import { InstalledPlugin, PluginManifest, checkManifest, safePath } from './plugin-model';

/** At most 10 MB unpacked, 500 files: a plugin is small. */
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 500;

/** A .tbplugin read: its manifest and its files, its SHA-256. */
export interface PluginPackage {
  manifest: PluginManifest;
  files: Record<string, Uint8Array>;
  sha256: string;
}

/**
 * Reads a .tbplugin (a zip with plugin.json at its root, or in one folder): the manifest checked,
 * the paths kept inside the archive, the sizes bounded. Throws with what is wrong.
 */
export async function readPackage(bytes: Uint8Array): Promise<PluginPackage> {
  let entries: Record<string, Uint8Array>;
  let total = 0;
  let count = 0;
  try {
    entries = unzipSync(bytes, {
      filter: (f) => {
        count++;
        total += f.originalSize;
        if (count > MAX_FILES || total > MAX_BYTES) throw new Error('too big');
        return !f.name.endsWith('/');
      },
    });
  } catch (e) {
    if (e instanceof Error && e.message === 'too big') throw new Error($localize`Archive trop grosse (10 Mo, 500 fichiers au plus)`);
    throw new Error($localize`Ce fichier n'est pas une archive de plugin (.tbplugin)`);
  }
  // plugin.json at the root, or in the only folder of the archive
  const names = Object.keys(entries);
  const manifestPath = names.includes('plugin.json') ? 'plugin.json' : names.find((n) => /^[^/]+\/plugin\.json$/.test(n));
  if (!manifestPath) throw new Error($localize`plugin.json introuvable dans l'archive`);
  const root = manifestPath.slice(0, -'plugin.json'.length);
  const files: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(entries)) {
    if (!name.startsWith(root)) continue;
    const path = name.slice(root.length);
    if (!safePath(path)) throw new Error($localize`Chemin interdit dans l'archive : ${name}`);
    files[path] = data;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(files['plugin.json']));
  } catch {
    throw new Error($localize`plugin.json n'est pas du JSON valide`);
  }
  const manifest = checkManifest(raw);
  if (manifest.view) {
    if (!files[manifest.view]) throw new Error($localize`${manifest.view} manque dans l'archive`);
    // All of it checked now: a mistake shows here, not on its page
    readPlan(new TextDecoder().decode(files[manifest.view]));
  } else if (!files[manifest.main!]) throw new Error($localize`Le code du plugin (${manifest.main}) manque dans l'archive`);
  if (manifest.theme && !files[manifest.theme]) throw new Error($localize`Le thème (${manifest.theme}) manque dans l'archive`);
  return { manifest, files, sha256: await sha256(bytes) };
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A file of a plugin as text. */
export function text(p: Pick<InstalledPlugin, 'files'>, path: string | undefined): string | null {
  const f = path ? p.files[path] : undefined;
  return f ? new TextDecoder().decode(f) : null;
}

/** A file of a plugin as a data: URL (its images), null if it is not an image. */
export function dataUrl(p: Pick<InstalledPlugin, 'files'>, path: string | undefined): string | null {
  const f = path ? p.files[path] : undefined;
  if (!f) return null;
  const type = mime(path!);
  if (!type) return null;
  let s = '';
  for (let i = 0; i < f.length; i += 0x8000) s += String.fromCharCode(...f.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(s)}`;
}

function mime(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase();
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }[ext ?? ''] ?? null;
}
