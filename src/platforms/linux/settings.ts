import { Injectable, computed, effect, inject, signal } from '@angular/core';

import { DesktopService } from '../../app/core/desktop';
import { LinuxDesktopService } from './desktop.service';
import { setFrameCap } from './frame-cap';

const KEY = 'tb-linux';

/** Images par seconde: at most 30 or 60, or at the pace of the screen. */
export type FrameRate = 'screen' | 30 | 60;

interface Stored {
  /** Two fingers to the right on the touchpad go back (Préférences › Balayer pour revenir). */
  swipeBack?: boolean;
  /** Préférences › Rendu › Images par seconde (frame-cap.ts). */
  fps?: FrameRate;
}

function read(): Stored {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Stored;
  } catch {
    return {};
  }
}

/** Before the app starts (target.ts): the frame rate chosen, from the first animation. */
export function startFrameCap(): void {
  const fps = read().fps;
  if (fps === 30 || fps === 60) setFrameCap(fps);
}

/**
 * The settings of the Linux app only, kept apart from the shared preferences. (The window and the
 * rendering are read by Rust before the page: linux.json, LinuxDesktopService; those chosen here
 * wait for the app to start again, the groups Fenêtre and Rendu share them.)
 */
@Injectable({ providedIn: 'root' })
export class LinuxSettings {
  private readonly desktop = inject(DesktopService) as LinuxDesktopService;

  /** Two fingers on the touchpad go back, the page following them (on by default). */
  readonly swipeBack = signal(read().swipeBack ?? true);
  /** At most this many frames a second for the animations of the page (frame-cap.ts). */
  readonly fps = signal<FrameRate>(read().fps ?? 'screen');

  /** The window, the rendering and the corners picked, applied when the app starts again. */
  readonly window = signal(this.desktop.linuxOptions?.window ?? 'gnome');
  readonly rendering = signal(this.desktop.linuxOptions?.rendering ?? 'auto');
  readonly rounded = signal(this.desktop.linuxOptions?.rounded ?? true);
  /** Something picked that waits for the app to start again. */
  readonly changed = computed(() => {
    const o = this.desktop.linuxOptions;
    return !!o && (this.window() !== o.window || this.rendering() !== o.rendering || this.rounded() !== o.rounded);
  });

  constructor() {
    effect(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify({ swipeBack: this.swipeBack(), fps: this.fps() } satisfies Stored));
      } catch {
        // Not kept (storage refused): the next start takes the default
      }
    });
    effect(() => {
      const fps = this.fps();
      setFrameCap(fps === 'screen' ? null : fps);
    });
  }

  /** Starts the app again with the window, the rendering and the corners picked. */
  restart(): void {
    void this.desktop.setLinuxOptions(this.window(), this.rendering(), this.rounded());
  }
}
