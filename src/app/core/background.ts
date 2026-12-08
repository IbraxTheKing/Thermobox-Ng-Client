import { DOCUMENT } from '@angular/common';
import { Injectable, effect, inject } from '@angular/core';

import { PreferencesService } from './preferences';

/**
 * « Maison »: the page of a room takes the soft colour of its temperature. Drawn by a fixed layer
 * behind everything (.tb-background-page, in the shell): only that element's colour fades, nothing else
 * is restyled. Hidden in the Pro style and without « Fond des pages › Selon l'état » (tokens.css).
 *
 * The bars drawn outside the page (title bars of the desktop apps, the native bar of Android, the
 * window of macOS) follow the same rule through --tb-tint-page: the colour of the state only with
 * « Selon l'état », the accent with « Accent », none otherwise (Neutre, Pro).
 */
@Injectable({ providedIn: 'root' })
export class BackgroundService {
  private readonly doc = inject(DOCUMENT);
  private readonly prefs = inject(PreferencesService);

  private last: string | null = null;

  constructor() {
    // Fond des pages, style: what the bars take changes with them
    effect(() => {
      this.prefs.pageBackground();
      this.prefs.style();
      this.apply();
    });
  }

  tint(color: string | null): void {
    if (color === this.last) return;
    this.last = color;
    const background = this.doc.querySelector<HTMLElement>('.tb-background-page');
    if (background) background.style.backgroundColor = color ?? 'transparent';
    this.apply();
  }

  /** --tb-tint-page and data-background (the bars, WindowColorService) as Préférences say. */
  private apply(): void {
    const root = this.doc.documentElement;
    const pro = this.prefs.style() === 'panel';
    const mode = this.prefs.pageBackground();
    const color = pro ? null : mode === 'state' ? this.last : mode === 'accent' ? 'color-mix(in oklab, var(--md-primary) 14%, var(--tb-background))' : null;
    if (color) {
      root.style.setProperty('--tb-tint-page', color);
      root.dataset['background'] = color;
    } else {
      root.style.removeProperty('--tb-tint-page');
      delete root.dataset['background'];
    }
  }
}
