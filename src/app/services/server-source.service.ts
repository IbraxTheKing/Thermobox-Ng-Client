import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { ServerService } from '../core/api.config';

/** GET /api/v2/server/source: where the sources of the server are (AGPL-3.0). */
export interface ServerSource {
  license: string;
  /** What an ADMIN set (their fork), else THERMOBOX_SOURCE_URL, else the repository of the build. */
  url: string;
  official: string;
  /** Not the official repository's sources. */
  modified: boolean;
  /** admin, environment or build */
  origin: 'admin' | 'environment' | 'build' | string;
  /** What the fork changes, from an ADMIN. */
  note: string | null;
  version: string;
  commit: string | null;
  commitUrl: string | null;
  buildSource: string;
}

/**
 * The sources of the server (feature « source-code », ThermoBox 27.1): read by everyone, signed in
 * or not; their address (a fork) set by an ADMIN.
 */
@Injectable({ providedIn: 'root' })
export class ServerSourceService {
  private readonly http = inject(HttpClient);
  private readonly server = inject(ServerService);

  read(): Promise<ServerSource> {
    return firstValueFrom(this.http.get<ServerSource>(this.server.url('/server/source')));
  }

  /** ADMIN: the address of the fork and what it changes; a blank address goes back to the build's. */
  set(url: string | null, note: string | null): Promise<ServerSource> {
    return firstValueFrom(this.http.put<ServerSource>(this.server.url('/server/source'), { url, note }));
  }

  reset(): Promise<ServerSource> {
    return firstValueFrom(this.http.delete<ServerSource>(this.server.url('/server/source')));
  }
}
