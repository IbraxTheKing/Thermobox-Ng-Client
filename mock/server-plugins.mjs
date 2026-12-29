// Server plugins of the demo server (ThermoBox 27.1, /api/v2/server-plugins): the Météo plugin
// installed and running (its weather made up here, no network), an archive sent waiting for its
// approval, the client parts sent to the clients. The real sandbox is the server's (GraalJS).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';

const DIR = new URL('./server-plugins/', import.meta.url);
const sha = (b) => createHash('sha256').update(b).digest('hex');

function folder(path) {
  const out = {};
  const walk = (p, rel) => {
    for (const n of readdirSync(p)) {
      const f = join(p, n);
      if (statSync(f).isDirectory()) walk(f, rel + n + '/');
      else out[rel + n] = new Uint8Array(readFileSync(f));
    }
  };
  walk(path, '');
  return out;
}

const PERMISSIONS = {
  'rooms.read': 'Read the buildings, floors and rooms (names and links)',
  'climate.read': 'Read the temperatures and setpoints',
  storage: 'Keep data in its own tables of the database',
  network: 'Reach the Internet sites listed',
  tasks: 'Run tasks at regular intervals',
  routes: 'Answer the clients (its own /api/v2/plugin-api/<id>/… addresses)',
  client: 'Send a part to the clients that accept server plugins',
};
const ORDER = Object.keys(PERMISSIONS);

const prefix = (id) => `plg_${id.replace(/[^a-z0-9]+/g, '_').slice(-20).replace(/^_+|_+$/g, '')}_${sha(id).slice(0, 8)}_`;

function tablesOf(m) {
  return Object.entries(m.tables ?? {}).map(([name, t]) => ({ name, physical: prefix(m.id) + name, columns: t.columns }));
}

// PluginEngine: installed at the start of the demo (PLUGIN_ENGINE=off: not yet), its download made up
export const pluginEngine = { running: process.env.PLUGIN_ENGINE !== 'off', installing: false, downloaded: 0, by: 'admin', at: new Date().toISOString() };
const ENGINE_SIZE = 36_908_023;

export function serverPluginRoutes({ route: add, ok, empty, error, elements, canSee }) {
  const engineDto = () => ({
    allowed: true, installed: pluginEngine.running, version: pluginEngine.running ? (pluginEngine.version ?? '27.1.0') : null, running: pluginEngine.running, installing: pluginEngine.installing,
    downloaded: pluginEngine.downloaded, total: pluginEngine.installing ? ENGINE_SIZE : 0, error: null, size: pluginEngine.running ? ENGINE_SIZE : null,
    installedAt: pluginEngine.running ? pluginEngine.at : null, installedBy: pluginEngine.running ? pluginEngine.by : null, fileReady: false,
    folder: '/var/lib/thermobox/engine', serverVersion: '27.1.0',
  });
  add('GET', '/api/v2/plugin-engine', 'ADMIN', () => ok(engineDto()));
  // Three versions: a later one that runs everything, one the weather plugin does not accept
  add('GET', '/api/v2/plugin-engine/versions', 'ADMIN', () => {
    const now = pluginEngine.running ? (pluginEngine.version ?? '27.1.0') : null;
    const v = (version, publishedAt, more = {}) => ({ version, prerelease: false, publishedAt, size: ENGINE_SIZE, installed: version === now, server: version === '27.1.0', compatible: true, reason: null, blockers: [], ...more });
    return ok([
      v('27.3.0', '2027-03-02T08:00:00Z', { compatible: false, blockers: [{ id: 'ax.ibr.weather', name: 'Météo', version: '1.0.0', reason: 'it is made for PluginEngine 27.2 at most' }] }),
      v('27.2.0', '2027-02-02T08:00:00Z'),
      v('27.1.0', '2027-01-05T08:00:00Z'),
    ]);
  });
  add('POST', '/api/v2/plugin-engine/install', 'ADMIN', ({ user, q }) => {
    if (pluginEngine.installing) return error(409, 'PluginEngine is being installed');
    Object.assign(pluginEngine, { installing: true, downloaded: 0, by: user.username });
    const version = q.get('version') ?? '27.1.0';
    const t = setInterval(() => {
      pluginEngine.downloaded = Math.min(ENGINE_SIZE, pluginEngine.downloaded + ENGINE_SIZE / 5);
      if (pluginEngine.downloaded < ENGINE_SIZE) return;
      clearInterval(t);
      Object.assign(pluginEngine, { installing: false, running: true, version, at: new Date().toISOString() });
    }, 600);
    return ok(engineDto());
  });
  add('DELETE', '/api/v2/plugin-engine', 'ADMIN', () => ((pluginEngine.running = false), ok(engineDto())));
  // Without the engine: no plugin runs, as on the real server
  const route = (method, path, access, handler) =>
    add(method, path, access, (c) => {
      if (!pluginEngine.running && path.startsWith('/api/v2/plugin-api/')) return error(404, 'No server plugin running');
      return handler(c);
    });

  const weatherFiles = folder(new URL('weather/', DIR).pathname);
  const manifest = JSON.parse(new TextDecoder().decode(weatherFiles['plugin.json']));
  const client = Object.fromEntries(Object.entries(weatherFiles).filter(([k]) => k.startsWith('client/')).map(([k, v]) => [k.slice(7), v]));
  const clientZip = zipSync(client, { mtime: new Date('2026-12-19T00:00:00Z') });
  const archive = zipSync(weatherFiles, { mtime: new Date('2026-12-19T00:00:00Z') });

  const plugins = new Map();
  const logs = new Map();
  const log = (id, level, text) => {
    const l = logs.get(id) ?? [];
    l.push({ at: new Date().toISOString(), level, text });
    logs.set(id, l.slice(-300));
  };

  const install = (m, archiveSha, clientPart) => {
    plugins.set(m.id, {
      manifest: m, enabled: true, running: true, error: null, settings: {}, sha256: archiveSha, approvedAt: new Date().toISOString(), approvedBy: 'admin',
      permissions: m.permissions ?? [], network: m.network ?? [], pending: null, clientPart,
    });
    log(m.id, 'info', `Started (${m.version}): ${m.permissions.includes('tasks') ? 1 : 0} task(s), 3 route(s)`);
  };
  install(manifest, sha(archive), { zip: clientZip, sha256: sha(clientZip) });
  log(manifest.id, 'info', 'Relevé : 6.4 °C, Couvert, 24 heure(s) ajoutée(s)');

  const dto = (p) => {
    const m = p.manifest;
    const installed = p.sha256 != null;
    return {
      id: m.id, name: m.name, version: installed ? m.version : null, description: installed ? m.description ?? null : null, author: m.author ?? null, license: m.license ?? null,
      homepage: m.homepage ?? null, installed, enabled: installed && p.enabled, running: installed && p.enabled && p.running && !p.error, error: p.error,
      permissions: installed ? ORDER.filter((k) => p.permissions.includes(k)).map((key) => ({ key, label: PERMISSIONS[key], new: false })) : [],
      network: installed ? p.network : [], tables: installed ? tablesOf(m) : [],
      settings: installed ? (m.settings ?? []).map((s) => ({ key: s.key, label: s.label ?? s.key, type: s.type ?? 'string', description: s.description ?? null, default: s.secret ? null : s.default ?? null, secret: !!s.secret, value: s.secret ? null : p.settings[s.key] ?? null, set: p.settings[s.key] != null })) : [],
      tasks: installed && p.enabled && (m.permissions ?? []).includes('tasks') ? [{ name: 'releve', minutes: Number(p.settings.interval ?? 30) }] : [],
      routes: installed && p.enabled ? ['GET /now', 'GET /history', 'GET /room/:id'].map((r) => r.replace(' ', ` /api/v2/plugin-api/${m.id}`)) : [],
      clientPart: !!m.client, approvedAt: installed ? p.approvedAt : null, approvedBy: installed ? p.approvedBy : null, sha256: p.sha256,
      pending: p.pending && {
        name: p.pending.manifest.name, version: p.pending.manifest.version, description: p.pending.manifest.description ?? null, author: p.pending.manifest.author ?? null,
        homepage: p.pending.manifest.homepage ?? null, license: p.pending.manifest.license ?? null, sha256: p.pending.sha256,
        permissions: ORDER.filter((k) => (p.pending.manifest.permissions ?? []).includes(k)).map((key) => ({ key, label: PERMISSIONS[key], new: !installed || !p.permissions.includes(key) })),
        network: (p.pending.manifest.network ?? []).map((h) => ({ key: h, label: h, new: !installed || !p.network.includes(h) })),
        tables: tablesOf(p.pending.manifest), clientPart: !!p.pending.manifest.client, warnings: [],
      },
    };
  };
  const list = () => [...plugins.values()].sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));

  route('GET', '/api/v2/server-plugins', 'ADMIN', () => ok({ active: true, plugins: list().map(dto) }));
  route('POST', '/api/v2/server-plugins', 'ADMIN', ({ body }) => {
    let files;
    try {
      files = unzipSync(new Uint8Array(body));
    } catch {
      return error(400, 'The file is not a plugin archive (zip)');
    }
    const root = files['plugin.json'] ? '' : Object.keys(files).find((k) => /^[^/]+\/plugin\.json$/.test(k))?.replace('plugin.json', '') ?? null;
    if (root == null) return error(400, 'The archive has no plugin.json at its root');
    let m;
    try {
      m = JSON.parse(new TextDecoder().decode(files[root + 'plugin.json']));
    } catch (e) {
      return error(400, `plugin.json is not valid JSON: ${e.message}`);
    }
    if (typeof m.id !== 'string' || !/^[a-z0-9]+(\.[a-z0-9-]+)+$/.test(m.id)) return error(400, `plugin.json: id "${m.id}" must look like ax.example.name`);
    if (!m.name || !m.version) return error(400, 'plugin.json: "name" and "version" are required');
    if ((m.permissions ?? []).some((x) => !ORDER.includes(x))) return error(400, 'Unknown permission');
    const clientFiles = m.client ? Object.fromEntries(Object.entries(files).filter(([k]) => k.startsWith(root + m.client + '/')).map(([k, v]) => [k.slice((root + m.client + '/').length), v])) : null;
    const pending = { manifest: m, sha256: sha(Buffer.from(body)), client: clientFiles && Object.keys(clientFiles).length ? zipSync(clientFiles) : null };
    const p = plugins.get(m.id) ?? { manifest: m, enabled: false, running: false, error: null, settings: {}, sha256: null, approvedAt: null, approvedBy: null, permissions: [], network: [], clientPart: null };
    p.pending = pending;
    plugins.set(m.id, p);
    return ok(dto(p));
  });
  route('POST', '/api/v2/server-plugins/{id}/approve', 'ADMIN', ({ p: { id }, body, user }) => {
    const p = plugins.get(id);
    if (!p?.pending) return error(404, `No archive of ${id} waits for approval`);
    const b = JSON.parse(body.toString() || '{}');
    if (b.sha256 !== p.pending.sha256) return error(400, 'The archive waiting is not the one shown (sent again meanwhile?): reload the page');
    Object.assign(p, {
      manifest: p.pending.manifest, sha256: p.pending.sha256, permissions: p.pending.manifest.permissions ?? [], network: p.pending.manifest.network ?? [],
      approvedAt: new Date().toISOString(), approvedBy: user.username, enabled: b.enable !== false, running: b.enable !== false, error: null,
      clientPart: p.pending.client ? { zip: p.pending.client, sha256: sha(p.pending.client) } : null, pending: null,
    });
    log(id, 'info', `Started (${p.manifest.version}): 0 task(s), 0 route(s)`);
    return ok(dto(p));
  });
  route('DELETE', '/api/v2/server-plugins/{id}/pending', 'ADMIN', ({ p: { id } }) => {
    const p = plugins.get(id);
    if (p) p.sha256 == null ? plugins.delete(id) : (p.pending = null);
    return empty();
  });
  route('PUT', '/api/v2/server-plugins/{id}/enabled', 'ADMIN', ({ p: { id }, body }) => {
    const p = plugins.get(id);
    if (!p?.sha256) return error(404, `No plugin ${id} installed`);
    p.enabled = JSON.parse(body.toString() || '{}').enabled !== false;
    p.running = p.enabled;
    log(id, 'info', p.enabled ? 'Started' : 'Arrêté');
    return ok(dto(p));
  });
  route('PUT', '/api/v2/server-plugins/{id}/settings', 'ADMIN', ({ p: { id }, body }) => {
    const p = plugins.get(id);
    if (!p?.sha256) return error(404, `No plugin ${id} installed`);
    const values = JSON.parse(body.toString() || '{}');
    for (const [k, v] of Object.entries(values)) {
      const s = (p.manifest.settings ?? []).find((x) => x.key === k);
      if (!s) return error(400, `Unknown setting "${k}"`);
      if (v == null || v === '') delete p.settings[k];
      else if ((s.type === 'number' || s.type === 'integer') && !Number.isFinite(Number(v))) return error(400, `${k}: a number is expected`);
      else p.settings[k] = s.type === 'number' || s.type === 'integer' ? Number(v) : s.type === 'boolean' ? v === true || v === 'true' : String(v);
    }
    log(id, 'info', 'Settings changed: started again');
    return ok(dto(p));
  });
  route('GET', '/api/v2/server-plugins/{id}/logs', 'ADMIN', ({ p: { id } }) => ok([...(logs.get(id) ?? [])].reverse()));
  route('DELETE', '/api/v2/server-plugins/{id}', 'ADMIN', ({ p: { id } }) => (plugins.delete(id), logs.delete(id), empty()));
  route('GET', '/api/v2/server-plugins/client', 'auth', () =>
    ok({ plugins: list().filter((p) => p.sha256 && p.enabled && p.clientPart && p.permissions.includes('client')).map((p) => ({ id: p.manifest.id, name: p.manifest.name, version: p.manifest.version, sha256: p.clientPart.sha256, size: p.clientPart.zip.length, url: `/api/v2/server-plugins/${p.manifest.id}/client.tbplugin` })) }),
  );
  route('GET', '/api/v2/server-plugins/{id}/client.tbplugin', 'auth', ({ p: { id } }) => {
    const p = plugins.get(id);
    if (!p?.sha256 || !p.enabled || !p.clientPart) return error(404, `No plugin ${id}`);
    return { status: 200, raw: Buffer.from(p.clientPart.zip), type: 'application/zip' };
  });

  // ---- The routes of the Météo plugin, its weather made up (no network in the demo)
  const running = (id) => plugins.get(id)?.enabled && plugins.get(id)?.permissions.includes('routes');
  const outside = (t) => {
    const h = t / 3600e3;
    const day = Math.sin(((h % 24) - 9) / 24 * 2 * Math.PI);
    const temperature = Math.round((5 + 4 * day + 2 * Math.sin(h / 37)) * 10) / 10;
    const code = [3, 3, 2, 61, 3, 1, 0, 45][Math.floor(h / 5) % 8];
    return { at: new Date(Math.floor(t / 3600e3) * 3600e3).toISOString().replace('.000', ''), temperature, humidity: Math.round(78 - 12 * day), wind: Math.round(14 + 8 * Math.sin(h / 7)), code };
  };
  const SKY = { 0: ['Ciel dégagé', 'sun'], 1: ['Éclaircies', 'sun'], 2: ['Éclaircies', 'sun'], 3: ['Couvert', 'cloud'], 45: ['Brouillard', 'cloud'], 61: ['Pluie', 'rain'] };
  const now = (id) => {
    const w = outside(Date.now());
    const [sky, icon] = SKY[w.code] ?? ['Variable', 'cloud'];
    return { ...w, sky, icon, place: plugins.get(id)?.settings.place ?? 'Elbeuf' };
  };
  route('GET', '/api/v2/plugin-api/ax.ibr.weather/now', 'auth', () => (running('ax.ibr.weather') ? ok(now('ax.ibr.weather')) : error(404, 'No server plugin ax.ibr.weather running')));
  route('GET', '/api/v2/plugin-api/ax.ibr.weather/history', 'auth', ({ q }) => {
    if (!running('ax.ibr.weather')) return error(404, 'No server plugin ax.ibr.weather running');
    const hours = Math.min(8760, Math.max(1, Number(q.get('hours')) || 168));
    const step = hours > 1000 ? 24 : 1;
    const end = Math.floor(Date.now() / 3600e3) * 3600e3;
    const out = [];
    for (let t = end - hours * 3600e3; t <= end; t += step * 3600e3) out.push(outside(t));
    return ok({ place: plugins.get('ax.ibr.weather')?.settings.place ?? 'Elbeuf', hours: out.slice(-1000) });
  });
  route('GET', '/api/v2/plugin-api/ax.ibr.weather/room/{id}', 'auth', ({ p, scopeOf }) => {
    if (!running('ax.ibr.weather')) return error(404, 'No server plugin ax.ibr.weather running');
    const e = elements.find((x) => x.id === +p.id);
    if (!e || !canSee(scopeOf, e)) return error(404, 'Salle inconnue');
    const inside = 19 + (e.id % 5) * 0.6;
    const out = now('ax.ibr.weather');
    return ok({ room: { id: e.id, name: e.name, kind: e.kind.toLowerCase() }, inside, setpoint: 20, outside: out, difference: Math.round((inside - out.temperature) * 10) / 10 });
  });
}
