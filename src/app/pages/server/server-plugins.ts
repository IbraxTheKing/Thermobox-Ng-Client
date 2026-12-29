import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';

import { errorMessage } from '../../core/api.config';
import { clockTime, ddmmAtHHmm, parseDate } from '../../core/dates';
import { locale } from '../../core/i18n';
import { ConfirmService, ToastService } from '../../core/messages';
import { PluginEngineVersion, ServerPlugin, ServerPluginLog, ServerPluginSetting, ServerPluginsService } from '../../services/server-plugins.service';
import { TbSwitch } from '../../ui/controls';
import { ServerFeaturesService } from '../../services/server-features.service';
import { TbSheet } from '../../ui/sheet';
import { TrPipe } from '../../ui/tr.pipe';

/** What a permission of a server plugin allows, for the administrator. */
function permissionText(key: string): { label: string; icon: string; risky: boolean } {
  switch (key) {
    case 'rooms.read':
      return { label: $localize`Lire les bâtiments, étages et salles`, icon: 'pi-building', risky: false };
    case 'climate.read':
      return { label: $localize`Lire les températures et les consignes`, icon: 'pi-chart-line', risky: false };
    case 'storage':
      return { label: $localize`Garder des données dans ses propres tables`, icon: 'pi-database', risky: false };
    case 'network':
      return { label: $localize`Aller sur Internet (les sites listés uniquement)`, icon: 'pi-globe', risky: true };
    case 'tasks':
      return { label: $localize`Lancer des tâches à intervalle régulier`, icon: 'pi-clock', risky: false };
    case 'routes':
      return { label: $localize`Répondre aux clients (ses propres adresses de l'API)`, icon: 'pi-arrows-h', risky: false };
    case 'client':
      return { label: $localize`Envoyer une partie aux clients qui acceptent les plugins du serveur`, icon: 'pi-desktop', risky: false };
    default:
      return { label: key, icon: 'pi-question-circle', risky: true };
  }
}

/**
 * Serveur › Plugins serveur (ADMIN): the plugins of the server (JavaScript in a sandbox of the
 * server: wiki « Plugins serveur »). An archive sent waits for approval, showing all it asks
 * (what is new for an update); approved, it runs with exactly that. Its settings, its log, its
 * removal (its tables too, if asked) here.
 */
@Component({
  selector: 'tb-server-plugins',
  imports: [TrPipe, TbSwitch, TbSheet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (features.has('plugin-engine')) {
      <section class="tb-panel tb-splugins" aria-labelledby="tb-engine-title">
        <div class="tb-splugins-head">
          <div>
            <h2 class="tb-pref-heading" id="tb-engine-title">PluginEngine</h2>
            <p i18n class="tb-muted">Le support des plugins du serveur : un paquet à part, installé seulement si vous en voulez. Sans lui, le serveur reste plus léger et aucun plugin ne peut y tourner.</p>
          </div>
          @if (store.engine(); as e) {
            @if (e.installing) {
              <button type="button" class="tb-btn tb-busy" disabled>{{ 'Installation…' | tr }}</button>
            } @else if (e.running) {
              <button i18n type="button" class="tb-btn tb-flat tb-danger" (click)="engineOpen.set(true)"><i class="pi pi-trash"></i>Retirer</button>
            } @else if (e.allowed) {
              <button type="button" class="tb-btn" [class.tb-busy]="busy() === 'engine'" [disabled]="busy() === 'engine'" (click)="installEngine()">
                <i class="pi pi-download"></i>{{ 'Installer PluginEngine' | tr }}
              </button>
            }
          }
        </div>
        @if (store.engine(); as e) {
          @if (e.installing) {
            <progress class="tb-engine-progress" [attr.value]="e.total ? e.downloaded : null" [attr.max]="e.total || null" i18n-aria-label aria-label="Installation de PluginEngine"></progress>
            @if (e.total) { <p class="tb-muted">{{ mb(e.downloaded) }} / {{ mb(e.total) }}</p> }
          } @else if (e.running) {
            <p class="tb-splugin-line">
              <span i18n class="tb-tag tb-tag-success"><i class="pi pi-play"></i>En marche</span>
              <span class="tb-muted">{{ e.version }}@if (e.size) { · {{ mb(e.size) }} }@if (e.installedBy) { · <ng-container i18n>installé par {{ e.installedBy }}</ng-container> }</span>
            </p>
          } @else if (!e.allowed) {
            <p i18n class="tb-plugin-error"><i class="pi pi-exclamation-triangle"></i> Les plugins sont coupés sur ce serveur (THERMOBOX_PLUGINS=false) : PluginEngine ne peut pas être installé d'ici.</p>
          } @else if (e.fileReady) {
            <p i18n class="tb-muted"><i class="pi pi-file"></i> Le fichier PluginEngine.jar déposé sur le serveur sera utilisé.</p>
          } @else {
            <p i18n class="tb-muted">Téléchargé par le serveur depuis la release ThermoBox {{ e.serverVersion }} (environ 40 Mo), vérifié puis essayé. Sans Internet : déposez PluginEngine.jar dans {{ e.folder }} sur le serveur.</p>
          }
          @if (e.error && !e.installing) { <p class="tb-plugin-error"><i class="pi pi-exclamation-triangle"></i> {{ e.error }}</p> }
          @if (e.allowed && !e.installing && features.has('plugin-engine-versions')) {
            @if (versions(); as list) {
              <ul class="tb-engine-versions">
                @for (v of list; track v.version) {
                  <li>
                    <div>
                      <strong>{{ v.version }}</strong>
                      <span class="tb-muted">{{ versionAbout(v) }}</span>
                      @if (v.blockers.length) {
                        <span i18n class="tb-field-error">Incompatible avec {{ blockers(v) }} : mettez ce plugin à jour ou désactivez-le d'abord.</span>
                      } @else if (v.reason) {
                        <span i18n class="tb-field-error">Demande un serveur ThermoBox plus récent.</span>
                      }
                    </div>
                    @if (v.installed) {
                      <span i18n class="tb-tag tb-tag-success"><i class="pi pi-check"></i>Installée</span>
                    } @else {
                      <button i18n type="button" class="tb-btn tb-tonal" [disabled]="v.compatible === false || busy() === 'engine'" (click)="installVersion(v)">Installer</button>
                    }
                  </li>
                } @empty {
                  <li i18n class="tb-muted">Aucune version publiée pour l'instant.</li>
                }
              </ul>
            } @else {
              <button type="button" class="tb-text-btn" [disabled]="busy() === 'versions'" (click)="loadVersions()">
                <i class="pi" [class.pi-list]="busy() !== 'versions'" [class.pi-spinner]="busy() === 'versions'" [class.pi-spin]="busy() === 'versions'"></i><ng-container i18n>Choisir une version</ng-container>
              </button>
            }
          }
        } @else {
          <p i18n class="tb-muted">Chargement…</p>
        }
      </section>
    }

    @if (features.has('server-plugins')) {
    <section class="tb-panel tb-splugins" aria-labelledby="tb-splugins-title">
      <div class="tb-splugins-head">
        <div>
          <h2 i18n class="tb-pref-heading" id="tb-splugins-title">Plugins serveur</h2>
          <p i18n class="tb-muted">
            Des fonctions ajoutées au serveur sans toucher à son code : chaque plugin tourne isolé, ne peut ni modifier ni supprimer les données
            de ThermoBox, et n'a que les permissions que vous approuvez.
          </p>
        </div>
        <label class="tb-btn" [class.tb-busy]="busy() === 'upload'">
          <i class="pi pi-upload"></i><ng-container i18n>Envoyer une archive…</ng-container>
          <input #file type="file" accept=".tbsplugin,.zip" hidden (change)="upload(file)" />
        </label>
      </div>
      @if (!store.active()) {
        <p i18n class="tb-plugin-error"><i class="pi pi-exclamation-triangle"></i> Les plugins sont coupés sur ce serveur (THERMOBOX_PLUGINS=false) : ils restent installés mais ne tournent pas.</p>
      }
      @if (store.error(); as e) {
        <p class="tb-plugin-error"><i class="pi pi-exclamation-triangle"></i> {{ e }}</p>
      }
    </section>

    @let list = store.plugins();
    @if (list === null) {
      <p i18n class="tb-muted">Chargement…</p>
    } @else if (!list.length) {
      <div class="tb-empty">
        <span class="tb-empty-icon"><i class="pi pi-server"></i></span>
        <strong i18n>Aucun plugin sur ce serveur</strong>
        <span i18n>Envoyez une archive .tbsplugin : rien ne tourne avant que vous ayez approuvé ce qu'elle demande.</span>
      </div>
    }
    @for (p of list ?? []; track p.id) {
      <article class="tb-card tb-plugin-card tb-splugin" [class.tb-plugin-off]="p.installed && !p.enabled">
        <div class="tb-plugin-card-head">
          <span class="tb-plugin-icon tb-plugin-icon-none"><i class="pi pi-server"></i></span>
          <div class="tb-plugin-card-text">
            <strong>{{ p.name }} @if (p.version) { <span class="tb-muted">{{ p.version }}</span> }</strong>
            <span class="tb-muted">{{ p.id }}@if (p.author) { · {{ p.author }} }@if (p.license) { · {{ p.license }} }</span>
            <span class="tb-plugin-meta">
              @if (!p.installed) {
                <span i18n class="tb-tag tb-tag-warning"><i class="pi pi-hourglass"></i>En attente d'approbation</span>
              } @else if (p.running) {
                <span i18n class="tb-tag tb-tag-success"><i class="pi pi-play"></i>En marche</span>
              } @else if (p.enabled) {
                <span i18n class="tb-tag tb-tag-warning"><i class="pi pi-exclamation-triangle"></i>Arrêté</span>
              } @else {
                <span i18n class="tb-tag"><i class="pi pi-pause"></i>Désactivé</span>
              }
              @if (p.clientPart) { <span i18n class="tb-plugin-kind"><i class="pi pi-desktop"></i>Partie client</span> }
            </span>
          </div>
          @if (p.installed) {
            <tb-switch [checked]="p.enabled" [disabled]="busy() === p.id" (checkedChange)="enable(p, $event)" [label]="p.enabled ? ('Désactiver' | tr) : ('Activer' | tr)" />
          }
        </div>
        @if (p.description) { <p class="tb-plugin-desc">{{ p.description }}</p> }
        @if (p.error) { <p class="tb-plugin-error"><i class="pi pi-exclamation-triangle"></i> {{ p.error }}</p> }

        @if (p.pending; as w) {
          <div class="tb-splugin-pending">
            <strong>
              @if (p.installed) { {{ 'Nouvelle version' | tr }} {{ w.version }} } @else { {{ 'Ce plugin demande' | tr }} }
            </strong>
            <ul class="tb-plugin-confirm-perms">
              @for (perm of w.permissions; track perm.key) {
                <li [class.tb-plugin-risky]="text(perm.key).risky" [class.tb-plugin-new]="perm.new && p.installed">
                  <i class="pi {{ text(perm.key).icon }}"></i><span>{{ text(perm.key).label }}</span>
                  @if (perm.new && p.installed) { <span i18n class="tb-tag tb-tag-warning">Nouveau</span> }
                </li>
              } @empty {
                <li i18n><i class="pi pi-check"></i><span>Aucune permission : il ne fait que s'exécuter, isolé</span></li>
              }
            </ul>
            @if (w.network.length) {
              <p class="tb-splugin-line"><i class="pi pi-globe"></i> <span i18n>Sites :</span>
                @for (h of w.network; track h.key) { <code [class.tb-plugin-new]="h.new && p.installed">{{ h.key }}</code> }
              </p>
            }
            @if (w.tables.length) {
              <p class="tb-splugin-line"><i class="pi pi-database"></i> <span i18n>Ses tables :</span>
                @for (t of w.tables; track t.name) { <code [title]="columns(t.columns)">{{ t.physical }}</code> }
              </p>
            }
            @for (warning of w.warnings; track warning) {
              <p class="tb-plugin-error"><i class="pi pi-exclamation-triangle"></i> {{ warning }}</p>
            }
            <p class="tb-muted tb-splugin-sha">SHA-256 {{ w.sha256.slice(0, 16) }}…</p>
            <div class="tb-actions">
              <button i18n type="button" class="tb-btn tb-flat" [disabled]="busy() === p.id" (click)="reject(p)">Refuser</button>
              <button type="button" class="tb-btn" [class.tb-busy]="busy() === p.id" [disabled]="busy() === p.id" (click)="approve(p)">
                <i class="pi pi-check"></i>{{ p.installed ? ('Approuver la mise à jour' | tr) : ('Approuver et démarrer' | tr) }}
              </button>
            </div>
          </div>
        }

        @if (p.installed) {
          <div class="tb-plugin-perms">
            @for (perm of p.permissions; track perm.key) {
              <span class="tb-tag" [class.tb-tag-warning]="text(perm.key).risky" [title]="text(perm.key).label"><i class="pi {{ text(perm.key).icon }}"></i>{{ perm.key }}</span>
            } @empty {
              <span i18n class="tb-tag">Aucune permission</span>
            }
            @for (h of p.network; track h) { <span class="tb-tag"><i class="pi pi-globe"></i>{{ h }}</span> }
          </div>
          @if (p.tasks.length || p.routes.length) {
            <p class="tb-muted tb-splugin-line">
              @for (t of p.tasks; track t.name) { <span class="tb-splugin-chip"><i class="pi pi-clock"></i>{{ t.name }} · {{ every(t.minutes) }}</span> }
              @for (r of p.routes; track r) { <code>{{ r }}</code> }
            </p>
          }
          @if (p.settings.length) {
            <form class="tb-splugin-settings" (submit)="$event.preventDefault(); saveSettings(p)">
              @for (s of p.settings; track s.key) {
                @if (s.type === 'boolean') {
                  <div class="tb-switch-row tb-field">
                    <tb-switch [checked]="boolValue(p, s)" (checkedChange)="edit(p, s, $event)" [label]="s.label" />
                    <span class="tb-switch-text">{{ s.label }}</span>
                  </div>
                } @else {
                  <label class="tb-field">
                    <span>{{ s.label }}@if (s.secret && s.set) { <span i18n class="tb-muted"> (enregistré, laissez vide pour le garder)</span> }</span>
                    @if (s.type === 'text') {
                      <textarea class="tb-input" rows="3" [value]="shown(p, s)" (input)="edit(p, s, $any($event.target).value)"></textarea>
                    } @else {
                      <input class="tb-input" [type]="s.secret ? 'password' : s.type === 'number' || s.type === 'integer' ? 'number' : 'text'"
                             [attr.step]="s.type === 'integer' ? 1 : 'any'" [placeholder]="placeholder(s)" [value]="shown(p, s)" autocomplete="off"
                             (input)="edit(p, s, $any($event.target).value)" />
                    }
                    @if (s.description) { <span class="tb-field-hint">{{ s.description }}</span> }
                  </label>
                }
              }
              <div class="tb-actions">
                <button i18n type="submit" class="tb-btn tb-tonal" [disabled]="!dirty(p) || busy() === p.id"><i class="pi pi-save"></i>Enregistrer les réglages</button>
              </div>
            </form>
          }
          <div class="tb-actions">
            <button type="button" class="tb-btn tb-flat" (click)="toggleLogs(p)"><i class="pi pi-list"></i>{{ logsOf() === p.id ? ('Masquer le journal' | tr) : ('Journal' | tr) }}</button>
            <button i18n type="button" class="tb-btn tb-flat tb-danger" (click)="askRemove(p)"><i class="pi pi-trash"></i>Supprimer</button>
          </div>
          @if (logsOf() === p.id) {
            <ol class="tb-splugin-logs" aria-live="polite">
              @for (l of logs(); track $index) {
                <li [class]="'tb-splugin-log-' + l.level"><time>{{ when(l.at) }}</time> <span>{{ l.text }}</span></li>
              } @empty {
                <li i18n class="tb-muted">Rien dans le journal.</li>
              }
            </ol>
          }
        }
      </article>
    }

    }

    <tb-sheet [(open)]="engineOpen" i18n-title title="Retirer PluginEngine" [width]="440">
      <p i18n>Les plugins du serveur s'arrêtent et le moteur est supprimé. Les plugins, leurs réglages et leurs données sont gardés : ils repartent si vous le réinstallez.</p>
      <div class="tb-actions">
        <button i18n type="button" class="tb-btn tb-flat" (click)="engineOpen.set(false)">Annuler</button>
        <button i18n type="button" class="tb-btn tb-danger" [disabled]="busy() === 'engine'" (click)="removeEngine()"><i class="pi pi-trash"></i>Retirer</button>
      </div>
    </tb-sheet>

    <tb-sheet [(open)]="removeOpen" i18n-title title="Supprimer le plugin serveur" [width]="440">
      @if (removing(); as p) {
        <p i18n>{{ p.name }} sera arrêté et son archive supprimée du serveur.</p>
        @if (p.tables.length) {
          <div class="tb-switch-row">
            <tb-switch [checked]="removeData()" (checkedChange)="removeData.set($event)" [label]="'Supprimer aussi ses données' | tr" />
            <span i18n class="tb-switch-text">Supprimer aussi ses données (ses {{ p.tables.length }} table(s))</span>
          </div>
          <p i18n class="tb-muted">Sans cela, ses tables restent dans la base : il les retrouve s'il est réinstallé. Rien d'autre de la base n'est touché.</p>
        }
        <div class="tb-actions">
          <button i18n type="button" class="tb-btn tb-flat" (click)="removeOpen.set(false)">Annuler</button>
          <button i18n type="button" class="tb-btn tb-danger" (click)="remove()"><i class="pi pi-trash"></i>Supprimer</button>
        </div>
      }
    </tb-sheet>
  `,
})
export class TbServerPlugins implements OnInit {
  protected readonly store = inject(ServerPluginsService);
  protected readonly features = inject(ServerFeaturesService);
  private readonly toasts = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  protected readonly busy = signal<string | null>(null);
  protected readonly logsOf = signal<string | null>(null);
  protected readonly logs = signal<ServerPluginLog[]>([]);
  protected readonly removing = signal<ServerPlugin | null>(null);
  protected readonly removeOpen = signal(false);
  protected readonly removeData = signal(false);
  /** Settings typed and not saved yet, by plugin. */
  private readonly edits = signal<Record<string, Record<string, unknown>>>({});

  protected readonly text = permissionText;

  protected readonly engineOpen = signal(false);

  ngOnInit(): void {
    void this.store.loadEngine();
    if (this.features.has('server-plugins')) void this.store.load();
  }

  protected mb(bytes: number): string {
    return $localize`${Math.max(1, Math.round(bytes / 1048576))}:n: Mo`;
  }

  /** The versions of PluginEngine that can be installed; null: not asked for. */
  protected readonly versions = signal<PluginEngineVersion[] | null>(null);

  protected async loadVersions(): Promise<void> {
    this.busy.set('versions');
    try {
      this.versions.set(await this.store.engineVersions());
    } catch (e) {
      this.toasts.error($localize`Versions indisponibles`, errorMessage(e));
    } finally {
      this.busy.set(null);
    }
  }

  protected versionAbout(v: PluginEngineVersion): string {
    const date = v.publishedAt ? parseDate(v.publishedAt) : null;
    return [
      v.server ? $localize`celle du serveur` : '',
      v.prerelease ? $localize`préversion` : '',
      date ? date.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '',
      this.mb(v.size),
    ]
      .filter((t) => t)
      .join(', ');
  }

  protected blockers(v: PluginEngineVersion): string {
    return v.blockers.map((b) => `${b.name} ${b.version}`).join(', ');
  }

  protected async installVersion(v: PluginEngineVersion): Promise<void> {
    const ok = await this.confirm.ask(
      $localize`Installer PluginEngine ${v.version}:version: ?`,
      $localize`Les plugins redémarrent. Si l'un d'eux ne repart pas, la version actuelle est remise.`,
      { confirm: $localize`Installer` },
    );
    if (!ok) return;
    this.versions.set(null);
    await this.installEngine(v.version);
  }

  protected async installEngine(version?: string): Promise<void> {
    this.busy.set('engine');
    try {
      await this.store.installEngine(version);
      const e = this.store.engine();
      if (e?.running && !e.error) {
        this.toasts.info($localize`PluginEngine installé`);
        await this.store.load();
      } else if (e?.error) this.toasts.error($localize`PluginEngine non installé`, e.error);
    } catch (e) {
      this.toasts.error($localize`PluginEngine non installé`, errorMessage(e));
    } finally {
      this.busy.set(null);
    }
  }

  protected async removeEngine(): Promise<void> {
    this.busy.set('engine');
    try {
      await this.store.removeEngine();
      this.toasts.info($localize`PluginEngine retiré : aucun plugin ne tourne plus sur le serveur`);
    } catch (e) {
      this.toasts.error($localize`PluginEngine`, errorMessage(e));
    } finally {
      this.busy.set(null);
      this.engineOpen.set(false);
    }
  }

  protected async upload(input: HTMLInputElement): Promise<void> {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    this.busy.set('upload');
    try {
      const p = await this.store.upload(await f.arrayBuffer());
      this.toasts.info($localize`${p.name} reçu : lisez ce qu'il demande, puis approuvez-le`);
    } catch (e) {
      this.toasts.error($localize`Archive refusée`, errorMessage(e));
    } finally {
      this.busy.set(null);
    }
  }

  private async run(p: ServerPlugin, work: () => Promise<unknown>, done?: string): Promise<void> {
    this.busy.set(p.id);
    try {
      await work();
      if (done) this.toasts.info(done);
    } catch (e) {
      this.toasts.error(p.name, errorMessage(e));
    } finally {
      this.busy.set(null);
    }
  }

  protected approve(p: ServerPlugin): Promise<void> {
    return this.run(p, async () => {
      const r = await this.store.approve(p.id, p.pending!.sha256, p.installed ? p.enabled : true);
      if (r.error) this.toasts.error(r.name, r.error);
    }, $localize`${p.name} approuvé`);
  }

  protected reject(p: ServerPlugin): Promise<void> {
    return this.run(p, () => this.store.reject(p.id), $localize`Archive refusée`);
  }

  protected enable(p: ServerPlugin, on: boolean): Promise<void> {
    return this.run(p, async () => {
      const r = await this.store.setEnabled(p.id, on);
      if (on && r.error) this.toasts.error(r.name, r.error);
    });
  }

  protected columns(c: Record<string, string>): string {
    return Object.entries(c).map(([k, v]) => `${k} : ${v}`).join('\n');
  }

  protected every(minutes: number): string {
    if (minutes % 1440 === 0) return $localize`tous les ${minutes / 1440}:n: j`;
    if (minutes % 60 === 0) return $localize`toutes les ${minutes / 60}:n: h`;
    return $localize`toutes les ${minutes}:n: min`;
  }

  protected when(at: string): string {
    const d = parseDate(at);
    if (!d) return at;
    return d.toDateString() === new Date().toDateString() ? clockTime(d) : ddmmAtHHmm(d);
  }

  // ---------------------------------------------------------------- settings

  protected shown(p: ServerPlugin, s: ServerPluginSetting): string {
    const e = this.edits()[p.id];
    if (e && s.key in e) return String(e[s.key] ?? '');
    return s.secret || s.value == null ? '' : String(s.value);
  }

  protected boolValue(p: ServerPlugin, s: ServerPluginSetting): boolean {
    const e = this.edits()[p.id];
    if (e && s.key in e) return e[s.key] === true;
    return (s.value ?? s.default) === true;
  }

  protected placeholder(s: ServerPluginSetting): string {
    return s.default == null ? '' : String(s.default);
  }

  protected edit(p: ServerPlugin, s: ServerPluginSetting, v: unknown): void {
    this.edits.update((all) => ({ ...all, [p.id]: { ...(all[p.id] ?? {}), [s.key]: v } }));
  }

  protected dirty(p: ServerPlugin): boolean {
    return Object.keys(this.edits()[p.id] ?? {}).length > 0;
  }

  protected saveSettings(p: ServerPlugin): Promise<void> {
    const values = { ...(this.edits()[p.id] ?? {}) };
    // A secret left empty is kept as it was
    for (const s of p.settings) if (s.secret && values[s.key] === '') delete values[s.key];
    return this.run(p, async () => {
      const r = await this.store.setSettings(p.id, values);
      this.edits.update((all) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== p.id)));
      if (r.error) this.toasts.error(r.name, r.error);
    }, $localize`Réglages enregistrés : ${p.name} redémarré`);
  }

  // ---------------------------------------------------------------- log, removal

  protected async toggleLogs(p: ServerPlugin): Promise<void> {
    if (this.logsOf() === p.id) {
      this.logsOf.set(null);
      return;
    }
    this.logsOf.set(p.id);
    this.logs.set([]);
    try {
      this.logs.set(await this.store.logs(p.id));
    } catch (e) {
      this.toasts.error(p.name, errorMessage(e));
    }
  }

  protected askRemove(p: ServerPlugin): void {
    this.removing.set(p);
    this.removeData.set(false);
    this.removeOpen.set(true);
  }

  protected async remove(): Promise<void> {
    const p = this.removing();
    if (!p) return;
    await this.run(p, () => this.store.remove(p.id, this.removeData()), $localize`${p.name} supprimé`);
    this.removeOpen.set(false);
  }
}
