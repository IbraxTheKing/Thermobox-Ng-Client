import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { DesktopService } from '../../app/core/desktop';
import { MotionChoice, PreferencesService } from '../../app/core/preferences';
import { TbSwitch } from '../../app/ui/controls';
import { LinuxDesktopService } from './desktop.service';
import { FrameRate, LinuxSettings } from './settings';

/** « Redémarrage nécessaire »: under the group where something waits for the app to start again. */
const RESTART = `
  @if (settings.changed()) {
    <div class="tb-pref tb-pref-restart" role="status">
      <span class="tb-section-icon"><i class="pi pi-refresh"></i></span>
      <div class="tb-pref-text">
        <strong i18n>Redémarrage nécessaire</strong>
        <span i18n class="tb-muted">La fenêtre, ses coins et l'accélération graphique changent au démarrage de l'application.</span>
      </div>
      <button i18n type="button" class="tb-btn" (click)="settings.restart()">Redémarrer</button>
    </div>
  }
`;

/**
 * Préférences › Fenêtre, the Linux app: the window (drawn by the page, or the system's), its
 * corners, the swipe back of the touchpad. A group of the page itself (its element is the
 * section.tb-pref-group: the rules of the page apply).
 */
@Component({
  selector: 'section.tb-panel.tb-pref-group.tb-pref-linux',
  imports: [TbSwitch],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-labelledby': 'tb-pref-linux' },
  template: `
    @if (desktop.linuxOptions) {
      <h2 i18n class="tb-pref-heading" id="tb-pref-linux">Fenêtre</h2>
      <div class="tb-prefs">
        <div class="tb-pref">
          <span class="tb-section-icon"><i class="pi pi-window-maximize"></i></span>
          <div class="tb-pref-text">
            <strong i18n>Style de la fenêtre</strong>
            <span i18n class="tb-muted">« GNOME » : dessinée par l'application, comme une application GNOME récente. « GTK 3 » : la fenêtre du système, avec sa barre de titre, ses boutons et son menu natifs.</span>
          </div>
          <div class="tb-segmented" role="radiogroup" i18n-aria-label aria-label="Style de la fenêtre">
            <button i18n type="button" role="radio" [attr.aria-checked]="settings.window() === 'gnome'" [class.tb-seg-on]="settings.window() === 'gnome'" (click)="settings.window.set('gnome')">GNOME</button>
            <button i18n type="button" role="radio" [attr.aria-checked]="settings.window() === 'gtk3'" [class.tb-seg-on]="settings.window() === 'gtk3'" (click)="settings.window.set('gtk3')">GTK 3</button>
          </div>
        </div>
        @if (settings.window() === 'gnome') {
          <div class="tb-pref">
            <span class="tb-section-icon"><i class="pi pi-stop"></i></span>
            <div class="tb-pref-text">
              <strong i18n>Coins arrondis</strong>
              <span i18n class="tb-muted">Les coins de la fenêtre arrondis, comme ceux des applications GNOME. Sous Wayland, ils restent carrés.</span>
            </div>
            <tb-switch [checked]="settings.rounded()" (checkedChange)="settings.rounded.set($event)" i18n-label label="Coins arrondis" />
          </div>
        }
        ${RESTART}
        <div class="tb-pref">
          <span class="tb-section-icon"><i class="pi pi-arrow-left"></i></span>
          <div class="tb-pref-text">
            <strong i18n>Balayer pour revenir</strong>
            <span i18n class="tb-muted">Deux doigts vers la droite sur le pavé tactile reviennent à la page précédente, qui suit les doigts.</span>
          </div>
          <tb-switch [checked]="settings.swipeBack()" (checkedChange)="settings.swipeBack.set($event)" i18n-label label="Balayer pour revenir" />
        </div>
      </div>
    }
  `,
})
export class TbLinuxPreferences {
  protected readonly desktop = inject(DesktopService) as LinuxDesktopService;
  protected readonly settings = inject(LinuxSettings);
}

/**
 * Préférences › Rendu, the Linux app (advanced): the graphics card or the processor (WebKitGTK's
 * compositing, at start), the animations, how many frames a second they are drawn at.
 */
@Component({
  selector: 'section.tb-panel.tb-pref-group.tb-pref-render',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-labelledby': 'tb-pref-render' },
  template: `
    @if (desktop.linuxOptions; as o) {
      <h2 i18n class="tb-pref-heading" id="tb-pref-render">Rendu</h2>
      <p i18n class="tb-muted tb-pref-intro">Réglages avancés : à changer si l'application est lente ou saccadée sur cette machine.</p>
      <div class="tb-prefs">
        <div class="tb-pref">
          <span class="tb-section-icon"><i class="pi pi-microchip"></i></span>
          <div class="tb-pref-text">
            <strong i18n>Accélération graphique</strong>
            <span i18n class="tb-muted">Sans carte graphique (machine virtuelle, WSL), le processeur dessine bien plus vite que la carte graphique qu'il imite. « Automatique » le choisit dans ce cas.</span>
            @if (o.software) {
              <span i18n class="tb-pref-note"><i class="pi pi-info-circle"></i> En ce moment : dessinée par le processeur.</span>
            } @else {
              <span i18n class="tb-pref-note"><i class="pi pi-info-circle"></i> En ce moment : dessinée par la carte graphique.</span>
            }
          </div>
          <div class="tb-segmented" role="radiogroup" i18n-aria-label aria-label="Accélération graphique">
            <button i18n type="button" role="radio" [attr.aria-checked]="settings.rendering() === 'auto'" [class.tb-seg-on]="settings.rendering() === 'auto'" (click)="settings.rendering.set('auto')">Automatique</button>
            <button i18n type="button" role="radio" [attr.aria-checked]="settings.rendering() === 'gpu'" [class.tb-seg-on]="settings.rendering() === 'gpu'" (click)="settings.rendering.set('gpu')">Carte graphique</button>
            <button i18n type="button" role="radio" [attr.aria-checked]="settings.rendering() === 'cpu'" [class.tb-seg-on]="settings.rendering() === 'cpu'" (click)="settings.rendering.set('cpu')">Processeur</button>
          </div>
        </div>
        ${RESTART}
        <div class="tb-pref">
          <span class="tb-section-icon"><i class="pi pi-play"></i></span>
          <div class="tb-pref-text">
            <strong i18n>Animations</strong>
            <span i18n class="tb-muted">« Système » suit le réglage « Animations » de GNOME. « Réduites » : les pages et les cartes ne glissent plus, les fondus courts restent. « Aucune » : tout change d'un coup.</span>
          </div>
          <div class="tb-segmented" role="radiogroup" i18n-aria-label aria-label="Animations">
            @for (m of motions; track m.id) {
              <button type="button" role="radio" [attr.aria-checked]="prefs.motion() === m.id" [class.tb-seg-on]="prefs.motion() === m.id" (click)="prefs.motion.set(m.id)">{{ m.label }}</button>
            }
          </div>
        </div>
        <div class="tb-pref" [class.tb-pref-off]="prefs.motion() === 'none'">
          <span class="tb-section-icon"><i class="pi pi-stopwatch"></i></span>
          <div class="tb-pref-text">
            <strong i18n>Images par seconde</strong>
            <span i18n class="tb-muted">Le nombre d'images par seconde des animations. 30 soulage le processeur ou une petite carte graphique, au prix d'animations moins fluides. « Écran » : à la fréquence de l'écran.</span>
          </div>
          <div class="tb-segmented" role="radiogroup" i18n-aria-label aria-label="Images par seconde">
            @for (f of rates; track f.id) {
              <button type="button" role="radio" [attr.aria-checked]="settings.fps() === f.id" [class.tb-seg-on]="settings.fps() === f.id" [disabled]="prefs.motion() === 'none'" (click)="settings.fps.set(f.id)">{{ f.label }}</button>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class TbLinuxRenderPreferences {
  protected readonly desktop = inject(DesktopService) as LinuxDesktopService;
  protected readonly settings = inject(LinuxSettings);
  protected readonly prefs = inject(PreferencesService);

  protected readonly motions: { id: MotionChoice; label: string }[] = [
    { id: 'system', label: $localize`Système` },
    { id: 'full', label: $localize`Complètes` },
    { id: 'reduced', label: $localize`Réduites` },
    { id: 'none', label: $localize`Aucune` },
  ];
  protected readonly rates: { id: FrameRate; label: string }[] = [
    { id: 30, label: '30' },
    { id: 60, label: '60' },
    { id: 'screen', label: $localize`Écran` },
  ];
}
