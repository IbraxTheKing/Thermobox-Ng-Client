import { InstalledPlugin } from './plugin-model';

const DB = 'tb-plugins';
const STORE = 'plugins';

/**
 * The plugins of this device, in IndexedDB (their archives can be several MB: too much for
 * localStorage). Each plugin keeps a little data of its own too (plugin-host.ts: storage), in
 * localStorage under « tb-plugin:<id>: ».
 */
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'manifest.id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const r = work(t.objectStore(STORE));
      t.oncomplete = () => resolve(r.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

export const PluginStore = {
  all: () => run<InstalledPlugin[]>('readonly', (s) => s.getAll() as IDBRequest<InstalledPlugin[]>),
  put: (p: InstalledPlugin) => run('readwrite', (s) => s.put(p)).then(() => undefined),
  remove: (id: string) => run('readwrite', (s) => s.delete(id)).then(() => undefined),
};

/** The data a plugin keeps (thermobox.storage), at most 1 MB a plugin. */
export const PluginData = {
  get(plugin: string, key: string): unknown {
    try {
      const v = localStorage.getItem(`tb-plugin:${plugin}:${key}`);
      return v == null ? null : JSON.parse(v);
    } catch {
      return null;
    }
  },
  set(plugin: string, key: string, value: unknown): void {
    const k = `tb-plugin:${plugin}:${key}`;
    if (value == null) {
      localStorage.removeItem(k);
      return;
    }
    const json = JSON.stringify(value);
    if (PluginData.size(plugin) - (localStorage.getItem(k)?.length ?? 0) + json.length > 1_000_000) {
      throw new Error('storage full (1 MB per plugin)');
    }
    localStorage.setItem(k, json);
  },
  size(plugin: string): number {
    let n = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (k.startsWith(`tb-plugin:${plugin}:`)) n += localStorage.getItem(k)?.length ?? 0;
    }
    return n;
  },
  clear(plugin: string): void {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (k.startsWith(`tb-plugin:${plugin}:`)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  },
};
