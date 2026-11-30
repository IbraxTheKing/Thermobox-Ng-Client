import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import { ClientUpdateService, PublishedClientVersion } from './client-update';
import { DesktopService } from './desktop';
import { ToastService } from './messages';

const CHECKED_KEY = 'tb-update-checked';
const DISMISSED_KEY = 'tb-update-dismissed';
const DAY = 24 * 3_600_000;

export type AppUpdateState = 'idle' | 'checking' | 'ready' | 'downloading' | 'installing' | 'error';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private window: checked again next time */
  }
}

/**
 * Updates of the desktop apps from the app itself: a few seconds after the start, then once a
 * day, the newest version on GitHub (ClientUpdateService: stable, or also the prereleases as
 * Préférences › Mises à jour say) is checked for this system (its file and its signature,
 * src-tauri/src/updater.rs). Then the banner of the overview, the About page and Préférences offer
 * « Installer et redémarrer ».
 *
 * The web, the mobile apps and a desktop build without its signing key: [supported] false, the
 * About page links to the release.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdateService {
  private readonly desktop = inject(DesktopService);
  private readonly versions = inject(ClientUpdateService);
  private readonly toasts = inject(ToastService);

  /** The app can update itself. */
  readonly supported = signal(false);
  readonly state = signal<AppUpdateState>('idle');
  /** The version ready to install (its file found for this system). */
  readonly ready = signal<PublishedClientVersion | null>(null);
  /**
   * A newer version published, whose file for this system is not there yet (its build is still
   * running, a few minutes after the release): checked again every 10 minutes until it is.
   */
  readonly pending = signal<PublishedClientVersion | null>(null);
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  /** 0 to 1 while downloading, null when the size is not known. */
  readonly progress = signal<number | null>(null);
  readonly error = signal<string | null>(null);
  /** When it was checked last. */
  readonly checkedAt = signal<Date | null>(null);
  private readonly dismissed = signal(read(DISMISSED_KEY));

  /** The banner of the overview: a version ready and not put off. */
  readonly banner = computed(() => {
    const r = this.ready();
    return !!r && (r.version.tag !== this.dismissed() || this.state() === 'downloading' || this.state() === 'installing');
  });

  private started = false;

  constructor() {
    // The prereleases switched on or off (Préférences): the newest version changes
    let first = true;
    effect(() => {
      this.versions.prereleases();
      if (first) {
        first = false;
        return;
      }
      untracked(() => {
        if (this.supported()) void this.check();
      });
    });
  }

  /** Once, at the start of the app (app.ts). */
  async start(): Promise<void> {
    if (this.started || !this.desktop.active) return;
    this.started = true;
    this.supported.set((await this.desktop.updaterSupport()) != null);
    // The settings and About windows of macOS: on demand only, the main window checks
    if (!this.supported() || document.documentElement.dataset['desktopWindow']) return;
    const at = Number(read(CHECKED_KEY)) || 0;
    if (at) this.checkedAt.set(new Date(at));
    setTimeout(() => void this.check(), 8_000);
    // Once a day, the app left open for days included
    setInterval(() => {
      if (Date.now() - (this.checkedAt()?.getTime() ?? 0) >= DAY) void this.check();
    }, 3_600_000);
  }

  /** The newest version for this system, [force]: GitHub read again. */
  async check(force = false): Promise<void> {
    if (!this.supported() || this.busy()) return;
    this.state.set('checking');
    this.error.set(null);
    try {
      await this.versions.check(force);
      const err = this.versions.error();
      if (err) throw new Error(err);
      const now = new Date();
      this.checkedAt.set(now);
      write(CHECKED_KEY, String(now.getTime()));
      // The newest that has the file of this system (latest.json, desktop.yml)
      const available = this.versions.available() ?? [];
      let found: PublishedClientVersion | null = null;
      for (const v of available.filter((x) => x.installable)) {
        // A latest.json without this system yet: its build is not done
        if (await this.desktop.updaterCheck(v.version.tag).catch(() => null)) {
          found = v;
          break;
        }
      }
      this.ready.set(found);
      // Newer than what can be installed: on its way
      const newest = available[0] ?? null;
      this.pending.set(newest && newest !== found ? newest : null);
      if (this.pendingTimer) clearTimeout(this.pendingTimer);
      this.pendingTimer = this.pending() ? setTimeout(() => void this.check(true), 10 * 60_000) : null;
      this.state.set(found ? 'ready' : 'idle');
    } catch (e) {
      this.fail(e);
    }
  }

  /** Downloads, checks the signature, installs, starts the app again. */
  async install(): Promise<void> {
    if (!this.ready() || this.busy()) return;
    this.state.set('downloading');
    this.progress.set(null);
    this.error.set(null);
    let total: number | null = null;
    let received = 0;
    try {
      await this.desktop.updaterInstall((p) => {
        if (p.event === 'started') total = p.total;
        else if (p.event === 'progress') {
          received += p.received;
          this.progress.set(total ? Math.min(1, received / total) : null);
        } else this.state.set('installing');
      });
    } catch (e) {
      // The update found is used once: checked again for another try
      this.ready.set(null);
      this.fail(e);
      this.toasts.error($localize`La mise à jour n'a pas pu être installée`, this.error());
    }
  }

  /** « Plus tard »: no banner for this version (About and Préférences still offer it). */
  dismiss(): void {
    const tag = this.ready()?.version.tag;
    if (!tag) return;
    this.dismissed.set(tag);
    write(DISMISSED_KEY, tag);
  }

  busy(): boolean {
    const s = this.state();
    return s === 'checking' || s === 'downloading' || s === 'installing';
  }

  private fail(e: unknown): void {
    this.state.set('error');
    this.error.set(e instanceof Error ? e.message : String(e));
  }
}
