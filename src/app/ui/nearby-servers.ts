import { ChangeDetectionStrategy, Component, OnInit, inject, output, signal } from '@angular/core';

import { readableAddress } from '../core/api.config';
import { NearbyServer, NearbyServers } from '../core/nearby';

/**
 * « Sur ce réseau »: the ThermoBox servers of the local network, under the address field of the
 * login page (the apps only: a browser cannot look for them). Those that announce themselves come
 * by themselves; a button looks for the others.
 */
@Component({
  selector: 'tb-nearby-servers',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (nearby.supported) {
      @if (found().length) {
        <strong i18n class="tb-label">Sur ce réseau</strong>
        <ul class="tb-nearby">
          @for (s of found(); track s.base) {
            <li>
              <button type="button" class="tb-nearby-server" (click)="pick.emit(address(s))">
                <i class="pi pi-server"></i>
                <span><strong>{{ s.info.displayName?.trim() || 'ThermoBox' }}</strong><span class="tb-muted">{{ host(s) }}, ThermoBox {{ s.info.version }}</span></span>
              </button>
            </li>
          }
        </ul>
      }
      @if (nothing()) { <span i18n class="tb-field-hint" role="status">Aucun serveur ThermoBox trouvé. Vérifie que cet appareil est sur le même réseau que lui.</span> }
      <button type="button" class="tb-text-btn tb-nearby-search" [disabled]="searching()" (click)="search()">
        <i class="pi" [class.pi-search]="!searching()" [class.pi-spinner]="searching()" [class.pi-spin]="searching()"></i>
        @if (searching()) { <ng-container i18n>Recherche sur le réseau…</ng-container> } @else { <ng-container i18n>Chercher sur le réseau</ng-container> }
      </button>
    }
  `,
})
export class TbNearbyServers implements OnInit {
  protected readonly nearby = inject(NearbyServers);
  /** The address of the server chosen, as the field shows it. */
  readonly pick = output<string>();
  protected readonly found = signal<NearbyServer[]>([]);
  protected readonly searching = signal(false);
  protected readonly nothing = signal(false);

  async ngOnInit(): Promise<void> {
    if (!this.nearby.supported) return;
    const found = await this.nearby.find(false);
    if (found.length) this.found.set(found);
  }

  protected async search(): Promise<void> {
    this.searching.set(true);
    this.nothing.set(false);
    const found = await this.nearby.find(true);
    // Those announced on another port stay
    const all = [...this.found(), ...found.filter((s) => !this.found().some((x) => x.base === s.base))];
    this.found.set(all);
    this.nothing.set(!all.length);
    this.searching.set(false);
  }

  protected address(s: NearbyServer): string {
    return readableAddress(s.base);
  }

  protected host(s: NearbyServer): string {
    return s.base.replace(/^https?:\/\//, '').replace(/\/api$/, '') + (s.base.startsWith('https:') ? ', HTTPS' : '');
  }
}
