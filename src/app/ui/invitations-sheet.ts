import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { ServerService, errorMessage } from '../core/api.config';
import { ConfirmService, ToastService } from '../core/messages';
import { Invitation, InvitationService } from '../services/invitation.service';
import { TbSheet } from './sheet';
import { TrPipe } from './tr.pipe';

/**
 * Invitations to create an account (ADMIN, ThermoBox 27.1.1): a new one, whose code is shown once,
 * and those not used yet. « Utilisateurs et groupes » tab of the Gestion page.
 *
 *   <tb-invitations-sheet />   …   sheet.open()
 */
@Component({
  selector: 'tb-invitations-sheet',
  imports: [TrPipe, DatePipe, TbSheet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <tb-sheet [(open)]="shown" i18n-title title="Invitations" [width]="560">
      @if (made(); as m) {
        <div class="tb-message tb-message-warn" role="note">
          <i class="pi pi-lock"></i>
          <div i18n><strong>Ce code ne sera plus affiché</strong>Transmets-le à la personne invitée, avec l'adresse du serveur. Il sert à créer un seul compte.</div>
        </div>
        <dl class="tb-invitation-made">
          <dt i18n>Serveur ThermoBox</dt>
          <dd>{{ server.readable() }}</dd>
          <dt i18n>Code d'invitation</dt>
          <dd><code>{{ m.code }}</code></dd>
          <dt i18n>Valable jusqu'au</dt>
          <dd>{{ m.expiresAt | date: 'd MMMM y, HH:mm' }}</dd>
        </dl>
        <div class="tb-actions">
          <button type="button" class="tb-btn tb-tonal" (click)="copy(m.code)">
            <i class="pi" [class.pi-copy]="!copied()" [class.pi-check]="copied()"></i>{{ copied() ? ('Copié' | tr) : ('Copier le code' | tr) }}
          </button>
          <button i18n type="button" class="tb-btn" (click)="made.set(null)"><i class="pi pi-check"></i>Terminé</button>
        </div>
      } @else {
        <p i18n class="tb-muted">Une personne invitée crée elle-même son compte avec un code. Elle est lecteur et ne voit aucune salle tant que tu ne lui donnes pas d'accès.</p>
        <form (submit)="create($event)" novalidate>
          <div class="tb-field-row">
            <div class="tb-field">
              <label i18n class="tb-label" for="tb-i-note">Pour qui (facultatif)</label>
              <input id="tb-i-note" class="tb-input" autocomplete="off" maxlength="200" [value]="note()" (input)="note.set($any($event.target).value)" />
            </div>
            <div class="tb-field">
              <label i18n class="tb-label" for="tb-i-days">Valable</label>
              <select id="tb-i-days" class="tb-select" (change)="days.set(+$any($event.target).value)">
                @for (d of durations; track d) {
                  <option [value]="d" [selected]="days() === d">{{ d === 1 ? ('1 jour' | tr) : d + (' jours' | tr) }}</option>
                }
              </select>
            </div>
          </div>
          <div class="tb-actions">
            <button i18n type="submit" class="tb-btn" [disabled]="busy()"><i class="pi pi-plus"></i>Créer une invitation</button>
          </div>
        </form>
        <h3 i18n class="tb-label tb-invitations-title">En attente</h3>
        <ul class="tb-invitations">
          @for (i of list(); track i.id) {
            <li>
              <span class="tb-invitation-text">
                <strong>{{ i.note || ('Sans note' | tr) }}</strong>
                <span class="tb-muted"><ng-container i18n>Valable jusqu'au {{ i.expiresAt | date: 'd MMMM y, HH:mm' }}</ng-container>@if (i.createdBy) { · {{ i.createdBy }}}</span>
              </span>
              <button type="button" class="tb-btn tb-icon tb-flat tb-btn-danger" i18n-title title="Annuler l'invitation" i18n-aria-label aria-label="Annuler l'invitation" (click)="remove(i)"><i class="pi pi-trash"></i></button>
            </li>
          } @empty {
            <li class="tb-muted">{{ error() ?? (loaded() ? ('Aucune invitation en attente' | tr) : ('Chargement…' | tr)) }}</li>
          }
        </ul>
      }
    </tb-sheet>
  `,
})
export class TbInvitationsSheet {
  private readonly api = inject(InvitationService);
  private readonly toasts = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  protected readonly server = inject(ServerService);

  protected readonly durations = [1, 7, 30, 90];
  protected readonly shown = signal(false);
  protected readonly list = signal<Invitation[]>([]);
  protected readonly loaded = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly note = signal('');
  protected readonly days = signal(7);
  protected readonly busy = signal(false);
  /** The one just created, with its code: gone once closed. */
  protected readonly made = signal<(Invitation & { code: string }) | null>(null);
  protected readonly copied = signal(false);

  open(): void {
    this.made.set(null);
    this.note.set('');
    this.days.set(7);
    this.list.set([]);
    this.loaded.set(false);
    this.shown.set(true);
    void this.load();
  }

  private async load(): Promise<void> {
    this.error.set(null);
    try {
      this.list.set(await firstValueFrom(this.api.getAll()));
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loaded.set(true);
    }
  }

  protected async create(e: Event): Promise<void> {
    e.preventDefault();
    this.busy.set(true);
    try {
      this.copied.set(false);
      this.made.set(await firstValueFrom(this.api.create(this.days(), this.note())));
      this.note.set('');
      await this.load();
    } catch (err) {
      this.toasts.error($localize`Invitation impossible`, errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async copy(code: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      this.copied.set(true);
    } catch {
      // No clipboard (a page in HTTP): the code can be selected
      this.toasts.warn($localize`Copie impossible : sélectionne le code`);
    }
  }

  protected async remove(i: Invitation): Promise<void> {
    const ok = await this.confirm.ask($localize`Annuler l'invitation`, $localize`Son code ne permettra plus de créer un compte.`, { confirm: $localize`Annuler l'invitation` });
    if (!ok) return;
    try {
      await firstValueFrom(this.api.remove(i.id));
    } catch (e) {
      this.toasts.error($localize`Suppression impossible`, errorMessage(e));
    }
    await this.load();
  }
}
