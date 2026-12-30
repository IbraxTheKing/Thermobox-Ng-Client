import { Json, Local, Plan, PlanPage, PluginRequest, Scope, Wanted } from './plugin-engine';

/** What a plugin without code may use of the app: given by PluginHostService, permissions checked there. */
export interface PlanApp {
  local: Local;
  language: string;
  /** The account (permission « account »), else null. */
  account(): Json;
  request(r: PluginRequest): Promise<unknown>;
  toast(text: string, tone: string): void;
  notify(title: string, text: string): void;
  navigate(to: string): void;
  confirm(text: string): Promise<boolean>;
  /** What the device keeps for the plugin, shared by its views. */
  remembered(): Record<string, Json>;
  remember(kept: Record<string, Json>): void;
  /** The components to show in a view (checked there), or why there are none. */
  show(instance: string, tree: Json): void;
  failed(instance: string, why: string): void;
}

interface OpenPlanView {
  page: PlanPage;
  context: Json;
  state: Record<string, Json>;
  data: Record<string, Json>;
  errors: Record<string, Json>;
  /** The fields of the view: the object its components write in. */
  values: Record<string, unknown>;
  /** What each source asked last, and the number of that request. */
  asked: Map<string, string>;
  tickets: Map<string, number>;
  waiting: number;
  timer: ReturnType<typeof setInterval> | null;
}

/**
 * The views of one plugin without code (view.json, plugin-engine.ts): its data read, its actions
 * done, its components given to the app. The same steps as src/plugins/mod.rs of the native client.
 */
export class PlanRunner {
  private readonly views = new Map<string, OpenPlanView>();
  private seq = 0;

  constructor(
    readonly plan: Plan,
    private readonly app: PlanApp,
  ) {}

  /** A text of the plugin in the language of the app. */
  say(text: string): string {
    const m = this.plan.strings[this.app.language];
    return m && Object.hasOwn(m, text) ? m[text] : text;
  }

  open(instance: string, view: string, context: unknown): void {
    const page = this.plan.pages.find((p) => p.id === view);
    if (!page) return;
    this.views.set(instance, {
      page,
      context: (context ?? null) as Json,
      state: { ...page.state, ...Object.fromEntries(Object.entries(this.app.remembered()).filter(([k]) => page.remember.includes(k))) },
      data: {},
      errors: {},
      values: {},
      asked: new Map(),
      tickets: new Map(),
      waiting: 0,
      timer: page.refresh ? setInterval(() => this.update(instance, true), page.refresh * 1000) : null,
    });
    this.update(instance, false);
  }

  close(instance: string): void {
    const v = this.views.get(instance);
    if (v?.timer) clearInterval(v.timer);
    this.views.delete(instance);
  }

  stop(): void {
    [...this.views.keys()].forEach((i) => this.close(i));
  }

  private scope(v: OpenPlanView, display: boolean, event?: Json): Scope {
    const vars: Record<string, Json> = {
      data: v.data, error: v.errors, state: v.state, values: v.values as Record<string, Json>, context: v.context, lang: this.app.language, account: this.app.account(),
    };
    if (event !== undefined) vars['event'] = event;
    return { vars, local: this.app.local, display, strings: this.plan.strings[this.app.language] };
  }

  /** Asks what is missing or changed, then shows the view when everything is there; force: all again. */
  update(instance: string, force: boolean): void {
    const v = this.views.get(instance);
    if (!v) return;
    if (force) v.asked.clear();
    for (const second of [false, true]) {
      for (const source of v.page.sources.filter((s) => s.second === second)) {
        let wanted: Wanted;
        try {
          wanted = source.wanted(this.scope(v, false));
        } catch (e) {
          v.errors[source.name] = (e as Error).message;
          continue;
        }
        const key = JSON.stringify(wanted);
        if (v.asked.get(source.name) !== key) this.fetch(instance, v, source.name, wanted, key);
      }
      // The sources that use the others wait for them
      if (v.waiting) return;
    }
    this.draw(instance, v);
  }

  private fetch(instance: string, v: OpenPlanView, name: string, wanted: Wanted, key: string): void {
    const ticket = ++this.seq;
    v.asked.set(name, key);
    v.tickets.set(name, ticket);
    if (wanted === null) {
      v.data[name] = null;
      delete v.errors[name];
      return;
    }
    v.waiting++;
    const all = Array.isArray(wanted) ? wanted : [wanted];
    void Promise.all(all.map((r) => this.app.request(r)))
      .then((l) => {
        if (v.tickets.get(name) !== ticket) return;
        v.data[name] = (Array.isArray(wanted) ? l : (l[0] ?? null)) as Json;
        delete v.errors[name];
      })
      .catch((e: unknown) => {
        if (v.tickets.get(name) !== ticket) return;
        delete v.data[name];
        v.errors[name] = e instanceof Error ? e.message : String(e);
      })
      .finally(() => {
        v.waiting--;
        this.update(instance, false);
      });
  }

  private draw(instance: string, v: OpenPlanView): void {
    const failed = v.page.sources.find((s) => !s.optional && v.errors[s.name] != null);
    if (failed) return this.app.failed(instance, String(v.errors[failed.name]));
    try {
      this.app.show(instance, v.page.show.fill(this.scope(v, true)));
    } catch (e) {
      this.app.failed(instance, (e as Error).message);
    }
  }

  /** A button, a field: the steps of its action, one after the other. */
  async act(instance: string, action: string, values: Record<string, unknown>, data: Record<string, string>): Promise<void> {
    const v = this.views.get(instance);
    if (!v) return;
    v.values = values;
    let force = false;
    const words = (x: Json, max: number) => (x === null ? '' : typeof x === 'string' ? x : JSON.stringify(x)).slice(0, max);
    for (const { happens, step } of Object.hasOwn(v.page.actions, action) ? v.page.actions[action] : []) {
      // Closed while a request or a question waited
      if (this.views.get(instance) !== v) return;
      const s = this.scope(v, true, data);
      const raw = { ...s, display: false };
      if (!happens(s)) continue;
      switch (step.do) {
        case 'set': {
          Object.assign(v.state, step.value.fill(raw));
          const kept = v.page.remember.filter((k) => Object.hasOwn(v.state, k)).map((k) => [k, v.state[k]] as const);
          if (kept.length) this.app.remember(Object.fromEntries(kept));
          break;
        }
        case 'send':
          try {
            const r = await this.app.request(step.request(raw));
            if (step.into) v.state[step.into] = (r ?? null) as Json;
          } catch (e) {
            this.app.toast(e instanceof Error ? e.message : String(e), 'bad');
            return this.update(instance, false);
          }
          break;
        case 'confirm':
          if (!(await this.app.confirm(words(step.text.fill(s), 500)))) return;
          break;
        case 'toast':
          this.app.toast(words(step.text.fill(s), 200), step.tone);
          break;
        case 'notify':
          this.app.notify(words(step.title.fill(s), 100), words(step.text.fill(s), 300));
          break;
        case 'navigate':
          return this.app.navigate(words(step.text.fill(raw), 300));
        case 'reload':
          force = true;
          break;
        case 'clear':
          Object.keys(v.values).forEach((k) => delete v.values[k]);
          break;
      }
    }
    this.update(instance, force);
  }
}
