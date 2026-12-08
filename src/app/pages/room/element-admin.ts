import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { errorMessage } from '../../core/api.config';
import { ToastService } from '../../core/messages';
import { DetailElement } from '../../models/models';
import { AccessStore, UserRow } from '../../services/access.store';
import { HierarchyService } from '../../services/hierarchy.service';
import { LABELS, TreeStore } from '../../services/tree.store';
import { TbSheet } from '../../ui/sheet';
import { TrPipe } from '../../ui/tr.pipe';

/**
 * ADMIN, on the page of a room, a floor or a building (as on the page of a box): renaming it,
 * moving it into another floor or building, and who sees it — the accounts that see everything,
 * the groups and the users given it (or what contains it).
 */
@Component({
  selector: 'tb-element-admin',
  imports: [TrPipe, RouterLink, TbSheet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    <button i18n-title title="Renommer" i18n-aria-label aria-label="Renommer" type="button" class="tb-btn tb-icon tb-flat" (click)="openRename()"><i class="pi pi-pencil"></i></button>
    @if (canMove()) {
      <button [title]="'Déplacer' | tr" [attr.aria-label]="'Déplacer' | tr" type="button" class="tb-btn tb-icon tb-flat" (click)="openMove()"><i class="pi pi-arrow-right-arrow-left"></i></button>
    }
    <button i18n-title title="Qui voit cet élément" i18n-aria-label aria-label="Qui voit cet élément" type="button" class="tb-btn tb-icon tb-flat" (click)="openAccess()"><i class="pi pi-users"></i></button>

    <!-- Renaming -->
    <tb-sheet [(open)]="renaming" [title]="('Renommer' | tr) + ' — ' + kindLabel()" [width]="420">
      <form (submit)="saveName($event)" novalidate>
        <div class="tb-field">
          <label i18n class="tb-label" for="tb-element-name">Nom</label>
          <input id="tb-element-name" class="tb-input" maxlength="100" [value]="newName()" (input)="newName.set($any($event.target).value)" />
        </div>
        <div class="tb-actions">
          <button i18n type="button" class="tb-btn tb-flat" (click)="renaming.set(false)">Annuler</button>
          <button i18n type="submit" class="tb-btn" [disabled]="busy() || !newName().trim()"><i class="pi pi-check"></i>Enregistrer</button>
        </div>
      </form>
    </tb-sheet>

    <!-- Another floor or building -->
    <tb-sheet [(open)]="moving" [title]="('Déplacer' | tr) + ' — ' + detail().element.name" [width]="480">
      <form (submit)="saveMove($event)" novalidate>
        <div class="tb-field">
          <label i18n class="tb-label" for="tb-element-parent">Dans</label>
          <select id="tb-element-parent" class="tb-select" (change)="newParent.set(+$any($event.target).value || null)">
            @if (detail().element.kind === 'BUILDING') {
              <option i18n value="" [selected]="newParent() == null">Aucun (à la racine)</option>
            }
            @for (p of parents(); track p.id) {
              <option [value]="p.id" [selected]="newParent() === p.id">{{ store.label(p) }}</option>
            }
          </select>
        </div>
        <p i18n class="tb-muted">Ce qu'il contient le suit, avec les accès donnés sur lui ; il prend la consigne de son nouvel emplacement s'il n'a pas la sienne.</p>
        <div class="tb-actions">
          <button i18n type="button" class="tb-btn tb-flat" (click)="moving.set(false)">Annuler</button>
          <button i18n type="submit" class="tb-btn" [disabled]="busy() || newParent() === (detail().element.parentId ?? null)"><i class="pi pi-check"></i>Déplacer</button>
        </div>
      </form>
    </tb-sheet>

    <!-- Who sees it -->
    <tb-sheet [(open)]="showingAccess" [title]="('Qui voit ' | tr) + detail().element.name" [width]="560">
      @if (!access.loaded() || reading()) {
        <div class="tb-spark-loading tb-access-wait"><span i18n class="tb-muted">Lecture des accès…</span></div>
      } @else {
        <div class="tb-who">
          <section>
            <h3 i18n>Voient tout</h3>
            <p i18n class="tb-muted">Les administrateurs et les comptes sans restriction.</p>
            <div class="tb-who-list">
              @for (u of unlimited(); track u.user.id) {
                <span class="tb-chip"><i class="pi" [class.pi-shield]="u.user.type === 'ADMIN'" [class.pi-user]="u.user.type !== 'ADMIN'"></i>{{ u.user.username }}</span>
              }
            </div>
          </section>
          <section>
            <h3 i18n>Par un groupe</h3>
            @if (groups().length) {
              <ul class="tb-who-rows">
                @for (g of groups(); track g.group.id) {
                  <li>
                    <strong>{{ g.group.name }}</strong>
                    <span class="tb-muted">{{ g.through ? ('par ' | tr) + g.through : ('directement' | tr) }} · {{ g.group.members.length }} {{ g.group.members.length > 1 ? ('membres' | tr) : ('membre' | tr) }}</span>
                    @if (g.group.members.length) {
                      <span class="tb-who-members">{{ membersText(g.group.members) }}</span>
                    }
                  </li>
                }
              </ul>
            } @else {
              <p i18n class="tb-muted">Aucun groupe.</p>
            }
          </section>
          <section>
            <h3 i18n>Accès donné à l'utilisateur</h3>
            @if (direct().length) {
              <ul class="tb-who-rows">
                @for (u of direct(); track u.row.user.id) {
                  <li>
                    <strong>{{ u.row.user.username }}</strong>
                    <span class="tb-muted">{{ u.through ? ('par ' | tr) + u.through : ('directement' | tr) }}</span>
                  </li>
                }
              </ul>
            } @else {
              <p i18n class="tb-muted">Aucun utilisateur.</p>
            }
          </section>
        </div>
      }
      <div class="tb-actions">
        <a i18n routerLink="/app/management" [queryParams]="{ tab: 'access' }" class="tb-btn tb-flat" (click)="showingAccess.set(false)"><i class="pi pi-users"></i>Gérer les accès</a>
        <button i18n type="button" class="tb-btn" (click)="showingAccess.set(false)">Fermer</button>
      </div>
    </tb-sheet>
  `,
})
export class TbElementAdmin {
  protected readonly store = inject(TreeStore);
  protected readonly access = inject(AccessStore);
  private readonly hierarchy = inject(HierarchyService);
  private readonly toasts = inject(ToastService);

  readonly detail = input.required<DetailElement>();
  /** Renamed or moved: the page reads it again. */
  readonly changed = output<void>();

  protected readonly busy = signal(false);
  protected readonly kindLabel = computed(() => LABELS[this.detail().element.kind]);

  // ---------------------------------------------------------------- renaming

  protected readonly renaming = signal(false);
  protected readonly newName = signal('');

  protected openRename(): void {
    this.newName.set(this.detail().element.name ?? '');
    this.renaming.set(true);
  }

  protected async saveName(e: Event): Promise<void> {
    e.preventDefault();
    const el = this.detail().element;
    const name = this.newName().trim();
    if (!name) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.hierarchy.edit(el.id, name, el.parentId));
      this.toasts.info($localize`Renommé « ${name} »`);
      this.renaming.set(false);
      await this.store.load(true);
      this.changed.emit();
    } catch (err) {
      this.toasts.error('Renommage impossible', errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  // ---------------------------------------------------------------- moving

  protected readonly moving = signal(false);
  protected readonly newParent = signal<number | null>(null);
  protected readonly parents = computed(() => this.store.possibleParents(this.detail().element.kind, this.detail().element.id));
  /** A building may go nowhere else than the root or another building; something to choose. */
  protected readonly canMove = computed(() => this.detail().element.kind !== 'BUILDING' || this.parents().length > 0);

  protected async openMove(): Promise<void> {
    await this.store.ensure().catch(() => undefined);
    this.newParent.set(this.detail().element.parentId ?? null);
    this.moving.set(true);
  }

  protected async saveMove(e: Event): Promise<void> {
    e.preventDefault();
    const el = this.detail().element;
    this.busy.set(true);
    try {
      await firstValueFrom(this.hierarchy.move(el.id, this.newParent()));
      const to = this.newParent() != null ? this.store.byId().get(this.newParent()!)?.name : null;
      this.toasts.info(to ? $localize`Déplacé dans « ${to} »` : $localize`Déplacé à la racine`);
      this.moving.set(false);
      await this.store.load(true);
      this.changed.emit();
    } catch (err) {
      this.toasts.error('Déplacement impossible', errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  // ---------------------------------------------------------------- who sees it

  protected readonly showingAccess = signal(false);
  protected readonly reading = signal(false);

  /** The element and what contains it: an access to any of them shows it. */
  private readonly chain = computed(() => {
    const d = this.detail();
    return new Map<number, string | null>([[d.element.id, null], ...d.ancestors.map((a) => [a.id, a.name ?? '…'] as [number, string | null])]);
  });

  protected readonly unlimited = computed(() => this.access.users().filter((u) => u.unlimited));

  protected readonly groups = computed(() => {
    const chain = this.chain();
    return this.access
      .groups()
      .map((group) => {
        const hit = group.elements.find((x) => chain.has(x.id));
        return hit ? { group, through: chain.get(hit.id) ?? null } : null;
      })
      .filter((g): g is NonNullable<typeof g> => g != null);
  });

  protected readonly direct = computed(() => {
    const chain = this.chain();
    return this.access
      .users()
      .filter((u) => !u.unlimited && u.access)
      .map((row) => {
        const hit = row.access!.elements.find((x) => chain.has(x.id));
        return hit ? { row, through: chain.get(hit.id) ?? null } : null;
      })
      .filter((u): u is { row: UserRow; through: string | null } => u != null);
  });

  protected membersText(members: { username: string | null }[]): string {
    const names = members.map((m) => m.username ?? '?');
    return names.length > 8 ? `${names.slice(0, 8).join(', ')} +${names.length - 8}` : names.join(', ');
  }

  protected async openAccess(): Promise<void> {
    this.showingAccess.set(true);
    this.reading.set(true);
    try {
      if (!this.access.loaded()) await this.access.load();
      // The direct accesses of every account not seeing everything (a few at a time)
      await this.access.ensure(this.access.users().filter((u) => !u.read).map((u) => u.user.id!));
    } catch (err) {
      this.toasts.error('Accès illisibles', errorMessage(err));
    } finally {
      this.reading.set(false);
    }
  }
}
