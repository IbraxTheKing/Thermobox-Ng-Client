import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { Router } from '@angular/router';

import { UnitService } from '../core/unit';
import { locale } from '../core/i18n';
import { TbSwitch } from '../ui/controls';
import { ChartNode, IconName, PRIME, PluginNode, ROUTE } from './plugin-components';

/** An action of a view: its name, the values of its fields, the data of what was clicked. */
export interface TreeAction {
  action: string;
  values: Record<string, unknown>;
  data: Record<string, string>;
}

/** A chart drawn in SVG (100 × 40 units, stretched): its paths, its scale. */
interface DrawnChart {
  lines: { d: string; tone: string; name: string }[];
  bars: { x: number; y: number; w: number; h: number; tone: string }[];
  min: string;
  max: string;
  first: string;
  last: string;
  legend: { name: string; tone: string }[];
}

const SERIES_TONES = ['var(--tb-series-1, var(--md-primary))', 'var(--tb-series-2, #e8833a)', 'var(--tb-series-3, #3a9e6b)', 'var(--tb-series-4, #9b59b6)', 'var(--tb-series-5, #c0392b)', 'var(--tb-series-6, #16a2b8)'];
const TONE_COLOR: Record<string, string> = { good: 'var(--tb-good, #2e9d5b)', warn: 'var(--tb-warn, #d98a00)', bad: 'var(--md-error)', info: 'var(--md-primary)', neutral: 'var(--md-on-surface-variant)' };

/**
 * The declarative components of a plugin (plugin-components.ts), drawn with the app's own
 * controls: the same tree the native client draws with its widgets. Recursive: a card, a row, a
 * form draw their children with this component again, sharing [values] (the fields of the view).
 */
@Component({
  selector: 'tb-plugin-tree',
  imports: [TbSwitch, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    @for (n of nodes(); track $index) {
      @switch (n.type) {
        @case ('text') {
          <p class="tb-pt-text" [class]="'tb-pt-' + (n.style ?? 'body')" [style.color]="tone(n.tone)">
            @if (n.icon) { <i class="pi" [class]="prime(n.icon)" aria-hidden="true"></i> }{{ n.text }}
          </p>
        }
        @case ('row') {
          <div class="tb-pt-row" [class]="'tb-pt-gap-' + (n.gap ?? 'medium')" [class.tb-pt-wrap]="n.wrap" [style.align-items]="align(n.align)">
            <tb-plugin-tree [nodes]="n.children" [values]="values()" [assets]="assets()" (act)="act.emit($event)" />
          </div>
        }
        @case ('column') {
          <div class="tb-pt-column" [class]="'tb-pt-gap-' + (n.gap ?? 'medium')" [style.align-items]="align(n.align)">
            <tb-plugin-tree [nodes]="n.children" [values]="values()" [assets]="assets()" (act)="act.emit($event)" />
          </div>
        }
        @case ('grid') {
          <div class="tb-pt-grid" [style.--tb-pt-columns]="n.columns ?? 2">
            <tb-plugin-tree [nodes]="n.children" [values]="values()" [assets]="assets()" (act)="act.emit($event)" />
          </div>
        }
        @case ('card') {
          <section class="tb-card tb-pt-card">
            @if (n.title || n.icon) {
              <div class="tb-card-head">
                @if (n.icon) { <span class="tb-section-icon"><i class="pi" [class]="prime(n.icon)" aria-hidden="true"></i></span> }
                <div class="tb-pt-card-titles">
                  @if (n.title) { <h3 class="tb-pt-card-title">{{ n.title }}</h3> }
                  @if (n.subtitle) { <span class="tb-muted">{{ n.subtitle }}</span> }
                </div>
              </div>
            }
            <div class="tb-pt-column tb-pt-gap-medium">
              <tb-plugin-tree [nodes]="n.children" [values]="values()" [assets]="assets()" (act)="act.emit($event)" />
            </div>
          </section>
        }
        @case ('stat') {
          <div class="tb-stat tb-pt-stat">
            <span class="tb-stat-label">@if (n.icon) { <i class="pi" [class]="prime(n.icon)" aria-hidden="true"></i> }{{ n.label }}</span>
            <span class="tb-temp-l" [style.color]="tone(n.tone)">{{ statValue(n.value, n.temperature) }}<span class="tb-deg"> {{ n.temperature ? unit.symbol() : (n.unit ?? '') }}</span></span>
            @if (n.hint) { <span class="tb-stat-note">{{ n.hint }}</span> }
          </div>
        }
        @case ('badge') {
          <span class="tb-pt-badge" [style.--tb-pt-tone]="tone(n.tone ?? 'neutral')">@if (n.icon) { <i class="pi" [class]="prime(n.icon)" aria-hidden="true"></i> }{{ n.text }}</span>
        }
        @case ('notice') {
          <div class="tb-pt-notice" role="note" [style.--tb-pt-tone]="tone(n.tone ?? 'info')">
            <i class="pi" [class]="noticeIcon(n.tone)" aria-hidden="true"></i>
            <div>@if (n.title) { <strong>{{ n.title }}</strong> }<span>{{ n.text }}</span></div>
          </div>
        }
        @case ('table') {
          <div class="tb-pt-table-wrap">
            <table class="tb-pt-table">
              <thead><tr>@for (c of n.columns; track c.key) { <th [style.text-align]="c.align ?? 'start'">{{ c.label }}</th> }</tr></thead>
              <tbody>
                @for (r of n.rows; track $index) {
                  <tr>@for (c of n.columns; track c.key) { <td [style.text-align]="c.align ?? 'start'">{{ cell(r[c.key]) }}</td> }</tr>
                } @empty {
                  <tr><td class="tb-muted" [attr.colspan]="n.columns.length">{{ n.empty ?? '—' }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        }
        @case ('list') {
          <ul class="tb-pt-list">
            @for (it of n.items; track $index) {
              <li>
                @if (it.action) {
                  <button type="button" class="tb-pt-list-item tb-pt-list-action" (click)="send(it.action, it.data)">
                    <ng-container [ngTemplateOutlet]="item" [ngTemplateOutletContext]="{ $implicit: it }" />
                    <i class="pi pi-angle-right tb-muted" aria-hidden="true"></i>
                  </button>
                } @else {
                  <div class="tb-pt-list-item"><ng-container [ngTemplateOutlet]="item" [ngTemplateOutletContext]="{ $implicit: it }" /></div>
                }
              </li>
            } @empty {
              <li class="tb-muted tb-pt-list-empty">{{ n.empty ?? '—' }}</li>
            }
          </ul>
        }
        @case ('chart') {
          @let c = drawn(n);
          <figure class="tb-pt-chart" [style.height.px]="n.height ?? 180">
            <div class="tb-pt-chart-plot">
              <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true" focusable="false">
                @for (b of c.bars; track $index) { <rect [attr.x]="b.x" [attr.y]="b.y" [attr.width]="b.w" [attr.height]="b.h" [attr.fill]="b.tone" rx="0.4" /> }
                @for (l of c.lines; track $index) { <path [attr.d]="l.d" [attr.stroke]="l.tone" fill="none" vector-effect="non-scaling-stroke" /> }
              </svg>
              <span class="tb-pt-chart-max">{{ c.max }}</span>
              <span class="tb-pt-chart-min">{{ c.min }}</span>
            </div>
            <figcaption class="tb-pt-chart-axis"><span>{{ c.first }}</span><span>{{ c.last }}</span></figcaption>
            @if (c.legend.length > 1) {
              <div class="tb-pt-chart-legend">@for (s of c.legend; track $index) { <span><i [style.background]="s.tone"></i>{{ s.name }}</span> }</div>
            }
          </figure>
        }
        @case ('button') {
          <button type="button" class="tb-btn" [class.tb-tonal]="n.style === 'secondary'" [class.tb-flat]="n.style === 'text'" [class.tb-pt-danger]="n.style === 'danger'"
                  [disabled]="n.disabled" (click)="send(n.action, n.data)">
            @if (n.icon) { <i class="pi" [class]="prime(n.icon)" aria-hidden="true"></i> }{{ n.label }}
          </button>
        }
        @case ('field') {
          @if (n.kind === 'switch') {
            <div class="tb-switch-row tb-pt-field">
              <tb-switch [checked]="!!value(n.name, n.value)" [label]="n.label" (checkedChange)="set(n.name, $event, n.change)" />
              <span class="tb-switch-text">{{ n.label }}</span>
            </div>
          } @else {
            <label class="tb-field tb-pt-field">
              <span class="tb-pt-field-label">{{ n.label }}</span>
              @switch (n.kind) {
                @case ('select') {
                  <select class="tb-select" (change)="set(n.name, $any($event.target).value, n.change)">
                    @for (o of n.options ?? []; track o.value) { <option [value]="o.value" [selected]="o.value === value(n.name, n.value)">{{ o.label }}</option> }
                  </select>
                }
                @case ('textarea') {
                  <textarea class="tb-input" rows="4" [placeholder]="n.placeholder ?? ''" [value]="value(n.name, n.value) ?? ''" (input)="set(n.name, $any($event.target).value)" (change)="changed(n.change)"></textarea>
                }
                @default {
                  <input class="tb-input" [type]="n.kind === 'number' ? 'number' : n.kind === 'date' ? 'date' : 'text'" [placeholder]="n.placeholder ?? ''"
                         [attr.min]="n.min ?? null" [attr.max]="n.max ?? null" [attr.step]="n.step ?? null" [value]="value(n.name, n.value) ?? ''"
                         (input)="set(n.name, n.kind === 'number' ? numberOf($any($event.target).value) : $any($event.target).value)" (change)="changed(n.change)" />
                }
              }
              @if (n.hint) { <span class="tb-field-hint">{{ n.hint }}</span> }
            </label>
          }
        }
        @case ('form') {
          <form class="tb-pt-column tb-pt-gap-medium" (submit)="$event.preventDefault(); send(n.action)">
            <tb-plugin-tree [nodes]="n.children" [values]="values()" [assets]="assets()" (act)="act.emit($event)" />
            <div><button type="submit" class="tb-btn">{{ n.submit }}</button></div>
          </form>
        }
        @case ('image') {
          @if (assets()(n.src); as src) { <img class="tb-pt-image" [src]="src" [alt]="n.alt" [style.height.px]="n.height ?? null" /> }
        }
        @case ('link') {
          <a class="tb-pt-link" href="#" (click)="$event.preventDefault(); go(n.to)">@if (n.icon) { <i class="pi" [class]="prime(n.icon)" aria-hidden="true"></i> }{{ n.label }}</a>
        }
        @case ('divider') {
          <hr class="tb-pt-divider" />
        }
        @case ('spacer') {
          <div [class]="'tb-pt-spacer-' + (n.size ?? 'medium')"></div>
        }
        @case ('progress') {
          <div class="tb-pt-progress">
            @if (n.label) { <span class="tb-muted">{{ n.label }}</span> }
            <div class="tb-pt-progress-bar" role="progressbar" [attr.aria-valuenow]="n.value == null ? null : round(n.value * 100)" aria-valuemin="0" aria-valuemax="100">
              <span [style.width.%]="(n.value ?? 0) * 100" [style.background]="tone(n.tone ?? 'info')"></span>
            </div>
          </div>
        }
      }
    }
    <ng-template #item let-it>
      @if (it.icon) { <i class="pi tb-pt-list-icon" [class]="prime(it.icon)" aria-hidden="true"></i> }
      <span class="tb-pt-list-text"><strong>{{ it.title }}</strong>@if (it.subtitle) { <span class="tb-muted">{{ it.subtitle }}</span> }</span>
      @if (it.value) { <span class="tb-pt-list-value">{{ it.value }}</span> }
    </ng-template>
  `,
})
export class TbPluginTree {
  protected readonly unit = inject(UnitService);
  private readonly router = inject(Router);

  readonly nodes = input.required<PluginNode[]>();
  /** The fields of the whole view, by name: shared by every level. */
  readonly values = input.required<Record<string, unknown>>();
  /** An image of the archive as a data: URL, null when it has none. */
  readonly assets = input.required<(path: string) => string | null>();
  readonly act = output<TreeAction>();

  protected prime(i: IconName): string {
    return PRIME[i] ?? 'pi-circle';
  }

  protected tone(t: string | undefined): string | null {
    return t ? (TONE_COLOR[t] ?? null) : null;
  }

  protected noticeIcon(t: string | undefined): string {
    return t === 'bad' || t === 'warn' ? 'pi-exclamation-triangle' : t === 'good' ? 'pi-check-circle' : 'pi-info-circle';
  }

  protected align(a: string | undefined): string | null {
    return a === 'start' ? 'flex-start' : a === 'end' ? 'flex-end' : a ?? null;
  }

  protected statValue(v: string | number | null, temperature?: boolean): string {
    if (v == null) return '—';
    if (typeof v === 'number') return temperature ? this.unit.t(v) : v.toLocaleString(locale(), { maximumFractionDigits: 2 });
    return v;
  }

  protected cell(v: string | number | boolean | null | undefined): string {
    if (v == null) return '—';
    if (typeof v === 'boolean') return v ? '✓' : '—';
    if (typeof v === 'number') return v.toLocaleString(locale(), { maximumFractionDigits: 2 });
    return v;
  }

  protected round(v: number): number {
    return Math.round(v);
  }

  protected numberOf(s: string): number | null {
    const n = Number(String(s).replace(',', '.'));
    return s === '' || !Number.isFinite(n) ? null : n;
  }

  protected value(name: string, initial: unknown): unknown {
    const v = this.values();
    if (!(name in v)) v[name] = initial ?? null;
    return v[name];
  }

  protected set(name: string, v: unknown, change?: string): void {
    this.values()[name] = v;
    if (change) this.send(change);
  }

  protected changed(change: string | undefined): void {
    if (change) this.send(change);
  }

  protected send(action: string, data?: Record<string, string>): void {
    this.act.emit({ action, values: { ...this.values() }, data: data ?? {} });
  }

  protected go(to: string): void {
    if (ROUTE.test(to)) void this.router.navigateByUrl(to);
  }

  /** Charts are drawn once per tree given (a new show() gives new objects). */
  private readonly charts = new WeakMap<ChartNode, DrawnChart>();

  protected drawn(n: ChartNode): DrawnChart {
    let c = this.charts.get(n);
    if (!c) this.charts.set(n, (c = this.draw(n)));
    return c;
  }

  private draw(n: ChartNode): DrawnChart {
    const conv = (y: number | null) => (y == null ? null : n.temperature ? this.unit.fromCelsius(y) : y);
    const all = n.series.flatMap((s) => s.points);
    const asDate = all.length > 0 && all.every((p) => typeof p.x === 'string' && !Number.isNaN(Date.parse(p.x)));
    const asNumber = all.length > 0 && all.every((p) => typeof p.x === 'number');
    // Labels: in the order met
    const labels: string[] = [];
    if (!asDate && !asNumber) for (const p of all) if (!labels.includes(String(p.x))) labels.push(String(p.x));
    const xOf = (x: string | number) => (asDate ? Date.parse(String(x)) : asNumber ? (x as number) : labels.indexOf(String(x)));
    const xs = all.map((p) => xOf(p.x));
    const ys = all.map((p) => conv(p.y)).filter((y): y is number => y != null);
    let x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (n.kind === 'bar') y0 = Math.min(0, y0);
    if (!Number.isFinite(x0)) (x0 = 0), (x1 = 1);
    if (!Number.isFinite(y0)) (y0 = 0), (y1 = 1);
    if (y1 === y0) (y0 -= 1), (y1 += 1);
    if (x1 === x0) x1 = x0 + 1;
    const pad = (y1 - y0) * 0.08;
    y0 -= n.kind === 'bar' && y0 === 0 ? 0 : pad;
    y1 += pad;
    const X = (x: number) => ((x - x0) / (x1 - x0)) * 100;
    const Y = (y: number) => 40 - ((y - y0) / (y1 - y0)) * 40;
    const toneOf = (i: number, t?: string) => (t ? TONE_COLOR[t] : SERIES_TONES[i % SERIES_TONES.length]);
    const lines: DrawnChart['lines'] = [];
    const bars: DrawnChart['bars'] = [];
    if (n.kind === 'bar') {
      const slots = asDate || asNumber ? Math.max(1, new Set(xs).size) : Math.max(1, labels.length);
      const width = 100 / slots / Math.max(1, n.series.length) * 0.8;
      n.series.forEach((s, i) =>
        s.points.forEach((p) => {
          const y = conv(p.y);
          if (y == null) return;
          const slot = asDate || asNumber ? [...new Set(xs)].sort((a, b) => a - b).indexOf(xOf(p.x)) : labels.indexOf(String(p.x));
          const x = (slot / slots) * 100 + (100 / slots) * 0.1 + i * width;
          const top = Y(Math.max(y, 0));
          bars.push({ x, y: top, w: width, h: Math.max(0.2, Math.abs(Y(y) - Y(0))), tone: toneOf(i, s.tone) });
        }),
      );
    } else {
      n.series.forEach((s, i) => {
        let d = '';
        let pen = false;
        for (const p of [...s.points].sort((a, b) => xOf(a.x) - xOf(b.x))) {
          const y = conv(p.y);
          if (y == null) {
            pen = false;
            continue;
          }
          d += `${pen ? 'L' : 'M'}${X(xOf(p.x)).toFixed(2)} ${Y(y).toFixed(2)} `;
          pen = true;
        }
        lines.push({ d, tone: toneOf(i, s.tone), name: s.name });
      });
    }
    const fmtY = (y: number) => `${y.toLocaleString(locale(), { maximumFractionDigits: 1 })}${n.temperature ? ' ' + this.unit.symbol() : n.unit ? ' ' + n.unit : ''}`;
    const fmtX = (x: number) => {
      if (asDate) {
        const d = new Date(x);
        const span = x1 - x0;
        return span > 2 * 86400e3 ? d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) : d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
      }
      return asNumber ? x.toLocaleString(locale()) : labels[x] ?? '';
    };
    return {
      lines, bars,
      min: fmtY(y0 + (n.kind === 'bar' && y0 === 0 ? 0 : pad)), max: fmtY(y1 - pad),
      first: all.length ? fmtX(x0) : '', last: all.length ? fmtX(x1) : '',
      legend: n.series.map((s, i) => ({ name: s.name, tone: toneOf(i, s.tone) })),
    };
  }
}
