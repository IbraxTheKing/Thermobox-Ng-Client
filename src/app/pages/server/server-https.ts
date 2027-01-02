import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { ServerService, errorMessage } from '../../core/api.config';
import { parseDate } from '../../core/dates';
import { locale } from '../../core/i18n';
import { ToastService } from '../../core/messages';
import { ServerFeaturesService } from '../../services/server-features.service';
import { TbSwitch } from '../../ui/controls';
import { TrPipe } from '../../ui/tr.pipe';

/** GET /api/v2/server/https */
interface HttpsStatus {
  enabled: boolean;
  running: boolean;
  /** Set on the machine of the server (THERMOBOX_HTTPS). */
  locked: boolean;
  port: number;
  error: string | null;
  selfSigned: boolean | null;
  fingerprint: string | null;
  validUntil: string | null;
  /** HTTP answers too; absent before 27.1.1, when it always did. */
  httpEnabled?: boolean;
}

/**
 * HTTPS of the server beside HTTP (ADMIN, ThermoBox 27.1, "https"): on or off, at once; the
 * fingerprint of its certificate, that each device compares when the server made it itself.
 */
@Component({
  selector: 'tb-server-https',
  imports: [TbSwitch, TrPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (features.has('https')) {
      <section class="tb-panel tb-server-settings">
        <div class="tb-prefs">
          <div class="tb-pref tb-setting">
            <span class="tb-section-icon"><i class="pi pi-lock"></i></span>
            <div class="tb-pref-text">
              @if (status()?.httpEnabled === false) {
                <strong i18n>HTTPS seulement</strong>
                <span i18n class="tb-muted">Tous les échanges sont chiffrés : ce serveur ne répond pas en HTTP.</span>
              } @else {
                <strong i18n>HTTPS en plus de HTTP</strong>
                <span i18n class="tb-muted">Chiffre les échanges, mots de passe compris. HTTP continue de répondre.</span>
              }
              @if (status(); as s) {
                @if (s.locked) { <span i18n class="tb-muted">Réglé sur la machine du serveur (THERMOBOX_HTTPS).</span> }
                @if (s.error) { <span class="tb-field-error">{{ s.error }}</span> }
                @if (s.running) {
                  <span i18n class="tb-muted">Port {{ s.port }}. Certificat valable jusqu'au {{ date(s.validUntil) }}.</span>
                  @if (s.selfSigned) {
                    <span i18n class="tb-muted">Le serveur a créé son certificat : les applications demandent une fois de comparer son empreinte SHA-256, un navigateur affiche un avertissement à accepter.</span>
                  }
                  <code class="tb-fingerprint">{{ s.fingerprint }}</code>
                }
              }
              @if (error(); as e) { <span class="tb-field-error">{{ e }}</span> }
            </div>
            <div class="tb-setting-control">
              @if (status(); as s) {
                <tb-switch [checked]="s.enabled" [disabled]="s.locked || saving()" (checkedChange)="set($event)" [label]="'HTTPS en plus de HTTP' | tr" />
              }
            </div>
          </div>
        </div>
      </section>
    }
  `,
})
export class ServerHttps implements OnInit {
  protected readonly features = inject(ServerFeaturesService);
  private readonly http = inject(HttpClient);
  private readonly server = inject(ServerService);
  private readonly toasts = inject(ToastService);

  protected readonly status = signal<HttpsStatus | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly saving = signal(false);

  private get url(): string {
    return this.server.url('/server/https');
  }

  async ngOnInit(): Promise<void> {
    if (!this.features.has('https')) return;
    try {
      this.status.set(await firstValueFrom(this.http.get<HttpsStatus>(this.url)));
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  protected async set(enabled: boolean): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      this.status.set(await firstValueFrom(this.http.put<HttpsStatus>(this.url, { enabled })));
      this.toasts.info(enabled ? $localize`HTTPS activé` : $localize`HTTPS désactivé`);
      await this.features.refresh();
    } catch (e) {
      this.error.set(errorMessage(e));
      // The switch goes back to what the server says
      this.status.update((s) => (s ? { ...s } : s));
    } finally {
      this.saving.set(false);
    }
  }

  protected date(iso: string | null): string {
    const d = iso ? parseDate(iso) : null;
    return d ? d.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  }
}
