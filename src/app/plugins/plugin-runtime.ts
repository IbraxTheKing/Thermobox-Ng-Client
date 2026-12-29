/**
 * Where the code of a plugin runs: a Web Worker started in an iframe of its own, sandboxed
 * (sandbox="allow-scripts": an opaque origin, no access to the app, no popups, no navigation)
 * whose Content-Security-Policy forbids every connection; the worker inherits it, and the first
 * lines it runs take away what reaches the network (fetch, XMLHttpRequest, WebSocket…) and what
 * would start another context. The plugin only has `thermobox`: the API of the client, through
 * a MessagePort to the app (plugin-host.ts), which checks every call against its permissions.
 *
 * docs/plugins.md describes the API for the authors of plugins.
 */

/** The page of the iframe: it starts the worker and hands it the port, nothing else. */
export const SANDBOX_PAGE = `<!doctype html>
<html><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; connect-src 'none'; img-src 'none'; style-src 'none'; frame-src 'none'; child-src blob:; form-action 'none'; base-uri 'none'">
</head><body><script>
(() => {
  let started = false;
  addEventListener('message', (e) => {
    if (started || e.source !== parent || !e.data || e.data.t !== 'start' || !e.ports[0]) return;
    started = true;
    const url = URL.createObjectURL(new Blob([e.data.code], { type: 'text/javascript' }));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onerror = (err) => e.ports[0].postMessage({ t: 'crash', message: String(err.message || err) });
    worker.postMessage({ t: 'port' }, [e.ports[0]]);
  });
  parent.postMessage({ t: 'ready' }, '*');
})();
</script></body></html>`;

/**
 * The first lines of the worker, before the code of the plugin: the network and the other
 * contexts taken away, then `thermobox`. [meta] is the plugin (id, version, permissions).
 */
export function workerCode(meta: { id: string; version: string; permissions: string[] }, pluginCode: string): string {
  return `${RUNTIME.replace('__META__', JSON.stringify(meta))}
;(function () {
${pluginCode}
}).call(undefined);
//# sourceURL=plugin://${meta.id}/main.js`;
}

const RUNTIME = String.raw`(() => {
  'use strict';
  // ---- No network, no other context: CSP first (inherited from the iframe), and here
  const banned = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'importScripts',
    'Worker', 'SharedWorker', 'ServiceWorker', 'BroadcastChannel', 'caches', 'CacheStorage', 'indexedDB', 'IDBFactory',
    'RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'Request', 'Response', 'navigator'];
  for (let o = self; o; o = Object.getPrototypeOf(o)) {
    for (const k of banned) {
      if (Object.prototype.hasOwnProperty.call(o, k)) { try { delete o[k]; } catch (e) { /* kept below */ } }
    }
  }
  for (const k of banned) {
    try { Object.defineProperty(self, k, { value: undefined, writable: false, configurable: false }); } catch (e) { /* not configurable */ }
  }

  const META = Object.freeze(__META__);
  let port = null;
  const queue = [];
  const send = (m) => (port ? port.postMessage(m) : queue.push(m));
  let seq = 0;
  const pending = new Map();
  const call = (method, ...args) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    send({ t: 'call', id, method, args });
  });

  // ---- Views: the pages and panels of the plugin, each open one an instance
  const views = new Map();
  const viewOf = (id, instance, context) => Object.freeze({
    id, instance, context: context ?? null,
    // Components both clients draw (plugin-components.ts); render: HTML, this client only
    show: (tree) => call('ui.show', instance, tree),
    render: (html) => call('ui.render', instance, String(html)),
    close: () => call('ui.closeView', instance),
  });
  const listeners = new Map();
  const emit = (name, data) => (listeners.get(name) || []).forEach((f) => { try { f(data); } catch (e) { console.error(e); } });

  async function onEvent(name, d) {
    if (name === 'view:open' || name === 'view:close' || name === 'view:action') {
      const v = views.get(d.view);
      if (!v) return;
      const view = viewOf(d.view, d.instance, d.context);
      try {
        if (name === 'view:open' && v.handlers.open) await v.handlers.open(view);
        if (name === 'view:close' && v.handlers.close) await v.handlers.close(view);
        if (name === 'view:action') {
          const f = v.handlers.actions && v.handlers.actions[d.action];
          if (f) await f(view, { action: d.action, values: d.values || {}, data: d.data || {} });
        }
      } catch (e) {
        console.error(e);
        call('ui.toast', String((e && e.message) || e), 'error');
      }
      return;
    }
    emit(name, d);
  }

  self.onmessage = (e) => {
    if (!e.data || e.data.t !== 'port' || !e.ports[0] || port) return;
    port = e.ports[0];
    port.onmessage = (ev) => {
      const m = ev.data || {};
      if (m.t === 'reply') {
        const p = pending.get(m.id);
        if (!p) return;
        pending.delete(m.id);
        m.ok ? p.resolve(m.value) : p.reject(new Error(m.error));
      } else if (m.t === 'event') {
        onEvent(m.name, m.data);
      }
    };
    queue.splice(0).forEach((m) => port.postMessage(m));
    self.onmessage = null;
  };

  const view = (kind) => (def, handlers) => {
    if (!def || typeof def.id !== 'string') throw new Error('thermobox.ui.' + kind + ': an id is needed');
    views.set(def.id, { def, handlers: handlers || {} });
    return call('ui.' + kind, def);
  };
  const method = (m) => (path, body, query) => call('server.request', m, path, body ?? null, query ?? null);
  // The routes of its own server plugin (same id): /api/v2/plugin-api/<id>/<path>
  const api = (m) => (path, body, query) => call('api.request', m, path, body ?? null, query ?? null);

  const thermobox = Object.freeze({
    plugin: META,
    /** Which client runs it: « angular » here, « native » in Thermobox-Client. */
    client: 'angular',
    api: Object.freeze({
      get: (path, query) => call('api.request', 'GET', path, null, query ?? null),
      post: api('POST'),
      put: api('PUT'),
      delete: (path, query) => call('api.request', 'DELETE', path, null, query ?? null),
    }),
    server: Object.freeze({
      get: (path, query) => call('server.request', 'GET', path, null, query ?? null),
      post: method('POST'),
      put: method('PUT'),
      patch: method('PATCH'),
      delete: (path, query) => call('server.request', 'DELETE', path, null, query ?? null),
    }),
    ui: Object.freeze({
      page: view('page'),
      panel: view('panel'),
      css: (text) => call('ui.css', String(text)),
      toast: (text, kind) => call('ui.toast', String(text), kind || 'info'),
      navigate: (path) => call('ui.navigate', String(path)),
      context: () => call('ui.context'),
      mode: Object.freeze({
        get: () => call('ui.mode.get'),
        set: (mode) => call('ui.mode.set', mode ?? null),
      }),
      tabs: Object.freeze({
        enable: (options) => call('ui.tabs.enable', options && typeof options === 'object' ? { restore: options.restore, always: options.always, home: options.home } : {}),
        disable: () => call('ui.tabs.disable'),
        open: (path, background) => call('ui.tabs.open', String(path), background === true),
      }),
    }),
    storage: Object.freeze({
      get: (key) => call('storage.get', String(key)),
      set: (key, value) => call('storage.set', String(key), value),
      remove: (key) => call('storage.set', String(key), null),
    }),
    account: Object.freeze({ get: () => call('account.get') }),
    notify: (title, body) => call('notify', String(title), body == null ? '' : String(body)),
    on: (name, f) => { listeners.set(name, [...(listeners.get(name) || []), f]); },
    off: (name, f) => { listeners.set(name, (listeners.get(name) || []).filter((x) => x !== f)); },
  });
  Object.defineProperty(self, 'thermobox', { value: thermobox, writable: false, configurable: false });
})();`;
