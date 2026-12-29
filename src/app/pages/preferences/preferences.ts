import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, booleanAttribute, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { DatePipe, NgComponentOutlet, NgTemplateOutlet, Location } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { AuthService } from '../../core/auth';
import { KeyboardService } from '../../core/keyboard';
import { PlatformService } from '../../core/platform';
import { ColorBlind, PageBackground, ThemeChoice, PreferencesService } from '../../core/preferences';
import { STATE_PRESETS, StateColorService, THERMOBOX_STATES } from '../../core/state-colors';
import { StateColors } from '../../core/colors';
import { PluginHostService } from '../../plugins/plugin-host';
import { ServerFeaturesService } from '../../services/server-features.service';
import { TbSwitch } from '../../ui/controls';
import { DesktopService } from '../../core/desktop';
import { SeasonService } from '../../core/season';
import { NotificationService } from '../../core/notifications';
import { LANGUAGES, language, systemLanguage } from '../../core/i18n';
import { AccentService, DEFAULT_SWATCH, PALETTES, swatch } from '../../core/accent';
import { locale } from '../../core/i18n';
import { OnboardingService } from '../../core/onboarding';
import { TrPipe } from '../../ui/tr.pipe';
import { AppUpdateService } from '../../core/app-update';
import { ClientUpdateService } from '../../core/client-update';
import { TbAppUpdateRow } from '../../ui/app-update';
import { ToastService } from '../../core/messages';
import { TARGET } from '../../../platforms/current';
import { PreferenceSection, PreferenceSectionsService } from '../../core/preference-sections';

/** The icons of the groups (the platform's own: pi-cog unless named here). */
const SECTION_ICONS: Record<string, string> = {
  'tb-pref-look': 'pi-palette',
  'tb-pref-linux': 'pi-window-maximize',
  'tb-pref-render': 'pi-bolt',
  'tb-pref-tools': 'pi-wrench',
  'tb-pref-notify': 'pi-bell',
  'tb-pref-updates': 'pi-download',
  'tb-pref-misc': 'pi-ellipsis-h',
};

/**
 * Preferences (preferences.xhtml): theme, colours following the state, unit, keyboard shortcuts
 * (kept on this device) and, for an ADMIN, the look of every client (the server itself: its
 * page, Serveur). Animations follow the system.
 */
@Component({
  selector: 'tb-preferences',
  imports: [TrPipe, TbSwitch, RouterLink, NgTemplateOutlet, NgComponentOutlet, DatePipe, TbAppUpdateRow],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './preferences.html',
})
export class PreferencesPage {
  protected readonly auth = inject(AuthService);
  protected readonly guide = inject(OnboardingService);
  protected readonly prefs = inject(PreferencesService);
  protected readonly keyboard = inject(KeyboardService);
  protected readonly platform = inject(PlatformService);
  protected readonly accent = inject(AccentService);
  protected readonly features = inject(ServerFeaturesService);
  protected readonly desktop = inject(DesktopService);
  protected readonly plugins = inject(PluginHostService);
  protected readonly appUpdate = inject(AppUpdateService);
  protected readonly updates = inject(ClientUpdateService);
  /** What this platform adds (platforms/<name>/: TARGET). */
  protected readonly appearanceRows = TARGET.appearanceRows;
  protected readonly preferenceGroups = TARGET.preferenceGroups;
  protected readonly seasons = inject(SeasonService);
  protected readonly notifications = inject(NotificationService);
  /** English, Français: each in its own words. */
  protected readonly languages = LANGUAGES;
  protected readonly systemLanguageName = LANGUAGES.find((l) => l.id === systemLanguage())!.name;
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  /**
   * Outside the app (route data): from the login page, or the settings window of macOS. The
   * settings of this device only: no About, no server.
   */
  readonly standalone = input(false, { transform: booleanAttribute });
  /** In the dialog of the Linux app (AdwPreferencesDialog): the groups only, the dialog has the title. */
  readonly dialog = input(false, { transform: booleanAttribute });
  /** « Réglages » on a Mac, as its apps name them; « Paramètres » from the login page (its button). */
  protected get heading(): string {
    return this.desktop.settingsInMenu ? $localize`Réglages` : this.standalone() ? $localize`Paramètres` : $localize`Préférences`;
  }

  protected back(): void {
    if (history.length > 1) this.location.back();
    else void this.router.navigateByUrl('/login');
  }

  protected readonly themes: { id: ThemeChoice; label: string; icon: string }[] = [
    { id: 'light', label: $localize`Clair`, icon: 'pi-sun' },
    { id: 'dark', label: $localize`Sombre`, icon: 'pi-moon' },
    { id: 'auto', label: $localize`Système`, icon: 'pi-mobile' },
  ];
  protected readonly panel = computed(() => this.prefs.style() === 'panel');

  protected readonly backgrounds: { id: PageBackground; label: string }[] = [
    { id: 'state', label: $localize`Selon l'état` },
    { id: 'neutral', label: $localize`Neutre` },
    { id: 'accent', label: $localize`Accent` },
  ];
  protected readonly colorBlindModes: { id: ColorBlind; label: string }[] = [
    { id: 'none', label: $localize`Aucun` },
    { id: 'red-green', label: $localize`Rouge-vert` },
    { id: 'blue-yellow', label: $localize`Bleu-jaune` },
  ];
  protected readonly statePresets = STATE_PRESETS;
  protected readonly stateKeys: { key: keyof StateColors; label: string }[] = [
    { key: 'below', label: $localize`En chauffe` },
    { key: 'stable', label: $localize`Stable` },
    { key: 'above', label: $localize`Trop chaud` },
  ];
  private readonly stateColors = inject(StateColorService);
  /** The colours shown in the pickers: those in use. */
  protected readonly shownStates = computed(() => this.stateColors.colors() ?? THERMOBOX_STATES);
  /** The ready-made set chosen, null: colours of one's own. */
  protected readonly statePreset = computed(() => {
    const c = this.prefs.stateColors();
    if (!c) return 'thermobox';
    return STATE_PRESETS.find((p) => p.colors.below === c.below && p.colors.stable === c.stable && p.colors.above === c.above)?.id ?? null;
  });

  protected choosePreset(id: string): void {
    this.prefs.stateColors.set(id === 'thermobox' ? null : (STATE_PRESETS.find((p) => p.id === id)?.colors ?? null));
  }

  protected setStateColor(k: keyof StateColors, color: string): void {
    this.prefs.stateColors.set({ ...(this.prefs.stateColors() ?? THERMOBOX_STATES), [k]: color });
  }
  protected readonly palettes = PALETTES;
  protected readonly defaultSwatch = DEFAULT_SWATCH;
  protected readonly swatch = swatch;
  protected readonly accentName = computed(() => {
    const a = this.prefs.accent();
    if (a === 'system') return this.accent.systemAvailable() ? $localize`Système` : 'ThermoBox';
    return PALETTES.find((p) => p.id === a)?.label ?? 'ThermoBox';
  });
  /** Phones and tablets: no keyboard, no list. */
  protected readonly hasKeyboard = matchMedia('(hover: hover) and (pointer: fine)').matches;
  protected readonly platformName = this.desktop.active
    ? $localize`Application ${this.desktop.name()}`
    : { ios: 'iOS (Liquid Glass)', android: 'Android (Material 3)', web: 'Web (ThermoBox)' }[this.platform.platform];


  private readonly toasts = inject(ToastService);

  // ---------------------------------------------------------------- sections

  private readonly narrow = viewChild<ElementRef<HTMLElement>>('narrow');
  private readonly route = inject(ActivatedRoute, { optional: true });
  /** The sections, shared with the window around the page (the header bar of the Linux dialog). */
  protected readonly nav = inject(PreferenceSectionsService);
  /** In pages (GNOME: AdwPreferencesDialog), or a button per group with « Tout ». */
  protected readonly pages = TARGET.traits.preferencePages;
  protected readonly sections = this.nav.sections;
  protected readonly section = this.nav.current;

  constructor() {
    // ?section=tb-pref-look opens on one; with pages, the first (no « Tout » there)
    const asked = this.route?.snapshot.queryParamMap.get('section');
    this.section.set(asked ?? (this.pages ? this.pages[0].id : 'all'));
    // The groups come from the page and from the platform (TARGET.preferenceGroups), some only
    // when they apply (Notifications, Mises à jour): read from the page, again when one comes or goes
    afterNextRender(() => {
      const page = this.narrow()?.nativeElement;
      if (!page) return;
      const scan = () => {
        const found = this.found(page);
        if (found.map((x) => x.id + x.label).join() !== this.sections().map((x) => x.id + x.label).join()) this.sections.set(found);
        // A page or a group that is no longer there: the first one
        if (this.pages && !found.some((x) => x.id === this.section()) && found.length) this.section.set(found[0].id);
        this.apply(page);
      };
      const watch = new MutationObserver(scan);
      watch.observe(page, { childList: true, subtree: true });
      scan();
      this.destroyRef.onDestroy(() => {
        watch.disconnect();
        this.sections.set([]);
      });
    });
    effect(() => {
      this.section();
      this.sections();
      const page = this.narrow()?.nativeElement;
      if (page) this.apply(page);
    });
  }

  private readonly destroyRef = inject(DestroyRef);

  private groups(page: HTMLElement): HTMLElement[] {
    return [...page.querySelectorAll<HTMLElement>('.tb-pref-group[aria-labelledby]')];
  }

  /** The groups with settings of their own (« Divers » from the login page has none), or the pages holding one. */
  private found(page: HTMLElement): PreferenceSection[] {
    const ids = this.groups(page)
      .filter((g) => g.querySelector('.tb-pref'))
      .map((g) => g.getAttribute('aria-labelledby')!);
    if (this.pages) return this.pages.filter((p) => ids.some((id) => this.pageOf(id) === p.id)).map(({ id, label, icon }) => ({ id, label, icon }));
    return ids.map((id) => ({ id, label: page.querySelector(`#${id}`)?.textContent?.trim() ?? id, icon: SECTION_ICONS[id] ?? 'pi-cog' }));
  }

  /** The page of a group: the one naming it, else the one taking the others ('*'). */
  private pageOf(group: string): string | null {
    const pages = this.pages ?? [];
    return (pages.find((p) => p.groups.includes(group)) ?? pages.find((p) => p.groups.includes('*')))?.id ?? null;
  }

  /** Hides the groups of the other sections (a group without settings of its own stays under each, but with pages). */
  private apply(page: HTMLElement): void {
    const id = this.section();
    const known = id === 'all' || this.sections().some((s) => s.id === id);
    for (const g of this.groups(page)) {
      const group = g.getAttribute('aria-labelledby')!;
      const away = this.pages
        ? known && this.pageOf(group) !== id
        : known && id !== 'all' && group !== id && !!g.querySelector('.tb-pref');
      g.classList.toggle('tb-pref-away', away);
    }
  }

  protected showSection(id: string): void {
    this.section.set(id);
    // The address keeps it (the page opened again, sent), not in the dialog of the Linux app
    if (!this.dialog() && this.route) {
      void this.router.navigate([], { relativeTo: this.route, queryParams: { section: id === 'all' ? null : id }, queryParamsHandling: 'merge', replaceUrl: true });
    }
    const top = this.narrow()?.nativeElement.closest('.tb-adw-body');
    if (top) top.scrollTop = 0;
    else scrollTo({ top: 0 });
  }

  protected async testNotification(): Promise<void> {
    if (!(await this.notifications.test())) this.toasts.error($localize`Les notifications sont bloquées pour Thermobox dans les réglages du système.`);
  }

  protected toggleNotifications(on: boolean): void {
    if (on) void this.notifications.enable();
    else this.prefs.notifications.set(false);
  }

  /** « 1er décembre » */
  protected dayLabel(d: Date): string {
    if (language() !== 'fr') return d.toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
    const n = d.getDate();
    return `${n === 1 ? '1er' : n} ${d.toLocaleDateString(locale(), { month: 'long' })}`;
  }
}
