#!/usr/bin/env node
// The cases both clients pass (the native one: tests/plugin-engine.json, the same file), and the
// view.json of the plugins of this repository.  npm run test:plugins
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Template, readPlan } from '../src/app/plugins/plugin-engine.ts';

const cases = JSON.parse(readFileSync(new URL('../src/app/plugins/plugin-engine.cases.json', import.meta.url), 'utf8'));
const fixed = (f, d) => f.toFixed(d).replace('.', ',');
const local = {
  number: (f) => String(Number(f.toFixed(2))).replace('.', ','),
  fixed,
  temp: (c) => `${fixed(c, 1)} °C`,
  date: (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`,
  time: (s) => s.slice(11, 16),
  millis: (s) => Date.parse(s ?? '2026-12-30T12:00:00Z'),
};
const scope = (display) => ({ vars: cases.vars, local, display });
const before = JSON.stringify(cases.vars);
let n = 0;
for (const c of cases.fill) {
  assert.deepEqual(new Template(c.template).fill(scope(c.display !== false)), c.gives, JSON.stringify(c.template));
  n++;
}
for (const c of cases.refused) {
  assert.throws(() => new Template(c), undefined, JSON.stringify(c));
  n++;
}
for (const c of cases.requests) {
  const plan = readPlan(JSON.stringify({ format: 1, pages: [{ id: 'p', title: 'P', show: [], data: { x: c.source } }] }));
  const w = plan.pages[0].sources[0].wanted(scope(false));
  const line = (r) => `${r.method} ${r.path}?${Object.entries(r.query).sort().map(([k, v]) => `${k}=${v}`).join('&')}`;
  assert.deepEqual((Array.isArray(w) ? w : w ? [w] : []).map(line), c.gives);
  n++;
}
for (const c of cases.plans) {
  let error = null;
  try {
    readPlan(JSON.stringify(c.view));
  } catch (e) {
    error = e;
  }
  assert.equal(error === null, c.ok, `${c.why}: ${error}`);
  n++;
}
assert.equal(JSON.stringify(cases.vars), before);
const big = { ...scope(true), vars: { l: Array(400).fill(0) } };
assert.throws(() => new Template([{ for: 'l', as: 'a', item: { x: { for: 'l', as: 'b', item: '{{b}}' } } }]).fill(big), /too much/);
for (const f of ['mock/server-plugins/weather/client/view.json', 'docs/plugins/examples/summary/view.json', 'docs/plugins/examples/compare/view.json']) {
  readPlan(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
  n++;
}
console.log(`${n} cases OK`);
