import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { errorMessage } from '../../core/api.config';
import { AuthService } from '../../core/auth';
import { PointT, forChart } from '../../core/curves';
import { ddmmAtHHmm, ddmmHHmm, time } from '../../core/dates';
import { ConfirmService, ToastService } from '../../core/messages';
import { UnitService } from '../../core/unit';
import { DetailElement, History, Point } from '../../models/models';
import { ClimateService } from '../../services/climate.service';
import { HierarchyService } from '../../services/hierarchy.service';
import { RoomService } from '../../services/room.service';
import { TreeStore } from '../../services/tree.store';
import { ChartSeries, TbChart } from '../../ui/chart';
import { TbSheet } from '../../ui/sheet';
import { TrPipe } from '../../ui/tr.pipe';

/** A box that sent nothing for this long is « silencieux ». */
const SILENT = 30 * 60_000;

function pts(l: Point[]): PointT[] {
  return l.filter((p) => p.value != null).map((p) => ({ t: time(p.date), v: p.value! })).filter((p) => !isNaN(p.t));
}

/** « il y a 3 min », « il y a 2 h », « il y a 4 j » */
function ago(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return $localize`à l'instant`;
  if (m < 60) return $localize`il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return $localize`il y a ${h} h`;
  return $localize`il y a ${Math.round(h / 24)} j`;
}

/**
 * The page of a box (DEVICE): what it is and where, whether it still sends, its curve over the
 * period against the average of its room and the setpoint (a sensor that drifts shows), and, for
 * an ADMIN, renaming it, attaching it to another room, deleting it.
 */
@Component({
  selector: 'tb-device-view',
  imports: [TrPipe, RouterLink, TbChart, TbSheet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let d = detail();
    @let e = d.element;
    <header class="tb-page-head" data-flip="room-head">
      <a href="/app/overview" class="tb-btn tb-icon tb-flat tb-back" i18n-title title="Retour" i18n-aria-label aria-label="Retour" (click)="back.emit($event)"><i class="pi pi-arrow-left"></i></a>
      <div class="tb-page-title">
        <nav class="tb-crumbs" i18n-aria-label aria-label="Emplacement">
          <span i18n class="tb-crumb tb-crumb-kind">Boîtier</span>
          @for (a of d.ancestors; track a.id) {
            <i class="pi pi-angle-right"></i>
            @if (a.accessible) {
              <a [routerLink]="['/app/room', a.id]" class="tb-crumb">{{ a.name }}</a>
            } @else {
              <span class="tb-crumb tb-crumb-off">{{ a.name }}</span>
            }
          }
        </nav>
        <h1 data-vt="room-name" [attr.data-vt-id]="e.id">{{ e.name }}</h1>
      </div>
      @if (auth.admin()) {
        <div class="tb-head-actions">
          <button i18n type="button" class="tb-btn tb-tonal" (click)="openRename()"><i class="pi pi-pencil"></i>Renommer</button>
          <button type="button" class="tb-btn tb-tonal" (click)="openMove()"><i class="pi pi-sitemap"></i>{{ room() ? ('Changer de salle' | tr) : ('Rattacher' | tr) }}</button>
          <button type="button" class="tb-btn tb-icon tb-flat tb-btn-danger" i18n-title title="Supprimer le boîtier" i18n-aria-label aria-label="Supprimer le boîtier" (click)="remove()"><i class="pi pi-trash"></i></button>
        </div>
      }
    </header>

    <!-- Now: its temperature, whether it still sends -->
    <section class="tb-panel tb-device-now">
      <div class="tb-device-temp">
        <span class="tb-temp-xl">{{ unit.t(e.temperature) }}<span class="tb-deg">°</span></span>
        <span class="tb-device-status" [class.tb-device-silent]="silent()" [class.tb-device-none]="lastAt() == null">
          <span class="tb-device-dot" aria-hidden="true"></span>
          @if (lastAt() == null) {
            <ng-container i18n>Aucune mesure reçue</ng-container>
          } @else if (silent()) {
            {{ ('Silencieux depuis ' | tr) + sinceLast() }}
          } @else {
            <ng-container i18n>En ligne</ng-container>
          }
        </span>
      </div>
      <dl class="tb-device-facts">
        <div>
          <dt i18n>Dernière mesure</dt>
          <dd>@if (lastAt(); as t) {{{ at(t) }} <span class="tb-muted">· {{ ago(now() - t) }}</span>} @else {—}</dd>
        </div>
        <div>
          <dt i18n>Salle</dt>
          <dd>
            @if (room(); as r) {
              <a [routerLink]="['/app/room', r.id]">{{ r.name }}</a>
            } @else {
              <span i18n class="tb-tag tb-tag-warning">Non rattaché</span>
            }
          </dd>
        </div>
        <div>
          <dt i18n>Consigne de la salle</dt>
          <dd>{{ roomSetpoint() != null ? unit.t(roomSetpoint()) + ' ' + unit.symbol() : '—' }}</dd>
        </div>
        <div>
          <dt i18n>Identifiant</dt>
          <dd><code>#{{ e.id }}</code></dd>
        </div>
      </dl>
    </section>

    <!-- Over the period: its figures, and how far it is from its room -->
    <div class="tb-stats tb-device-stats">
      <div class="tb-stat">
        <span i18n class="tb-stat-label"><i class="pi pi-arrow-down"></i> Minimum</span>
        <span class="tb-temp-l">{{ unit.t(stats()?.min) }}<span class="tb-deg">{{ unit.symbol() }}</span></span>
      </div>
      <div class="tb-stat">
        <span i18n class="tb-stat-label"><i class="pi pi-arrow-up"></i> Maximum</span>
        <span class="tb-temp-l">{{ unit.t(stats()?.max) }}<span class="tb-deg">{{ unit.symbol() }}</span></span>
      </div>
      <div class="tb-stat">
        <span i18n class="tb-stat-label"><i class="pi pi-chart-bar"></i> Moyenne</span>
        <span class="tb-temp-l">{{ unit.t(stats()?.average) }}<span class="tb-deg">{{ unit.symbol() }}</span></span>
      </div>
      <div class="tb-stat" [class.tb-device-drift]="drifts()">
        <span i18n class="tb-stat-label"><i class="pi pi-arrows-h"></i> Écart avec la salle</span>
        @if (offset() != null) {
          <span class="tb-temp-l">{{ unit.delta(offset()) }}</span>
          <span class="tb-stat-note">{{ drifts() ? ('Plus d\\'un degré d\\'écart en moyenne : le capteur dérive peut-être, ou il est mal placé.' | tr) : ('En moyenne sur la période.' | tr) }}</span>
        } @else {
          <span class="tb-temp-l">—</span>
          <span class="tb-stat-note">{{ room() ? ('Seul boîtier de la salle.' | tr) : ('Pas de salle.' | tr) }}</span>
        }
      </div>
    </div>

    <!-- Its curve, the average of its room, the setpoint -->
    <div class="tb-card tb-history">
      <div class="tb-card-head">
        <span class="tb-section-icon"><i class="pi pi-chart-line"></i></span>
        <h2 i18n>Courbe</h2>
        <span class="tb-spacer"></span>
        <div class="tb-segmented" role="group" i18n-aria-label aria-label="Période">
          <button type="button" [class.tb-seg-on]="hours() === 24" (click)="hours.set(24)">24 h</button>
          <button type="button" [class.tb-seg-on]="hours() === 168" (click)="hours.set(168)">7 j</button>
          <button type="button" [class.tb-seg-on]="hours() === 720" (click)="hours.set(720)">30 j</button>
        </div>
      </div>
      <div class="tb-chart tb-chart-tall">
        @if (chart(); as c) {
          @if (c.series.length) {
            <tb-chart-view [labels]="c.labels" [series]="c.series" i18n-description description="Température du boîtier, moyenne de sa salle et consigne" />
          } @else {
            <div i18n class="tb-empty tb-empty-sm">Aucune mesure sur la période.</div>
          }
        } @else {
          <div class="tb-spark-loading tb-chart-waiting"><span i18n class="tb-muted">Chargement…</span></div>
        }
      </div>
    </div>

    <!-- ADMIN: renaming -->
    <tb-sheet [(open)]="renaming" i18n-title title="Renommer le boîtier" [width]="420">
      <form (submit)="saveName($event)" novalidate>
        <div class="tb-field">
          <label i18n class="tb-label" for="tb-device-name">Nom</label>
          <input id="tb-device-name" class="tb-input" maxlength="100" [value]="newName()" (input)="newName.set($any($event.target).value)" />
        </div>
        <div class="tb-actions">
          <button i18n type="button" class="tb-btn tb-flat" (click)="renaming.set(false)">Annuler</button>
          <button i18n type="submit" class="tb-btn" [disabled]="busy() || !newName().trim()"><i class="pi pi-check"></i>Enregistrer</button>
        </div>
      </form>
    </tb-sheet>

    <!-- ADMIN: another room -->
    <tb-sheet [(open)]="moving" [title]="room() ? ('Changer de salle' | tr) : ('Rattacher à une salle' | tr)" [width]="460">
      <form (submit)="saveMove($event)" novalidate>
        <div class="tb-field">
          <label i18n class="tb-label" for="tb-device-room">Salle</label>
          <select id="tb-device-room" class="tb-select" (change)="newParent.set(+$any($event.target).value || null)">
            <option i18n value="" [selected]="newParent() == null">Aucune (détaché)</option>
            @for (r of rooms(); track r.id) {
              <option [value]="r.id" [selected]="newParent() === r.id">{{ store.label(r) }}</option>
            }
          </select>
        </div>
        <p i18n class="tb-muted">Ses mesures compteront dans la salle choisie et il recevra sa consigne.</p>
        <div class="tb-actions">
          <button i18n type="button" class="tb-btn tb-flat" (click)="moving.set(false)">Annuler</button>
          <button i18n type="submit" class="tb-btn" [disabled]="busy()"><i class="pi pi-check"></i>Enregistrer</button>
        </div>
      </form>
    </tb-sheet>
  `,
})
export class TbDeviceView {
  protected readonly auth = inject(AuthService);
  protected readonly unit = inject(UnitService);
  protected readonly store = inject(TreeStore);
  private readonly climate = inject(ClimateService);
  private readonly hierarchy = inject(HierarchyService);
  private readonly elements = inject(RoomService);
  private readonly toasts = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly router = inject(Router);

  readonly detail = input.required<DetailElement>();
  /** Renamed or moved: the page reads it again. */
  readonly changed = output<void>();
  readonly back = output<Event>();

  protected readonly hours = signal(24);
  protected readonly ago = ago;
  protected readonly at = (t: number) => ddmmAtHHmm(new Date(t));
  /** Now, every minute (« il y a… »). */
  protected readonly now = signal(Date.now());

  /** The room it is in (its nearest ROOM). */
  protected readonly room = computed(() => [...this.detail().ancestors].reverse().find((a) => a.kind === 'ROOM') ?? null);
  /** The setpoint of its room (a box has none of its own). */
  protected readonly roomSetpoint = computed(() => {
    const r = this.room();
    return (r ? this.store.byId().get(r.id)?.setpoint?.value : this.detail().element.setpoint?.value) ?? null;
  });
  protected readonly lastAt = computed(() => {
    const t = time(this.detail().element.lastMeasurement ?? undefined);
    return isNaN(t) || !this.detail().element.lastMeasurement ? null : t;
  });
  protected readonly silent = computed(() => {
    const t = this.lastAt();
    return t != null && this.now() - t > SILENT;
  });
  protected readonly sinceLast = computed(() => {
    const t = this.lastAt();
    return t == null ? '' : ago(this.now() - t).replace(/^il y a /, '').replace(/ ago$/, '');
  });

  private readonly history = signal<{ own: PointT[]; room: PointT[]; setpoints: PointT[] } | null>(null);

  protected readonly stats = computed(() => {
    const own = this.history()?.own ?? [];
    if (!own.length) return null;
    const v = own.map((p) => p.v);
    return { min: Math.min(...v), max: Math.max(...v), average: v.reduce((a, b) => a + b, 0) / v.length };
  });

  /** Its mean difference with the average of its room, on the same instants; null alone in it. */
  protected readonly offset = computed(() => {
    const h = this.history();
    if (!h || !h.room.length || !h.own.length) return null;
    const { values } = forChart([{ points: h.own }, { points: h.room }]);
    const diffs = values[0].map((v, i) => (v != null && values[1][i] != null ? v - values[1][i]! : null)).filter((x): x is number => x != null);
    if (!diffs.length) return null;
    const o = diffs.reduce((a, b) => a + b, 0) / diffs.length;
    // The only box of the room is its average
    return diffs.every((x) => Math.abs(x) < 0.01) ? null : o;
  });
  protected readonly drifts = computed(() => Math.abs(this.offset() ?? 0) >= 1);

  protected readonly chart = computed(() => {
    const h = this.history();
    if (!h) return null;
    const series: { label: string; color: string; role?: 'setpoint' | 'average'; points: PointT[]; steps?: boolean }[] = [
      { label: this.detail().element.name ?? $localize`Boîtier`, color: '--tb-series-1', points: h.own },
    ];
    if (this.offset() != null) series.push({ label: $localize`Moyenne de la salle`, color: '--tb-series-average', role: 'average', points: h.room });
    series.push({ label: $localize`Consigne`, color: '--tb-series-setpoint', role: 'setpoint', points: h.setpoints, steps: true });
    const shown = series.filter((s) => s.points.length);
    if (!shown.length || !h.own.length) return { labels: [], series: [] };
    const { time: t, values } = forChart(shown);
    return {
      labels: t.map((x) => ddmmHHmm(new Date(x))),
      series: shown.map((s, i): ChartSeries => ({ label: s.label, color: s.color, role: s.role, values: values[i] })),
    };
  });

  constructor() {
    // Its curve and its room's, for the period chosen
    effect(() => {
      const id = this.detail().element.id;
      const roomId = this.room()?.id ?? null;
      const hours = this.hours();
      untracked(() => void this.load(id, roomId, hours));
    });
    const tick = setInterval(() => this.now.set(Date.now()), 60_000);
    effect((onCleanup) => onCleanup(() => clearInterval(tick)));
  }

  private loading = 0;

  private async load(id: number, roomId: number | null, hours: number): Promise<void> {
    const ticket = ++this.loading;
    this.history.set(null);
    const end = new Date();
    const start = new Date(end.getTime() - hours * 3_600_000);
    try {
      // Its curve; the average of its room and the setpoints of the room (a box has none)
      const [h, roomHistory] = await Promise.all([
        firstValueFrom(this.climate.history(id, start, end)),
        roomId != null ? firstValueFrom(this.climate.history(roomId, start, end)) : Promise.resolve(null as History | null),
      ]);
      if (ticket !== this.loading) return;
      const own = h.devices.find((s) => s.id === id)?.points ?? h.average;
      const setpoints = h.setpoints.length ? h.setpoints : (roomHistory?.setpoints ?? []);
      this.history.set({ own: pts(own), room: pts(roomHistory?.average ?? []), setpoints: pts(setpoints) });
    } catch (e) {
      if (ticket !== this.loading) return;
      this.history.set({ own: [], room: [], setpoints: [] });
      this.toasts.error('Courbe indisponible', errorMessage(e));
    }
  }

  // ---------------------------------------------------------------- ADMIN

  protected readonly busy = signal(false);
  protected readonly renaming = signal(false);
  protected readonly newName = signal('');
  protected readonly moving = signal(false);
  protected readonly newParent = signal<number | null>(null);
  protected readonly rooms = computed(() => this.store.possibleParents('DEVICE'));

  protected openRename(): void {
    this.newName.set(this.detail().element.name ?? '');
    this.renaming.set(true);
  }

  protected async saveName(e: Event): Promise<void> {
    e.preventDefault();
    const d = this.detail().element;
    const name = this.newName().trim();
    if (!name) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.hierarchy.edit(d.id, name, d.parentId));
      this.toasts.info($localize`Boîtier renommé « ${name} »`);
      this.renaming.set(false);
      await this.store.load(true);
      this.changed.emit();
    } catch (err) {
      this.toasts.error('Renommage impossible', errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async openMove(): Promise<void> {
    await this.store.ensure().catch(() => undefined);
    this.newParent.set(this.room()?.id ?? null);
    this.moving.set(true);
  }

  protected async saveMove(e: Event): Promise<void> {
    e.preventDefault();
    const d = this.detail().element;
    this.busy.set(true);
    try {
      await firstValueFrom(this.hierarchy.move(d.id, this.newParent()));
      this.toasts.info(this.newParent() == null ? $localize`Boîtier détaché` : $localize`Boîtier rattaché`);
      this.moving.set(false);
      await this.store.load(true);
      this.changed.emit();
    } catch (err) {
      this.toasts.error('Déplacement impossible', errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(): Promise<void> {
    const d = this.detail().element;
    const ok = await this.confirm.ask(
      $localize`Supprimer le boîtier`,
      $localize`Supprimer « ${d.name} » avec tout son historique ? S'il envoie encore des mesures, il réapparaîtra non rattaché.`,
      { confirm: $localize`Supprimer`, danger: true },
    );
    if (!ok) return;
    try {
      await firstValueFrom(this.elements.remove(d.id));
      this.toasts.info($localize`Boîtier supprimé`);
      await this.store.load(true);
      const room = this.room();
      void this.router.navigateByUrl(room ? `/app/room/${room.id}` : '/app/rooms');
    } catch (err) {
      this.toasts.error('Suppression impossible', errorMessage(err));
    }
  }
}
