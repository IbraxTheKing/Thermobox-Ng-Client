import { HttpBackend, HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';

import type { ServerInfo } from './api-version';

/** A ThermoBox server found on the local network, which answered. */
export interface NearbyServer {
  /** Base of its API, in HTTPS when it offers it: "https://192.168.1.20:8443/api". */
  base: string;
  info: ServerInfo;
}

/**
 * The network of the device, as its platform lets it be looked at: the apps replace it
 * (platforms/desktop/nearby.ts, platforms/native/servers.ts). A browser can neither hear the
 * announcements nor try the addresses of the network: nothing is offered on the web.
 */
@Injectable({ providedIn: 'root' })
export class LocalNetwork {
  readonly supported: boolean = false;

  /** « 192.168.1.20:8080 »: the servers that announce themselves, or with [search] every address that answers on port 8080. */
  async servers(search: boolean): Promise<string[]> {
    void search;
    return [];
  }
}

/** The ThermoBox servers of the local network, for the login page: each one found is asked who it is. */
@Injectable({ providedIn: 'root' })
export class NearbyServers {
  private readonly network = inject(LocalNetwork);
  // Without the interceptors: no token goes to a server that is not chosen yet
  private readonly http = new HttpClient(inject(HttpBackend));

  readonly supported = this.network.supported;

  async find(search: boolean): Promise<NearbyServer[]> {
    const found = await this.network.servers(search).catch(() => []);
    const asked = await Promise.all(found.slice(0, 40).map((at) => this.ask(at)));
    const servers = asked.filter((s): s is NearbyServer => s != null);
    // The same server by two addresses (two network cards): each is kept, one may be the good one
    return servers.filter((s, i) => servers.findIndex((x) => x.base === s.base) === i);
  }

  private async ask(at: string): Promise<NearbyServer | null> {
    try {
      const info = await firstValueFrom(this.http.get<ServerInfo>(`http://${at}/api/server`).pipe(timeout(4000)));
      // Another program on the same port answers something else
      if (info?.name !== 'ThermoBox') return null;
      const host = at.replace(/:\d+$/, '').replace(/^127\.0\.0\.1$/, 'localhost');
      const base = info.httpsPort ? `https://${host}:${info.httpsPort}/api` : `http://${host}${at.slice(at.lastIndexOf(':'))}/api`;
      return { base, info };
    } catch {
      return null;
    }
  }
}
