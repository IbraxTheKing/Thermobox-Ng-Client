import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

import { ServerService } from '../core/api.config';
import { MenuList, SEPARATOR, hasMenus, showMenu } from '../core/context-menu';
import { TitleService } from '../core/title';

/** A tab: a page of the app, with its title and where it was scrolled. */
export interface AppTab {
  id: number;
  url: string;
  title: string;
  scroll: number;
}

/** What the plugin asked (thermobox.ui.tabs.enable). */
export interface TabsOptions {
  /** The tabs open again at the next start (per server). */
  restore: boolean;
  /** The bar shown with a single tab too. */
  always: boolean;
  /** A new tab (+, Ctrl+T) opens this page. */
  home: string;
}

const PAGE = /^\/app\/[A-Za-z0-9/_?=&.%-]*$/;
const MAX = 20;

/**
 * Tabs of pages, as in a browser, for the plugins that ask them (permission « ui.tabs »): a bar
 * above the page; Ctrl+click or middle click on a link of the app opens it in a new tab
 * (in the background, Shift: shown); Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+1…9; tabs reordered by drag,
 * closed with their × or a middle click, a menu on each (desktop apps). The tab shown follows the
 * navigation: its page, its title. Each tab keeps where its page was scrolled.
 *
 * Off when no plugin asks them (the plugin stopped, removed, turned off): the bar goes, the app
 * navigates as before. Kept per server on this device when the plugin asks it (restore).
 */
@Injectable({ providedIn: 'root' })
export class PluginTabsService {
  private readonly doc = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly titles = inject(TitleService);
  private readonly server = inject(ServerService);

  /** The options of the plugin that turned them on, null: off. */
  readonly options = signal<TabsOptions | null>(null);
  readonly tabs = signal<AppTab[]>([]);
  readonly active = signal(0);
  readonly enabled = computed(() => this.options() != null);
  /** The bar: on, and two tabs or more (or always). */
  readonly shown = computed(() => {
    const o = this.options();
    return o != null && (o.always || this.tabs().length > 1);
  });

  private seq = 0;
  /** A tab being shown: its scroll put back after its page arrives. */
  private restoring: number | null = null;

  constructor() {
    // The page shown: the tab shown follows (its address, its title)
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => {
      if (!this.enabled()) return;
      const url = e.urlAfterRedirects;
      if (!PAGE.test(url)) return;
      this.tabs.update((l) => l.map((t) => (t.id === this.active() ? { ...t, url } : t)));
      const top = this.restoring;
      this.restoring = null;
      if (top != null) setTimeout(() => scrollTo({ top, behavior: 'instant' }), 60);
    });
    effect(() => {
      const title = this.titles.title();
      if (!this.enabled()) return;
      untracked(() => this.tabs.update((l) => l.map((t) => (t.id === this.active() ? { ...t, title } : t))));
    });
    // Kept (per server) when asked
    effect(() => {
      const o = this.options();
      const tabs = this.tabs();
      const active = this.active();
      if (!o?.restore) return;
      try {
        localStorage.setItem(this.key(), JSON.stringify({ tabs: tabs.map(({ url, title }) => ({ url, title })), active: tabs.findIndex((t) => t.id === active) }));
      } catch {
        /* Full or refused: not kept */
      }
    });
    this.doc.addEventListener('click', (e) => this.onLink(e), true);
    this.doc.addEventListener('auxclick', (e) => this.onLink(e), true);
    this.doc.addEventListener('keydown', (e) => this.onKey(e));
  }

  /** Turned on by a plugin: the tabs of before (restore), else the page shown. */
  enable(options: TabsOptions): void {
    const first = !this.options();
    this.options.set(options);
    if (!first) return;
    const here = this.router.url;
    let tabs: AppTab[] = [];
    let active = 0;
    if (options.restore) {
      try {
        const saved = JSON.parse(localStorage.getItem(this.key()) ?? 'null') as { tabs?: { url?: unknown; title?: unknown }[]; active?: number } | null;
        tabs = (saved?.tabs ?? [])
          .filter((t) => typeof t.url === 'string' && PAGE.test(t.url))
          .slice(0, MAX)
          .map((t) => ({ id: ++this.seq, url: t.url as string, title: typeof t.title === 'string' ? t.title : '', scroll: 0 }));
        active = Math.min(Math.max(saved?.active ?? 0, 0), tabs.length - 1);
      } catch {
        tabs = [];
      }
    }
    if (!tabs.length) {
      this.tabs.set([{ id: ++this.seq, url: here, title: this.titles.title(), scroll: 0 }]);
      this.active.set(this.seq);
      return;
    }
    this.tabs.set(tabs);
    this.active.set(tabs[active].id);
    if (tabs[active].url !== here) void this.router.navigateByUrl(tabs[active].url);
  }

  /** Off (the plugin stopped): the page shown stays. */
  disable(): void {
    this.options.set(null);
    this.tabs.set([]);
  }

  /** A new tab on [url] (the page of a new tab without one), shown or in the background. */
  open(url?: string, background = false, title = ''): void {
    const o = this.options();
    if (!o) return;
    const target = url && PAGE.test(url) ? url : o.home;
    if (this.tabs().length >= MAX) return;
    const tab: AppTab = { id: ++this.seq, url: target, title: title.slice(0, 80), scroll: 0 };
    const i = this.tabs().findIndex((t) => t.id === this.active());
    this.tabs.update((l) => [...l.slice(0, i + 1), tab, ...l.slice(i + 1)]);
    if (!background) this.select(tab.id);
  }

  select(id: number): void {
    if (id === this.active()) return;
    const tab = this.tabs().find((t) => t.id === id);
    if (!tab) return;
    const y = scrollY;
    this.tabs.update((l) => l.map((t) => (t.id === this.active() ? { ...t, scroll: y } : t)));
    this.active.set(id);
    this.restoring = tab.scroll;
    if (tab.title) this.titles.set(tab.title);
    void this.router.navigateByUrl(tab.url);
  }

  close(id: number): void {
    const l = this.tabs();
    if (l.length <= 1) return;
    const i = l.findIndex((t) => t.id === id);
    if (i < 0) return;
    if (id === this.active()) this.select((l[i + 1] ?? l[i - 1]).id);
    this.tabs.update((x) => x.filter((t) => t.id !== id));
  }

  closeOthers(id: number): void {
    this.select(id);
    this.tabs.update((l) => l.filter((t) => t.id === id));
  }

  duplicate(id: number): void {
    const t = this.tabs().find((x) => x.id === id);
    if (t) this.open(t.url, true, t.title);
  }

  /** Dragged to the place of [to]. */
  move(id: number, to: number): void {
    this.tabs.update((l) => {
      const from = l.findIndex((t) => t.id === id);
      const at = l.findIndex((t) => t.id === to);
      if (from < 0 || at < 0 || from === at) return l;
      const next = [...l];
      const [t] = next.splice(from, 1);
      next.splice(at, 0, t);
      return next;
    });
  }

  menu(id: number): MenuList {
    const n = this.tabs().length;
    return [
      { label: $localize`Nouvel onglet`, action: () => this.open(), shortcut: 'CmdOrCtrl+T' },
      { label: $localize`Dupliquer l'onglet`, action: () => this.duplicate(id) },
      SEPARATOR,
      { label: $localize`Fermer l'onglet`, action: () => this.close(id), disabled: n <= 1, shortcut: 'Ctrl+W' },
      { label: $localize`Fermer les autres onglets`, action: () => this.closeOthers(id), disabled: n <= 1 },
    ];
  }

  // ---------------------------------------------------------------- links, keys

  /** Ctrl / ⌘ + click, middle click on a link of the app: a new tab (Shift: shown). */
  private onLink(e: MouseEvent): void {
    if (!this.enabled()) return;
    const middle = e.type === 'auxclick' && e.button === 1;
    const modified = e.type === 'click' && e.button === 0 && (e.ctrlKey || e.metaKey);
    if (!middle && !modified) return;
    const a = (e.target as Element | null)?.closest?.('a[href]');
    if (!a || a.closest('.tb-tabbar')) return;
    const href = a.getAttribute('href') ?? '';
    if (!PAGE.test(href)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // Its name until its page says (the link's label, else its text)
    const name = (a.getAttribute('aria-label') || a.getAttribute('title') || a.textContent || '').replace(/\s+/g, ' ').trim().replace(/^(Ouvrir|Open) /, '');
    this.open(href, !e.shiftKey, name);
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.enabled() || e.altKey) return;
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
    const l = this.tabs();
    const i = l.findIndex((t) => t.id === this.active());
    if (k === 't' && !e.shiftKey) this.open();
    else if (k === 'w' && e.ctrlKey && !e.shiftKey) this.close(this.active());
    else if (e.key === 'Tab' && e.ctrlKey && l.length > 1) this.select(l[(i + (e.shiftKey ? l.length - 1 : 1)) % l.length].id);
    else if (/^[1-9]$/.test(e.key) && !e.shiftKey && l.length > 1) this.select((e.key === '9' ? l[l.length - 1] : l[+e.key - 1] ?? l[l.length - 1]).id);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  private key(): string {
    return `tb-plugin-tabs:${this.server.base()}`;
  }
}

/** The bar of the tabs, above the page (shell). */
@Component({
  selector: 'tb-tab-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'tb-tabbar', role: 'tablist', '[attr.aria-label]': 'label.bar' },
  template: `
    @for (t of tabs.tabs(); track t.id; let i = $index) {
      <div class="tb-tab" role="tab" [class.tb-tab-on]="t.id === tabs.active()" [attr.aria-selected]="t.id === tabs.active()"
           [class.tb-tab-drop]="dropOn() === t.id" tabindex="0" draggable="true" [title]="t.title || t.url"
           (click)="tabs.select(t.id)" (auxclick)="$event.button === 1 && tabs.close(t.id)" (keydown.enter)="tabs.select(t.id)"
           (contextmenu)="menu($event, t.id)"
           (dragstart)="dragging = t.id" (dragover)="over($event, t.id)" (dragleave)="dropOn.set(null)" (drop)="drop($event, t.id)" (dragend)="dropOn.set(null)">
        <span class="tb-tab-title">{{ t.title || label.new }}</span>
        @if (tabs.tabs().length > 1) {
          <button type="button" class="tb-tab-close" [attr.aria-label]="label.close" [title]="label.close" (click)="$event.stopPropagation(); tabs.close(t.id)">
            <i class="pi pi-times"></i>
          </button>
        }
      </div>
    }
    <button type="button" class="tb-tab-new" [attr.aria-label]="label.new" [title]="label.new" (click)="tabs.open()">
      <i class="pi pi-plus"></i>
    </button>
  `,
})
export class TbTabBar {
  protected readonly tabs = inject(PluginTabsService);
  protected readonly label = { bar: $localize`Onglets`, new: $localize`Nouvel onglet`, close: $localize`Fermer l'onglet` };
  protected readonly dropOn = signal<number | null>(null);
  protected dragging: number | null = null;

  protected over(e: DragEvent, id: number): void {
    if (this.dragging == null) return;
    e.preventDefault();
    this.dropOn.set(id);
  }

  protected drop(e: DragEvent, id: number): void {
    e.preventDefault();
    if (this.dragging != null) this.tabs.move(this.dragging, id);
    this.dragging = null;
    this.dropOn.set(null);
  }

  protected menu(e: MouseEvent, id: number): void {
    if (!hasMenus()) return;
    e.preventDefault();
    void showMenu(this.tabs.menu(id), e.clientX, e.clientY);
  }
}
