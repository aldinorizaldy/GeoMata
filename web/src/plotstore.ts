/** Keeps plots on this device, only after the visitor asks for it. */
const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('geomata-plots', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('plots');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function use<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((ok, no) => { const t = db.transaction('plots', mode), r = work(t.objectStore('plots')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); });
  } finally { db.close(); }
}
export const keepPlots = (v: unknown) => use('readwrite', (s) => s.put(v, 'all'));
export const keptPlots = () => use('readonly', (s) => s.get('all') as IDBRequest<unknown>);
/** Removes everything, the empty store too. */
export const forgetPlots = () => new Promise<void>((ok, no) => { const r = indexedDB.deleteDatabase('geomata-plots'); r.onsuccess = () => ok(); r.onerror = () => no(r.error); r.onblocked = () => ok(); });
