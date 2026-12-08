import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { UserService } from '../services/user.service';
import { AuthService } from './auth';

const KEY = 'tb-setup';

/**
 * The assistant of a new server (setup-assistant.ts): offered to its first ADMIN, the only account
 * of the server, once the provisional password is replaced and before the guide of a first visit
 * (which waits: [pending]). Once per account on this device, done or put off; opened again from
 * Serveur › Réglages.
 */
@Injectable({ providedIn: 'root' })
export class SetupService {
  private readonly auth = inject(AuthService);
  private readonly users = inject(UserService);

  /** Shown now. */
  readonly open = signal(false);
  /** To be shown, or being checked (is it a new server?): the guide of a first visit waits. */
  readonly pending = signal(false);
  private readonly seen = signal<Record<string, true>>(read());

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      const key = this.auth.key();
      const due = !!key && this.auth.admin() && !this.auth.mustChangePassword() && !this.seen()[key];
      clearTimeout(timer);
      untracked(() => {
        this.pending.set(due);
        if (due) void this.check(key!, (t) => (timer = t));
      });
    });
  }

  /** A new server: its only account is this ADMIN. Otherwise not offered again to this account. */
  private async check(key: string, keep: (t: ReturnType<typeof setTimeout>) => void): Promise<void> {
    let fresh = false;
    try {
      fresh = (await firstValueFrom(this.users.getAll())).length <= 1;
    } catch {
      // Not known: offered another time
      this.pending.set(false);
      return;
    }
    if (this.auth.key() !== key) return;
    if (!fresh) {
      this.remember(key);
      return;
    }
    // A little after the first page of the account has appeared
    keep(setTimeout(() => this.auth.key() === key && this.open.set(true), 700));
  }

  /** From Serveur › Réglages: again, from its first step. */
  start(): void {
    this.open.set(true);
  }

  /** Done or put off: the guide of a first visit may come. */
  done(): void {
    this.open.set(false);
    const key = this.auth.key();
    if (key) this.remember(key);
    this.pending.set(false);
  }

  private remember(key: string): void {
    this.seen.update((s) => ({ ...s, [key]: true }));
    this.pending.set(false);
    try {
      localStorage.setItem(KEY, JSON.stringify(this.seen()));
    } catch {
      /* private browsing: offered again next time */
    }
  }
}

function read(): Record<string, true> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, true>;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
