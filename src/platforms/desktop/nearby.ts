import { Injectable } from '@angular/core';

import { LocalNetwork } from '../../app/core/nearby';

/** The desktop apps: Rust asks the network (src-tauri/src/discovery.rs). */
@Injectable()
export class DesktopNetwork extends LocalNetwork {
  override readonly supported = true;

  override async servers(search: boolean): Promise<string[]> {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string[]>('nearby_servers', { search });
  }
}
