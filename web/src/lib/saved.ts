/**
 * Keeps downloaded pieces of satellite files on this device, as they came, so that opening a place again
 * needs no new download. Browsers do this badly for many pieces of one large file. If the browser does
 * not allow it, everything works as without it.
 */
export interface Info { key: string; size: number; /** When it was last shown, in milliseconds. */ used: number }

const NAME = 'geomata-images', PATIENCE = 1500, CHECK = 8e6;
let limit = 0, wrote = Infinity, db: Promise<IDBDatabase | null> | undefined;

/** Turns keeping on, up to about so many bytes. */
export const saveUpTo = (bytes: number) => { limit = bytes; };

function open(): Promise<IDBDatabase | null> {
  return (db ??= new Promise((ok) => {
    // Some browsers never answer, or refuse in private windows.
    const none = () => ok(null);
    setTimeout(none, PATIENCE);
    try {
      const r = indexedDB.open(NAME, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('data'); r.result.createObjectStore('info', { keyPath: 'key' }); };
      r.onsuccess = () => { r.result.onclose = r.result.onversionchange = () => { r.result.close(); db = undefined; }; ok(r.result); };
      r.onerror = r.onblocked = none;
    } catch { none(); }
  }));
}

async function use<T>(mode: IDBTransactionMode, work: (data: IDBObjectStore, info: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const d = await open();
  if (!d) return undefined;
  return new Promise((ok, no) => {
    const t = d.transaction(['data', 'info'], mode), r = work(t.objectStore('data'), t.objectStore('info'));
    t.oncomplete = () => ok(r?.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}

/** The kept piece, or nothing. */
export async function saved(key: string, size: number): Promise<ArrayBuffer | undefined> {
  if (!limit) return undefined;
  try {
    const v = await use<ArrayBuffer | undefined>('readonly', (data) => data.get(key));
    if (v?.byteLength !== size) return undefined;
    // Only if it is still listed, so that nothing comes back after clearing.
    void use('readwrite', (_, info) => { const r = info.get(key) as IDBRequest<Info | undefined>; r.onsuccess = () => { if (r.result) info.put({ ...r.result, used: Date.now() }); }; }).catch(() => {});
    return v;
  } catch { return undefined; }
}

/** The pieces to remove, longest unused first, so that the rest takes at most `bytes`. */
export function tooMany(all: Info[], bytes: number): string[] {
  let held = 0;
  return [...all].sort((a, b) => b.used - a.used).filter((i) => (held += i.size) > bytes).map((i) => i.key);
}

const list = async () => (await use<Info[]>('readonly', (_, info) => info.getAll())) ?? [];
async function trim(bytes: number) {
  const old = tooMany(await list(), bytes);
  if (old.length) await use('readwrite', (data, info) => { for (const k of old) { data.delete(k); info.delete(k); } });
}

/** Keeps a piece. Nobody waits for it. */
export async function save(key: string, v: ArrayBuffer) {
  if (!limit) return;
  try {
    await use('readwrite', (data, info) => { data.put(v, key); info.put({ key, size: v.byteLength, used: Date.now() } satisfies Info); });
    wrote += v.byteLength;
    if (wrote > CHECK) { wrote = 0; await trim(limit); }
  } catch (e) {
    // Most likely the device is full, so this visit keeps no more and makes room.
    console.warn('Images are no longer saved on this device.', e);
    const half = limit / 2;
    limit = 0;
    await trim(half).catch(() => {});
  }
}

/** Bytes kept on this device. */
export const savedBytes = async () => (await list()).reduce((n, i) => n + i.size, 0);
export const clearSaved = () => use('readwrite', (data, info) => { data.clear(); info.clear(); });
