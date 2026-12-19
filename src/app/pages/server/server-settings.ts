import { ChangeDetectionStrategy, Component, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';

import { errorMessage } from '../../core/api.config';
import { ToastService } from '../../core/messages';
import { UnitService, parseNumber } from '../../core/unit';
import { TemperatureLimits } from '../../models/models';
import { ABSOLUTE_LIMITS, ServerFeaturesService } from '../../services/server-features.service';
import { ServerSource, ServerSourceService } from '../../services/server-source.service';
import { TrPipe } from '../../ui/tr.pipe';

/**
 * The settings of the server itself (ADMIN, 26.12): its name, its logo, where its sources are (a fork,
 * 27.1), and the temperatures it accepts (setpoints, measurements). A tab of the Serveur page.
 */
let next = 0;

@Component({
  selector: 'tb-server-settings',
  imports: [TrPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="tb-panel tb-server-settings" (submit)="save($event)">
      <div class="tb-prefs">
        @if (features.nameable()) {
          <div class="tb-pref tb-setting">
            <span class="tb-section-icon"><i class="pi pi-tag"></i></span>
            <div class="tb-pref-text">
              <label i18n [for]="nameId"><strong>Nom du serveur</strong></label>
              <span i18n class="tb-muted">Affiché à la place de son adresse dans les comptes, sur la page de connexion, dans le titre de la fenêtre et les notifications. Vide : son adresse.</span>
              @if (nameError(); as e) { <span class="tb-field-error">{{ e }}</span> }
            </div>
            <div class="tb-setting-control">
              <input [id]="nameId" class="tb-input" maxlength="60" autocomplete="off" i18n-placeholder placeholder="Ex. : Siège social, Maison…"
                     [value]="name()" (input)="name.set($any($event.target).value)" />
            </div>
          </div>
        }
        <div class="tb-pref tb-setting">
          <span class="tb-section-icon tb-server-logo-preview">
            @if (features.logo(); as l) { <img [src]="l" i18n-alt alt="Logo du serveur" /> } @else { <i class="pi pi-server"></i> }
          </span>
          <div class="tb-pref-text">
            <strong i18n>Logo</strong>
            <span i18n class="tb-muted">{{ logoSource() }} Affiché à côté du serveur dans les comptes. PNG, JPEG, GIF ou SVG, 5 Mo au plus.</span>
          </div>
          <div class="tb-setting-control">
            @if (features.info()?.logoSource === 'custom') {
              <button i18n type="button" class="tb-btn tb-flat" [disabled]="logoSaving()" (click)="resetLogo()">Automatique</button>
            }
            <label i18n class="tb-btn tb-tonal" [class.tb-disabled]="logoSaving()">
              <i class="pi pi-upload"></i>Changer
              <input type="file" accept="image/png,image/jpeg,image/gif,image/svg+xml" hidden [disabled]="logoSaving()" (change)="changeLogo($event)" />
            </label>
          </div>
        </div>
        <!-- AGPL-3.0: a server running a fork gives the address of that fork (ThermoBox 27.1) -->
        @if (features.has('source-code')) {
          <div class="tb-pref tb-setting">
            <span class="tb-section-icon"><i class="pi pi-code"></i></span>
            <div class="tb-pref-text">
              <label i18n [for]="sourceId"><strong>Sources du serveur</strong></label>
              <span i18n class="tb-muted">ThermoBox est sous licence AGPL 3.0 : chaque utilisateur peut obtenir les sources du serveur qu'il utilise. S'il fait tourner un fork, donnez son adresse et ce qu'il change. Vide : le dépôt d'où vient cette version.</span>
              @if (source(); as src) {
                <span class="tb-muted">{{ sourceOrigin(src.origin) }} <a [href]="src.url" target="_blank" rel="noopener">{{ src.url }}</a></span>
              }
              @if (sourceError(); as e) { <span class="tb-field-error">{{ e }}</span> }
            </div>
            <div class="tb-setting-control tb-setting-stack">
              <input [id]="sourceId" class="tb-input" type="url" maxlength="300" autocomplete="off" placeholder="https://github.com/…/ThermoBox"
                     [value]="sourceUrl()" (input)="sourceUrl.set($any($event.target).value)" />
              <input class="tb-input" maxlength="500" autocomplete="off" i18n-placeholder placeholder="Ce que le fork change (facultatif)"
                     i18n-aria-label aria-label="Ce que le fork change" [value]="sourceNote()" (input)="sourceNote.set($any($event.target).value)" />
            </div>
          </div>
        }
        <div class="tb-pref tb-setting">
          <span class="tb-section-icon"><i class="pi pi-sliders-h"></i></span>
          <div class="tb-pref-text">
            <strong i18n>Températures acceptées</strong>
            <span i18n class="tb-muted">Une consigne hors de ces bornes est refusée ; une mesure hors bornes est prise pour une erreur de capteur et ignorée.</span>
            <button i18n type="button" class="tb-link-btn" [disabled]="saving()" (click)="resetLimits()">Valeurs par défaut</button>
            @if (limitsError(); as e) { <span class="tb-field-error">{{ e }}</span> }
          </div>
          <div class="tb-setting-control tb-limits">
            @for (l of limitRows; track l.key) {
              <span class="tb-limits-label">{{ l.label }}</span>
              <input class="tb-input" type="number" inputmode="decimal" step="0.5" [value]="limitValue(l.key, 'min')" (input)="setLimit(l.key, 'min', $event)" [attr.aria-label]="l.label + (' minimale' | tr)" />
              <span class="tb-muted" aria-hidden="true">–</span>
              <input class="tb-input" type="number" inputmode="decimal" step="0.5" [value]="limitValue(l.key, 'max')" (input)="setLimit(l.key, 'max', $event)" [attr.aria-label]="l.label + (' maximale' | tr)" />
              <span class="tb-muted">{{ unit.symbol() }}</span>
            }
          </div>
        </div>
      </div>
      <!-- One save for the whole card, once something changed -->
      @if (changed()) {
        <div class="tb-setting-bar" role="status">
          <span i18n class="tb-muted">Modifications non enregistrées</span>
          <button i18n type="button" class="tb-btn tb-flat" [disabled]="saving()" (click)="cancel()">Annuler</button>
          <button i18n type="submit" class="tb-btn" [disabled]="saving()"><i class="pi pi-check"></i>Enregistrer</button>
        </div>
      }
    </form>
  `,
})
export class ServerSettings {
  protected readonly features = inject(ServerFeaturesService);
  protected readonly unit = inject(UnitService);
  private readonly toasts = inject(ToastService);

  protected readonly logoSaving = signal(false);
  /** Its own (the page and the assistant of a new server may show it at once). */
  protected readonly nameId = `tb-server-name-${++next}`;

  /** The name being typed; follows the server's until edited. */
  protected readonly name = linkedSignal(() => this.features.name() ?? '');
  protected readonly nameError = signal<string | null>(null);
  protected readonly nameChanged = computed(() => this.name().trim().replace(/\s+/g, ' ') !== (this.features.name() ?? ''));

  // The sources (AGPL-3.0): what an ADMIN set, typed until saved
  private readonly sources = inject(ServerSourceService);
  protected readonly source = signal<ServerSource | null>(null);
  protected readonly sourceId = `tb-server-source-${next}`;
  protected readonly sourceUrl = linkedSignal(() => (this.source()?.origin === 'admin' ? this.source()!.url : ''));
  protected readonly sourceNote = linkedSignal(() => (this.source()?.origin === 'admin' ? this.source()!.note ?? '' : ''));
  protected readonly sourceError = signal<string | null>(null);
  protected readonly sourceChanged = computed(() => {
    const src = this.source();
    if (!src) return false;
    const url = src.origin === 'admin' ? src.url : '';
    const note = src.origin === 'admin' ? src.note ?? '' : '';
    return this.sourceUrl().trim().replace(/\/+$/, '') !== url || this.sourceNote().trim() !== note;
  });

  protected sourceOrigin(o: string): string {
    return ({ admin: $localize`Donnée par un administrateur :`, environment: $localize`Donnée par THERMOBOX_SOURCE_URL :`, build: $localize`Celle de cette version :` } as Record<string, string>)[o] ?? '';
  }

  constructor() {
    effect(() => {
      if (!this.features.has('source-code')) return;
      untracked(() => this.sources.read().then((x) => this.source.set(x), () => this.source.set(null)));
    });
  }

  protected readonly logoSource = computed(
    () => ({ custom: $localize`Choisi par un administrateur.`, site: $localize`Celui du site du serveur.`, default: $localize`Celui de ThermoBox.` })[this.features.info()?.logoSource ?? 'default'] ?? '',
  );

  protected readonly limitRows: { key: keyof TemperatureLimits; label: string }[] = [
    { key: 'setpoint', label: $localize`Consigne` },
    { key: 'measurement', label: $localize`Mesure` },
  ];
  /** Typed values (in the unit shown), until saved. */
  private readonly typed = signal<Partial<Record<`${keyof TemperatureLimits}.${'min' | 'max'}`, number | null>>>({});
  protected readonly limitsError = signal<string | null>(null);
  protected readonly limitsChanged = computed(() => Object.keys(this.typed()).length > 0);

  protected limitValue(k: keyof TemperatureLimits, b: 'min' | 'max'): string {
    const t = this.typed()[`${k}.${b}`];
    if (t !== undefined) return t == null ? '' : String(t);
    const c = this.features.limits()?.[k][b];
    return c == null ? '' : String(Math.round(this.unit.fromCelsius(c) * 10) / 10);
  }

  protected setLimit(k: keyof TemperatureLimits, b: 'min' | 'max', e: Event): void {
    const v = parseNumber((e.target as HTMLInputElement).value);
    this.typed.update((t) => ({ ...t, [`${k}.${b}`]: v }));
    this.limitsError.set(null);
  }

  protected readonly saving = signal(false);
  /** Something typed and not saved yet (the assistant of a new server saves it on « Suivant »). */
  readonly changed = computed(() => (this.features.nameable() && this.nameChanged()) || this.limitsChanged() || this.sourceChanged());

  /** The name and the temperatures typed, back to what the server has. */
  protected cancel(): void {
    this.name.set(this.features.name() ?? '');
    this.typed.set({});
    this.source.set(this.source() ? { ...this.source()! } : null);
    this.sourceError.set(null);
    this.nameError.set(null);
    this.limitsError.set(null);
  }

  /** Saves what changed: the name, the temperatures. false: refused (the error is shown). */
  async save(e?: Event): Promise<boolean> {
    e?.preventDefault();
    this.nameError.set(null);
    this.limitsError.set(null);
    let limits: TemperatureLimits | null = null;
    if (this.limitsChanged()) {
      limits = this.typedLimits();
      if (!limits) return false;
    }
    this.saving.set(true);
    try {
      if (this.features.nameable() && this.nameChanged()) {
        try {
          await this.features.setName(this.name());
        } catch (err) {
          this.nameError.set(errorMessage(err));
          return false;
        }
      }
      if (this.sourceChanged()) {
        try {
          const url = this.sourceUrl().trim();
          this.source.set(url ? await this.sources.set(url, this.sourceNote().trim() || null) : await this.sources.reset());
        } catch (err) {
          this.sourceError.set(errorMessage(err));
          return false;
        }
      }
      if (limits) {
        try {
          await this.features.saveLimits(limits);
          this.typed.set({});
        } catch (err) {
          this.limitsError.set(errorMessage(err));
          return false;
        }
      }
      this.toasts.info($localize`Réglages du serveur enregistrés`);
      return true;
    } finally {
      this.saving.set(false);
    }
  }

  /** The limits with what was typed, checked; null (and the error shown) when they are wrong. */
  private typedLimits(): TemperatureLimits | null {
    const current = this.features.limits();
    if (!current) return null;
    const limits = structuredClone(current);
    for (const [path, v] of Object.entries(this.typed())) {
      const [k, b] = path.split('.') as [keyof TemperatureLimits, 'min' | 'max'];
      if (v == null) {
        this.limitsError.set($localize`Chaque borne doit être un nombre`);
        return null;
      }
      limits[k][b] = this.unit.inputToCelsius(v);
    }
    for (const l of this.limitRows) {
      if (limits[l.key].min >= limits[l.key].max) {
        this.limitsError.set($localize`${l.label} : le minimum doit être plus bas que le maximum`);
        return null;
      }
      if (limits[l.key].min < ABSOLUTE_LIMITS.min || limits[l.key].max > ABSOLUTE_LIMITS.max) {
        this.limitsError.set($localize`Les bornes restent entre ${this.unit.withSymbol(ABSOLUTE_LIMITS.min)} et ${this.unit.withSymbol(ABSOLUTE_LIMITS.max)}`);
        return null;
      }
    }
    return limits;
  }

  protected async resetLimits(): Promise<void> {
    this.saving.set(true);
    try {
      await this.features.resetLimits();
      this.typed.set({});
      this.limitsError.set(null);
      this.toasts.info('Températures acceptées : valeurs par défaut');
    } catch (err) {
      this.toasts.error('Réglage non enregistré', errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  protected async changeLogo(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return this.toasts.error('Logo trop lourd', '5 Mo au plus');
    this.logoSaving.set(true);
    try {
      await this.features.setLogo(file);
      this.toasts.info('Logo du serveur changé');
    } catch (err) {
      this.toasts.error('Logo non enregistré', errorMessage(err));
    } finally {
      this.logoSaving.set(false);
    }
  }

  protected async resetLogo(): Promise<void> {
    this.logoSaving.set(true);
    try {
      await this.features.resetLogo();
      this.toasts.info('Logo automatique');
    } catch (err) {
      this.toasts.error('Logo non enregistré', errorMessage(err));
    } finally {
      this.logoSaving.set(false);
    }
  }
}
