import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { ServerService, errorMessage } from '../core/api.config';
import { onAccountChange } from '../core/auth';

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

/**
 * Serveur › Plugins serveur (ADMIN, server with the « server-plugins » feature): the plugins of
 * the server, an archive sent, approved or refused, their settings, their log. /api/v2/server-plugins.
 */
@Injectable({ providedIn: 'root' })
export class ServerPluginsService {
  private readonly http = inject(HttpClient);
  private readonly server = inject(ServerService);

  readonly plugins = signal<ServerPlugin[] | null>(null);
  /** False: THERMOBOX_PLUGINS=false, none runs on this server. */
  readonly active = signal(true);
  readonly error = signal<string | null>(null);

  constructor() {
    onAccountChange(() => this.plugins.set(null));
  }

  private url(path = ''): string {
    return this.server.url(`/server-plugins${path}`);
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
