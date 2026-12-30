/**
 * Plugins of the desktop apps (Tauri only): what a plugin is, what it may ask. docs/plugins.md.
 *
 * A plugin is a .tbplugin archive (a zip): plugin.json (its manifest), then either view.json (its
 * pages described, no code: both clients run it) or its code (main.js, run in a sandbox without
 * network, this client only), and what it shows (CSS, images). It talks to the app through the
 * API of the client only (plugin-runtime.ts), within the permissions it declares and the user
 * accepted when installing it.
 */

/** What a plugin may ask, accepted at installation. */
export type PluginPermission =
  /** Read the ThermoBox server (GET of /api/v2/…), with the rights of the account. */
  | 'server.read'
  /** Change it (POST, PUT, PATCH, DELETE: setpoints, rooms…), with the rights of the account. */
  | 'server.write'
  /** The name and role of the account, the server it is on. */
  | 'account'
  /** Pages of its own in the navigation. */
  | 'ui.pages'
  /** Panels in the pages of the app (Aperçu, a room). */
  | 'ui.panels'
  /** Restyle the whole app (CSS applied to every page). */
  | 'ui.theme'
  /** Show the app in Pro or Maison on this device, whatever the server's look. */
  | 'ui.mode'
  /** Pages in tabs, as in a browser. */
  | 'ui.tabs'
  /** Notifications of the system. */
  | 'notifications';

export const PERMISSIONS: readonly PluginPermission[] = ['server.read', 'server.write', 'account', 'ui.pages', 'ui.panels', 'ui.theme', 'ui.mode', 'ui.tabs', 'notifications'];

/** What the user is told before accepting. */
export function permissionLabel(p: PluginPermission): { label: string; icon: string; risky: boolean } {
  switch (p) {
    case 'server.read':
      return { label: $localize`Lire les données du serveur (salles, températures, consignes…) avec vos droits`, icon: 'pi-eye', risky: false };
    case 'server.write':
      return { label: $localize`Modifier les données du serveur (consignes, salles…) avec vos droits`, icon: 'pi-pencil', risky: true };
    case 'account':
      return { label: $localize`Connaître votre nom d'utilisateur, votre rôle et le serveur`, icon: 'pi-user', risky: false };
    case 'ui.pages':
      return { label: $localize`Ajouter des pages à la navigation`, icon: 'pi-window-maximize', risky: false };
    case 'ui.panels':
      return { label: $localize`Ajouter des panneaux dans l'Aperçu et les salles`, icon: 'pi-th-large', risky: false };
    case 'ui.theme':
      return { label: $localize`Modifier l'apparence de toute l'application`, icon: 'pi-palette', risky: true };
    case 'ui.mode':
      return { label: $localize`Afficher le mode Pro ou Maison sur cet appareil, quel que soit le choix du serveur`, icon: 'pi-home', risky: false };
    case 'ui.tabs':
      return { label: $localize`Ouvrir les pages dans des onglets`, icon: 'pi-clone', risky: false };
    case 'notifications':
      return { label: $localize`Afficher des notifications`, icon: 'pi-bell', risky: false };
  }
}

/** The desktop systems a plugin runs on (plugin.json « platforms »; absent: all of them). */
export type PluginPlatform = 'windows' | 'macos' | 'linux';
export const PLATFORMS: readonly PluginPlatform[] = ['windows', 'macos', 'linux'];

export function platformLabel(p: PluginPlatform): string {
  return p === 'windows' ? 'Windows' : p === 'macos' ? 'macOS' : 'Linux';
}

/** « Windows uniquement », « macOS et Linux »…; null when it runs on all of them. */
export function platformsText(list: readonly PluginPlatform[] | undefined): string | null {
  if (!list?.length || PLATFORMS.every((p) => list.includes(p))) return null;
  const names = PLATFORMS.filter((p) => list.includes(p)).map(platformLabel);
  return names.length === 1 ? $localize`${names[0]} uniquement` : $localize`${names[0]} et ${names[1]}`;
}

/** What a plugin is, to find it (plugin.json « categories »; absent: guessed, categoriesOf). */
export type PluginCategory = 'theme' | 'feature' | 'customization' | 'accessibility';
export const CATEGORIES: readonly PluginCategory[] = ['theme', 'feature', 'customization', 'accessibility'];

/** label: the filter (« Thèmes »); one: on a plugin (« Thème »). */
export function categoryLabel(c: PluginCategory): { label: string; one: string; icon: string } {
  switch (c) {
    case 'theme':
      return { label: $localize`Thèmes`, one: $localize`Thème`, icon: 'pi-palette' };
    case 'feature':
      return { label: $localize`Fonctionnalités`, one: $localize`Fonctionnalité`, icon: 'pi-bolt' };
    case 'customization':
      return { label: $localize`Personnalisation`, one: $localize`Personnalisation`, icon: 'pi-sliders-h' };
    case 'accessibility':
      return { label: $localize`Accessibilité`, one: $localize`Accessibilité`, icon: 'pi-eye' };
  }
}

/** Its categories: those it declares, else a theme when it only restyles, else a feature. */
export function categoriesOf(m: { categories?: readonly PluginCategory[]; theme?: string; permissions?: readonly PluginPermission[] }): PluginCategory[] {
  if (m.categories?.length) return [...m.categories];
  const perms = m.permissions ?? [];
  return m.theme || (perms.length > 0 && perms.every((p) => p === 'ui.theme')) ? ['theme'] : ['feature'];
}

/** Where a panel of a plugin goes. */
export type PanelSlot = 'dashboard' | 'room' | 'settings';

export interface PluginManifest {
  /** Reverse domain or a slug: lower case, digits, dots and dashes (« ax.ibr.weather »). */
  id: string;
  name: string;
  /** Semantic version, « 1.2.0 ». */
  version: string;
  description?: string;
  author?: string;
  homepage?: string;
  /** The oldest client it works with (« 26.12.0 »). */
  minClient?: string;
  /** Its pages and panels described without code (view.json): it runs in both clients. */
  view?: string;
  /** Its code, run in the sandbox: main.js by default, none with a view. */
  main?: string;
  /** CSS applied to the whole app (permission ui.theme). */
  theme?: string;
  /** Its icon, a PNG or SVG of the archive. */
  icon?: string;
  /** What it looks like: a picture of the archive (PNG, JPEG, WebP; 3:1, 960 × 320), above its card. */
  banner?: string;
  permissions?: PluginPermission[];
  /** The systems it runs on (its look made for one of them…); absent: Windows, macOS and Linux. */
  platforms?: PluginPlatform[];
  /** What it is (thème, fonctionnalité…), to filter the lists; absent: categoriesOf guesses. */
  categories?: PluginCategory[];
  /**
   * The clients it runs in: « angular » (this one), « native » (Thermobox-Client). In the index
   * of a repository, plugin:pack writes it; in an archive, its view says it (isUniversal).
   */
  clients?: PluginClient[];
}

/** The ThermoBox clients a plugin may run in. */
export type PluginClient = 'angular' | 'native';
export const CLIENTS: readonly PluginClient[] = ['angular', 'native'];

/** A plugin on this device. */
export interface InstalledPlugin {
  manifest: PluginManifest;
  /** The files of its archive, by path (« main.js », « img/logo.png »). */
  files: Record<string, Uint8Array>;
  enabled: boolean;
  installedAt: string;
  /**
   * Where it came from: the URL of the index of its repository, « archive », or « server:<API
   * base> » for the client part of a plugin of that ThermoBox server (run only there).
   */
  source: string;
  /** SHA-256 of its archive (hex). */
  sha256: string;
}

/** A plugin of a repository (its index.json). */
export interface RepositoryPlugin {
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  homepage?: string;
  /** URL of its icon (shown by the app, not by the plugin). */
  icon?: string;
  /** URL of its banner: what it looks like, above its card. */
  banner?: string;
  /** URL of its .tbplugin archive. */
  download: string;
  /** SHA-256 of the archive (hex): checked after the download. */
  sha256: string;
  minClient?: string;
  permissions?: PluginPermission[];
  platforms?: PluginPlatform[];
  categories?: PluginCategory[];
  clients?: PluginClient[];
}

export interface RepositoryIndex {
  name: string;
  description?: string;
  plugins: RepositoryPlugin[];
}

/** A page of a plugin in the navigation. */
export interface PluginPage {
  plugin: string;
  id: string;
  title: string;
  icon: string;
}

/** A panel of a plugin in a page of the app. */
export interface PluginPanel {
  plugin: string;
  id: string;
  slot: PanelSlot;
  title: string;
}

const ID = /^[a-z0-9][a-z0-9.-]{1,62}[a-z0-9]$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** The manifest checked; throws with what is wrong. */
export function checkManifest(raw: unknown): PluginManifest {
  const m = raw as Partial<PluginManifest> | null;
  if (!m || typeof m !== 'object') throw new Error($localize`plugin.json illisible`);
  if (typeof m.id !== 'string' || !ID.test(m.id)) throw new Error($localize`Identifiant de plugin invalide (minuscules, chiffres, points et tirets)`);
  if (typeof m.name !== 'string' || !m.name.trim() || m.name.length > 60) throw new Error($localize`Nom de plugin manquant ou trop long`);
  if (typeof m.version !== 'string' || !SEMVER.test(m.version)) throw new Error($localize`Version de plugin invalide (ex. 1.0.0)`);
  const permissions = m.permissions ?? [];
  if (!Array.isArray(permissions) || permissions.some((p) => !PERMISSIONS.includes(p))) {
    throw new Error($localize`Permission inconnue dans plugin.json`);
  }
  const platforms = m.platforms ?? [];
  if (!Array.isArray(platforms) || platforms.some((p) => !PLATFORMS.includes(p))) {
    throw new Error($localize`Système inconnu dans plugin.json (windows, macos, linux)`);
  }
  const categories = m.categories ?? [];
  if (!Array.isArray(categories) || categories.some((c) => !CATEGORIES.includes(c))) {
    throw new Error($localize`Catégorie inconnue dans plugin.json (theme, feature, customization, accessibility)`);
  }
  const clients = m.clients ?? [];
  if (!Array.isArray(clients) || clients.some((c) => !CLIENTS.includes(c))) {
    throw new Error($localize`Client inconnu dans plugin.json (angular, native)`);
  }
  for (const f of [m.view, m.main, m.theme, m.icon, m.banner]) {
    if (f != null && (typeof f !== 'string' || !safePath(f))) throw new Error($localize`Chemin de fichier invalide dans plugin.json`);
  }
  return {
    id: m.id,
    name: m.name.trim(),
    version: m.version,
    description: str(m.description, 300),
    author: str(m.author, 80),
    homepage: typeof m.homepage === 'string' && /^https:\/\//.test(m.homepage) ? m.homepage : undefined,
    minClient: str(m.minClient, 20),
    view: m.view,
    main: m.view ? undefined : (m.main ?? 'main.js'),
    theme: m.theme,
    icon: m.icon,
    banner: m.banner,
    permissions: [...new Set(permissions)],
    platforms: platforms.length ? [...new Set(platforms)] : undefined,
    categories: categories.length ? [...new Set(categories)] : undefined,
    clients: clients.length ? [...new Set(clients)] : undefined,
  };
}

/** The author whose plugins are verified when they come from the official repository. */
export const OFFICIAL_AUTHOR = 'ThermoBox';

/** A path inside an archive: no way out of it. */
export function safePath(p: string): boolean {
  return !!p && p.length < 200 && !p.startsWith('/') && !p.includes('\\') && !p.split('/').some((s) => s === '..' || s === '');
}

function str(v: unknown, max: number): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
}

/** -1, 0, 1: « 1.10.0 » after « 1.9.2 ». */
export function compareSemver(a: string, b: string): number {
  const x = a.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const y = b.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return Math.sign(x[i] - y[i]);
  return 0;
}
