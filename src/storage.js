const DB_NAME = 'course-scheduling-pages-v1';
let db;
export async function openStorage(namespace = DB_NAME) {
  db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(namespace, 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('data')) request.result.createObjectStore('data');
      if (!request.result.objectStoreNames.contains('cloud-blobs')) request.result.createObjectStore('cloud-blobs');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.onversionchange = () => db.close();
}
function transact(mode, action, storeName = 'data') {
  return new Promise((resolve, reject) => {
    if (!db) return reject(new Error('瀏覽器資料庫無法使用'));
    const tx = db.transaction(storeName, mode);
    let result;
    const request = action(tx.objectStore(storeName));
    request.onsuccess = () => { result = request.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('儲存中斷'));
  });
}
export const load = () => transact('readonly', store => store.get('workspace'));
// One atomic record keeps the current state and its recovery snapshots consistent.
export const save = workspace => transact('readwrite', store => store.put(workspace, 'workspace'));
export const readCloudDocument = hash => transact('readonly', store => store.get(hash), 'cloud-blobs');
export const cacheCloudDocument = (hash, body) => transact('readwrite', store => store.put(body, hash), 'cloud-blobs');
export function pruneCloudDocuments(hashes) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('cloud-blobs', 'readwrite'), store = tx.objectStore('cloud-blobs');
    const cursor = store.openKeyCursor();
    cursor.onsuccess = () => { const item = cursor.result; if (!item) return; if (!hashes.has(item.key)) store.delete(item.key); item.continue(); };
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
  });
}
