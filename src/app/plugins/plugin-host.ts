import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, NgZone, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import DOMPurify from 'dompurify';
import { firstValueFrom } from 'rxjs';

import { TARGET } from '../../platforms/current';
import { ServerService, errorMessage } from '../core/api.config';
import { AuthService } from '../core/auth';
import { DesktopService } from '../core/desktop';
import { ConfirmService, ToastService } from '../core/messages';
import { clockTime, parseDate } from '../core/dates';
import { locale } from '../core/i18n';
import { UnitService } from '../core/unit';
import { PreferencesService } from '../core/preferences';
import { ServerFeaturesService } from '../services/server-features.service';
import { InstalledPlugin, PanelSlot, PluginManifest, PluginPage, PluginPanel, PluginPermission } from './plugin-model';
import { dataUrl, readPackage, text } from './plugin-package';
import { Json, Plan, PluginRequest, readPlan } from './plugin-engine';
import { PlanApp, PlanRunner } from './plugin-plan';
import { PluginTabsService } from './plugin-tabs';
import { SANDBOX_PAGE, workerCode } from './plugin-runtime';
import { IconName, PRIME, PluginNode, ROUTE, checkTree } from './plugin-components';
import { PluginData, PluginStore } from './plugin-store';

/** Préférences › Support des plugins, on this device: « on », « off », null before it was chosen. */
const SUPPORT = 'tb-plugins-support';
const readSupport = (): string | null => {
  try {
    return localStorage.getItem(SUPPORT);
  } catch {
    return 'off';
  }
};

/** A plugin started: its sandbox, the port to its worker. */
interface Running {
  plugin: InstalledPlugin;
  frame: HTMLIFrameElement;
  port: MessagePort;
}

/** A page or panel of a plugin, open somewhere in the app. */
interface OpenView {
  plugin: string;
  view: string;
  context: unknown;
  /** Its HTML, cleaned: what the view shows (view.render). */
  html: ReturnType<typeof signal<string>>;
  /** Or its components (view.show), checked. */
  tree: ReturnType<typeof signal<PluginNode[] | null>>;
}

/** The button of a view that could not be filled. */
const RETRY = 'tb:retry';

const ICONS = /^pi-[a-z0-9-]{1,40}$/;

/**
 * The plugins of the desktop apps (Tauri only, TARGET.desktopOs): installed on this device
 * (PluginStore), started for the account logged in, each in its sandbox (plugin-runtime.ts),
 * stopped when it logs out or changes. Every call of a plugin comes here: checked against the
 * permissions it declared (and the user accepted), done with the client's own services.
 *
 * What plugins show is HTML they give (thermobox.ui.render), cleaned here (no script, no event
 * attribute, no link out, no network image): their buttons and fields send actions back to them.
 * Their CSS (ui.theme) is cleaned too: no url() but their own images, no @import.
 */
@Injectable({ providedIn: 'root' })
export class PluginHostService {
  private readonly doc = inject(DOCUMENT);
  private readonly http = inject(HttpClient);
  private readonly server = inject(ServerService);
  private readonly auth = inject(AuthService);
  private readonly desktop = inject(DesktopService);
  private readonly toasts = inject(ToastService);
  private readonly prefs = inject(PreferencesService);
  private readonly features = inject(ServerFeaturesService);
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);
  private readonly tabs = inject(PluginTabsService);
  private readonly confirm = inject(ConfirmService);
  private readonly unit = inject(UnitService);
  /** The plugin that chose the look of this device (ui.mode), the one that turned the tabs on. */
  private modeOwner: string | null = null;
  private tabsOwner: string | null = null;

  /** Plugins exist in the desktop apps only. */
  readonly supported = TARGET.desktopOs != null;
  /**
   * Préférences › Support des plugins, on this device: off unless the user turns it on. Off,
   * nothing of the plugins exists here: none read, none started, no page, nothing asked to the
   * server. Those installed stay, for the day it is turned on again.
   */
  readonly on = signal(this.supported && readSupport() === 'on');
  /** This system: a plugin made for others is not started here. */
  readonly os = TARGET.desktopOs;

  /** It runs on this system (plugin.json « platforms »: all when absent). */
  runsHere(m: { platforms?: readonly string[] }): boolean {
    return !m.platforms?.length || (this.os != null && m.platforms.includes(this.os));
  }

  /** The plugins of this device, null before they are read. */
  readonly installed = signal<InstalledPlugin[] | null>(null);
  /** Started now, by id. */
  private readonly running = new Map<string, Running>();
  /** Those without code (view.json): nothing runs, their pages are filled by this client. */
  private readonly plans = new Map<string, PlanRunner>();
  /** The last error of each plugin (crash, refused call), shown in the page of the plugins. */
  readonly errors = signal<Record<string, string>>({});

  private readonly allPages = signal<PluginPage[]>([]);
  private readonly allPanels = signal<PluginPanel[]>([]);
  /** Pages in the navigation, of the plugins started. */
  readonly pages = this.allPages.asReadonly();
  readonly panels = this.allPanels.asReadonly();
  panelsOf = (slot: PanelSlot) => computed(() => this.allPanels().filter((p) => p.slot === slot));

  private readonly views = new Map<string, OpenView>();
  private seq = 0;

  constructor() {
    if (!this.supported) return;
    // Before this setting, plugins were always there: a device that has some keeps them
    if (readSupport() == null) {
      void PluginStore.all()
        .then((l) => this.setSupport(l.length > 0))
        .catch(() => undefined);
    }
    effect(() => {
      const on = this.on();
      untracked(() => {
        if (on) void this.reload();
        else this.installed.set(null);
      });
    });
    // The account logged in: its plugins started; another account or none: stopped
    effect(() => {
      const key = this.auth.key();
      const list = this.installed();
      // The engine of the server installed or removed: the parts of its plugins follow
      this.features.has('server-plugins');
      untracked(() => {
        this.stopAll();
        if (key && list) list.filter((p) => p.enabled).forEach((p) => this.start(p));
      });
    });
    // The client parts of the server's plugins, when this device accepts them for this server
    effect(() => {
      const key = this.auth.key();
      const base = this.server.base();
      const offered = this.on() && this.features.has('server-plugins');
      const accepted = this.serverAccepted();
      untracked(() => {
        if (key && offered && accepted) void this.syncServerParts(base);
        else this.serverParts.set(offered ? [] : null);
      });
    });
    // The look changes: the plugins are told
    effect(() => {
      const theme = this.prefs.theme();
      untracked(() => this.broadcast('app:theme', { theme }));
    });
  }

  setSupport(on: boolean): void {
    try {
      localStorage.setItem(SUPPORT, on ? 'on' : 'off');
    } catch {
      /* private mode: for this session only */
    }
    this.on.set(on);
  }

  async reload(): Promise<void> {
    try {
      const list = await PluginStore.all();
      this.installed.set(list.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name)));
    } catch (e) {
      this.installed.set([]);
      this.toasts.error($localize`Plugins illisibles`, errorMessage(e));
    }
  }

  /** Tells the plugins started the page shown (route), after each navigation. */
  routeChanged(url: string): void {
    this.broadcast('app:route', { url });
  }

  // ---------------------------------------------------------------- start, stop

  private start(p: InstalledPlugin): void {
    if (this.isRunning(p.manifest.id) || !this.runsHere(p.manifest)) return;
    // The part of a server plugin: on its server only, and only while this device accepts them
    if (isServerPart(p) && (!this.features.has('server-plugins') || p.source !== serverSource(this.server.base()) || !this.serverAccepted())) return;
    if (p.manifest.view) return this.startPlan(p);
    const code = text(p, p.manifest.main);
    if (code == null) return;
    const frame = this.doc.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('tabindex', '-1');
    frame.className = 'tb-plugin-sandbox';
    frame.dataset['plugin'] = p.manifest.id;
    frame.srcdoc = SANDBOX_PAGE;
    const channel = new MessageChannel();
    const run: Running = { plugin: p, frame, port: channel.port1 };
    this.running.set(p.manifest.id, run);
    const ready = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || e.data?.t !== 'ready') return;
      removeEventListener('message', ready);
      const meta = { id: p.manifest.id, version: p.manifest.version, permissions: p.manifest.permissions ?? [] };
      frame.contentWindow!.postMessage({ t: 'start', code: workerCode(meta, code) }, '*', [channel.port2]);
    };
    addEventListener('message', ready);
    channel.port1.onmessage = (e) => this.zone.run(() => void this.onMessage(run, e.data));
    this.doc.body.appendChild(frame);
    // The views of it already open (started again): asked to fill them
    for (const [instance, v] of this.views) if (v.plugin === p.manifest.id) this.send(p.manifest.id, 'view:open', { view: v.view, instance, context: v.context });
    // What it may want to know first: the look, the page shown
    this.send(p.manifest.id, 'app:theme', { theme: this.prefs.theme() });
    this.send(p.manifest.id, 'app:route', { url: this.router.url });
    // Its look for the whole app (ui.theme)
    if (p.manifest.theme && this.allowed(p, 'ui.theme')) this.applyCss(p, 'theme', text(p, p.manifest.theme) ?? '');
  }

  /** A plugin without code: its pages and panels declared, its views filled when they open. */
  private startPlan(p: InstalledPlugin): void {
    const id = p.manifest.id;
    let plan: Plan;
    try {
      plan = readPlan(text(p, p.manifest.view) ?? '');
    } catch (e) {
      return this.fail(id, (e as Error).message);
    }
    const run = new PlanRunner(plan, this.planApp(p));
    this.plans.set(id, run);
    this.errors.update((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)));
    for (const page of plan.pages) {
      const need = page.slot ? 'ui.panels' : 'ui.pages';
      if (!this.allowed(p, need)) {
        this.fail(id, $localize`Permission non déclarée : ${need}`);
        continue;
      }
      const title = run.say(page.title);
      if (page.slot) this.allPanels.update((l) => [...l, { plugin: id, id: page.id, slot: page.slot!, title }]);
      else this.allPages.update((l) => [...l, { plugin: id, id: page.id, title, icon: icon(page.icon, 'pi-box') }]);
    }
    // The views of it already open (started again)
    for (const [instance, v] of this.views) if (v.plugin === id) run.open(instance, v.view, v.context);
  }

  /** What a plugin without code may use: its requests checked against its permissions. */
  private planApp(p: InstalledPlugin): PlanApp {
    const id = p.manifest.id;
    const name = p.manifest.name;
    const number = (f: number, digits: number, least = digits) => f.toLocaleString(locale(), { minimumFractionDigits: least, maximumFractionDigits: digits });
    const say = (f: () => void) => this.zone.run(f);
    return {
      language: locale().startsWith('fr') ? 'fr' : 'en',
      local: {
        number: (f) => number(f, 2, 0),
        fixed: number,
        temp: (c) => this.unit.withSymbol(c),
        date: (s) => parseDate(s)?.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit' }) ?? null,
        time: (s) => (parseDate(s) ? clockTime(s) : null),
        millis: (s) => (s === null ? Date.now() : (parseDate(s)?.getTime() ?? null)),
      },
      account: () => {
        const u = this.allowed(p, 'account') ? this.auth.user() : null;
        return u ? { username: u.username, role: u.type ?? null } : null;
      },
      request: (r) => this.planRequest(p, r),
      toast: (t, tone) => say(() => (tone === 'bad' ? this.toasts.error(`${name} : ${t}`) : tone === 'warn' ? this.toasts.warn(`${name} : ${t}`) : this.toasts.info(`${name} : ${t}`))),
      notify: (title, body) => {
        if (this.allowed(p, 'notifications')) void this.desktop.notify([{ title: `${name} · ${title}`, body }]);
        else this.fail(id, $localize`Permission non déclarée : ${'notifications'}`);
      },
      navigate: (to) => {
        if (ROUTE.test(to)) say(() => void this.router.navigateByUrl(to));
      },
      confirm: (t) => this.confirm.ask(name, t, { danger: false }),
      remembered: () => (PluginData.get(id, 'state') ?? {}) as Record<string, Json>,
      remember: (kept) => {
        try {
          PluginData.set(id, 'state', { ...((PluginData.get(id, 'state') ?? {}) as object), ...kept });
        } catch {
          /* full: not kept */
        }
      },
      show: (instance, tree) => {
        const shown = checkTree(tree);
        this.views.get(instance)?.tree.set(shown);
      },
      failed: (instance, why) => {
        this.views.get(instance)?.tree.set([
          { type: 'notice', tone: 'warn', title: $localize`Indisponible`, text: why },
          { type: 'button', style: 'text', icon: 'refresh', label: $localize`Réessayer`, action: RETRY },
        ]);
      },
    };
  }

  private async planRequest(p: InstalledPlugin, r: PluginRequest): Promise<unknown> {
    if (r.path.length > 300) throw new Error('invalid path');
    if (r.from === 'plugin') return this.ownApi(p, r.method, r.path, r.body, r.query);
    // Neither the session nor the plugins, « %2F » included: as the native client
    const first = r.path.toLowerCase().replaceAll('%2f', '/').replace(/^\/+/, '').split('/')[0];
    if (['auth', 'server-plugins', 'plugin-api'].includes(first) || first.includes('%')) throw new Error(`path not allowed ${r.path}`);
    return this.request(p, r.method, r.path, r.body, r.query);
  }

  private stop(id: string): void {
    const run = this.running.get(id);
    const plan = this.plans.get(id);
    if (!run && !plan) return;
    plan?.stop();
    this.plans.delete(id);
    run?.port.close();
    run?.frame.remove();
    this.running.delete(id);
    this.doc.head.querySelectorAll(`style[data-plugin="${CSS.escape(id)}"]`).forEach((s) => s.remove());
    this.allPages.update((l) => l.filter((x) => x.plugin !== id));
    this.allPanels.update((l) => l.filter((x) => x.plugin !== id));
    for (const v of this.views.values()) if (v.plugin === id) (v.html.set(''), v.tree.set(null));
    // What it changed in the app goes back as it was
    if (this.modeOwner === id) {
      this.modeOwner = null;
      this.prefs.styleOverride.set(null);
    }
    if (this.tabsOwner === id) {
      this.tabsOwner = null;
      this.tabs.disable();
    }
  }

  private stopAll(): void {
    [...this.running.keys(), ...this.plans.keys()].forEach((id) => this.stop(id));
  }

  /** Started again: after an installation, an update, a change of its state. */
  restart(id: string): void {
    this.stop(id);
    const p = this.installed()?.find((x) => x.manifest.id === id);
    if (p?.enabled && this.auth.key()) this.start(p);
  }

  // ---------------------------------------------------------------- installed plugins

  async save(p: InstalledPlugin): Promise<void> {
    await PluginStore.put(p);
    // Read again: the plugins are started again for the account (constructor)
    await this.reload();
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const p = this.installed()?.find((x) => x.manifest.id === id);
    if (!p) return;
    await this.save({ ...p, enabled });
  }

  async remove(id: string): Promise<void> {
    this.stop(id);
    await PluginStore.remove(id);
    PluginData.clear(id);
    this.errors.update((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)));
    await this.reload();
  }

  isRunning(id: string): boolean {
    return this.running.has(id) || this.plans.has(id);
  }

  // ---------------------------------------------------------------- server plugins

  /** This device runs the client parts of the server's plugins (per server; off by default). */
  readonly serverAccepted = computed(() => {
    this.acceptedTick();
    try {
      return localStorage.getItem(`tb-server-plugins:${this.server.base()}`) === 'on';
    } catch {
      return false;
    }
  });
  private readonly acceptedTick = signal(0);

  /** What the server offers (null: it has no server plugins), with what is on this device. */
  readonly serverParts = signal<{ id: string; name: string; version: string; sha256: string }[] | null>(null);
  readonly serverSyncing = signal(false);

  setServerAccepted(on: boolean): void {
    try {
      const k = `tb-server-plugins:${this.server.base()}`;
      if (on) localStorage.setItem(k, 'on');
      else localStorage.removeItem(k);
    } catch {
      /* private mode: for this session only */
    }
    this.acceptedTick.update((n) => n + 1);
    if (!on) void this.dropServerParts(this.server.base());
  }

  /**
   * The client parts of the plugins running on the server at [base]: those new or changed are
   * downloaded (their SHA-256 checked) and started; those the server no longer has are removed.
   * A part keeps the state the user gave it (off stays off). A plugin of the same id installed
   * otherwise (archive, repository) is left alone.
   */
  async syncServerParts(base: string): Promise<void> {
    if (this.serverSyncing()) return;
    this.serverSyncing.set(true);
    try {
      const list = await firstValueFrom(this.http.get<{ plugins: { id: string; name: string; version: string; sha256: string; url: string }[] }>(this.server.url('/server-plugins/client')));
      if (this.server.base() !== base) return;
      const parts = (list?.plugins ?? []).filter((x) => /^[a-z0-9][a-z0-9.-]{1,62}[a-z0-9]$/.test(x.id) && /^[0-9a-f]{64}$/.test(x.sha256));
      this.serverParts.set(parts.map(({ id, name, version, sha256 }) => ({ id, name, version, sha256 })));
      const source = serverSource(base);
      const installed = this.installed() ?? (await PluginStore.all());
      let changed = false;
      for (const part of parts) {
        const mine = installed.find((x) => x.manifest.id === part.id);
        if (mine && mine.source !== source) continue;
        if (mine && mine.sha256 === part.sha256) continue;
        try {
          const bytes = await firstValueFrom(this.http.get(this.server.url(`/server-plugins/${part.id}/client.tbplugin`), { responseType: 'arraybuffer' }));
          const pkg = await readPackage(new Uint8Array(bytes));
          if (pkg.sha256 !== part.sha256) throw new Error($localize`l'archive reçue n'est pas celle annoncée par le serveur`);
          if (pkg.manifest.id !== part.id) throw new Error($localize`l'archive est celle d'un autre plugin`);
          await PluginStore.put({ manifest: pkg.manifest, files: pkg.files, sha256: pkg.sha256, source, enabled: mine?.enabled ?? true, installedAt: new Date().toISOString() });
          changed = true;
        } catch (e) {
          this.fail(part.id, $localize`Partie client du plugin serveur non installée : ${errorMessage(e)}`);
        }
      }
      for (const p of installed) {
        if (p.source === source && !parts.some((x) => x.id === p.manifest.id)) {
          this.stop(p.manifest.id);
          await PluginStore.remove(p.manifest.id);
          changed = true;
        }
      }
      if (changed) await this.reload();
    } catch (e) {
      this.toasts.error($localize`Plugins du serveur indisponibles`, errorMessage(e));
    } finally {
      this.serverSyncing.set(false);
    }
  }

  private async dropServerParts(base: string): Promise<void> {
    const source = serverSource(base);
    const mine = (this.installed() ?? []).filter((p) => p.source === source);
    for (const p of mine) {
      this.stop(p.manifest.id);
      await PluginStore.remove(p.manifest.id);
    }
    this.serverParts.set([]);
    if (mine.length) await this.reload();
  }

  // ---------------------------------------------------------------- views

  /** A page or panel shown: the plugin is asked to fill it. Returns its instance and its HTML. */
  openView(plugin: string, view: string, context: unknown): { instance: string; html: OpenView['html']; tree: OpenView['tree'] } {
    const instance = `v${++this.seq}`;
    const html = signal('');
    const tree = signal<PluginNode[] | null>(null);
    this.views.set(instance, { plugin, view, context, html, tree });
    // After this change detection: a view without data shows at once
    const plan = this.plans.get(plugin);
    if (plan) queueMicrotask(() => this.views.has(instance) && plan.open(instance, view, context));
    else this.send(plugin, 'view:open', { view, instance, context });
    return { instance, html, tree };
  }

  /** An image of the archive of [plugin] (a data: URL), for its components. */
  asset(plugin: string, path: string): string | null {
    const p = this.installed()?.find((x) => x.manifest.id === plugin);
    return p ? dataUrl(p, path) : null;
  }

  closeView(instance: string): void {
    const v = this.views.get(instance);
    if (!v) return;
    this.views.delete(instance);
    this.plans.get(v.plugin)?.close(instance);
    this.send(v.plugin, 'view:close', { view: v.view, instance, context: v.context });
  }

  /** A button, a field of a view: its action sent to its plugin, with the values of the view. */
  action(instance: string, action: string, values: Record<string, unknown>, data: Record<string, string>): void {
    const v = this.views.get(instance);
    const plan = v && this.plans.get(v.plugin);
    if (plan) return void (action === RETRY ? plan.update(instance, true) : plan.act(instance, action, values, data));
    if (v) this.send(v.plugin, 'view:action', { view: v.view, instance, context: v.context, action, values, data });
  }

  // ---------------------------------------------------------------- calls of the plugins

  private async onMessage(run: Running, m: { t?: string; id?: number; method?: string; args?: unknown[]; message?: string }): Promise<void> {
    if (m?.t === 'crash') {
      this.fail(run.plugin.manifest.id, $localize`Le plugin s'est arrêté : ${m.message}`);
      return;
    }
    if (m?.t !== 'call' || typeof m.id !== 'number' || typeof m.method !== 'string') return;
    try {
      const value = await this.handle(run.plugin, m.method, Array.isArray(m.args) ? m.args : []);
      run.port.postMessage({ t: 'reply', id: m.id, ok: true, value: value ?? null });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      run.port.postMessage({ t: 'reply', id: m.id, ok: false, error });
    }
  }

  private async handle(p: InstalledPlugin, method: string, a: unknown[]): Promise<unknown> {
    const id = p.manifest.id;
    switch (method) {
      case 'server.request':
        return this.request(p, String(a[0]), a[1], a[2], a[3]);
      case 'ui.page': {
        this.need(p, 'ui.pages');
        const d = a[0] as { id?: unknown; title?: unknown; icon?: unknown };
        const page: PluginPage = { plugin: id, id: slug(d?.id), title: label(d?.title), icon: icon(d?.icon, 'pi-box') };
        this.allPages.update((l) => [...l.filter((x) => !(x.plugin === id && x.id === page.id)), page]);
        return null;
      }
      case 'ui.panel': {
        this.need(p, 'ui.panels');
        const d = a[0] as { id?: unknown; title?: unknown; slot?: unknown };
        const slot = d?.slot === 'room' || d?.slot === 'settings' ? d.slot : 'dashboard';
        const panel: PluginPanel = { plugin: id, id: slug(d?.id), slot, title: label(d?.title) };
        this.allPanels.update((l) => [...l.filter((x) => !(x.plugin === id && x.id === panel.id)), panel]);
        return null;
      }
      case 'ui.render': {
        const v = this.views.get(String(a[0]));
        if (!v || v.plugin !== id) throw new Error('unknown view instance');
        v.tree.set(null);
        v.html.set(this.cleanHtml(p, String(a[1] ?? '')));
        return null;
      }
      case 'ui.show': {
        const v = this.views.get(String(a[0]));
        if (!v || v.plugin !== id) throw new Error('unknown view instance');
        const tree = checkTree(a[1]);
        v.html.set('');
        v.tree.set(tree);
        return null;
      }
      case 'api.request':
        return this.ownApi(p, String(a[0]), a[1], a[2], a[3]);
      case 'ui.closeView':
        return null;
      case 'ui.css':
        this.need(p, 'ui.theme');
        this.applyCss(p, 'dynamic', String(a[0] ?? ''));
        return null;
      case 'ui.toast': {
        const kind = a[1];
        const title = `${p.manifest.name} : ${String(a[0] ?? '').slice(0, 300)}`;
        if (kind === 'error') this.toasts.error(title);
        else if (kind === 'warn') this.toasts.warn(title);
        else this.toasts.info(title);
        return null;
      }
      case 'ui.navigate': {
        const path = String(a[0] ?? '');
        // Inside the app only
        if (!/^\/app\/[A-Za-z0-9/_?=&.%-]*$/.test(path) || path.includes('..')) throw new Error('only /app/… paths');
        await this.router.navigateByUrl(path);
        return null;
      }
      case 'ui.mode.get': {
        this.need(p, 'ui.mode');
        const name = (s: string | null) => (s === 'panel' ? 'pro' : s === 'glass' ? 'home' : null);
        return { server: name(this.prefs.serverStyle()), shown: name(this.prefs.style()), chosen: name(this.prefs.styleOverride()) };
      }
      case 'ui.mode.set': {
        this.need(p, 'ui.mode');
        const m = a[0];
        if (m !== 'pro' && m !== 'home' && m != null) throw new Error("mode: 'pro', 'home' or null");
        this.modeOwner = m == null ? null : id;
        this.prefs.styleOverride.set(m === 'pro' ? 'panel' : m === 'home' ? 'glass' : null);
        return null;
      }
      case 'ui.tabs.enable': {
        this.need(p, 'ui.tabs');
        if (this.tabsOwner && this.tabsOwner !== id) throw new Error('tabs: already turned on by another plugin');
        const o = (a[0] ?? {}) as { restore?: unknown; always?: unknown; home?: unknown };
        const home = typeof o.home === 'string' && /^\/app\/[A-Za-z0-9/_?=&.%-]*$/.test(o.home) ? o.home : '/app/overview';
        this.tabsOwner = id;
        this.tabs.enable({ restore: o.restore !== false, always: o.always === true, home });
        return null;
      }
      case 'ui.tabs.disable':
        this.need(p, 'ui.tabs');
        if (this.tabsOwner === id) {
          this.tabsOwner = null;
          this.tabs.disable();
        }
        return null;
      case 'ui.tabs.open': {
        this.need(p, 'ui.tabs');
        if (this.tabsOwner !== id) throw new Error('tabs: not turned on (thermobox.ui.tabs.enable)');
        const path = String(a[0] ?? '');
        if (!/^\/app\/[A-Za-z0-9/_?=&.%-]*$/.test(path) || path.includes('..')) throw new Error('only /app/… paths');
        this.tabs.open(path, a[1] === true);
        return null;
      }
      case 'ui.context':
        return { route: this.router.url, theme: this.doc.documentElement.dataset['theme'] ?? 'light', language: this.doc.documentElement.lang, platform: TARGET.name };
      case 'storage.get':
        return PluginData.get(id, String(a[0]));
      case 'storage.set':
        PluginData.set(id, String(a[0]), a[1] ?? null);
        return null;
      case 'account.get': {
        this.need(p, 'account');
        const u = this.auth.user();
        return { username: u?.username ?? null, role: u?.type ?? null, server: this.server.readable(), serverName: this.features.name() };
      }
      case 'notify':
        this.need(p, 'notifications');
        await this.desktop.notify([{ title: `${p.manifest.name} · ${String(a[0]).slice(0, 100)}`, body: String(a[1] ?? '').slice(0, 300) }]);
        return null;
      default:
        throw new Error(`unknown method ${method}`);
    }
  }

  /** A call to the ThermoBox server, with the account's rights: a path of its API only. */
  private async request(p: InstalledPlugin, verb: string, path: unknown, body: unknown, query: unknown): Promise<unknown> {
    const m = verb.toUpperCase();
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(m)) throw new Error('method not allowed');
    this.need(p, m === 'GET' ? 'server.read' : 'server.write');
    const s = String(path ?? '');
    // /rooms, /measurements?…: a path of the API, nothing else (no other host, no way out)
    if (!/^\/[A-Za-z0-9/_.%-]*$/.test(s) || s.includes('..') || s.startsWith('//') || /^\/(auth|v\d)\b/.test(s)) throw new Error('invalid API path');
    let params = new HttpParams();
    if (query && typeof query === 'object') {
      for (const [k, v] of Object.entries(query as Record<string, unknown>)) if (v != null) params = params.set(k, String(v));
    }
    try {
      return await firstValueFrom(this.http.request(m, this.server.url(s), { body: body ?? undefined, params }));
    } catch (e) {
      throw new Error(errorMessage(e));
    }
  }

  /**
   * A call to the routes of its own server plugin (the same id), with the account's rights: no
   * permission needed, it reaches nothing else (/api/v2/plugin-api/<its id>/…).
   */
  private async ownApi(p: InstalledPlugin, verb: string, path: unknown, body: unknown, query: unknown): Promise<unknown> {
    const m = verb.toUpperCase();
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(m)) throw new Error('method not allowed');
    if (!this.features.has('server-plugins')) throw new Error('this server has no server plugins');
    const s = String(path ?? '');
    if (!/^\/[A-Za-z0-9/_.:%-]*$/.test(s) || s.includes('..') || s.startsWith('//')) throw new Error('invalid path');
    let params = new HttpParams();
    if (query && typeof query === 'object') {
      for (const [k, v] of Object.entries(query as Record<string, unknown>)) if (v != null) params = params.set(k, String(v));
    }
    try {
      return await firstValueFrom(this.http.request(m, this.server.url(`/plugin-api/${p.manifest.id}${s}`), { body: body ?? undefined, params }));
    } catch (e) {
      throw new Error(errorMessage(e));
    }
  }

  private allowed(p: InstalledPlugin, perm: PluginPermission): boolean {
    return (p.manifest.permissions ?? []).includes(perm);
  }

  private need(p: InstalledPlugin, perm: PluginPermission): void {
    if (!this.allowed(p, perm)) {
      const msg = $localize`Permission non déclarée : ${perm}`;
      this.fail(p.manifest.id, msg);
      throw new Error(`permission not declared: ${perm}`);
    }
  }

  private fail(id: string, message: string): void {
    this.errors.update((e) => ({ ...e, [id]: message }));
  }

  private send(plugin: string, name: string, data: unknown): void {
    this.running.get(plugin)?.port.postMessage({ t: 'event', name, data });
  }

  private broadcast(name: string, data: unknown): void {
    for (const id of this.running.keys()) this.send(id, name, data);
  }

  // ---------------------------------------------------------------- what plugins show

  /** CSS of a plugin for the whole app: without network (url() but its images, @import). */
  private applyCss(p: InstalledPlugin, part: string, css: string): void {
    const id = p.manifest.id;
    let el = this.doc.head.querySelector<HTMLStyleElement>(`style[data-plugin="${CSS.escape(id)}"][data-part="${part}"]`);
    if (!el) {
      el = this.doc.createElement('style');
      el.dataset['plugin'] = id;
      el.dataset['part'] = part;
      this.doc.head.appendChild(el);
    }
    el.textContent = cleanCss(p, css.slice(0, 200_000));
  }

  /** The HTML of a view: no script, no event attribute, no link out, images from the plugin only. */
  cleanHtml(p: InstalledPlugin, html: string): string {
    const purify = DOMPurify(this.doc.defaultView!);
    purify.addHook('uponSanitizeAttribute', (node, data) => {
      const n = data.attrName;
      if (n === 'src') {
        const v = data.attrValue.trim();
        const asset = v.startsWith('asset:') ? dataUrl(p, v.slice(6)) : null;
        if (asset) data.attrValue = asset;
        else if (!v.startsWith('data:image/')) data.keepAttr = false;
      } else if (n === 'href') {
        // No link out: data-route for the pages of the app
        data.keepAttr = data.attrValue === '#';
      } else if (n === 'style') {
        data.attrValue = cleanCss(p, data.attrValue);
      } else if (n === 'class') {
        // Its icons and the classes of the app keep their look
        data.attrValue = data.attrValue.replace(/[^\w\s-]/g, '');
      }
    });
    const out = purify.sanitize(html.slice(0, 500_000), {
      ALLOWED_TAGS: [
        'a', 'abbr', 'article', 'aside', 'b', 'blockquote', 'br', 'button', 'caption', 'code', 'dd', 'del', 'details', 'div', 'dl', 'dt',
        'em', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'input',
        'ins', 'kbd', 'label', 'legend', 'li', 'mark', 'meter', 'nav', 'ol', 'optgroup', 'option', 'p', 'pre', 'progress', 'q', 's', 'section',
        'select', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'textarea', 'tfoot', 'th', 'thead', 'time', 'tr',
        'u', 'ul',
      ],
      ALLOWED_ATTR: [
        'alt', 'aria-label', 'aria-hidden', 'aria-describedby', 'checked', 'class', 'colspan', 'datetime', 'disabled', 'for', 'height', 'high',
        'href', 'id', 'low', 'max', 'maxlength', 'min', 'multiple', 'name', 'open', 'optimum', 'placeholder', 'readonly', 'role', 'rows',
        'rowspan', 'selected', 'size', 'src', 'step', 'style', 'title', 'type', 'value', 'width',
      ],
      ALLOW_DATA_ATTR: true,
      SANITIZE_NAMED_PROPS: true,
      FORBID_ATTR: ['formaction', 'action', 'srcset', 'ping'],
    });
    purify.removeAllHooks();
    return out;
  }
}

/** CSS without network: url() kept for the images of the plugin and data: only; no @import. */
export function cleanCss(p: Pick<InstalledPlugin, 'files'>, css: string): string {
  // The images allowed put aside, then every other url( dropped (broken quoting, escapes too)
  const kept: string[] = [];
  const out = css
    .replace(/\u0000/g, '')
    .replace(/\\/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(/(?:-webkit-)?image-set\([^)]*\)/gi, 'none')
    .replace(/expression\s*\(/gi, '(')
    .replace(/-moz-binding\s*:[^;]*;?/gi, '')
    .replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (_, _q, u: string) => {
      const v = u.trim();
      const d = v.startsWith('asset:') ? dataUrl(p, v.slice(6)) : v.startsWith('data:image/') && !/["'\s]/.test(v) ? v : null;
      if (!d) return 'none';
      kept.push(d);
      return `\u0000${kept.length - 1}\u0000`;
    })
    .replace(/url\(/gi, 'none(');
  return out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => `url("${kept[+i]}")`);
}

function slug(v: unknown): string {
  const s = typeof v === 'string' ? v : '';
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(s)) throw new Error('id: lower case letters, digits and dashes');
  return s;
}

function label(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw new Error('a title is needed');
  return s.slice(0, 40);
}

/** A PrimeIcon (« pi-cloud »), or one of the icons both clients know (« cloud », plugin-components.ts). */
function icon(v: unknown, fallback: string): string {
  if (typeof v === 'string' && v in PRIME) return PRIME[v as IconName];
  return typeof v === 'string' && ICONS.test(v) ? v : fallback;
}

/** The source of the client parts of the plugins of the server at [base]. */
export function serverSource(base: string): string {
  return `server:${base}`;
}

export function isServerPart(p: Pick<InstalledPlugin, 'source'>): boolean {
  return p.source.startsWith('server:');
}

export type { PluginManifest };
