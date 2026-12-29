import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';

import { BarMode, NativeBar, NativeMenuOption, NativeTab, NativeUi } from '../../app/core/native-ui';
import { ServersPlugin } from '../native/servers';

interface ThermoboxNativePlugin {
  configureBar(o: { tabs: NativeTab[]; active: string | null; visible: boolean; dark: boolean; colors: { active: string; normal: string; badge: string }; mode: BarMode }): Promise<{ height: number }>;
  selectTab(o: { id: string | null }): Promise<void>;
  showBar(o: { visible: boolean }): Promise<{ height: number }>;
  confirm(o: { title: string; message: string; confirm?: string; cancel?: string; danger?: boolean }): Promise<{ value: boolean }>;
  menu(o: { title: string; subtitle: string; cancel: string; options: { id: string; label: string; danger: boolean; checked?: boolean }[] }): Promise<{ id: string | null }>;
  snackbar(o: { text: string; long?: boolean }): Promise<void>;
  addListener(e: 'tab', f: (d: { id: string; repeated: boolean }) => void): Promise<PluginListenerHandle>;
  addListener(e: 'size', f: (d: { height: number; visible: boolean }) => void): Promise<PluginListenerHandle>;
}

/** UIKit components (plugins/thermobox-native/ios), in the iOS app only. */
export const IOS_NATIVE =
  Capacitor.isNativePlatform() &&
  Capacitor.getPlatform() === 'ios' &&
  // In the app only when « npx cap sync ios » found it: otherwise the page keeps its own bar
  Capacitor.isPluginAvailable('ThermoboxNative');

if (Capacitor.getPlatform() === 'ios' && Capacitor.isNativePlatform() && !IOS_NATIVE) {
  console.warn('Plugin ThermoboxNative absent de l\'application : npm install, puis npx cap sync ios.');
}

const plugin = IOS_NATIVE ? registerPlugin<ThermoboxNativePlugin & ServersPlugin>('ThermoboxNative') : null;

/** The servers: those of the network, their certificates (platforms/native/servers.ts). */
export const serversPlugin: ServersPlugin | null = plugin;

/** PrimeIcons of the page → names the plugin turns into SF Symbols. */
const ICONS: Record<string, string> = {
  'pi-th-large': 'overview',
  'pi-home': 'home',
  'pi-building': 'rooms',
  'pi-chart-line': 'measurements',
  'pi-sliders-h': 'manage',
  'pi-users': 'users',
  'pi-cloud-download': 'updates',
  'pi-server': 'server',
  'pi-ellipsis-h': 'more',
  'pi-user': 'account',
  'pi-cog': 'settings',
};

/** A theme colour (custom property, may be a color-mix) as #AARRGGBB, read by the browser. */
let probe: { el: HTMLElement; ctx: CanvasRenderingContext2D } | undefined;
function hex(...vars: string[]): string {
  probe ??= (() => {
    const el = document.createElement('span');
    el.style.display = 'none';
    document.body.appendChild(el);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    return { el, ctx: canvas.getContext('2d', { willReadFrequently: true })! };
  })();
  probe.el.style.color = vars.map((v) => `var(${v}`).join(', ') + ')'.repeat(vars.length);
  const computed = getComputedStyle(probe.el).color;
  probe.ctx.clearRect(0, 0, 1, 1);
  probe.ctx.fillStyle = computed;
  probe.ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.ctx.getImageData(0, 0, 1, 1).data;
  const h = (n: number) => n.toString(16).padStart(2, '0');
  return `#${h(a)}${h(r)}${h(g)}${h(b)}`;
}

/**
 * The sheets that are menus as action sheets, the confirmations as alerts, the toasts as a
 * capsule of glass at the top: as iOS shows them. The page's back swipe stays (the system has
 * none in a single page).
 */
@Injectable()
export class IosNativeUi extends NativeUi {
  override readonly active = IOS_NATIVE;
  override readonly systemBack = false;
  override icon(classes: string, fallback = 'more'): string {
    const pi = classes.split(/\s+/).find((c) => c in ICONS);
    return pi ? ICONS[pi] : fallback;
  }
  override readonly menu = plugin
    ? async (title: string, subtitle: string, options: NativeMenuOption[]) =>
        (
          await plugin.menu({
            title,
            subtitle,
            cancel: $localize`Annuler`,
            options: options.map((o) => ({ id: o.id, label: o.label, danger: o.danger, checked: o.checked })),
          })
        ).id
    : null;
  override readonly messages = plugin
    ? {
        snackbar: (text: string, long: boolean) => void plugin.snackbar({ text, long }).catch(() => undefined),
        confirm: async (title: string, message: string, confirm: string, danger: boolean) =>
          (await plugin.confirm({ title, message, confirm, cancel: $localize`Annuler`, danger })).value,
      }
    : null;
}

/**
 * The iOS app: the tab bar at the bottom is a real UITabBar laid over the page (Liquid Glass on
 * iOS 26); the page hides its own (html.tb-ios-native-bar) and leaves at the bottom the room it
 * takes (--tb-nav-bottom). On iPad and on a phone held sideways, the page keeps its own glass
 * sidebar. The bar steps aside while the keyboard or a sheet of the page is open.
 */
@Injectable()
export class IosNativeService extends NativeBar {
  private readonly doc = inject(DOCUMENT);
  private readonly root = this.doc.documentElement;
  override readonly active = IOS_NATIVE;

  private onTab: ((id: string, repeated: boolean) => void) | null = null;
  private last: Parameters<IosNativeService['configureBar']> | null = null;
  private sent = '';
  private keyboard = false;
  private sheet = false;

  constructor() {
    super();
    if (!plugin) return;
    void plugin.addListener('tab', ({ id, repeated }) => this.onTab?.(id, repeated));
    void plugin.addListener('size', ({ height }) => this.setHeight(height));
    this.doc.addEventListener('focusin', (e) => {
      if (this.isField(e.target)) this.setKeyboard(true);
    });
    this.doc.addEventListener('focusout', () => setTimeout(() => this.setKeyboard(this.isField(this.doc.activeElement)), 50));
    new MutationObserver(() => {
      const open = !!this.doc.querySelector('.tb-scrim:not(.tb-sheet-native):not(.tb-scrim-closed)');
      if (open === this.sheet) return;
      this.sheet = open;
      this.again();
    }).observe(this.doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    // Theme, accent: the bar takes the new colours
    new MutationObserver(() => this.again()).observe(this.root, { attributes: true, attributeFilter: ['data-theme', 'data-accent', 'data-style'] });
  }

  override configureBar(tabs: NativeTab[], activeId: string | null, visible: boolean, onTab: (id: string, repeated: boolean) => void, mode: BarMode = 'bottom'): void {
    if (!plugin) return;
    this.last = [tabs, activeId, visible, onTab, mode];
    this.onTab = onTab;
    const shown = visible && mode === 'bottom' && !this.keyboard && !this.sheet;
    const o = {
      tabs,
      active: activeId,
      visible: shown,
      dark: this.root.dataset['theme'] === 'dark',
      colors: { active: hex('--md-primary'), normal: hex('--md-on-surface-variant'), badge: hex('--md-error') },
      mode,
    };
    const key = JSON.stringify(o);
    if (key === this.sent) return;
    this.sent = key;
    // The page's own bar goes as soon as the native one is asked for (no two bars at once)
    this.root.classList.toggle('tb-ios-native-bar', shown);
    void plugin
      .configureBar(o)
      .then(({ height }) => this.setHeight(height))
      .catch((e) => console.error('Barre native', e));
  }

  override leave(): void {
    if (!plugin) return;
    this.onTab = null;
    this.last = null;
    this.sent = '';
    this.root.classList.remove('tb-ios-native-bar');
    void plugin.showBar({ visible: false });
    this.setHeight(0);
  }

  private again(): void {
    if (this.last) this.configureBar(...this.last);
  }

  private setKeyboard(open: boolean): void {
    if (open === this.keyboard) return;
    this.keyboard = open;
    this.again();
  }

  private setHeight(h: number): void {
    if (h > 0) this.root.style.setProperty('--tb-nav-bottom', `${h}px`);
    else this.root.style.removeProperty('--tb-nav-bottom');
  }

  private isField(t: EventTarget | null): boolean {
    const el = t as HTMLElement | null;
    if (!el?.matches) return false;
    if (el.matches('textarea, select, [contenteditable="true"]')) return true;
    return el.matches('input') && !['checkbox', 'radio', 'button', 'submit', 'file', 'range'].includes((el as HTMLInputElement).type);
  }
}
