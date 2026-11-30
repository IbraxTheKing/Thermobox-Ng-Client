import { ChangeDetectionStrategy, Component, booleanAttribute, inject, input } from '@angular/core';

import { AppUpdateService } from '../core/app-update';

/** « 42 % », or nothing while the size is not known. */
function percent(p: number | null): string {
  return p == null ? '' : ` ${Math.round(p * 100)} %`;
}

/**
 * The banner of the overview (desktop apps): a new version of Thermobox ready for this system,
 * « Installer et redémarrer » or « Plus tard » (then still offered in À propos and Préférences).
 */
@Component({
  selector: 'tb-app-update-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (u.banner() && u.ready(); as r) {
      <div class="tb-banner tb-banner-info tb-app-update" role="status">
        <span class="tb-banner-icon"><i class="pi pi-download"></i></span>
        <div class="tb-banner-text">
          <strong i18n>Nouvelle version de Thermobox : {{ r.version.tag }}</strong>
          @switch (u.state()) {
            @case ('downloading') {
              <span i18n>Téléchargement…{{ percent(u.progress()) }}</span>
            }
            @case ('installing') {
              <span i18n>Installation, Thermobox va redémarrer…</span>
            }
            @default {
              <span>{{ r.title }}</span>
            }
          }
        </div>
        @if (!u.busy()) {
          <button i18n type="button" class="tb-btn tb-flat" (click)="u.dismiss()">Plus tard</button>
          <button i18n type="button" class="tb-btn tb-tonal" (click)="u.install()"><i class="pi pi-refresh"></i>Installer et redémarrer</button>
        }
      </div>
    }
  `,
})
export class TbAppUpdateBanner {
  protected readonly u = inject(AppUpdateService);
  protected readonly percent = percent;
}

/**
 * A row of the lists of À propos and Préférences (desktop apps): check now, install the version
 * found, the last check and its error. A row of Préférences (.tb-pref), or of the lists of À
 * propos with [list] (.tb-list-row).
 */
@Component({
  selector: 'tb-app-update-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'tb-app-update-row', '[class.tb-pref]': '!list()', '[class.tb-list-row]': 'list()', '[class.tb-list-info]': 'list()' },
  template: `
    <span [class]="list() ? 'tb-list-icon' : 'tb-section-icon'"><i class="pi" [class.pi-download]="u.ready()" [class.pi-sync]="!u.ready()"></i></span>
    <div [class]="list() ? 'tb-list-text' : 'tb-pref-text'">
      @if (u.ready(); as r) {
        <strong i18n>Version {{ r.version.tag }} disponible</strong>
        @switch (u.state()) {
          @case ('downloading') {
            <span i18n class="tb-muted">Téléchargement…{{ percent(u.progress()) }}</span>
          }
          @case ('installing') {
            <span i18n class="tb-muted">Installation, Thermobox va redémarrer…</span>
          }
          @default {
            <span class="tb-muted">{{ r.title }}</span>
          }
        }
      } @else {
        <strong i18n>Mises à jour de l'application</strong>
        @if (u.state() === 'checking') {
          <span i18n class="tb-muted">Recherche…</span>
        } @else if (u.error(); as err) {
          <span class="tb-muted tb-pref-note-off">{{ err }}</span>
        } @else if (u.pending(); as p) {
          <span i18n class="tb-muted">{{ p.version.tag }} publiée, son installation pour cet ordinateur est encore en préparation (quelques minutes). Nouvelle vérification dans 10 min.</span>
        } @else if (u.checkedAt(); as at) {
          <span i18n class="tb-muted">À jour · vérifié le {{ at.toLocaleString() }}</span>
        } @else {
          <span i18n class="tb-muted">Vérifiées au démarrage, puis une fois par jour.</span>
        }
      }
    </div>
    @if (u.ready()) {
      <button i18n type="button" class="tb-btn tb-tonal" [disabled]="u.busy()" (click)="u.install()"><i class="pi pi-refresh"></i>Installer et redémarrer</button>
    } @else {
      <button i18n type="button" class="tb-btn tb-tonal" [disabled]="u.busy()" (click)="u.check(true)"><i class="pi pi-sync"></i>Rechercher</button>
    }
  `,
})
export class TbAppUpdateRow {
  protected readonly u = inject(AppUpdateService);
  readonly list = input(false, { transform: booleanAttribute });
  protected readonly percent = percent;
}
