/**
 * The engine of the plugins without code: view.json describes pages and panels (data to read,
 * state, actions, components) with small expressions « {{ … }} ». The same as src/plugins/engine.rs
 * of the native client: both pass the same cases (plugin-engine.cases.json, `npm run test:plugins`).
 *
 * Nothing here loops for ever nor reaches anything: an expression reads the values it is given and
 * makes one, « for » goes through a finite list, everything is bounded.
 *
 * No import and no Angular: scripts/plugin-pack.mjs and the tests run it with Node as it is.
 */

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

const EXPRESSION = 500;
const NESTING = 40;
/** Values made by one display, at most. */
const PRODUCED = 50_000;
/** Requests of a repeated source (« for »), at most. */
const REPEATED = 20;

// ---------------------------------------------------------------- expressions

type Token = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'name'; v: string } | { t: 'op'; v: string };

const OPS = ['??', '||', '&&', '==', '!=', '<=', '>=', '<', '>', '+', '-', '*', '/', '%', '!', '?', ':', '(', ')', '[', ']', '.', ','];

function tokens(s: string): Token[] {
  if (new TextEncoder().encode(s).length > EXPRESSION) throw new Error('expression too long');
  const out: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const x = s[i];
    let m: RegExpExecArray | null;
    if (/\s/.test(x)) i++;
    else if ((m = /^\d+(\.\d+)*/.exec(s.slice(i)))) {
      const v = Number(m[0]);
      if (Number.isNaN(v)) throw new Error(`number ${m[0]}`);
      out.push({ t: 'num', v });
      i += m[0].length;
    } else if (x === "'" || x === '"') {
      const end = s.indexOf(x, i + 1);
      if (end < 0) throw new Error('text not closed');
      out.push({ t: 'str', v: s.slice(i + 1, end) });
      i = end + 1;
    } else if ((m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i)))) {
      out.push({ t: 'name', v: m[0] });
      i += m[0].length;
    } else {
      const op = OPS.find((o) => s.startsWith(o, i));
      if (!op) throw new Error(`unexpected ${x}`);
      out.push({ t: 'op', v: op });
      i += op.length;
    }
  }
  return out;
}

type Expr =
  | { k: 'lit'; v: Json }
  | { k: 'name'; n: string }
  | { k: 'at'; a: Expr; b: Expr }
  | { k: 'not' | 'neg'; a: Expr }
  | { k: 'two'; o: string; a: Expr; b: Expr }
  | { k: 'if'; c: Expr; a: Expr; b: Expr }
  | { k: 'call'; f: string; args: Expr[] };

/** Functions: their arguments, at least and at most. */
const FUNCTIONS: Record<string, [number, number]> = {
  len: [1, 1], round: [1, 2], floor: [1, 1], ceil: [1, 1], abs: [1, 1], number: [1, 1], text: [1, 1], min: [1, 2], max: [1, 2], sum: [1, 2], avg: [1, 2],
  first: [1, 1], last: [1, 1], slice: [2, 3], sort: [2, 3], reverse: [1, 1], where: [3, 3], find: [3, 3], pluck: [2, 2], join: [2, 2], contains: [2, 2],
  lower: [1, 1], upper: [1, 1], trim: [1, 1], add: [2, 2], remove: [2, 2], date: [1, 1], time: [1, 1], datetime: [1, 1], temp: [1, 1], minutes: [1, 1],
  ago: [1, 1], now: [0, 0], fixed: [2, 2], list: [0, 20], with: [3, 3],
};

/** From the least to the most binding. */
const LEVELS = [['??'], ['||'], ['&&'], ['==', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%']];

function parse(s: string): Expr {
  const t = tokens(s);
  let i = 0;
  let depth = 0;
  const op = (...list: string[]): string | null => {
    const x = t[i];
    if (x?.t === 'op' && list.includes(x.v)) {
      i++;
      return x.v;
    }
    return null;
  };
  const need = (o: string) => {
    if (!op(o)) throw new Error(`${o} expected`);
  };
  const deeper = <T>(f: () => T): T => {
    if (++depth > NESTING) throw new Error('too deep');
    const r = f();
    depth--;
    return r;
  };
  const whole = (): Expr =>
    deeper(() => {
      const c = level(0);
      if (!op('?')) return c;
      const a = whole();
      need(':');
      return { k: 'if', c, a, b: whole() };
    });
  const level = (n: number): Expr => {
    if (n === LEVELS.length) return unary();
    let a = level(n + 1);
    for (let o = op(...LEVELS[n]); o; o = op(...LEVELS[n])) a = { k: 'two', o, a, b: level(n + 1) };
    return a;
  };
  const unary = (): Expr =>
    deeper(() => {
      const o = op('!', '-');
      return o ? { k: o === '!' ? 'not' : 'neg', a: unary() } : postfix();
    });
  const args = (): Expr[] => {
    const l: Expr[] = [];
    if (op(')')) return l;
    do l.push(whole());
    while (op(','));
    need(')');
    return l;
  };
  const first = (): Expr => {
    const x = t[i++];
    if (!x) throw new Error('unexpected end');
    if (x.t === 'num' || x.t === 'str') return { k: 'lit', v: x.v };
    if (x.t === 'op') {
      if (x.v !== '(') throw new Error(`unexpected ${x.v}`);
      const e = whole();
      need(')');
      return e;
    }
    if (op('(')) {
      const a = args();
      const f = Object.hasOwn(FUNCTIONS, x.v) ? FUNCTIONS[x.v] : null;
      if (!f) throw new Error(`unknown function ${x.v}`);
      if (a.length < f[0] || a.length > f[1]) throw new Error(`${x.v}: wrong number of arguments`);
      return { k: 'call', f: x.v, args: a };
    }
    return x.v === 'true' ? { k: 'lit', v: true } : x.v === 'false' ? { k: 'lit', v: false } : x.v === 'null' ? { k: 'lit', v: null } : { k: 'name', n: x.v };
  };
  const postfix = (): Expr => {
    let e = first();
    for (;;) {
      if (op('.')) {
        const x = t[i++];
        if (x?.t !== 'name') throw new Error('name expected after .');
        e = { k: 'at', a: e, b: { k: 'lit', v: x.v } };
      } else if (op('[')) {
        const b = whole();
        need(']');
        e = { k: 'at', a: e, b };
      } else return e;
    }
  };
  const e = whole();
  if (i < t.length) throw new Error('unexpected text after the expression');
  return e;
}

const num = (f: number): Json => (Number.isFinite(f) ? (f === 0 ? 0 : f) : null);
const isObj = (v: Json | undefined): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const get = (v: Json | undefined, k: string): Json => (isObj(v) && Object.hasOwn(v, k) ? v[k] : null);

function truthy(v: Json): boolean {
  return Array.isArray(v) ? v.length > 0 : !!v;
}

function same(a: Json, b: Json): boolean {
  return typeof a !== 'object' || a === null ? a === b : false;
}

/** What depends on the device: language, unit, time. */
export interface Local {
  /** A number written to be read (« 3,5 »), two decimals at most. */
  number(f: number): string;
  fixed(f: number, digits: number): string;
  temp(celsius: number): string;
  date(iso: string): string | null;
  time(iso: string): string | null;
  /** Milliseconds since 1970, of an ISO date or of now. */
  millis(iso: string | null): number | null;
}

export interface Scope {
  vars: Obj;
  local: Local;
  /** Numbers are written as the user reads them; false in a request. */
  display: boolean;
  /** Translations of the texts of the plugin. */
  strings?: Record<string, string>;
}

function textOf(s: Scope, v: Json): string {
  if (v === null || typeof v === 'object') return '';
  return typeof v === 'number' ? (s.display ? s.local.number(v) : String(v)) : String(v);
}

function evaluate(e: Expr, s: Scope): Json {
  switch (e.k) {
    case 'lit':
      return e.v;
    case 'name':
      return get(s.vars, e.n);
    case 'at': {
      const v = evaluate(e.a, s);
      const k = evaluate(e.b, s);
      if (Array.isArray(v)) return typeof k === 'number' && Number.isInteger(k) && k >= 0 ? (v[k] ?? null) : null;
      return typeof k === 'string' || typeof k === 'number' ? get(v, String(k)) : null;
    }
    case 'not':
      return !truthy(evaluate(e.a, s));
    case 'neg': {
      const v = evaluate(e.a, s);
      return typeof v === 'number' ? num(-v) : null;
    }
    case 'if':
      return evaluate(truthy(evaluate(e.c, s)) ? e.a : e.b, s);
    case 'two':
      return two(e.o, e.a, e.b, s);
    case 'call':
      return call(e.f, e.args.map((a) => evaluate(a, s)), s);
  }
}

function two(o: string, a: Expr, b: Expr, s: Scope): Json {
  const x = evaluate(a, s);
  if (o === '??') return x === null ? evaluate(b, s) : x;
  if (o === '||') return truthy(x) || truthy(evaluate(b, s));
  if (o === '&&') return truthy(x) && truthy(evaluate(b, s));
  const y = evaluate(b, s);
  if (o === '==') return same(x, y);
  if (o === '!=') return !same(x, y);
  if (['<', '<=', '>', '>='].includes(o)) {
    if (!((typeof x === 'number' && typeof y === 'number') || (typeof x === 'string' && typeof y === 'string'))) return false;
    return o === '<' ? x < y : o === '<=' ? x <= y : o === '>' ? x > y : x >= y;
  }
  if (o === '+' && (typeof x === 'string' || typeof y === 'string')) return textOf(s, x) + textOf(s, y);
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  return num(o === '+' ? x + y : o === '-' ? x - y : o === '*' ? x * y : o === '/' ? x / y : x % y);
}

const MINUTE = 60_000;
/** ISO, to the minute: a source does not ask something else each time it is read. */
const iso = (ms: number) => new Date(Math.floor(ms / MINUTE) * MINUTE).toISOString().replace('.000Z', 'Z');
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function call(f: string, a: Json[], s: Scope): Json {
  const list: Json[] = Array.isArray(a[0]) ? a[0] : [];
  const key = typeof a[1] === 'string' ? a[1] : null;
  const of = (v: Json) => (key === null ? v : get(v, key));
  const numbers = () => list.map(of).filter((v): v is number => typeof v === 'number');
  const map = (g: (x: number) => number): Json => (typeof a[0] === 'number' ? num(g(a[0])) : null);
  const word = (g: (x: string) => string): Json => (typeof a[0] === 'string' ? g(a[0]) : null);
  const day = (g: (x: string) => string | null): Json => (typeof a[0] === 'string' ? g(a[0]) : null);
  switch (f) {
    case 'len':
      return Array.isArray(a[0]) ? a[0].length : typeof a[0] === 'string' ? [...a[0]].length : isObj(a[0]) ? Object.keys(a[0]).length : 0;
    case 'round': {
      const p = 10 ** Math.trunc(clamp(typeof a[1] === 'number' ? a[1] : 0, 0, 6));
      return map((x) => Math.floor(x * p + 0.5) / p);
    }
    case 'floor':
      return map(Math.floor);
    case 'ceil':
      return map(Math.ceil);
    case 'abs':
      return map(Math.abs);
    case 'number': {
      if (typeof a[0] === 'number') return a[0];
      if (typeof a[0] === 'boolean') return a[0] ? 1 : 0;
      const t = typeof a[0] === 'string' ? a[0].trim().replaceAll(',', '.') : '';
      return /^[0-9.-]+$/.test(t) ? num(Number(t)) : null;
    }
    case 'text':
      return textOf(s, a[0]);
    case 'fixed':
      return typeof a[0] === 'number' && typeof a[1] === 'number' ? s.local.fixed(a[0], Math.trunc(clamp(a[1], 0, 6))) : null;
    case 'min':
    case 'max': {
      const n = numbers();
      return n.length ? n.reduce((x, y) => (f === 'min' ? Math.min(x, y) : Math.max(x, y))) : null;
    }
    case 'sum':
      return num(numbers().reduce((x, y) => x + y, 0));
    case 'avg': {
      const n = numbers();
      return n.length ? num(n.reduce((x, y) => x + y, 0) / n.length) : null;
    }
    case 'first':
      return list[0] ?? null;
    case 'last':
      return list[list.length - 1] ?? null;
    case 'slice': {
      const at = (x: Json | undefined, or: number) => (typeof x !== 'number' ? or : x < 0 ? Math.max(0, list.length - Math.trunc(-x)) : Math.min(list.length, Math.trunc(x)));
      return list.slice(at(a[1], 0), at(a[2], list.length));
    }
    case 'sort': {
      const sign = a[2] === 'desc' ? -1 : 1;
      // What is missing stays at the end, both ways
      return [...list].sort((v, w) => {
        const p = of(v);
        const q = of(w);
        if (p === null || q === null) return p === q ? 0 : p === null ? 1 : -1;
        if (typeof p === 'number' && typeof q === 'number') return sign * (p - q);
        const x = textOf(s, p).toLowerCase();
        const y = textOf(s, q).toLowerCase();
        return x === y ? 0 : sign * (x < y ? -1 : 1);
      });
    }
    case 'reverse':
      return [...list].reverse();
    case 'where':
      return list.filter((v) => same(of(v), a[2]));
    case 'find':
      return list.find((v) => same(of(v), a[2])) ?? null;
    case 'pluck':
      return list.map(of);
    case 'join':
      return list.map((v) => textOf(s, v)).join(key ?? '');
    case 'contains':
      return typeof a[0] === 'string' ? a[0].includes(textOf(s, a[1])) : list.some((v) => same(v, a[1]));
    case 'add':
      return list.some((v) => same(v, a[1])) ? list : [...list, a[1]];
    case 'remove':
      return list.filter((v) => !same(v, a[1]));
    case 'list':
      return a;
    case 'with': {
      // An object with one key changed: a note per room, by its id
      const o: Obj = {};
      if (isObj(a[0])) for (const [k, v] of Object.entries(a[0])) put(o, k, v);
      if (a[1] !== null && typeof a[1] !== 'object') put(o, textOf({ ...s, display: false }, a[1]), a[2]);
      return o;
    }
    case 'lower':
      return word((x) => x.toLowerCase());
    case 'upper':
      return word((x) => x.toUpperCase());
    case 'trim':
      return word((x) => x.trim());
    case 'temp':
      return typeof a[0] === 'number' ? s.local.temp(a[0]) : '—';
    case 'date':
      return day((x) => s.local.date(x));
    case 'time':
      return day((x) => s.local.time(x));
    case 'datetime':
      return day((x) => (s.local.date(x) && s.local.time(x) ? `${s.local.date(x)} ${s.local.time(x)}` : null));
    case 'minutes': {
      const t = typeof a[0] === 'string' ? s.local.millis(a[0]) : null;
      const now = s.local.millis(null);
      return t === null || now === null ? null : Math.floor((now - t) / MINUTE);
    }
    case 'ago': {
      const now = s.local.millis(null);
      return typeof a[0] === 'number' && now !== null ? iso(now - Math.trunc(a[0] * 60 * MINUTE)) : null;
    }
    case 'now': {
      const now = s.local.millis(null);
      return now === null ? null : iso(now);
    }
  }
  return null;
}

// ---------------------------------------------------------------- templates

type Part = string | Expr;
interface Each {
  list: Expr;
  name: string;
}
type Node = { k: 'plain'; v: Json } | { k: 'text'; v: string } | { k: 'list'; l: Node[] } | { k: 'object'; when: Expr | null; each: Each | null; item: Node | null; keys: [string, Node][] };

const cache = new Map<string, Part[]>();

function parts(s: string): Part[] {
  const known = cache.get(s);
  if (known) return known;
  const out: Part[] = [];
  let at = 0;
  for (let i = s.indexOf('{{'); i >= 0; i = s.indexOf('{{', at)) {
    if (i > at) out.push(s.slice(at, i));
    const end = s.indexOf('}}', i);
    if (end < 0) throw new Error('{{ not closed');
    const e = s.slice(i + 2, end);
    try {
      out.push(parse(e));
    } catch (x) {
      throw new Error(`{{${e}}}: ${(x as Error).message}`);
    }
    at = end + 2;
  }
  if (at < s.length) out.push(s.slice(at));
  if (cache.size > 5000) cache.clear();
  cache.set(s, out);
  return out;
}

function expression(o: Obj, k: string): Expr | null {
  const v = Object.hasOwn(o, k) ? o[k] : undefined;
  if (v === undefined) return null;
  if (typeof v === 'boolean') return { k: 'lit', v };
  if (typeof v !== 'string') throw new Error(`${k}: an expression`);
  return within(`${k} « ${v} »`, () => parse(v));
}

function within<T>(where: string, f: () => T): T {
  try {
    return f();
  } catch (e) {
    throw new Error(`${where}: ${(e as Error).message}`);
  }
}

function each(o: Obj): Each | null {
  const list = expression(o, 'for');
  if (!list) return null;
  const name = typeof o['as'] === 'string' ? o['as'] : 'item';
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`as « ${name} »: a name`);
  return { list, name };
}

function compile(v: Json, depth = 0): Node {
  if (depth > NESTING) throw new Error('too deep');
  if (typeof v === 'string' && v) {
    parts(v);
    return { k: 'text', v };
  }
  if (Array.isArray(v)) return { k: 'list', l: v.map((x) => compile(x, depth + 1)) };
  if (!isObj(v)) return { k: 'plain', v };
  const loop = each(v);
  const skip = (k: string) => k === 'if' || (loop && ['for', 'as', 'item'].includes(k));
  return {
    k: 'object',
    when: expression(v, 'if'),
    each: loop,
    item: loop && Object.hasOwn(v, 'item') ? compile(v['item'], depth + 1) : null,
    keys: Object.keys(v).filter((k) => !skip(k)).map((k) => [k, compile(v[k], depth + 1)]),
  };
}

/** A JSON value with its « {{ … }} », « if » and « for », read already. */
export class Template {
  private readonly node: Node;
  constructor(v: Json) {
    this.node = compile(v);
  }
  fill(s: Scope): Json {
    return fill(this.node, s, { left: PRODUCED })[0] ?? null;
  }
}

function spend(b: { left: number }): void {
  if (b.left-- <= 0) throw new Error('too much to show');
}

/** None, one or several values (« if », « for »). */
function fill(n: Node, s: Scope, b: { left: number }): Json[] {
  spend(b);
  if (n.k === 'plain') return [n.v];
  if (n.k === 'text') return [write(n.v, s, false)];
  if (n.k === 'list') return [n.l.flatMap((x) => fill(x, s, b))];
  if (!n.each) return n.when && !truthy(evaluate(n.when, s)) ? [] : [object(n.keys, s, b)];
  const list = evaluate(n.each.list, s);
  if (!Array.isArray(list)) return [];
  const out: Json[] = [];
  list.forEach((x, i) => {
    const inner: Scope = { ...s, vars: { ...s.vars, [n.each!.name]: x, index: i } };
    if (n.when && !truthy(evaluate(n.when, inner))) spend(b);
    else if (n.item) out.push(...fill(n.item, inner, b));
    else out.push(object(n.keys, inner, b));
  });
  return out;
}

function object(keys: [string, Node][], s: Scope, b: { left: number }): Json {
  const o: Obj = {};
  for (const [k, n] of keys) {
    const v = fill(n, s, b);
    // A « for » written alone (« rows ») is a whole list
    if (n.k === 'object' && n.each) put(o, k, v);
    else if (v.length) put(o, k, v[0]);
  }
  return o;
}

/** « __proto__ » is a key like the others. */
function put(o: Obj, k: string, v: Json): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, configurable: true, writable: true });
}

function write(t: string, s: Scope, encode: boolean): Json {
  const p = parts(s.strings && Object.hasOwn(s.strings, t) ? s.strings[t] : t);
  if (p.length === 1 && typeof p[0] !== 'string' && !encode) return evaluate(p[0], s);
  return p
    .map((x) => {
      if (typeof x === 'string') return x;
      const v = textOf(s, evaluate(x, s));
      return encode ? encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`) : v;
    })
    .join('');
}

// ---------------------------------------------------------------- view.json

export interface PluginRequest {
  /** The API of the server (with the permissions of the plugin), or the routes of its own server plugin. */
  from: 'server' | 'plugin';
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  query: Record<string, string>;
  body: Json;
}

interface Ask {
  from: 'server' | 'plugin';
  method: PluginRequest['method'];
  path: string;
  query: Template | null;
  body: Template | null;
}

export type Step =
  | { do: 'set'; value: Template }
  | { do: 'send'; request: (s: Scope) => PluginRequest; into: string | null }
  | { do: 'toast'; text: Template; tone: string }
  | { do: 'notify'; title: Template; text: Template }
  | { do: 'navigate' | 'confirm'; text: Template }
  | { do: 'reload' | 'clear' };

/** What a source asks now: nothing, one request, or one per element (« for »). */
export type Wanted = null | PluginRequest | PluginRequest[];

export interface Source {
  name: string;
  optional: boolean;
  /** Read after the others: it uses what they gave. */
  second: boolean;
  wanted(s: Scope): Wanted;
}

export interface PlanPage {
  id: string;
  title: string;
  icon: string;
  /** Where a panel goes; null for a page. */
  slot: 'dashboard' | 'room' | null;
  /** Read again every so many seconds. */
  refresh: number | null;
  sources: Source[];
  state: Obj;
  /** What the device keeps of the state. */
  remember: string[];
  actions: Record<string, { happens: (s: Scope) => boolean; step: Step }[]>;
  show: Template;
}

export interface Plan {
  pages: PlanPage[];
  strings: Record<string, Record<string, string>>;
}

function known(o: Obj, keys: string[]): void {
  const k = Object.keys(o).find((x) => !keys.includes(x));
  if (k !== undefined) throw new Error(`unknown « ${k} » (expected: ${keys.join(', ')})`);
}

function obj(v: Json | undefined, what: string): Obj {
  if (v === undefined) return {};
  if (!isObj(v)) throw new Error(`${what}: an object`);
  return v;
}

const field = (o: Obj, k: string): string | null => (typeof o[k] === 'string' ? (o[k] as string) : null);

function readAsk(o: Obj, method: Ask['method'], key: string): Ask {
  const path = field(o, key);
  if (path === null) throw new Error(`${key}: a path`);
  parts(path);
  if (!path.startsWith('/')) throw new Error(`${key}: a path starting with /`);
  const from = o['from'] ?? 'server';
  if (from !== 'server' && from !== 'plugin') throw new Error(`from « ${String(from)} »: server or plugin`);
  const template = (k: string) => (Object.hasOwn(o, k) ? within(k, () => new Template(o[k])) : null);
  return { from, method, path, query: template('query'), body: template('body') };
}

function request(a: Ask, s: Scope): PluginRequest {
  const q = a.query?.fill(s);
  const query: Record<string, string> = {};
  if (isObj(q)) for (const [k, v] of Object.entries(q)) if (v !== null) query[k] = textOf(s, v);
  return { from: a.from, method: a.method, path: write(a.path, s, true) as string, query, body: a.body?.fill(s) ?? null };
}

function readSource(name: string, v: Json): Source {
  if (!isObj(v)) throw new Error('an object');
  known(v, ['get', 'from', 'query', 'optional', 'if', 'for', 'as']);
  const ask = readAsk(v, 'GET', 'get');
  const loop = each(v);
  const when = expression(v, 'if');
  return {
    name,
    optional: v['optional'] === true,
    second: JSON.stringify(v).includes('data.'),
    wanted: (s) => {
      if (when && !truthy(evaluate(when, s))) return null;
      if (!loop) return request(ask, s);
      const list = evaluate(loop.list, s);
      return Array.isArray(list) ? list.slice(0, REPEATED).map((x) => request(ask, { ...s, vars: { ...s.vars, [loop.name]: x } })) : [];
    },
  };
}

const VERBS = ['set', 'post', 'put', 'patch', 'delete', 'toast', 'notify', 'navigate', 'confirm', 'reload', 'clear'];

function readStep(v: Json): { happens: (s: Scope) => boolean; step: Step } {
  if (!isObj(v)) throw new Error('a step is an object');
  const verbs = VERBS.filter((x) => Object.hasOwn(v, x));
  if (verbs.length !== 1) throw new Error(`one of ${VERBS.join(', ')} per step`);
  const verb = verbs[0];
  const template = (k: string) => within(k, () => new Template(v[k] ?? null));
  let step: Step;
  switch (verb) {
    case 'set':
      known(v, ['set', 'if']);
      if (!isObj(v['set'])) throw new Error('set: an object');
      step = { do: 'set', value: template('set') };
      break;
    case 'post':
    case 'put':
    case 'patch':
    case 'delete': {
      known(v, [verb, 'from', 'query', 'body', 'into', 'if']);
      const ask = readAsk(v, verb.toUpperCase() as Ask['method'], verb);
      step = { do: 'send', request: (s) => request(ask, s), into: field(v, 'into') };
      break;
    }
    case 'toast':
      known(v, ['toast', 'tone', 'if']);
      step = { do: 'toast', text: template('toast'), tone: field(v, 'tone') ?? 'neutral' };
      break;
    case 'notify':
      known(v, ['notify', 'text', 'if']);
      step = { do: 'notify', title: template('notify'), text: template('text') };
      break;
    case 'navigate':
    case 'confirm':
      step = { do: verb, text: template(verb) };
      break;
    default:
      step = { do: verb as 'reload' | 'clear' };
  }
  const when = expression(v, 'if');
  return { happens: (s) => !when || truthy(evaluate(when, s)), step };
}

function readPage(v: Json, panel: boolean): PlanPage {
  if (!isObj(v)) throw new Error('an object');
  const id = field(v, 'id') ?? '';
  if (!/^[a-z0-9_-]{1,40}$/.test(id)) throw new Error('id: lowercase letters, digits and -');
  return within(id, () => {
    known(v, ['id', 'title', 'icon', 'slot', 'refresh', 'data', 'state', 'remember', 'actions', 'show']);
    const title = [...(field(v, 'title') ?? '')].slice(0, 60).join('');
    if (!title) throw new Error('title: a text');
    const slot = v['slot'];
    if (panel && slot !== 'dashboard' && slot !== 'room') throw new Error('slot: dashboard or room');
    const sources = Object.entries(obj(v['data'], 'data')).map(([k, x]) => within(`data.${k}`, () => readSource(k, x)));
    if (sources.length > 12) throw new Error('data: 12 at most');
    const actions: PlanPage['actions'] = {};
    for (const [k, x] of Object.entries(obj(v['actions'], 'actions'))) actions[k] = within(`actions.${k}`, () => (Array.isArray(x) ? x : [x]).map(readStep));
    if (!Object.hasOwn(v, 'show')) throw new Error('show: the components');
    const refresh = v['refresh'];
    return {
      id,
      title,
      icon: field(v, 'icon') ?? 'box',
      slot: panel ? (slot as 'dashboard' | 'room') : null,
      refresh: typeof refresh === 'number' && Number.isInteger(refresh) && refresh >= 0 ? Math.max(15, refresh) : null,
      sources,
      state: obj(v['state'], 'state'),
      remember: Array.isArray(v['remember']) ? v['remember'].filter((x): x is string => typeof x === 'string') : [],
      actions,
      show: within('show', () => new Template(v['show'])),
    };
  });
}

/** Reads and checks the whole of view.json: a mistake shows when installing. */
export function readPlan(json: string): Plan {
  if (json.length > 512 * 1024) throw new Error('view.json: 512 KB at most');
  const v = within('view.json', () => JSON.parse(json) as Json);
  if (!isObj(v)) throw new Error('view.json: an object');
  known(v, ['format', 'strings', 'pages', 'panels']);
  if (v['format'] !== 1) throw new Error('view.json: format 1 expected (a more recent client may be needed)');
  const pages: PlanPage[] = [];
  for (const [k, panel] of [['pages', false], ['panels', true]] as const) {
    const l = Array.isArray(v[k]) ? v[k] : [];
    if (l.length > 5) throw new Error(`${k}: 5 at most`);
    pages.push(...l.map((p) => within(k, () => readPage(p, panel))));
  }
  if (!pages.length) throw new Error('view.json: no page and no panel');
  const strings: Plan['strings'] = {};
  for (const [lang, m] of Object.entries(obj(v['strings'], 'strings'))) {
    strings[lang] = {};
    for (const [from, to] of Object.entries(obj(m, 'strings'))) {
      if (typeof to !== 'string') throw new Error('strings: { language: { text: translation } }');
      within('strings', () => parts(to));
      strings[lang][from] = to;
    }
  }
  return { pages, strings };
}
