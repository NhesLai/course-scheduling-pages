import { restoreWorkspace } from './workspace.js';

export async function hashDocument(body) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))].map(x => x.toString(16).padStart(2, '0')).join('');
}
export async function packWorkspace(record) {
  const documents = new Map();
  const document = async state => {
    const body = JSON.stringify(state);
    if (new TextEncoder().encode(body).length > 1800000) throw new Error('單一課表資料過大，請先下載備份。');
    const hash = await hashDocument(body); documents.set(hash, body); return hash;
  };
  const years = [];
  for (const [key, item] of Object.entries(record.years)) {
    const snapshots = [], versions = [];
    for (const s of item.snapshots || []) snapshots.push({ id: s.id, label: s.label, at: s.at, hash: await document(s.state) });
    for (const v of item.versions || []) versions.push({ id: v.id, name: v.name, at: v.at, status: v.status, hash: await document(v.state) });
    years.push({ year: Number(key), stateHash: await document(item.state), snapshots, versions });
  }
  return { manifest: { version: 1, activeYear: Number(record.activeYear), years }, documents };
}
export function manifestHashes(manifest) {
  return new Set((manifest?.years || []).flatMap(y => [y.stateHash, ...y.snapshots.map(s => s.hash), ...y.versions.map(v => v.hash)]));
}
export async function unpackWorkspace(remote, getDocument) {
  const documents = new Map();
  for (const hash of manifestHashes(remote.manifest)) documents.set(hash, JSON.parse(await getDocument(hash)));
  const years = {};
  for (const y of remote.manifest.years) years[y.year] = {
    state: documents.get(y.stateHash),
    snapshots: y.snapshots.map(({ hash, ...s }) => ({ ...s, state: documents.get(hash) })),
    versions: y.versions.map(({ hash, ...v }) => ({ ...v, state: documents.get(hash) })),
  };
  const activeYear = remote.manifest.activeYear;
  const restored = restoreWorkspace({ state: years[activeYear]?.state, years, activeYear });
  return { years: restored.years, activeYear: Number(restored.activeYear), state: restored.years[activeYear].state, snapshots: restored.years[activeYear].snapshots, revision: crypto.randomUUID(), savedAt: remote.savedAt, cloudRevision: remote.revision, cloudPending: false };
}

export class CloudSync {
  constructor({ fetcher = (...args) => fetch(...args), getCached = async () => null, putCached = async () => {}, pruneCached = async () => {}, onStatus = () => {}, onSynced = () => {}, onConflict = () => {} } = {}) {
    Object.assign(this, { fetcher, getCached, putCached, pruneCached, onStatus, onSynced, onConflict });
    this.revision = 0; this.uploaded = new Set(); this.queued = null; this.running = null; this.timer = null; this.paused = false; this.canEdit = false; this.authenticated = false; this.email = '';
  }
  get pending() { return Boolean(this.queued || this.running); }
  async request(path, options = {}) {
    const res = await this.fetcher(path, { credentials: 'same-origin', signal: AbortSignal.timeout(12000), ...options, headers: { 'X-Scheduling-Client': '1', ...options.headers } });
    if (!(res.headers.get('content-type') || '').includes('application/json')) throw Object.assign(new Error('請重新登入正式版。'), { status: 401 });
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error || '雲端連線失敗。'), { status: res.status });
    return data;
  }
  async bootstrap(localRecord) {
    this.revision = localRecord?.cloudRevision || 0;
    try {
      const session = await this.request('/api/session');
      this.authenticated = true; this.email = session.email; this.authMethod = session.auth || 'password';
      const remote = await this.request('/api/workspace');
      this.uploaded = manifestHashes(remote.manifest);
      this.canEdit = true;
      if (localRecord?.cloudPending && localRecord.cloudRevision !== remote.revision) {
        this.paused = true; this.onStatus('雲端版本衝突，請先備份'); this.onConflict(); return localRecord;
      }
      this.revision = remote.revision;
      if (!remote.manifest) {
        this.onStatus('雲端尚無資料，請匯入備份');
        if (localRecord?.cloudPending) this.enqueue(localRecord);
        return localRecord || null;
      }
      if (localRecord?.cloudRevision === remote.revision) {
        this.onStatus(localRecord.cloudPending ? '本機已儲存，待同步雲端' : '已儲存到雲端');
        if (localRecord.cloudPending) this.enqueue(localRecord);
        return localRecord;
      }
      const record = await unpackWorkspace(remote, async hash => {
        const cached = await this.getCached(hash);
        if (cached) return cached;
        const value = await this.request('/api/documents/' + hash);
        const body = JSON.stringify(value);
        await this.putCached(hash, body); return body;
      });
      this.onStatus('已儲存到雲端');
      return record;
    } catch (error) {
      this.authenticated = false;
      this.canEdit = Boolean(localRecord && ![401, 403, 503].includes(error.status));
      if (localRecord?.cloudPending) this.queued = localRecord;
      this.onStatus([401, 403].includes(error.status) ? '請重新登入正式版' : error.status === 503 ? error.message : '離線：資料保留在本機');
      return [401, 403].includes(error.status) ? null : localRecord || null;
    }
  }
  enqueue(record) {
    this.queued = record;
    this.onStatus('本機已儲存，待同步雲端');
    clearTimeout(this.timer);
    if (!this.paused) this.timer = setTimeout(() => this.flush().catch(() => {}), 1500);
  }
  pause() { this.paused = true; clearTimeout(this.timer); }
  async reconnect() {
    if (this.paused) return;
    try {
      const session = await this.request('/api/session');
      this.authenticated = true; this.email = session.email; this.authMethod = session.auth || 'password'; this.canEdit = true;
      const remote = await this.request('/api/workspace');
      if (remote.revision !== this.revision) { this.pause(); this.onStatus('另一個裝置已更新，請先備份'); this.onConflict(); return; }
      return this.flush();
    } catch (error) { this.onStatus([401, 403].includes(error.status) ? '請重新登入正式版' : '離線：資料保留在本機'); }
  }
  async flush() {
    clearTimeout(this.timer);
    if (this.running) return this.running;
    if (this.paused || !this.queued) return;
    this.running = this.pushQueued();
    try { return await this.running; } finally { this.running = null; }
  }
  async pushQueued() {
    while (this.queued && !this.paused) {
      const record = this.queued; this.queued = null;
      this.onStatus('正在同步雲端…');
      try {
        const { manifest, documents } = await packWorkspace(record);
        for (const [hash, body] of documents) {
          if (!this.uploaded.has(hash)) {
            await this.request('/api/documents/' + hash, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
            this.uploaded.add(hash);
          }
          await this.putCached(hash, body);
        }
        if (this.paused) { this.queued ||= record; return; }
        const result = await this.request('/api/workspace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision: this.revision, manifest }) });
        this.revision = result.revision;
        await this.onSynced({ revision: result.revision, savedAt: result.savedAt, localRevision: record.revision });
        await this.pruneCached(manifestHashes(manifest));
        this.onStatus(this.queued ? '本機已儲存，待同步雲端' : '已儲存到雲端');
      } catch (error) {
        this.queued ||= record;
        if (error.status === 409) { this.pause(); this.onStatus('雲端版本衝突，請先備份'); this.onConflict(); }
        else this.onStatus([401, 403].includes(error.status) ? '請重新登入正式版，資料仍在本機' : '雲端尚未同步，資料仍在本機');
        throw error;
      }
    }
  }
}
