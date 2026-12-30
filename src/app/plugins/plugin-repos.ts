import { Injectable, inject, signal } from '@angular/core';

import { VERSION_CLIENT, Version } from '../core/version';
import { InstalledPlugin, RepositoryIndex, RepositoryPlugin, checkManifest, compareSemver } from './plugin-model';
import { PluginPackage, readPackage } from './plugin-package';
import { PluginHostService } from './plugin-host';

/** The repository of ThermoBox: its index on GitHub (IbraxTheKing/Thermobox-Plugins). */
export const OFFICIAL_REPOSITORY = 'https://raw.githubusercontent.com/IbraxTheKing/Thermobox-Plugins/main/index.json';
const KEY = 'tb-plugin-repos';

export interface Repository {
  url: string;
  official: boolean;
  /** Read last: its plugins; null before; error: why it could not be read. */
  index: RepositoryIndex | null;
  error: string | null;
}

/**
 * Where plugins come from: the official repository and those the user adds (the URL of an
 * index.json, docs/plugins.md), or an archive (.tbplugin) picked on the computer. The client
 * downloads; a plugin never does. An archive from a repository must have the SHA-256 the index
 * gives, and the id and version it announces.
 */
@Injectable({ providedIn: 'root' })
export class PluginRepositoriesService {
  private readonly host = inject(PluginHostService);

  readonly repositories = signal<Repository[]>(this.urls().map((url) => ({ url, official: url === OFFICIAL_REPOSITORY, index: null, error: null })));

  private urls(): string[] {
    try {
      const extra = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
      return [OFFICIAL_REPOSITORY, ...(Array.isArray(extra) ? extra.filter((u): u is string => typeof u === 'string' && u !== OFFICIAL_REPOSITORY) : [])];
    } catch {
      return [OFFICIAL_REPOSITORY];
    }
  }

  private keep(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.repositories().filter((r) => !r.official).map((r) => r.url)));
    } catch {
      /* not kept */
    }
  }

  /** Adds a repository (the https:// URL of its index.json) and reads it. */
  async add(url: string): Promise<void> {
    const u = url.trim();
    if (!/^https:\/\/[^\s/$.?#].[^\s]*$/i.test(u)) throw new Error($localize`L'adresse d'un dépôt commence par https://`);
    if (this.repositories().some((r) => r.url === u)) return;
    this.repositories.update((l) => [...l, { url: u, official: false, index: null, error: null }]);
    this.keep();
    await this.read(u);
  }

  remove(url: string): void {
    this.repositories.update((l) => l.filter((r) => r.official || r.url !== url));
    this.keep();
  }

  async readAll(): Promise<void> {
    await Promise.all(this.repositories().map((r) => this.read(r.url)));
  }

  async read(url: string): Promise<void> {
    let index: RepositoryIndex | null = null;
    let error: string | null = null;
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (!r.ok) throw new Error($localize`Le dépôt a répondu ${r.status}`);
      index = checkIndex(await r.json());
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    // Unreadable now: what was read before stays shown, with the error
    this.repositories.update((l) => l.map((x) => (x.url === url ? { ...x, index: index ?? (error ? x.index : null), error } : x)));
  }

  /** Downloads a plugin of a repository: its archive read and checked, to be accepted. */
  async download(entry: RepositoryPlugin): Promise<PluginPackage> {
    if (!/^https:\/\//.test(entry.download)) throw new Error($localize`Le dépôt donne une adresse non sécurisée`);
    const r = await fetch(entry.download);
    if (!r.ok) throw new Error($localize`Téléchargement impossible (${r.status})`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    const pkg = await readPackage(bytes);
    if (pkg.sha256 !== entry.sha256.toLowerCase()) throw new Error($localize`L'archive téléchargée ne correspond pas au dépôt (SHA-256) : installation refusée`);
    if (pkg.manifest.id !== entry.id || pkg.manifest.version !== entry.version) {
      throw new Error($localize`L'archive ne contient pas le plugin annoncé par le dépôt`);
    }
    return pkg;
  }

  /** An archive picked on the computer. */
  async open(file: File): Promise<PluginPackage> {
    if (file.size > 20 * 1024 * 1024) throw new Error($localize`Archive trop grosse`);
    return readPackage(new Uint8Array(await file.arrayBuffer()));
  }

  /** Too old a client for it: the version it needs, else null. */
  needsClient(minClient: string | undefined): string | null {
    const need = Version.read(minClient);
    const mine = Version.read(VERSION_CLIENT);
    return need && mine && mine.compare(need) < 0 ? minClient! : null;
  }

  /** Accepted by the user: installed (or updated, its state kept) and started. */
  async install(pkg: PluginPackage, source: string): Promise<void> {
    const before = this.host.installed()?.find((p) => p.manifest.id === pkg.manifest.id);
    const p: InstalledPlugin = {
      manifest: pkg.manifest,
      files: pkg.files,
      enabled: before?.enabled ?? true,
      installedAt: new Date().toISOString(),
      source,
      sha256: pkg.sha256,
    };
    await this.host.save(p);
  }

  /** A newer version in a repository, for each plugin installed from one. */
  updates(): { plugin: InstalledPlugin; entry: RepositoryPlugin }[] {
    const out: { plugin: InstalledPlugin; entry: RepositoryPlugin }[] = [];
    for (const p of this.host.installed() ?? []) {
      const repo = this.repositories().find((r) => r.url === p.source);
      const entry = repo?.index?.plugins.find((x) => x.id === p.manifest.id);
      if (entry && compareSemver(entry.version, p.manifest.version) > 0) out.push({ plugin: p, entry });
    }
    return out;
  }
}

/** An index.json checked: its plugins with what is needed to install them. */
function checkIndex(raw: unknown): RepositoryIndex {
  const r = raw as Partial<RepositoryIndex> | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.plugins)) throw new Error($localize`Ce n'est pas un index de dépôt de plugins`);
  const plugins: RepositoryPlugin[] = [];
  for (const p of r.plugins.slice(0, 500)) {
    try {
      const e = p as RepositoryPlugin;
      // Its icon is a URL here, not a file of an archive (checked below)
      const m = checkManifest({ ...e, icon: undefined, banner: undefined, main: undefined, view: undefined, theme: undefined });
      if (typeof e.download !== 'string' || typeof e.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(e.sha256)) continue;
      plugins.push({
        ...m,
        // Files of the archive: not known here
        main: undefined,
        platforms: m.platforms,
        categories: m.categories,
        download: e.download,
        sha256: e.sha256.toLowerCase(),
        icon: typeof e.icon === 'string' && /^https:\/\//.test(e.icon) ? e.icon : undefined,
        banner: typeof e.banner === 'string' && /^https:\/\//.test(e.banner) ? e.banner : undefined,
      } as RepositoryPlugin);
    } catch {
      /* an entry that is not right: left out */
    }
  }
  return { name: typeof r.name === 'string' ? r.name.slice(0, 80) : $localize`Dépôt`, description: typeof r.description === 'string' ? r.description.slice(0, 300) : undefined, plugins };
}
