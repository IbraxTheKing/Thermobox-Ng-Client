import { Injectable } from '@angular/core';

import { LocalNetwork } from '../../app/core/nearby';

/**
 * The servers, in the mobile apps (plugin ThermoboxNative, the same methods on Android and iOS):
 * those of the local network, and those whose certificate the phone does not know.
 */
export interface ServersPlugin {
  nearbyServers(o: { search: boolean }): Promise<{ servers: string[] }>;
  serverCertificate(o: { host: string; port: number }): Promise<{ accepted: boolean; fingerprint: string | null; previous?: string | null }>;
  trustCertificate(o: { host: string; fingerprint: string }): Promise<void>;
  confirm(o: { title: string; message: string; confirm?: string; cancel?: string; danger?: boolean }): Promise<{ value: boolean }>;
}

// Given by the platform before Angular starts (prepareServers)
let plugin: ServersPlugin | null = null;

@Injectable()
export class MobileNetwork extends LocalNetwork {
  override readonly supported = plugin != null;

  override async servers(search: boolean): Promise<string[]> {
    return plugin ? (await plugin.nearbyServers({ search })).servers : [];
  }
}

/**
 * Before Angular starts. The web view refuses, without a word, a server whose certificate it does
 * not know (the one a ThermoBox server makes itself): when a call to an HTTPS server fails, the
 * plugin reads its certificate; the user compares its fingerprint with the one the server shows,
 * and trusts it. The plugin then lets that certificate through, and only it, for the calls of the
 * page as for its images, and the call is made again.
 */
export function prepareServers(p: ServersPlugin | null): void {
  plugin = p;
  if (!p) return;
  const own = window.fetch.bind(window);
  /** One question per server at a time, whatever the number of calls waiting for it. */
  const asking = new Map<string, Promise<boolean>>();
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    own(input, init).catch(async (e: unknown) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (!(e instanceof TypeError) || url.protocol !== 'https:' || url.origin === location.origin) throw e;
      let answer = asking.get(url.origin);
      if (!answer) {
        answer = trusted(p, url).finally(() => asking.delete(url.origin));
        asking.set(url.origin, answer);
      }
      if (await answer) return own(input, init);
      throw e;
    });
}

/** True when the user just trusted the certificate of [url]: the call can be made again. */
async function trusted(p: ServersPlugin, url: URL): Promise<boolean> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const seen = await p.serverCertificate({ host, port: Number(url.port) || 443 }).catch(() => null);
  // Not reached, or refused for another reason than its certificate
  if (!seen?.fingerprint || seen.accepted) return false;
  const changed = !!seen.previous;
  const message = changed
    ? $localize`Le certificat de ${url.host}:host: a changé depuis que tu lui as fait confiance. Si le serveur n'a pas été réinstallé ni son certificat renouvelé, quelqu'un se fait peut-être passer pour lui.` +
      `\n\n${$localize`Nouvelle empreinte SHA-256 :`}\n${seen.fingerprint}\n\n${$localize`Ancienne :`}\n${seen.previous}`
    : $localize`${url.host}:host: présente un certificat que ce téléphone ne connaît pas (auto-signé). Compare son empreinte SHA-256 avec celle du serveur (Serveur › Réglages › HTTPS) avant de lui faire confiance :` +
      `\n\n${seen.fingerprint}`;
  const { value } = await p.confirm({
    title: changed ? $localize`Le certificat du serveur a changé` : $localize`Certificat non reconnu`,
    message,
    confirm: $localize`Faire confiance`,
    cancel: $localize`Annuler`,
    danger: changed,
  });
  if (!value) return false;
  await p.trustCertificate({ host, fingerprint: seen.fingerprint });
  return true;
}
