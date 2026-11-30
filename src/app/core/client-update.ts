import { Injectable, computed, inject, signal } from '@angular/core';

import { PreferencesService } from './preferences';
import { VERSION_CLIENT, Version } from './version';

/** GitHub repository of this client, where its versions are published. */
export const CLIENT_REPOSITORY = 'IbraxTheKing/Thermobox-Ng-Client';

export interface PublishedClientVersion {
  version: Version;
  title: string;
  page: string;
  publishedOn: string | null;
  /** The desktop apps can install it themselves: the release has their latest.json (desktop.yml). */
  installable: boolean;
}

interface Release {
  tag_name: string;
  name: string | null;
  html_url: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  assets?: { name: string }[];
}

/**
 * Versions of this client published on GitHub (releases of the repository), read directly from
 * the device, as the server does for itself (GitHubReleases.kt): the versions newer than this one,
 * stable, or also the prereleases (Préférences › Mises à jour on the desktop apps; else when this
 * client is one). The client is a rolling release: each version replaces the previous one.
 * Once an hour at most (the GitHub API accepts 60 requests an hour without a token).
 */
@Injectable({ providedIn: 'root' })
export class ClientUpdateService {
  private readonly prefs = inject(PreferencesService);
  readonly installed = Version.read(VERSION_CLIENT);
  /** The releases read last, null before. */
  private readonly releases = signal<Release[] | null>(null);
  readonly error = signal<string | null>(null);
  private last = 0;

  /** The prereleases are offered too: as Préférences say, else when this client is one. */
  readonly prereleases = computed(() => this.prefs.prereleases() ?? this.installed?.isPrerelease === true);

  /** Newest first. null: not read yet; []: nothing newer. */
  readonly available = computed<PublishedClientVersion[] | null>(() => {
    const releases = this.releases();
    if (!releases) return null;
    const installed = this.installed;
    const prereleases = this.prereleases();
    return releases
      .filter((x) => !x.draft)
      .map((x) => ({ x, v: Version.read(x.tag_name) }))
      .filter((e): e is { x: Release; v: Version } => e.v != null)
      .filter((e) => (prereleases || !e.v.isPrerelease) && (!installed || e.v.compare(installed) > 0))
      .sort((a, b) => b.v.compare(a.v))
      .map((e) => ({
        version: e.v,
        title: e.x.name || e.x.tag_name,
        page: e.x.html_url,
        publishedOn: e.x.published_at,
        installable: !!e.x.assets?.some((a) => a.name === 'latest.json'),
      }));
  });

  /** The newest, if any. */
  readonly latestAvailable = computed(() => this.available()?.[0] ?? null);

  async check(force = false): Promise<void> {
    if (!force && Date.now() - this.last < 3_600_000 && this.releases()) return;
    this.last = Date.now();
    try {
      const r = await fetch(`https://api.github.com/repos/${CLIENT_REPOSITORY}/releases?per_page=50`, {
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      });
      if (r.status === 403 || r.status === 429) throw new Error($localize`Limite de requêtes GitHub atteinte, réessayez plus tard`);
      if (!r.ok) throw new Error($localize`GitHub a répondu ${r.status}`);
      this.releases.set((await r.json()) as Release[]);
      this.error.set(null);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'GitHub injoignable');
    }
  }
}
