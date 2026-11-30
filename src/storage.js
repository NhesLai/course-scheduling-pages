const DB_NAME = 'course-scheduling-pages-v1';
let db;
export async function openStorage() {
  db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('data'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.onversionchange = () => db.close();
}
function transact(mode, action) {
  return new Promise((resolve, reject) => {
    if (!db) return reject(new Error('瀏覽器資料庫無法使用'));
    const tx = db.transaction('data', mode);
    let result;
    const request = action(tx.objectStore('data'));
    request.onsuccess = () => { result = request.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('儲存中斷'));
  });
}
export const load = () => transact('readonly', store => store.get('workspace'));
// One atomic record keeps the current state and its recovery snapshots consistent.
export const save = workspace => transact('readwrite', store => store.put(workspace, 'workspace'));
