import { DOCUMENT } from '@angular/common';
import { Injectable, Injector, effect, inject, runInInjectionContext } from '@angular/core';

import { AppUpdateProgress, DesktopService, SystemNotification } from '../../app/core/desktop';
import { language } from '../../app/core/i18n';
import { ConfirmService } from '../../app/core/messages';
import { PreferencesService } from '../../app/core/preferences';
import { CertificateQuestion, askCertificatesWith } from './tls';

/**
 * What the three desktop apps (Tauri) share, in the place of the web's DesktopService
 * (TARGET.providers); each system completes it (platforms/windows, macos, linux):
 * - the links to other sites open in the browser of the system;
 * - the preferences changed in one window apply at once in the others (the settings window of
 *   macOS);
 * - the menu bar of macOS and the titles of the windows in the language of the page;
 * - the window itself: minimize, maximize, close, its theme;
 * - the notifications of the system, the images of the server fetched through Rust;
 * - a server whose certificate the system does not know: trusted after its fingerprint (tls.ts).
 */
@Injectable()
export class TauriDesktopService extends DesktopService {
  protected readonly doc = inject(DOCUMENT);
  protected readonly injector = inject(Injector);
  override readonly active = true;

  override start(): void {
    // The menu bar of macOS and the titles of the windows in the language of the page
    void import('@tauri-apps/api/core').then(({ invoke }) => invoke('app_language', { lang: language() }).catch(() => undefined));
    // External links: the browser of the system, not a window of the app
    this.doc.addEventListener('click', (e) => this.externalLink(e), true);
    // F1 to F12 (and beyond): none of the actions of the web view (F5 reload, F7 caret
    // browsing of WebKitGTK, F11 full screen, F12 inspector…). The app's own uses of a key
    // (F4 opens a list, menus.ts) still see it: only what the web view would do is stopped.
    this.doc.defaultView?.addEventListener(
      'keydown',
      (e) => {
        if (/^F\d{1,2}$/.test(e.key)) e.preventDefault();
      },
      true,
    );
    this.syncPreferences();
    void this.listen();
    askCertificatesWith((q) => this.askCertificate(q));
  }

  /**
   * A server whose certificate the system does not know (self-signed): its fingerprint, to compare
   * with the one the server printed at startup, before trusting it. A certificate that changed
   * since it was trusted says so.
   */
  private askCertificate(q: CertificateQuestion): Promise<boolean> {
    const confirm = this.injector.get(ConfirmService);
    const changed = q.previous != null;
    const message = changed
      ? $localize`Le certificat de ${q.host}:host: a changé depuis que tu lui as fait confiance. Si le serveur n'a pas été réinstallé ni son certificat renouvelé, quelqu'un se fait peut-être passer pour lui.` +
        '\n\n' +
        $localize`Nouvelle empreinte SHA-256 :` +
        '\n' +
        q.fingerprint +
        '\n\n' +
        $localize`Ancienne :` +
        '\n' +
        q.previous
      : $localize`${q.host}:host: présente un certificat que cet ordinateur ne connaît pas (auto-signé). Compare son empreinte SHA-256 avec celle que le serveur affiche au démarrage (« its SHA-256 fingerprint » dans son journal) avant de lui faire confiance :` +
        '\n\n' +
        q.fingerprint;
    return confirm.ask(changed ? $localize`Le certificat du serveur a changé` : $localize`Certificat non reconnu`, message, {
      confirm: $localize`Faire confiance`,
      danger: changed,
    });
  }

  protected async listen(): Promise<void> {
    const { listen } = await import('@tauri-apps/api/event');
    // « À propos de Thermobox » of the menu bar (macOS)
    await listen<string>('tb-open', (e) => {
      if (e.payload === 'about') void this.router.navigateByUrl(this.auth.user() ? '/app/about' : '/about');
    });
  }

  /** The window fills the screen or not, followed (the systems whose page draws the title bar). */
  protected async followMaximized(): Promise<void> {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const w = getCurrentWindow();
    this.maximized.set(await w.isMaximized());
    await w.onResized(async () => this.maximized.set(await w.isMaximized()));
  }

  /** The other windows of the app learn that the preferences changed, and this one from them. */
  private syncPreferences(): void {
    const prefs = this.injector.get(PreferencesService);
    void import('@tauri-apps/api/event').then((e) => e.listen('tb-preferences', () => prefs.reload()));
    runInInjectionContext(this.injector, () =>
      effect(() => {
        if (prefs.saves()) void import('@tauri-apps/api/event').then((e) => e.emit('tb-preferences'));
      }),
    );
  }

  override async windowTheme(choice: 'light' | 'dark' | 'auto', shown: 'light' | 'dark'): Promise<void> {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('window_theme', { theme: choice === 'auto' ? null : choice, dark: shown === 'dark' });
  }

  async minimize(): Promise<void> {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().minimize();
  }

  async toggleMaximize(): Promise<void> {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().toggleMaximize();
  }

  async close(): Promise<void> {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().close();
  }

  override async notify(texts: SystemNotification[]): Promise<void> {
    const { sendNotification } = await import('@tauri-apps/plugin-notification');
    for (const n of texts) sendNotification({ title: n.title, body: n.body });
  }

  override async notificationPermission(ask: boolean): Promise<boolean> {
    const n = await import('@tauri-apps/plugin-notification');
    if (await n.isPermissionGranted()) return true;
    return ask && (await n.requestPermission()) === 'granted';
  }

  // Updates of the app itself (src-tauri/src/updater.rs)
  override async updaterSupport(): Promise<string | null> {
    const { invoke } = await import('@tauri-apps/api/core');
    return (await invoke<string | null>('updater_support').catch(() => null)) ?? null;
  }

  override async updaterCheck(tag: string): Promise<string | null> {
    const { invoke } = await import('@tauri-apps/api/core');
    return (await invoke<string | null>('updater_check', { tag })) ?? null;
  }

  override async updaterInstall(progress: (p: AppUpdateProgress) => void): Promise<void> {
    const { Channel, invoke } = await import('@tauri-apps/api/core');
    const channel = new Channel<AppUpdateProgress>();
    channel.onmessage = progress;
    await invoke('updater_install', { progress: channel });
  }

  private readonly images = new Map<string, Promise<string>>();

  /**
   * An image of a ThermoBox server: fetched through Rust (as the API calls, prepareTauri), shown
   * from memory. The tauri:// page of macOS and Linux would not load an http:// image of the
   * local network itself.
   */
  override imageSource(url: string): Promise<string> {
    if (!/^https?:/i.test(url)) return Promise.resolve(url);
    let p = this.images.get(url);
    if (!p) {
      p = fetch(url)
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
        .then((b) => URL.createObjectURL(b));
      p.catch(() => this.images.delete(url));
      this.images.set(url, p);
    }
    return p;
  }

  private externalLink(e: MouseEvent): void {
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a) return;
    const href = a.href;
    if (!/^(https?:|mailto:)/.test(href)) return;
    try {
      if (new URL(href).origin === location.origin) return;
    } catch {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    void import('@tauri-apps/plugin-opener').then((o) => o.openUrl(href));
  }
}
