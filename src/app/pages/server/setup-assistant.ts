import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';

import { SetupService } from '../../core/setup';
import { AlertStore } from '../../services/alert.store';
import { ServerFeaturesService } from '../../services/server-features.service';
import { TbSheet } from '../../ui/sheet';
import { TrPipe } from '../../ui/tr.pipe';
import { TbAlertChannelSheet } from './alert-channel-sheet';
import { TbAlertRuleSheet } from './alert-rule-sheet';
import { ServerSettings } from './server-settings';
import { TbStyleSetting } from './style-setting';

type StepId = 'welcome' | 'identity' | 'style' | 'alerts' | 'end';

/**
 * The assistant of a new server (SetupService): its first ADMIN sets what everyone will see,
 * before anything else. Its name and logo, the temperatures it accepts (setpoints, measurements),
 * the Pro mode, and where the temperature alerts go. Each step is the setting of Serveur ›
 * Réglages itself (the same component: saved the same way); « Plus tard » at every step, all of it
 * there afterwards. Steps a server cannot do (before 26.12, without alerts) are left out.
 */
@Component({
  selector: 'tb-setup-assistant',
  imports: [TrPipe, RouterLink, TbSheet, ServerSettings, TbStyleSetting, TbAlertChannelSheet, TbAlertRuleSheet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tb-sheet [(open)]="shown" [title]="title()" [width]="640">
      <div class="tb-setup">
        <ol class="tb-setup-steps" i18n-aria-label aria-label="Étapes de la configuration">
          @for (s of steps(); track s; let i = $index) {
            <li [class.tb-setup-step-on]="i === index()" [class.tb-setup-step-done]="i < index()" [attr.aria-current]="i === index() ? 'step' : null">
              <span class="tb-setup-step-n">@if (i < index()) { <i class="pi pi-check"></i> } @else { {{ i + 1 }} }</span>
              <span class="tb-setup-step-label">{{ labels[s] }}</span>
            </li>
          }
        </ol>

        @switch (step()) {
          @case ('welcome') {
            <div class="tb-setup-intro">
              <span class="tb-setup-art" aria-hidden="true"><i class="pi pi-server"></i></span>
              <p i18n>En quelques étapes, règle ce que tout le monde verra sur ce serveur : son nom et son logo, les températures qu'il accepte, le mode Pro et les alertes.</p>
              <p i18n class="tb-muted">Tout se retrouve ensuite dans Serveur › Réglages : tu peux passer cette configuration et y revenir plus tard.</p>
            </div>
          }
          @case ('identity') {
            <p i18n class="tb-muted tb-setup-lead">Le nom remplace l'adresse du serveur partout (comptes, connexion, notifications). Les températures hors bornes sont refusées pour une consigne, ignorées pour une mesure.</p>
            <tb-server-settings />
          }
          @case ('style') {
            <p i18n class="tb-muted tb-setup-lead">L'apparence de ThermoBox pour tous les utilisateurs. Le mode Pro montre les salles en tableau compact, sans effets : pratique pour suivre beaucoup de salles.</p>
            <tb-style-setting />
          }
          @case ('alerts') {
            <p i18n class="tb-muted tb-setup-lead">Le serveur surveille les salles lui-même et prévient quand l'une reste trop chaude : par e-mail ou par webhook (Discord, Slack, Teams…).</p>
            <div class="tb-panel tb-setup-alerts">
              <div class="tb-prefs">
                <div class="tb-pref">
                  <span class="tb-section-icon"><i class="pi pi-send"></i></span>
                  <div class="tb-pref-text">
                    <strong i18n>Canaux</strong>
                    <span class="tb-muted">{{ channelsText() }}</span>
                  </div>
                  <button i18n type="button" class="tb-btn tb-tonal" [disabled]="!alerts.status()" (click)="channelSheet().create()"><i class="pi pi-plus"></i>Ajouter</button>
                </div>
                <div class="tb-pref">
                  <span class="tb-section-icon"><i class="pi pi-bell"></i></span>
                  <div class="tb-pref-text">
                    <strong i18n>Règles</strong>
                    <span class="tb-muted">{{ rulesText() }}</span>
                  </div>
                  <button i18n type="button" class="tb-btn tb-tonal" [disabled]="!alerts.status() || !alerts.channels().length" (click)="ruleSheet().create()"><i class="pi pi-plus"></i>Ajouter</button>
                </div>
              </div>
            </div>
          }
          @case ('end') {
            <div class="tb-setup-intro">
              <span class="tb-setup-art" aria-hidden="true"><i class="pi pi-check"></i></span>
              <p i18n>Le serveur est prêt. Prochaine étape : créer les bâtiments, les étages et les salles dans Gérer, puis inviter ou importer les autres utilisateurs.</p>
              <p i18n class="tb-muted">Ces réglages restent dans Serveur › Réglages, avec l'assistant pour les revoir.</p>
            </div>
          }
        }

        <div class="tb-actions tb-setup-actions">
          @if (step() !== 'end') {
            <button i18n type="button" class="tb-btn tb-flat tb-setup-later" (click)="later()">Plus tard</button>
          }
          @if (index() > 0) {
            <button i18n type="button" class="tb-btn tb-flat" [disabled]="busy()" (click)="go(index() - 1)"><i class="pi pi-arrow-left"></i>Précédent</button>
          }
          @if (step() === 'end') {
            <a i18n routerLink="/app/management" class="tb-btn tb-tonal" (click)="finish()"><i class="pi pi-building"></i>Gérer les salles</a>
            <button i18n type="button" class="tb-btn" (click)="finish()"><i class="pi pi-check"></i>Terminer</button>
          } @else {
            <button type="button" class="tb-btn" [disabled]="busy()" (click)="next()">
              {{ step() === 'welcome' ? ('Configurer' | tr) : ('Suivant' | tr) }}<i class="pi pi-arrow-right"></i>
            </button>
          }
        </div>
      </div>
    </tb-sheet>
    <!-- Beside the assistant, not in it: over it -->
    <tb-alert-channel-sheet />
    <tb-alert-rule-sheet />
  `,
})
export class TbSetupAssistant implements OnDestroy {
  protected readonly setup = inject(SetupService);
  protected readonly features = inject(ServerFeaturesService);
  protected readonly alerts = inject(AlertStore);

  protected readonly shown = signal(true);
  protected readonly index = signal(0);
  protected readonly busy = signal(false);

  protected readonly labels: Record<StepId, string> = {
    welcome: $localize`Bienvenue`,
    identity: $localize`Nom et températures`,
    style: $localize`Mode Pro`,
    alerts: $localize`Alertes`,
    end: $localize`Terminé`,
  };

  /** The steps this server can do. */
  protected readonly steps = computed<StepId[]>(() => {
    const v2 = this.features.v2();
    return ['welcome', ...(v2 ? (['identity'] as const) : []), 'style', ...(v2 && this.alerts.available() !== false ? (['alerts'] as const) : []), 'end'];
  });
  protected readonly step = computed<StepId>(() => this.steps()[Math.min(this.index(), this.steps().length - 1)]);
  protected readonly title = computed(() => (this.step() === 'welcome' ? $localize`Configurer le serveur` : this.labels[this.step()]));

  private readonly identity = viewChild(ServerSettings);
  protected readonly channelSheet = viewChild.required(TbAlertChannelSheet);
  protected readonly ruleSheet = viewChild.required(TbAlertRuleSheet);

  protected readonly channelsText = computed(() => {
    const n = this.alerts.channels().length;
    if (!this.alerts.status()) return this.alerts.error() ?? $localize`Chargement…`;
    if (!this.alerts.status()!.enabled) return $localize`Surveillance désactivée sur ce serveur (THERMOBOX_ALERTS=false).`;
    return n ? this.alerts.channels().map((c) => c.name).join(', ') : $localize`Où envoyer les alertes : une adresse e-mail ou un webhook. Aucun pour l'instant.`;
  });
  protected readonly rulesText = computed(() => {
    const n = this.alerts.rules().length;
    if (n) return this.alerts.rules().map((r) => r.name).join(', ');
    return this.alerts.channels().length
      ? $localize`Quand prévenir (au-dessus de la consigne, depuis combien de temps) et sur quel canal. Aucune pour l'instant.`
      : $localize`Ajoute d'abord un canal.`;
  });

  constructor() {
    this.alerts.watch();
    // Closed by its cross, Escape or the background: put off, as « Plus tard »
    effect(() => {
      // (once the sheet has gone: its closing plays)
      if (!this.shown()) untracked(() => setTimeout(() => this.setup.open() && this.setup.done(), 320));
    });
  }

  ngOnDestroy(): void {
    this.alerts.stop();
  }

  protected go(i: number): void {
    this.index.set(Math.max(0, Math.min(i, this.steps().length - 1)));
  }

  /** On to the next step; the name and temperatures typed are saved first (and kept if refused). */
  protected async next(): Promise<void> {
    const form = this.identity();
    if (this.step() === 'identity' && form?.changed()) {
      this.busy.set(true);
      const ok = await form.save().finally(() => this.busy.set(false));
      if (!ok) return;
    }
    this.go(this.index() + 1);
  }

  protected later(): void {
    this.shown.set(false);
  }

  protected finish(): void {
    this.shown.set(false);
  }
}
