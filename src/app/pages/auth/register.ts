import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { ServerService, readableAddress, errorMessage, toBase } from '../../core/api.config';
import { ApiVersionService, RegistrationMode } from '../../core/api-version';
import { PlatformService } from '../../core/platform';
import { PreferencesService } from '../../core/preferences';
import { UserService } from '../../services/user.service';
import { TbPassword } from '../../ui/controls';
import { TrPipe } from '../../ui/tr.pipe';

/** Bytes of a password in UTF-8: BCrypt only uses the first 72 (accented characters count double). */
export function bytes(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** Strength of a new password (p:password feedback): 0 faible, 1 moyen, 2 fort. */
export function force(s: string): 0 | 1 | 2 {
  let points = 0;
  if (s.length >= 8) points++;
  if (s.length >= 12) points++;
  if (/[a-z]/.test(s) && /[A-Z]/.test(s)) points++;
  if (/\d/.test(s)) points++;
  if (/[^A-Za-z0-9]/.test(s)) points++;
  return points >= 4 ? 2 : points >= 2 ? 1 : 0;
}

/**
 * Inscription (register.xhtml): a self-registered account is always a VIEWER. On the server of the
 * app, or another one (the mobile app on first launch, or « Autre serveur »), which says who may
 * register (27.1.1): anyone, with the code of an invitation, or nobody but an ADMIN for others.
 */
@Component({
  selector: 'tb-register',
  imports: [TrPipe, RouterLink, TbPassword],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './register.html',
})
export class RegisterPage {
  private readonly users = inject(UserService);
  private readonly router = inject(Router);
  private readonly versions = inject(ApiVersionService);
  protected readonly prefs = inject(PreferencesService);
  protected readonly server = inject(ServerService);
  protected readonly platform = inject(PlatformService);

  protected readonly username = signal('');
  protected readonly password = signal('');
  protected readonly confirm = signal('');
  protected readonly sent = signal(false);
  protected readonly inProgress = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly address = signal(this.server.input() ? readableAddress(this.server.base()) : '');
  protected readonly changeServer = signal(false);
  protected readonly serverField = computed(() => this.server.unknown() || this.changeServer());

  /** The server the account would be created on; null while its address is not complete. */
  private readonly target = computed(() => {
    if (!this.serverField()) return this.server.base();
    const typed = this.address().trim();
    if (!typed) return this.server.defaultBase || null;
    return /[.:]|localhost/i.test(typed) ? toBase(typed) : null;
  });
  /** What a server answered to a registration, when it had not said it before. */
  private readonly learnt = signal<{ base: string; mode: RegistrationMode } | null>(null);
  protected readonly mode = computed<RegistrationMode>(() => {
    const base = this.target();
    const l = this.learnt();
    return l && l.base === base ? l.mode : this.versions.registration(base);
  });
  protected readonly closed = computed(() => this.mode() === 'admin' || this.mode() === 'disabled');
  protected readonly invitation = signal('');
  protected readonly invitationError = computed(() => (this.mode() === 'invitation' && !this.invitation().trim() ? $localize`Code d'invitation obligatoire` : null));

  private lookup?: ReturnType<typeof setTimeout>;
  constructor() {
    // Asked again each time: the mode may have changed since the last launch
    effect(() => {
      const base = this.target();
      const typing = this.serverField();
      untracked(() => {
        clearTimeout(this.lookup);
        if (base) this.lookup = setTimeout(() => void this.versions.refresh(base), typing ? 700 : 0);
      });
    });
  }

  protected readonly nameError = computed(() => {
    const n = this.username().trim();
    if (!n) return $localize`Nom d'utilisateur obligatoire`;
    if (n.length < 3 || n.length > 50) return $localize`Entre 3 et 50 caractères`;
    if (/\s/.test(n)) return $localize`Le nom d'utilisateur ne peut pas contenir d'espace`;
    return null;
  });
  protected readonly passwordError = computed(() => {
    const p = this.password();
    if (!p) return $localize`Mot de passe obligatoire`;
    if (p.length < 8) return $localize`Au moins 8 caractères`;
    if (bytes(p) > 72) return $localize`Trop long (72 octets au plus, les lettres accentuées comptent double)`;
    return null;
  });
  protected readonly confirmError = computed(() => {
    if (!this.confirm()) return $localize`Confirmation obligatoire`;
    return this.confirm() !== this.password() ? $localize`Les mots de passe ne correspondent pas` : null;
  });
  protected readonly force = computed(() => force(this.password()));

  protected async create(e: Event): Promise<void> {
    e.preventDefault();
    this.sent.set(true);
    this.error.set(null);
    const base = this.serverField() ? (toBase(this.address()) ?? this.server.defaultBase) : this.server.base();
    if (!base) {
      this.error.set($localize`Indique l'adresse du serveur ThermoBox`);
      return;
    }
    if (this.closed() || this.invitationError() || this.nameError() || this.passwordError() || this.confirmError()) return;
    this.inProgress.set(true);
    try {
      const username = this.username().trim();
      await firstValueFrom(this.users.add({ username, password: this.password(), ...(this.mode() === 'invitation' ? { invitation: this.invitation().trim() } : {}) }, base));
      // The login page, ready for the new account: its server and its name
      await this.router.navigate(['/login'], { queryParams: { registered: 'true', name: username, server: base } });
    } catch (err) {
      const m = errorMessage(err, $localize`Inscription impossible`);
      const code = err instanceof HttpErrorResponse ? (err.error as { code?: string } | null)?.code : undefined;
      const said = ({ registration_disabled: 'disabled', registration_admin: 'admin', invitation_invalid: 'invitation' } as Record<string, RegistrationMode>)[code ?? ''];
      // The form then shows what this server asks for
      const asked = said === 'invitation' && this.mode() !== 'invitation';
      if (said) this.learnt.set({ base, mode: said });
      this.error.set(
        m === 'Username already taken'
          ? $localize`Ce nom d'utilisateur est déjà pris`
          : asked
            ? $localize`Ce serveur demande un code d'invitation`
            : code === 'invitation_invalid'
              ? $localize`Ce code d'invitation n'est pas valable, ou ne l'est plus`
              : code === 'registration_limited'
                ? $localize`Trop d'inscriptions en peu de temps : réessaie plus tard`
                : code === 'busy'
                  ? $localize`Le serveur est occupé : réessaie dans un instant`
                  : said
                    ? null
                    : m,
      );
    } finally {
      this.inProgress.set(false);
    }
  }

}
