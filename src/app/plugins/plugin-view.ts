import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';

import { PanelSlot } from './plugin-model';
import { TitleService } from '../core/title';
import { PluginHostService } from './plugin-host';
import { TrPipe } from '../ui/tr.pipe';
import { TbPluginTree, TreeAction } from './plugin-tree';

/**
 * One page or panel of a plugin: its components (view.json, or view.show; drawn by TbPluginTree, as
 * the native client does), or the HTML it renders (view.render, this client only; cleaned by
 * PluginHostService); its buttons and fields sending their actions back to it.
 *
 * In that HTML: data-action="name" on a button (or a form: on submit), data-change="name" on a
 * field (on change), data-route="/app/…" on a link of the app; the values of the named fields
 * of the view come with each action, the other data-* of the element too.
 */
@Component({
  selector: 'tb-plugin-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'tb-plugin-view',
    '[attr.data-plugin]': 'plugin()',
    '(click)': 'click($event)',
    '(change)': 'change($event)',
    '(submit)': 'submit($event)',
  },
  imports: [TbPluginTree],
  template: `
    @if (tree(); as t) {
      <div class="tb-plugin-body tb-pt">
        <tb-plugin-tree [nodes]="t" [values]="values" [assets]="asset" (act)="treeAction($event)" />
      </div>
    } @else {
      <div class="tb-plugin-body" [innerHTML]="safe()"></div>
    }
  `,
})
export class TbPluginView {
  private readonly host = inject(PluginHostService);
  private readonly router = inject(Router);
  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly sanitizer = inject(DomSanitizer);

  readonly plugin = input.required<string>();
  readonly view = input.required<string>();
  /** What the view is about (the room shown…), given to the plugin. */
  readonly context = input<unknown>(null);

  private opened: ReturnType<PluginHostService['openView']> | null = null;
  /** The components shown (view.show), null when the plugin renders HTML. */
  protected readonly tree = computed(() => this.opened?.tree() ?? null);
  /** The fields of the components, kept from one show() to the next while the view is open. */
  protected readonly values: Record<string, unknown> = {};
  protected readonly asset = (path: string) => this.host.asset(this.plugin(), path);
  /** Its HTML, cleaned already (PluginHostService.cleanHtml): trusted as it is. */
  protected readonly safe = computed(() => this.sanitizer.bypassSecurityTrustHtml(this.opened?.html() ?? ''));

  constructor() {
    inject(DestroyRef).onDestroy(() => this.opened && this.host.closeView(this.opened.instance));
  }

  ngOnInit(): void {
    this.opened = this.host.openView(this.plugin(), this.view(), this.context());
  }

  protected click(e: MouseEvent): void {
    const t = (e.target as Element).closest<HTMLElement>('[data-action], [data-route], a');
    if (!t || !this.el.nativeElement.contains(t)) return;
    if (t.dataset['route']) {
      e.preventDefault();
      const path = t.dataset['route'];
      if (/^\/app\/[A-Za-z0-9/_?=&.%-]*$/.test(path) && !path.includes('..')) void this.router.navigateByUrl(path);
      return;
    }
    if (t.tagName === 'A') e.preventDefault();
    if (t.dataset['action'] && t.tagName !== 'FORM') {
      e.preventDefault();
      this.send(t.dataset['action'], t);
    }
  }

  protected change(e: Event): void {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-change]');
    if (t?.dataset['change']) this.send(t.dataset['change'], t);
  }

  protected submit(e: Event): void {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    if (f.dataset['action']) this.send(f.dataset['action'], f);
  }

  protected treeAction(a: TreeAction): void {
    // The fields themselves, not a copy: « clear » empties them
    if (this.opened) this.host.action(this.opened.instance, a.action, this.values, a.data);
  }

  private send(action: string, from: HTMLElement): void {
    if (!this.opened) return;
    const values: Record<string, unknown> = {};
    for (const f of this.el.nativeElement.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input[name], select[name], textarea[name]')) {
      // DOMPurify prefixes the names (SANITIZE_NAMED_PROPS)
      const name = f.name.replace(/^user-content-/, '');
      if (f instanceof HTMLInputElement && (f.type === 'checkbox' || f.type === 'radio')) {
        if (f.type === 'checkbox') values[name] = f.checked;
        else if (f.checked) values[name] = f.value;
      } else if (f instanceof HTMLInputElement && (f.type === 'number' || f.type === 'range')) {
        values[name] = f.value === '' ? null : Number(f.value);
      } else {
        values[name] = f.value;
      }
    }
    const data: Record<string, string> = {};
    for (const [k, v] of Object.entries(from.dataset)) if (k !== 'action' && k !== 'change' && v != null) data[k] = v;
    this.host.action(this.opened.instance, action, values, data);
  }
}

/** The panels of the plugins for a place of the app (Aperçu, a room, Préférences). */
@Component({
  selector: 'tb-plugin-panels',
  imports: [TbPluginView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (p of panels(); track p.plugin + '/' + p.id) {
      <section class="tb-card tb-plugin-panel" [attr.aria-label]="p.title">
        <header class="tb-plugin-panel-head">
          <span class="tb-plugin-panel-title">{{ p.title }}</span>
          <span class="tb-plugin-panel-source">{{ nameOf(p.plugin) }}</span>
        </header>
        <tb-plugin-view [plugin]="p.plugin" [view]="p.id" [context]="context()" />
      </section>
    }
  `,
})
export class TbPluginPanels {
  private readonly host = inject(PluginHostService);
  readonly slot = input.required<PanelSlot>();
  readonly context = input<unknown>(null);
  protected readonly panels = computed(() => (this.host.on() ? this.host.panels().filter((p) => p.slot === this.slot()) : []));
  protected nameOf(id: string): string {
    return this.host.installed()?.find((x) => x.manifest.id === id)?.manifest.name ?? id;
  }
}

/** /app/plugin/:plugin/:page: a page of a plugin, in the navigation. */
@Component({
  selector: 'tb-plugin-page',
  imports: [TbPluginView, TrPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tb-page">
      @if (page(); as p) {
        <header class="tb-page-head">
          <div class="tb-page-title">
            <span class="tb-eyebrow">{{ nameOf(p.plugin) }}</span>
            <h1>{{ p.title }}</h1>
          </div>
        </header>
        @for (k of [p.plugin + '/' + p.id]; track k) {
          <tb-plugin-view [plugin]="p.plugin" [view]="p.id" />
        }
      } @else {
        <div class="tb-empty">
          <span class="tb-empty-icon"><i class="pi pi-box"></i></span>
          <strong>{{ 'Page de plugin indisponible' | tr }}</strong>
          <span>{{ 'Le plugin est désactivé, supprimé, ou ne déclare plus cette page.' | tr }}</span>
        </div>
      }
    </div>
  `,
})
export class PluginPage {
  private readonly host = inject(PluginHostService);
  private readonly params = toSignal(inject(ActivatedRoute).paramMap.pipe(map((m) => ({ plugin: m.get('plugin') ?? '', page: m.get('page') ?? '' }))));
  protected readonly page = computed(() => {
    const p = this.params();
    return this.host.pages().find((x) => x.plugin === p?.plugin && x.id === p?.page) ?? null;
  });
  protected nameOf(id: string): string {
    return this.host.installed()?.find((x) => x.manifest.id === id)?.manifest.name ?? id;
  }

  constructor() {
    // Its title in the window, the tab, the title bar (not « Plugin »)
    const titles = inject(TitleService);
    effect(() => {
      const page = this.page();
      if (page) titles.set(page.title);
    });
  }
}
