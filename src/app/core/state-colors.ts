import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject } from '@angular/core';

import { StateColors, useStateColors } from './colors';
import { ColorBlind, PreferencesService } from './preferences';

/** The colours of ThermoBox's states, as Préférences shows them (and starts a choice from). */
export const THERMOBOX_STATES: StateColors = { below: '#c98a2a', stable: '#3f9a6a', above: '#d0463a' };

/**
 * The colours of a colour vision deficiency, from the Okabe-Ito palette (which stays apart for
 * every kind of colour blindness), and the states then also show a sign (▼ ● ▲, state-colors.css
 * in base.css): no meaning carried by the colour alone.
 */
export const COLOR_BLIND: Record<Exclude<ColorBlind, 'none'>, { states: StateColors; series: string[] }> = {
  // Deuteranopia, protanopia: blue and orange stay apart, red and green do not
  'red-green': {
    states: { below: '#0072b2', stable: '#8c96a3', above: '#e69f00' },
    series: ['#0072b2', '#e69f00', '#56b4e9', '#d55e00', '#cc79a7', '#009e73', '#f0e442', '#7f7f7f'],
  },
  // Tritanopia: red and teal stay apart, blue and yellow do not
  'blue-yellow': {
    states: { below: '#00877f', stable: '#8d8d8d', above: '#d1366b' },
    series: ['#00877f', '#d1366b', '#5d9bd8', '#e05a00', '#a34fb8', '#3a3a3a', '#ff8fb1', '#7f7f7f'],
  },
};

/** Ready-made sets of the colours of the states (Préférences). */
export const STATE_PRESETS: { id: string; label: string; colors: StateColors }[] = [
  { id: 'thermobox', label: $localize`ThermoBox`, colors: THERMOBOX_STATES },
  { id: 'classic', label: $localize`Classique`, colors: { below: '#2f6fd6', stable: '#2e9e5b', above: '#d93a2b' } },
  { id: 'warm', label: $localize`Chaleureux`, colors: { below: '#3a8fb7', stable: '#7aa34a', above: '#e0702a' } },
  { id: 'pastel', label: $localize`Pastel`, colors: { below: '#7aa7e6', stable: '#7cc4a0', above: '#ef8f86' } },
  { id: 'vivid', label: $localize`Vif`, colors: { below: '#0061ff', stable: '#00b86b', above: '#ff2d55' } },
];

/**
 * The colours of the states as Préférences chose them (or a colour-blind mode): the tones of the
 * page (badges, borders, the curves of a card), the scales of the rooms (colors.ts), the curves
 * of the charts in a colour-blind mode. ThermoBox's own when nothing is chosen.
 */
@Injectable({ providedIn: 'root' })
export class StateColorService {
  private readonly doc = inject(DOCUMENT);
  private readonly prefs = inject(PreferencesService);
  private style: HTMLStyleElement | null = null;

  /** The colours in use; null: those of the stylesheets. */
  readonly colors = computed<StateColors | null>(() => {
    const blind = this.prefs.colorBlind();
    if (blind !== 'none') return COLOR_BLIND[blind].states;
    return this.prefs.stateColors();
  });

  start(): void {
    effect(() => {
      const c = this.colors();
      const blind = this.prefs.colorBlind();
      useStateColors(c);
      this.apply(c, blind === 'none' ? null : COLOR_BLIND[blind].series);
    });
  }

  private apply(c: StateColors | null, series: string[] | null): void {
    if (!c && !series) {
      this.style?.remove();
      this.style = null;
      return;
    }
    if (!this.style) {
      this.style = this.doc.createElement('style');
      this.style.id = 'tb-state-colors';
      this.doc.head.appendChild(this.style);
    }
    const tone = (name: string, color: string, dark: boolean) =>
      [
        `--tb-${name}: ${dark ? `color-mix(in oklab, ${color} 82%, #fff)` : color} !important;`,
        `--tb-${name}-container: color-mix(in oklab, ${color} ${dark ? 26 : 18}%, var(--md-surface)) !important;`,
        `--tb-on-${name}-container: color-mix(in oklab, ${color} ${dark ? 40 : 72}%, ${dark ? '#fff' : '#1d2421'}) !important;`,
      ].join(' ');
    const block = (dark: boolean) =>
      [
        c ? tone('stable', c.stable, dark) : '',
        c ? tone('heating', c.below, dark) : '',
        c ? tone('hot', c.above, dark) : '',
        // The scale of the gaps (Aperçu, the filter of the panel): the three colours, softened in the middle
        c ? `--tb-scale: linear-gradient(90deg, ${c.below}, color-mix(in oklab, ${c.below} 40%, var(--md-surface)) 26%, color-mix(in oklab, ${c.stable} ${dark ? 45 : 35}%, var(--md-surface)) 40% 60%, color-mix(in oklab, ${c.above} 40%, var(--md-surface)) 74%, ${c.above}) !important;` : '',
        c ? `--tb-cold: ${dark ? `color-mix(in oklab, ${c.below} 82%, #fff)` : c.below} !important;` : '',
        ...(series ?? []).map((s, i) => `--tb-series-${i + 1}: ${dark ? `color-mix(in oklab, ${s} 85%, #fff)` : s} !important;`),
      ].join(' ');
    this.style.textContent = `:root:not([data-theme="dark"]) { ${block(false)} } :root[data-theme="dark"] { ${block(true)} }`;
  }
}
