import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

import { errorMessage } from '../../core/api.config';
import { ToastService } from '../../core/messages';
import { InstalledPlugin, PluginManifest, PluginPermission, RepositoryPlugin, compareSemver, permissionLabel, platformsText } from '../../plugins/plugin-model';
import { PluginPackage, dataUrl } from '../../plugins/plugin-package';
import { PluginHostService } from '../../plugins/plugin-host';
import { PluginRepositoriesService } from '../../plugins/plugin-repos';
import { TbPluginView } from '../../plugins/plugin-view';
import { TbSwitch } from '../../ui/controls';
import { TbSheet } from '../../ui/sheet';
import { TrPipe } from '../../ui/tr.pipe';

type Tab = 'installed' | 'browse' | 'repositories';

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
  imports: [TrPipe, TbSwitch, TbSheet, TbPluginView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './plugins.html',
})
export class PluginsPage implements OnInit {
  protected readonly host = inject(PluginHostService);
  protected readonly repos = inject(PluginRepositoriesService);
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
  protected readonly label = permissionLabel;
  /** « Windows uniquement »…, null for every system. */
  protected readonly platforms = platformsText;

  ngOnInit(): void {
    if (this.host.supported) void this.repos.readAll();
  }

  private tabOf(t: string | null): Tab {
    return t === 'browse' || t === 'repositories' ? t : 'installed';
  }

  protected show(t: Tab): void {
    this.tab.set(t);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: t === 'installed' ? null : t }, replaceUrl: true });
  }

  protected iconOf(p: InstalledPlugin): string | null {
    return dataUrl(p, p.manifest.icon);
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

  protected sourceLabel(source: string): string {
    if (source === 'archive') return $localize`Archive`;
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
