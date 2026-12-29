import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';

import { errorMessage } from '../../core/api.config';
import { ToastService } from '../../core/messages';
import {
  CATEGORIES, InstalledPlugin, OFFICIAL_AUTHOR, PluginCategory, PluginManifest, PluginPermission, RepositoryPlugin, categoriesOf, categoryLabel, compareSemver, permissionLabel,
  platformsText,
} from '../../plugins/plugin-model';
import { PluginPackage, dataUrl } from '../../plugins/plugin-package';
import { PluginHostService, isServerPart } from '../../plugins/plugin-host';
import { isUniversal } from '../../plugins/plugin-components';
import { ServerFeaturesService } from '../../services/server-features.service';
import { OFFICIAL_REPOSITORY, PluginRepositoriesService } from '../../plugins/plugin-repos';
import { TbPluginView } from '../../plugins/plugin-view';
import { TbSwitch } from '../../ui/controls';
import { TbSheet } from '../../ui/sheet';
import { TrPipe } from '../../ui/tr.pipe';

type Tab = 'installed' | 'browse' | 'repositories' | 'server';

/** What the lists are filtered on (Installés, Parcourir). */
interface Filterable {
  id: string;
  name: string;
  description?: string;
  author?: string;
  categories?: PluginCategory[];
  theme?: string;
  permissions?: PluginPermission[];
  platforms?: readonly string[];
}

/** What the user accepts before an installation. */
interface Pending {
  pkg: PluginPackage;
  source: string;
  /** Installed already: an update (its new permissions shown apart). */
  before: PluginManifest | null;
}

/**
 * Plugins (desktop apps only): those of this device (on, off, removed, their settings), those of
 * the repositories (the official one, the user's), an archive picked on the computer. Nothing is
 * installed before the user has read what the plugin asks.
 */
@Component({
  selector: 'tb-plugins-page',
  imports: [NgTemplateOutlet, TrPipe, TbSwitch, TbSheet, TbPluginView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './plugins.html',
})
export class PluginsPage implements OnInit {
  protected readonly host = inject(PluginHostService);
  protected readonly repos = inject(PluginRepositoriesService);
  protected readonly features = inject(ServerFeaturesService);
  /** Runs in the native client too (Thermobox-Client), unchanged. */
  protected readonly universal = isUniversal;
  private readonly toasts = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly tab = signal<Tab>(this.tabOf(this.route.snapshot.queryParamMap.get('tab')));
  protected readonly busy = signal<string | null>(null);
  protected readonly pending = signal<Pending | null>(null);
  protected readonly confirming = signal(false);
  protected readonly newRepo = signal('');
  protected readonly removing = signal<InstalledPlugin | null>(null);
  protected readonly removeOpen = signal(false);

  protected readonly updates = computed(() => {
    this.repos.repositories();
    this.host.installed();
    return this.repos.updates();
  });
  // Filters of the lists: a category, words, this system only
  protected readonly category = signal<PluginCategory | 'all'>('all');
  protected readonly query = signal('');
  protected readonly hereOnly = signal(false);
  protected readonly categories = CATEGORIES;
  protected readonly categoryLabel = categoryLabel;
  protected readonly categoriesOf = categoriesOf;
  protected readonly filtering = computed(() => this.category() !== 'all' || !!this.query().trim() || this.hereOnly());

  /** The plugins installed that the filters keep. */
  protected readonly shownInstalled = computed(() => (this.host.installed() ?? []).filter((p) => this.matches(p.manifest)));
  /** The repositories, each with the plugins the filters keep. */
  protected readonly shownRepositories = computed(() =>
    this.repos.repositories().map((r) => ({ repo: r, plugins: (r.index?.plugins ?? []).filter((e) => this.matches(e)) })),
  );

  protected readonly hasBrowseMatch = computed(() => this.shownRepositories().some((r) => r.plugins.length > 0));

  protected readonly label = permissionLabel;
  /** « Windows uniquement »…, null for every system. */
  protected readonly platforms = platformsText;

  ngOnInit(): void {
    if (this.host.on()) void this.repos.readAll();
  }

  protected turnOn(): void {
    this.host.setSupport(true);
    void this.repos.readAll();
  }

  private matches(m: Filterable): boolean {
    const c = this.category();
    if (c !== 'all' && !categoriesOf(m).includes(c)) return false;
    if (this.hereOnly() && !this.host.runsHere(m)) return false;
    const words = this.query().trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const text = [m.name, m.description, m.author, m.id, ...categoriesOf(m).flatMap((x) => [categoryLabel(x).label, categoryLabel(x).one])].join(' ').toLocaleLowerCase();
    return words.every((w) => text.includes(w));
  }

  protected clearFilters(): void {
    this.category.set('all');
    this.query.set('');
    this.hereOnly.set(false);
  }

  /** The repositories read again: their plugins, the updates of those installed. */
  protected async reload(): Promise<void> {
    if (this.busy() === 'reload') return;
    this.busy.set('reload');
    try {
      await this.repos.readAll();
      const failed = this.repos.repositories().filter((r) => r.error);
      if (failed.length) this.toasts.error($localize`Dépôt illisible`, failed.map((r) => `${r.index?.name ?? r.url} : ${r.error}`).join('\n'));
      else this.toasts.info($localize`Liste des plugins à jour`);
    } finally {
      this.busy.set(null);
    }
  }

  private tabOf(t: string | null): Tab {
    return t === 'browse' || t === 'repositories' || t === 'server' ? t : 'installed';
  }

  protected show(t: Tab): void {
    this.tab.set(t);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: t === 'installed' ? null : t }, replaceUrl: true });
  }

  /** Pictures of the archives, read once per plugin installed (not at every redraw). */
  private readonly pictures = new WeakMap<InstalledPlugin, { icon: string | null; banner: string | null }>();

  private picturesOf(p: InstalledPlugin): { icon: string | null; banner: string | null } {
    let x = this.pictures.get(p);
    if (!x) {
      x = { icon: dataUrl(p, p.manifest.icon), banner: dataUrl(p, p.manifest.banner) };
      this.pictures.set(p, x);
    }
    return x;
  }

  protected iconOf(p: InstalledPlugin): string | null {
    return this.picturesOf(p).icon;
  }

  protected bannerOf(p: InstalledPlugin): string | null {
    return this.picturesOf(p).banner;
  }

  protected readonly officialAuthor = OFFICIAL_AUTHOR;
  protected readonly officialRepository = OFFICIAL_REPOSITORY;
  /** The banner of the plugin about to be installed. */
  protected readonly pendingBanner = computed(() => {
    const p = this.pending();
    return p ? dataUrl(p.pkg, p.pkg.manifest.banner) : null;
  });

  /** Made by ThermoBox and installed from the official repository. */
  protected verifiedInstalled(p: InstalledPlugin): boolean {
    return p.source === OFFICIAL_REPOSITORY && p.manifest.author === OFFICIAL_AUTHOR;
  }

  protected installedVersion(id: string): string | null {
    return this.host.installed()?.find((p) => p.manifest.id === id)?.manifest.version ?? null;
  }

  protected newer(entry: RepositoryPlugin): boolean {
    const v = this.installedVersion(entry.id);
    return v != null && compareSemver(entry.version, v) > 0;
  }

  protected settingsOf(id: string) {
    return this.host.panels().filter((p) => p.plugin === id && p.slot === 'settings');
  }

  // ---------------------------------------------------------------- installing

  protected async pickArchive(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.busy.set('archive');
    try {
      this.ask(await this.repos.open(file), 'archive');
    } catch (e) {
      this.toasts.error($localize`Archive refusée`, errorMessage(e));
    } finally {
      this.busy.set(null);
    }
  }

  protected async fromRepository(entry: RepositoryPlugin, repo: string): Promise<void> {
    if (!this.host.runsHere(entry)) {
      this.toasts.error($localize`${entry.name} n'est pas fait pour ce système (${platformsText(entry.platforms)})`);
      return;
    }
    const old = this.repos.needsClient(entry.minClient);
    if (old) {
      this.toasts.error($localize`${entry.name} demande le client ${old} ou plus récent`);
      return;
    }
    this.busy.set(entry.id);
    try {
      this.ask(await this.repos.download(entry), repo);
    } catch (e) {
      this.toasts.error($localize`Installation impossible`, errorMessage(e));
    } finally {
      this.busy.set(null);
    }
  }

  private ask(pkg: PluginPackage, source: string): void {
    if (!this.host.runsHere(pkg.manifest)) {
      this.toasts.error($localize`${pkg.manifest.name} n'est pas fait pour ce système (${platformsText(pkg.manifest.platforms)})`);
      return;
    }
    const old = this.repos.needsClient(pkg.manifest.minClient);
    if (old) {
      this.toasts.error($localize`${pkg.manifest.name} demande le client ${old} ou plus récent`);
      return;
    }
    const before = this.host.installed()?.find((p) => p.manifest.id === pkg.manifest.id)?.manifest ?? null;
    this.pending.set({ pkg, source, before });
    this.confirming.set(true);
  }

  /** Permissions an update asks that the version installed did not. */
  protected added(p: Pending): PluginPermission[] {
    const had = new Set(p.before?.permissions ?? []);
    return p.before ? (p.pkg.manifest.permissions ?? []).filter((x) => !had.has(x)) : [];
  }

  protected async accept(): Promise<void> {
    const p = this.pending();
    if (!p) return;
    this.busy.set('install');
    try {
      await this.repos.install(p.pkg, p.source);
      this.toasts.info(p.before ? $localize`${p.pkg.manifest.name} mis à jour (${p.pkg.manifest.version})` : $localize`${p.pkg.manifest.name} installé`);
      this.confirming.set(false);
      this.pending.set(null);
      this.show('installed');
    } catch (e) {
      this.toasts.error($localize`Installation impossible`, errorMessage(e));
    } finally {
      this.busy.set(null);
    }
  }

  // ---------------------------------------------------------------- installed plugins

  protected async toggle(p: InstalledPlugin, on: boolean): Promise<void> {
    try {
      await this.host.setEnabled(p.manifest.id, on);
    } catch (e) {
      this.toasts.error($localize`Changement impossible`, errorMessage(e));
    }
  }

  protected askRemove(p: InstalledPlugin): void {
    this.removing.set(p);
    this.removeOpen.set(true);
  }

  protected async remove(): Promise<void> {
    const p = this.removing();
    if (!p) return;
    await this.host.remove(p.manifest.id);
    this.removeOpen.set(false);
    this.toasts.info($localize`${p.manifest.name} supprimé`);
  }

  /** The parts of the server's plugins, with their state on this device. */
  protected readonly serverParts = computed(() =>
    (this.host.serverParts() ?? []).map((part) => {
      const mine = this.host.installed()?.find((x) => x.manifest.id === part.id) ?? null;
      return { part, mine: mine && isServerPart(mine) ? mine : null, other: mine && !isServerPart(mine) ? mine : null };
    }),
  );

  protected acceptServer(on: boolean): void {
    this.host.setServerAccepted(on);
  }

  protected sourceLabel(source: string): string {
    if (source === 'archive') return $localize`Archive`;
    if (source.startsWith('server:')) return $localize`Plugin du serveur`;
    const r = this.repos.repositories().find((x) => x.url === source);
    return r?.index?.name ?? (r?.official ? $localize`Dépôt officiel` : source);
  }

  // ---------------------------------------------------------------- repositories

  protected async addRepository(e: Event): Promise<void> {
    e.preventDefault();
    try {
      await this.repos.add(this.newRepo());
      this.newRepo.set('');
    } catch (err) {
      this.toasts.error($localize`Dépôt refusé`, errorMessage(err));
    }
  }
}
