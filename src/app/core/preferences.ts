import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import { StyleSite } from '../models/models';
import { TARGET } from '../../platforms/current';
import { LanguageChoice } from './i18n';
import { HomeColors, StateColors } from './colors';

export type Theme = 'light' | 'dark';
/** What the user picked on the Preferences page: a theme, or the one of the system. */
export type ThemeChoice = Theme | 'auto';
export type Unit = 'C' | 'F';

interface Stored {
  theme?: ThemeChoice;
  tint?: boolean;
  unit?: Unit;
  keyboard?: boolean;
  /** Computers: the side bar folded into a rail of icons. */
  sidebarCollapsed?: boolean;
  homeColors?: HomeColors;
  /** 'default' (ThermoBox green), 'system' or the id of a palette (AccentService). */
  accent?: string;
  tolerance?: number;
  cardSize?: number;
  buildingOrder?: string[];
  /** Overview: the floors arranged by hand (keys e<id>), on this device. */
  floorOrder?: string[];
  /** « Maison »: the look of the holidays of the year (SeasonService). */
  seasons?: boolean;
  /** Apps (mobile, desktop): notify when a room leaves or reaches its setpoint. */
  notifications?: boolean;
  /** Which rooms: the favorites or all those the user sees. */
  notifyRooms?: NotifyRooms;
  /** Language of the app (core/i18n.ts reads it before the app starts). */
  language?: LanguageChoice;
  /** The colours of the states chosen; absent: ThermoBox's. */
  stateColors?: StateColors;
  /** Colours for a colour vision deficiency (state-colors.ts). */
  colorBlind?: ColorBlind;
  /** The page behind the content: the colour of what is shown, neutral, or the accent. */
  pageBackground?: PageBackground;
  /** Desktop apps: also offer the prereleases of the client (beta, RC, nightly) as updates. */
  prereleases?: boolean;
  /** The animations: as the system asks, all, reduced, none (Préférences › Rendu, Linux app). */
  motion?: MotionChoice;
}

/** none, or the colours made for a red-green (deuteranopia, protanopia) or blue-yellow (tritanopia) vision. */
export type ColorBlind = 'none' | 'red-green' | 'blue-yellow';
/** state: the colour of the room or of the state shown; neutral: none; accent: the accent colour. */
export type PageBackground = 'state' | 'neutral' | 'accent';

/**
 * system: as the system asks (less motion: none); full: all, whatever the system says; reduced:
 * nothing moves across the screen (pages, cards, decorations), the short fades and colour changes
 * stay; none: everything at once.
 */
export type MotionChoice = 'system' | 'full' | 'reduced' | 'none';

/** Rooms followed by the notifications of the setpoint. */
export type NotifyRooms = 'favorites' | 'all';

const KEY = 'tb-preferences';

/**
 * Display preferences of this device (Preferences page, the only place they change): theme,
 * colours following the state, unit of the temperatures, keyboard shortcuts. Applied to <html> as
 * data-* attributes read by the stylesheets. The look chosen by an ADMIN for everyone ("panel")
 * comes from the server (SettingsService) and lands here too.
 *
 * Animations follow the system (iOS « Réduire les animations », Android « Supprimer les
 * animations », the same setting on a computer), live; the Linux app can choose them (Rendu).
 */
@Injectable({ providedIn: 'root' })
export class PreferencesService {
  private readonly doc = inject(DOCUMENT);
  private readonly stored: Stored = read();

  private readonly darkQuery = matchMedia('(prefers-color-scheme: dark)');
  private readonly motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly systemDark = signal(this.darkQuery.matches);

  /** Theme picked; « auto » (the default) follows the system, also when it changes at night. */
  readonly themeChoice = signal<ThemeChoice>(this.stored.theme ?? 'auto');
  /** Theme shown. */
  readonly theme = computed<Theme>(() => {
    const c = this.themeChoice();
    return c === 'auto' ? (this.systemDark() ? 'dark' : 'light') : c;
  });
  readonly tint = signal(this.stored.tint ?? true);
  /** The page behind the content; « Couleurs selon l'état » (tint) of before is its state / neutral. */
  readonly pageBackground = signal<PageBackground>(this.stored.pageBackground ?? (this.stored.tint === false ? 'neutral' : 'state'));
  readonly stateColors = signal<StateColors | null>(this.stored.stateColors ?? null);
  readonly colorBlind = signal<ColorBlind>(this.stored.colorBlind ?? 'none');
  readonly unit = signal<Unit>(this.stored.unit ?? 'C');
  readonly keyboard = signal(this.stored.keyboard ?? true);
  /** Computers: the side bar shows the names of the pages, or only their icons. */
  readonly sidebarCollapsed = signal(this.stored.sidebarCollapsed ?? false);
  /** « Maison »: rooms coloured by their gap to the setpoint (default) or by their temperature. */
  readonly homeColors = signal<HomeColors>(this.stored.homeColors ?? 'delta');
  /** Degrees of gap that colour a room halfway (1 °C by default): the gap scales stretch with it. */
  readonly tolerance = signal(this.stored.tolerance ?? 1);
  /** Computers: size of the cards of the dashboard, 1 = as designed. */
  readonly cardSize = signal(this.stored.cardSize ?? 1);
  /** Order of the buildings on the dashboard, as arranged by hand (keys of its sections). */
  readonly buildingOrder = signal<string[]>(this.stored.buildingOrder ?? []);
  readonly floorOrder = signal<string[]>(this.stored.floorOrder ?? []);
  /** The look chosen by an ADMIN for everyone (SettingsService): Maison (glass) or Pro (panel). */
  readonly serverStyle = signal<StyleSite>('glass');
  /** This device only, over the server's: set by a plugin (« ui.mode »), null when none does. */
  readonly styleOverride = signal<StyleSite | null>(null);
  /** The look shown: the device's if a plugin chose one, else the server's. */
  readonly style = computed<StyleSite>(() => this.styleOverride() ?? this.serverStyle());
  /** Accent colour: the ThermoBox green, the system's, or a palette (AccentService applies it). */
  /** The desktop apps follow the accent colour of the system by default, the others ThermoBox's green. */
  readonly accent = signal<string>(this.stored.accent ?? (TARGET.desktopOs ? 'system' : 'default'));
  /** « Maison »: Christmas, Halloween… change the look of the app on their days (on by default). */
  readonly seasons = signal(this.stored.seasons ?? true);
  /** Apps: notifications of the setpoint (off until the user turns them on). */
  readonly notifications = signal(this.stored.notifications ?? false);
  readonly notifyRooms = signal<NotifyRooms>(this.stored.notifyRooms ?? 'favorites');
  /** Language: the system's (French if it is French, English otherwise), or a chosen one. */
  readonly language = signal<LanguageChoice>(this.stored.language ?? 'auto');
  /** Unset: as the client installed (a prerelease keeps receiving them). */
  readonly prereleases = signal<boolean | null>(this.stored.prereleases ?? null);

  /** The animations chosen (Préférences › Rendu of the Linux app); the system's elsewhere. */
  readonly motion = signal<MotionChoice>(this.stored.motion ?? 'system');
  /** The system asks for less motion (iOS, Android, the computer). */
  private readonly systemReduced = signal(this.motionQuery.matches);
  /** Less motion (the system's, or chosen): no transitions between pages, nothing slides or pops. */
  readonly reducedMotion = computed(() => {
    const m = this.motion();
    return m === 'reduced' || m === 'none' || (m === 'system' && this.systemReduced());
  });
  readonly animate = computed(() => !this.reducedMotion());
  /** on, reduced (the short fades stay), off (nothing moves): html[data-motion]. */
  private readonly motionLevel = computed(() => {
    const m = this.motion();
    if (m === 'full') return 'on';
    if (m === 'reduced') return 'reduced';
    return m === 'none' || this.systemReduced() ? 'off' : 'on';
  });

  readonly fahrenheit = computed(() => this.unit() === 'F');

  constructor() {
    this.darkQuery.addEventListener('change', (e) => this.systemDark.set(e.matches));
    this.motionQuery.addEventListener('change', (e) => this.systemReduced.set(e.matches));
    effect(() => {
      const root = this.doc.documentElement;
      root.dataset['theme'] = this.theme();
      root.dataset['motion'] = this.motionLevel();
      root.dataset['tint'] = this.tint() ? 'on' : 'off';
      root.dataset['pageBackground'] = this.pageBackground();
      if (this.colorBlind() === 'none') delete root.dataset['colorblind'];
      else root.dataset['colorblind'] = this.colorBlind();
      root.dataset['style'] = this.style();
      root.dataset['unit'] = this.unit() === 'F' ? '°F' : '°C';
      root.dataset['sidebar'] = this.sidebarCollapsed() ? 'collapsed' : 'full';
      // The colour of the window / of the browser bars follows: WindowColorService
    });
    effect(() => {
      const json = JSON.stringify({
        theme: this.themeChoice(),
        tint: this.tint(),
        pageBackground: this.pageBackground(),
        stateColors: this.stateColors() ?? undefined,
        colorBlind: this.colorBlind(),
        unit: this.unit(),
        keyboard: this.keyboard(),
        sidebarCollapsed: this.sidebarCollapsed(),
        homeColors: this.homeColors(),
        accent: this.accent(),
        tolerance: this.tolerance(),
        cardSize: this.cardSize(),
        buildingOrder: this.buildingOrder(),
        floorOrder: this.floorOrder(),
        seasons: this.seasons(),
        notifications: this.notifications(),
        notifyRooms: this.notifyRooms(),
        language: this.language(),
        prereleases: this.prereleases() ?? undefined,
        motion: this.motion() === 'system' ? undefined : this.motion(),
      } satisfies Stored);
      // Only what changed here: a reload from another window writes nothing back
      if (json === this.written) return;
      this.written = json;
      write(json);
      // (the desktop app tells its other windows: platforms/desktop/desktop.service.ts)
      untracked(() => this.saves.update((n) => n + 1));
    });
    // Another window of the app (the settings window of macOS), or another tab: applied here
    addEventListener('storage', (e) => e.key === KEY && this.reload());
  }

  /** Préférences › Fond des pages: the page tint (« Couleurs selon l'état ») follows. */
  setPageBackground(b: PageBackground): void {
    this.pageBackground.set(b);
    this.tint.set(b === 'state');
  }

  /** What was written last (or read at start): the stored text of these preferences. */
  private written = JSON.stringify(this.stored);
  /** How many times this window wrote the preferences (not those read from another window). */
  readonly saves = signal(0);

  /** The preferences as stored now, after another window changed them. */
  reload(): void {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(KEY);
    } catch {
      return;
    }
    if (raw == null || raw === this.written) return;
    const p = read();
    this.written = raw;
    if (p.theme) this.themeChoice.set(p.theme);
    if (p.tint != null) this.tint.set(p.tint);
    if (p.pageBackground) this.pageBackground.set(p.pageBackground);
    this.stateColors.set(p.stateColors ?? null);
    if (p.colorBlind) this.colorBlind.set(p.colorBlind);
    if (p.unit) this.unit.set(p.unit);
    if (p.keyboard != null) this.keyboard.set(p.keyboard);
    if (p.sidebarCollapsed != null) this.sidebarCollapsed.set(p.sidebarCollapsed);
    if (p.homeColors) this.homeColors.set(p.homeColors);
    if (p.accent) this.accent.set(p.accent);
    if (p.tolerance != null) this.tolerance.set(p.tolerance);
    if (p.cardSize != null) this.cardSize.set(p.cardSize);
    if (p.buildingOrder) this.buildingOrder.set(p.buildingOrder);
    if (p.floorOrder) this.floorOrder.set(p.floorOrder);
    if (p.seasons != null) this.seasons.set(p.seasons);
    if (p.notifications != null) this.notifications.set(p.notifications);
    if (p.notifyRooms) this.notifyRooms.set(p.notifyRooms);
    this.motion.set(p.motion ?? 'system');
    if (p.prereleases != null) this.prereleases.set(p.prereleases);
    // Another window changed the language: this one starts again in it
    if (p.language && p.language !== this.language()) location.reload();
  }

  /** Préférences › Langue: saved, then the app starts again in it (its texts load at start). */
  changeLanguage(choice: LanguageChoice): void {
    if (choice === this.language()) return;
    this.language.set(choice);
    // The effect writes on the next tick: written now, before the reload
    write(JSON.stringify({ ...read(), language: choice }));
    setTimeout(() => location.reload(), 50);
  }

  /**
   * Picks a theme. When the shown theme changes, the new one spreads in a circle from [depuis]
   * (the button pressed), as in the JSF interface, where the browser supports view transitions.
   */
  changeTheme(choice: ThemeChoice, from?: HTMLElement): void {
    const before = this.theme();
    const after: Theme = choice === 'auto' ? (this.systemDark() ? 'dark' : 'light') : choice;
    const doc = this.doc as Document & { startViewTransition?: (f: () => void) => { finished: Promise<void> } };
    // Some apps change it at once, as their system does (the Windows app: TARGET.traits)
    if (before === after || !from || !doc.startViewTransition || this.reducedMotion() || TARGET.traits.instantTheme) {
      this.themeChoice.set(choice);
      return;
    }
    const r = from.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const root = this.doc.documentElement;
    root.style.setProperty('--tb-reveal-from', `circle(0px at ${x}px ${y}px)`);
    root.style.setProperty('--tb-reveal', `circle(${radius}px at ${x}px ${y}px)`);
    root.classList.add('tb-theme-switch');
    doc
      .startViewTransition(() => {
        this.themeChoice.set(choice);
        // The attribute must change inside the callback for the snapshot to see the new theme
        root.dataset['theme'] = after;
      })
      .finished.finally(() => root.classList.remove('tb-theme-switch'));
  }
}

function read(): Stored {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Stored;
  } catch {
    return {};
  }
}

function write(json: string): void {
  try {
    localStorage.setItem(KEY, json);
  } catch {
    /* private browsing */
  }
}
