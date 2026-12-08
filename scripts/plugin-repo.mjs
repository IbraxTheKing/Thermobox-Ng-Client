#!/usr/bin/env node
// Builds a plugin repository: every plugin folder of [plugins] packed into [out], and the
// index.json that lists them, their archives downloaded from [base] (the URL where [out] is
// published). docs/plugins.md.
//
//   (at the root of IbraxTheKing/Thermobox-Plugins, its plugins in plugins/)
//   npm run plugin:repo -- plugins . https://raw.githubusercontent.com/IbraxTheKing/Thermobox-Plugins/main/ "Dépôt officiel ThermoBox"
import { execFileSync } from 'node:child_process';
import { readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const [plugins, out, base, name = 'ThermoBox plugins'] = process.argv.slice(2);
if (!plugins || !out || !base?.startsWith('https://')) {
  console.error('usage: npm run plugin:repo -- <plugins folder> <output folder> <https:// base URL of the output> [name]');
  process.exit(1);
}
const entries = [];
for (const d of readdirSync(plugins).sort()) {
  const dir = join(plugins, d);
  if (!statSync(dir).isDirectory() || !existsSync(join(dir, 'plugin.json'))) continue;
  const text = execFileSync(process.execPath, [new URL('./plugin-pack.mjs', import.meta.url).pathname, dir, out, base], { encoding: 'utf8' });
  entries.push(JSON.parse(text.slice(text.indexOf('{'))));
}
const index = { name, plugins: entries };
writeFileSync(join(out, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
console.log(`${join(out, 'index.json')}: ${entries.length} plugin(s)`);
