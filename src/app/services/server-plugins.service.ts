import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { ServerService, errorMessage } from '../core/api.config';
import { onAccountChange } from '../core/auth';
import { ServerFeaturesService } from './server-features.service';

export interface ServerPluginPermission { key: string; label: string; new: boolean }
export interface ServerPluginTable { name: string; physical: string; columns: Record<string, string> }
export interface ServerPluginSetting {
  key: string;
  label: string;
  type: 'string' | 'text' | 'number' | 'integer' | 'boolean';
  description: string | null;
  default: unknown;
  secret: boolean;
  /** Never given for a secret: [set] says whether it has one. */
  value: unknown;
  set: boolean;
}
export interface ServerPluginPending {
  name: string;
  version: string;
  description: string | null;
  author: string | null;
  homepage: string | null;
  license: string | null;
  sha256: string;
  permissions: ServerPluginPermission[];
  network: ServerPluginPermission[];
  tables: ServerPluginTable[];
  clientPart: boolean;
  warnings: string[];
}
export interface ServerPlugin {
  id: string;
  name: string;
  version: string | null;
  description: string | null;
  author: string | null;
  license: string | null;
  homepage: string | null;
  installed: boolean;
  enabled: boolean;
  running: boolean;
  error: string | null;
  permissions: ServerPluginPermission[];
  network: string[];
  tables: ServerPluginTable[];
  settings: ServerPluginSetting[];
  tasks: { name: string; minutes: number }[];
  routes: string[];
  clientPart: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
  sha256: string | null;
  pending: ServerPluginPending | null;
}
export interface ServerPluginLog { at: string; level: 'debug' | 'info' | 'warn' | 'error'; text: string }

/** PluginEngine, the package that runs the plugins of a server: installed apart, or not at all. */
export interface PluginEngineStatus {
  /** False: THERMOBOX_PLUGINS=false on the machine. */
  allowed: boolean;
  installed: boolean;
  version: string | null;
  running: boolean;
  installing: boolean;
  downloaded: number;
  total: number;
  error: string | null;
  size: number | null;
  installedAt: string | null;
  installedBy: string | null;
  /** A PluginEngine.jar was put in [folder] by hand (server without Internet). */
  fileReady: boolean;
  folder: string;
  serverVersion: string;
}

/** A version of PluginEngine the server can install (27.1, « plugin-engine-versions »). */
export interface PluginEngineVersion {
  version: string;
  prerelease: boolean;
  publishedAt: string | null;
  size: number;
  installed: boolean;
  /** The version of the server itself. */
  server: boolean;
  /** Null: only known once downloaded. */
  compatible: boolean | null;
  /** Why this server cannot run it. */
  reason: string | null;
  /** The plugins in use it would not run: refused as long as there is one. */
  blockers: { id: string; name: string; version: string; reason: string }[];
}

/**
 * Serveur › Plugins serveur (ADMIN, server with the « server-plugins » feature): the plugins of
 * the server, an archive sent, approved or refused, their settings, their log. /api/v2/server-plugins.
 */
@Injectable({ providedIn: 'root' })
export class ServerPluginsService {
  private readonly http = inject(HttpClient);
  private readonly server = inject(ServerService);
  private readonly features = inject(ServerFeaturesService);

  readonly plugins = signal<ServerPlugin[] | null>(null);
  /** False: THERMOBOX_PLUGINS=false, none runs on this server. */
  readonly active = signal(true);
  readonly error = signal<string | null>(null);

  /** Null: not read yet, or a server of before PluginEngine (its plugins are always there). */
  readonly engine = signal<PluginEngineStatus | null>(null);

  constructor() {
    onAccountChange(() => (this.plugins.set(null), this.engine.set(null)));
  }

  private url(path = ''): string {
    return this.server.url(`/server-plugins${path}`);
  }

  async loadEngine(): Promise<void> {
    if (!this.features.has('plugin-engine')) return;
    try {
      this.engine.set(await firstValueFrom(this.http.get<PluginEngineStatus>(this.server.url('/plugin-engine'))));
      if (this.engine()?.installing) await this.followEngine();
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  engineVersions(): Promise<PluginEngineVersion[]> {
    return firstValueFrom(this.http.get<PluginEngineVersion[]>(this.server.url('/plugin-engine/versions')));
  }

  /** [version]: that one, else the server's (or the file put on the server by hand). */
  async installEngine(version?: string): Promise<void> {
    const params: Record<string, string> = version ? { version } : {};
    this.engine.set(await firstValueFrom(this.http.post<PluginEngineStatus>(this.server.url('/plugin-engine/install'), {}, { params })));
    await this.followEngine();
  }

  async removeEngine(): Promise<void> {
    this.engine.set(await firstValueFrom(this.http.delete<PluginEngineStatus>(this.server.url('/plugin-engine'))));
    await this.features.refresh();
  }

  /** The server downloads and tries it by itself: asked where it is until it is done. */
  private async followEngine(): Promise<void> {
    const base = this.server.base();
    while (this.engine()?.installing) {
      await new Promise((r) => setTimeout(r, 700));
      if (this.server.base() !== base) return;
      this.engine.set(await firstValueFrom(this.http.get<PluginEngineStatus>(this.server.url('/plugin-engine'))));
    }
    await this.features.refresh();
  }

  async load(): Promise<void> {
    try {
      const r = await firstValueFrom(this.http.get<{ active: boolean; plugins: ServerPlugin[] }>(this.url()));
      this.active.set(r.active);
      this.plugins.set(r.plugins);
      this.error.set(null);
    } catch (e) {
      this.error.set(errorMessage(e));
      this.plugins.set(this.plugins() ?? []);
    }
  }

  private replace(p: ServerPlugin): ServerPlugin {
    this.plugins.update((l) => {
      const list = l ?? [];
      return list.some((x) => x.id === p.id) ? list.map((x) => (x.id === p.id ? p : x)) : [...list, p].sort((a, b) => a.id.localeCompare(b.id));
    });
    return p;
  }

  async upload(bytes: ArrayBuffer): Promise<ServerPlugin> {
    return this.replace(await firstValueFrom(this.http.post<ServerPlugin>(this.url(), bytes, { headers: { 'Content-Type': 'application/octet-stream' } })));
  }

  async approve(id: string, sha256: string, enable: boolean): Promise<ServerPlugin> {
    return this.replace(await firstValueFrom(this.http.post<ServerPlugin>(this.url(`/${id}/approve`), { sha256, enable })));
  }

  async reject(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(this.url(`/${id}/pending`)));
    await this.load();
  }

  async setEnabled(id: string, enabled: boolean): Promise<ServerPlugin> {
    return this.replace(await firstValueFrom(this.http.put<ServerPlugin>(this.url(`/${id}/enabled`), { enabled })));
  }

  async setSettings(id: string, values: Record<string, unknown>): Promise<ServerPlugin> {
    return this.replace(await firstValueFrom(this.http.put<ServerPlugin>(this.url(`/${id}/settings`), values)));
  }

  async logs(id: string): Promise<ServerPluginLog[]> {
    return firstValueFrom(this.http.get<ServerPluginLog[]>(this.url(`/${id}/logs`)));
  }

  async remove(id: string, data: boolean): Promise<void> {
    await firstValueFrom(this.http.delete(this.url(`/${id}`), { params: data ? { data: 'true' } : {} }));
    this.plugins.update((l) => (l ?? []).filter((x) => x.id !== id));
  }
}
