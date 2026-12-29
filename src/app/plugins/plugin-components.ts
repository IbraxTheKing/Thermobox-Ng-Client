/**
 * The declarative components of the plugins (thermobox.ui view.show): a tree of plain objects
 * that each client draws with its own widgets. The same plugin, unchanged, works in this client
 * (Angular) and in the native client (Thermobox-Client: WinUI 3, GTK 4, AppKit), which checks the
 * tree with the same rules (src/plugins/components.rs there).
 *
 * view.render(html) stays for this client only, as the themes (ui.theme): a plugin that only
 * shows components and asks only for permissions both clients know is universal (isUniversal).
 *
 * docs/plugins.md describes every component for the authors of plugins.
 */

export type Tone = 'neutral' | 'info' | 'good' | 'warn' | 'bad';
export type TextStyle = 'body' | 'title' | 'subtitle' | 'caption' | 'muted' | 'mono' | 'strong';

/** Icons both clients have (mapped to PrimeIcons here, to the system's symbols there). */
export const ICONS = [
  'home', 'building', 'layers', 'room', 'thermometer', 'sun', 'moon', 'cloud', 'rain', 'snow', 'wind', 'drop',
  'bolt', 'warning', 'info', 'check', 'close', 'clock', 'calendar', 'chart', 'bell', 'user', 'users', 'settings',
  'refresh', 'plus', 'minus', 'edit', 'trash', 'search', 'star', 'heart', 'arrow-up', 'arrow-down', 'arrow-right',
  'external', 'download', 'upload', 'lock', 'key', 'server', 'box', 'list', 'table', 'leaf', 'fire',
] as const;
export type IconName = (typeof ICONS)[number];

/** PrimeIcons of this client for each icon. */
export const PRIME: Record<IconName, string> = {
  home: 'pi-home', building: 'pi-building', layers: 'pi-clone', room: 'pi-th-large', thermometer: 'pi-gauge', sun: 'pi-sun', moon: 'pi-moon',
  cloud: 'pi-cloud', rain: 'pi-cloud-download', snow: 'pi-asterisk', wind: 'pi-forward', drop: 'pi-tint', bolt: 'pi-bolt', warning: 'pi-exclamation-triangle',
  info: 'pi-info-circle', check: 'pi-check', close: 'pi-times', clock: 'pi-clock', calendar: 'pi-calendar', chart: 'pi-chart-line', bell: 'pi-bell',
  user: 'pi-user', users: 'pi-users', settings: 'pi-cog', refresh: 'pi-refresh', plus: 'pi-plus', minus: 'pi-minus', edit: 'pi-pencil', trash: 'pi-trash',
  search: 'pi-search', star: 'pi-star', heart: 'pi-heart', 'arrow-up': 'pi-arrow-up', 'arrow-down': 'pi-arrow-down', 'arrow-right': 'pi-arrow-right',
  external: 'pi-external-link', download: 'pi-download', upload: 'pi-upload', lock: 'pi-lock', key: 'pi-key', server: 'pi-server', box: 'pi-box',
  list: 'pi-list', table: 'pi-table', leaf: 'pi-sparkles', fire: 'pi-sun',
};

export interface TextNode { type: 'text'; text: string; style?: TextStyle; tone?: Tone; icon?: IconName }
export interface StackNode { type: 'row' | 'column'; children: PluginNode[]; gap?: 'none' | 'small' | 'medium' | 'large'; align?: 'start' | 'center' | 'end' | 'stretch'; wrap?: boolean }
export interface GridNode { type: 'grid'; columns?: 1 | 2 | 3 | 4; children: PluginNode[] }
export interface CardNode { type: 'card'; title?: string; subtitle?: string; icon?: IconName; children: PluginNode[] }
export interface StatNode { type: 'stat'; label: string; value: string | number | null; unit?: string; icon?: IconName; tone?: Tone; hint?: string; temperature?: boolean }
export interface BadgeNode { type: 'badge'; text: string; tone?: Tone; icon?: IconName }
export interface NoticeNode { type: 'notice'; text: string; title?: string; tone?: Tone }
export interface TableColumn { key: string; label: string; align?: 'start' | 'end' | 'center' }
export interface TableNode { type: 'table'; columns: TableColumn[]; rows: Record<string, string | number | boolean | null>[]; empty?: string }
export interface ListItem { title: string; subtitle?: string; value?: string; icon?: IconName; action?: string; data?: Record<string, string> }
export interface ListNode { type: 'list'; items: ListItem[]; empty?: string }
export interface ChartPoint { x: string | number; y: number | null }
export interface ChartSeriesNode { name: string; points: ChartPoint[]; tone?: Tone }
export interface ChartNode { type: 'chart'; kind?: 'line' | 'bar'; series: ChartSeriesNode[]; unit?: string; height?: number; temperature?: boolean }
export interface ButtonNode { type: 'button'; label: string; action: string; style?: 'primary' | 'secondary' | 'danger' | 'text'; icon?: IconName; data?: Record<string, string>; disabled?: boolean }
export interface FieldOption { value: string; label: string }
export interface FieldNode {
  type: 'field'; name: string; label: string; kind?: 'text' | 'number' | 'select' | 'switch' | 'date' | 'textarea';
  value?: string | number | boolean | null; options?: FieldOption[]; placeholder?: string; min?: number; max?: number; step?: number;
  /** An action sent when it changes (else its value comes with the next action). */
  change?: string; hint?: string;
}
export interface FormNode { type: 'form'; children: PluginNode[]; action: string; submit: string }
export interface ImageNode { type: 'image'; src: string; alt: string; height?: number }
export interface LinkNode { type: 'link'; label: string; to: string; icon?: IconName }
export interface DividerNode { type: 'divider' }
export interface SpacerNode { type: 'spacer'; size?: 'small' | 'medium' | 'large' }
export interface ProgressNode { type: 'progress'; value: number | null; label?: string; tone?: Tone }

export type PluginNode =
  | TextNode | StackNode | GridNode | CardNode | StatNode | BadgeNode | NoticeNode | TableNode | ListNode | ChartNode
  | ButtonNode | FieldNode | FormNode | ImageNode | LinkNode | DividerNode | SpacerNode | ProgressNode;

export const COMPONENTS = ['text', 'row', 'column', 'grid', 'card', 'stat', 'badge', 'notice', 'table', 'list', 'chart', 'button', 'field', 'form', 'image', 'link', 'divider', 'spacer', 'progress'] as const;

const LIMITS = { depth: 12, nodes: 2000, text: 2000, rows: 500, points: 5000, series: 12, columns: 20, options: 200 };
const ACTION = /^[A-Za-z0-9_.:-]{1,60}$/;
const NAME = /^[A-Za-z0-9_.-]{1,60}$/;
/** In-app paths both clients know (docs/plugins.md: ui.navigate). */
export const ROUTE = /^\/app\/(overview|rooms|room\/\d{1,12}|measurements|plugins|plugin\/[a-z0-9.-]{3,64}\/[a-z0-9-]{1,41}|profile|preferences|about|management|server)(\?[A-Za-z0-9=&_%.-]{0,200})?$/;

function fail(path: string, message: string): never {
  throw new Error(`show: ${path}: ${message}`);
}

function str(v: unknown, path: string, required = true, max = LIMITS.text): string | undefined {
  if (v == null) {
    if (required) fail(path, 'text expected');
    return undefined;
  }
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') fail(path, 'text expected');
  return v.slice(0, max);
}

function oneOf<T extends string>(v: unknown, list: readonly T[], path: string, fallback?: T): T | undefined {
  if (v == null) return fallback;
  if (typeof v !== 'string' || !(list as readonly string[]).includes(v)) fail(path, `one of ${list.join(', ')}`);
  return v as T;
}

function num(v: unknown, path: string): number | undefined {
  if (v == null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(path, 'number expected');
  return v;
}

function data(v: unknown, path: string): Record<string, string> | undefined {
  if (v == null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) fail(path, 'object of texts expected');
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 20)) {
    if (!NAME.test(k)) fail(path, `invalid key ${k}`);
    out[k] = String(x ?? '').slice(0, 500);
  }
  return out;
}

const TONES: readonly Tone[] = ['neutral', 'info', 'good', 'warn', 'bad'];
const icon = (v: unknown, path: string) => oneOf(v, ICONS as readonly IconName[], path);

/**
 * The tree checked and copied (unknown properties dropped): throws, with where, on the first
 * mistake. A view shows one node or a list of them.
 */
export function checkTree(raw: unknown): PluginNode[] {
  let count = 0;
  const list = Array.isArray(raw) ? raw : [raw];
  const walk = (v: unknown, path: string, depth: number): PluginNode => {
    if (++count > LIMITS.nodes) fail(path, `${LIMITS.nodes} components at most`);
    if (depth > LIMITS.depth) fail(path, `${LIMITS.depth} levels at most`);
    if (!v || typeof v !== 'object' || Array.isArray(v)) fail(path, 'a component is an object { type, … }');
    const n = v as Record<string, unknown>;
    const type = oneOf(n['type'], COMPONENTS, `${path}.type`)!;
    const p = `${path}(${type})`;
    const children = (key = 'children'): PluginNode[] => {
      const c = n[key];
      if (c == null) return [];
      if (!Array.isArray(c)) fail(p, `${key}: a list`);
      return c.map((x, i) => walk(x, `${p}.${key}[${i}]`, depth + 1));
    };
    switch (type) {
      case 'text':
        return { type, text: str(n['text'], p)!, style: oneOf(n['style'], ['body', 'title', 'subtitle', 'caption', 'muted', 'mono', 'strong'] as const, p), tone: oneOf(n['tone'], TONES, p), icon: icon(n['icon'], p) };
      case 'row':
      case 'column':
        return {
          type, children: children(), gap: oneOf(n['gap'], ['none', 'small', 'medium', 'large'] as const, p),
          align: oneOf(n['align'], ['start', 'center', 'end', 'stretch'] as const, p), wrap: n['wrap'] === true,
        };
      case 'grid': {
        const c = num(n['columns'], p);
        if (c != null && ![1, 2, 3, 4].includes(c)) fail(p, 'columns: 1 to 4');
        return { type, columns: (c ?? 2) as 1 | 2 | 3 | 4, children: children() };
      }
      case 'card':
        return { type, title: str(n['title'], p, false, 120), subtitle: str(n['subtitle'], p, false, 200), icon: icon(n['icon'], p), children: children() };
      case 'stat': {
        const value = n['value'];
        if (value != null && typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) fail(p, 'value: a text or a number');
        return {
          type, label: str(n['label'], p, true, 120)!, value: (typeof value === 'string' ? value.slice(0, 60) : (value as number | null)) ?? null, unit: str(n['unit'], p, false, 20),
          icon: icon(n['icon'], p), tone: oneOf(n['tone'], TONES, p), hint: str(n['hint'], p, false, 200), temperature: n['temperature'] === true,
        };
      }
      case 'badge':
        return { type, text: str(n['text'], p, true, 60)!, tone: oneOf(n['tone'], TONES, p), icon: icon(n['icon'], p) };
      case 'notice':
        return { type, text: str(n['text'], p)!, title: str(n['title'], p, false, 120), tone: oneOf(n['tone'], TONES, p, 'info') };
      case 'table': {
        const cols = n['columns'];
        const rows = n['rows'];
        if (!Array.isArray(cols) || !cols.length || cols.length > LIMITS.columns) fail(p, `columns: 1 to ${LIMITS.columns}`);
        if (rows != null && (!Array.isArray(rows) || rows.length > LIMITS.rows)) fail(p, `rows: a list of ${LIMITS.rows} at most`);
        const columns = cols.map((c, i) => {
          const o = (c ?? {}) as Record<string, unknown>;
          const key = str(o['key'], `${p}.columns[${i}].key`, true, 60)!;
          if (!NAME.test(key)) fail(`${p}.columns[${i}]`, 'key: letters, digits, _ . -');
          return { key, label: str(o['label'], `${p}.columns[${i}].label`, true, 60)!, align: oneOf(o['align'], ['start', 'end', 'center'] as const, p) };
        });
        return {
          type, columns, empty: str(n['empty'], p, false, 200),
          rows: ((rows as unknown[]) ?? []).map((r, i) => {
            if (!r || typeof r !== 'object') fail(`${p}.rows[${i}]`, 'an object');
            const out: Record<string, string | number | boolean | null> = {};
            for (const c of columns) {
              const x = (r as Record<string, unknown>)[c.key];
              out[c.key] = x == null ? null : typeof x === 'number' || typeof x === 'boolean' ? x : String(x).slice(0, 500);
            }
            return out;
          }),
        };
      }
      case 'list': {
        const items = n['items'];
        if (items != null && (!Array.isArray(items) || items.length > LIMITS.rows)) fail(p, `items: a list of ${LIMITS.rows} at most`);
        return {
          type, empty: str(n['empty'], p, false, 200),
          items: ((items as unknown[]) ?? []).map((x, i) => {
            const o = (x ?? {}) as Record<string, unknown>;
            const q = `${p}.items[${i}]`;
            const action = str(o['action'], q, false, 60);
            if (action && !ACTION.test(action)) fail(q, 'invalid action');
            return { title: str(o['title'], q, true, 200)!, subtitle: str(o['subtitle'], q, false, 300), value: str(o['value'], q, false, 60), icon: icon(o['icon'], q), action, data: data(o['data'], q) };
          }),
        };
      }
      case 'chart': {
        const series = n['series'];
        if (!Array.isArray(series) || series.length > LIMITS.series) fail(p, `series: a list of ${LIMITS.series} at most`);
        let points = 0;
        const h = num(n['height'], p);
        return {
          type, kind: oneOf(n['kind'], ['line', 'bar'] as const, p, 'line'), unit: str(n['unit'], p, false, 20), temperature: n['temperature'] === true,
          height: h == null ? undefined : Math.min(480, Math.max(80, h)),
          series: series.map((s, i) => {
            const o = (s ?? {}) as Record<string, unknown>;
            const q = `${p}.series[${i}]`;
            const pts = o['points'];
            if (!Array.isArray(pts)) fail(q, 'points: a list');
            points += pts.length;
            if (points > LIMITS.points) fail(p, `${LIMITS.points} points at most`);
            return {
              name: str(o['name'], q, true, 60)!, tone: oneOf(o['tone'], TONES, q),
              points: pts.map((x, j) => {
                const v = (x ?? {}) as Record<string, unknown>;
                const xv = v['x'];
                if (typeof xv !== 'string' && typeof xv !== 'number') fail(`${q}.points[${j}]`, 'x: a date (ISO 8601), a number or a label');
                const y = v['y'];
                if (y != null && (typeof y !== 'number' || !Number.isFinite(y))) fail(`${q}.points[${j}]`, 'y: a number or null');
                return { x: typeof xv === 'string' ? xv.slice(0, 40) : xv, y: (y as number | null) ?? null };
              }),
            };
          }),
        };
      }
      case 'button': {
        const action = str(n['action'], p, true, 60)!;
        if (!ACTION.test(action)) fail(p, 'invalid action');
        return {
          type, label: str(n['label'], p, true, 80)!, action, style: oneOf(n['style'], ['primary', 'secondary', 'danger', 'text'] as const, p),
          icon: icon(n['icon'], p), data: data(n['data'], p), disabled: n['disabled'] === true,
        };
      }
      case 'field': {
        const name = str(n['name'], p, true, 60)!;
        if (!NAME.test(name)) fail(p, 'name: letters, digits, _ . -');
        const kind = oneOf(n['kind'], ['text', 'number', 'select', 'switch', 'date', 'textarea'] as const, p, 'text')!;
        const change = str(n['change'], p, false, 60);
        if (change && !ACTION.test(change)) fail(p, 'invalid change action');
        const v = n['value'];
        if (v != null && !['string', 'number', 'boolean'].includes(typeof v)) fail(p, 'value: a text, a number or true/false');
        const options = n['options'];
        if (kind === 'select' && (!Array.isArray(options) || options.length > LIMITS.options)) fail(p, `options: a list of ${LIMITS.options} at most`);
        return {
          type, name, label: str(n['label'], p, true, 120)!, kind, change, hint: str(n['hint'], p, false, 200), placeholder: str(n['placeholder'], p, false, 120),
          value: typeof v === 'string' ? v.slice(0, 10_000) : (v as number | boolean | null | undefined) ?? null,
          min: num(n['min'], p), max: num(n['max'], p), step: num(n['step'], p),
          options: kind === 'select' ? (options as unknown[]).map((o, i) => {
            const x = (o ?? {}) as Record<string, unknown>;
            return { value: str(x['value'], `${p}.options[${i}]`, true, 200)!, label: str(x['label'], `${p}.options[${i}]`, true, 200)! };
          }) : undefined,
        };
      }
      case 'form': {
        const action = str(n['action'], p, true, 60)!;
        if (!ACTION.test(action)) fail(p, 'invalid action');
        return { type, action, submit: str(n['submit'], p, true, 80)!, children: children() };
      }
      case 'image': {
        const src = str(n['src'], p, true, 200)!;
        if (!/^[A-Za-z0-9_][A-Za-z0-9_./-]*\.(png|jpe?g|gif|webp|svg)$/i.test(src) || src.includes('..')) fail(p, 'src: an image of the archive (img/logo.png)');
        const h = num(n['height'], p);
        return { type, src, alt: str(n['alt'], p, true, 200)!, height: h == null ? undefined : Math.min(600, Math.max(16, h)) };
      }
      case 'link': {
        const to = str(n['to'], p, true, 300)!;
        if (!ROUTE.test(to)) fail(p, 'to: a page of the app (/app/overview, /app/room/12…)');
        return { type, label: str(n['label'], p, true, 120)!, to, icon: icon(n['icon'], p) };
      }
      case 'divider':
        return { type };
      case 'spacer':
        return { type, size: oneOf(n['size'], ['small', 'medium', 'large'] as const, p, 'medium') };
      case 'progress': {
        const value = num(n['value'], p);
        return { type, value: value == null ? null : Math.min(1, Math.max(0, value)), label: str(n['label'], p, false, 120), tone: oneOf(n['tone'], TONES, p) };
      }
    }
  };
  return list.map((x, i) => walk(x, `[${i}]`, 1));
}

/** The permissions both clients know: a plugin asking only for these, without HTML nor theme, runs in both. */
export const UNIVERSAL_PERMISSIONS = ['server.read', 'server.write', 'account', 'ui.pages', 'ui.panels', 'notifications'] as const;

/**
 * Whether the plugin runs in the native client too: it says so (plugin.json « clients »), or it
 * asks for nothing this client alone has (a theme, the Pro / Maison mode, the tabs).
 */
export function isUniversal(m: { clients?: readonly string[]; theme?: string; permissions?: readonly string[] }): boolean {
  if (m.clients?.length) return m.clients.includes('native');
  return !m.theme && (m.permissions ?? []).every((p) => (UNIVERSAL_PERMISSIONS as readonly string[]).includes(p));
}
