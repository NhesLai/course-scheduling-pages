import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { createWorker } from '../server/worker.js';
import { verifyOwner } from '../server/auth.js';
import { passwordHash, verifySession } from '../server/password-auth.js';
import { validateManifest } from '../server/manifest.js';
import { CloudSync, hashDocument, packWorkspace, unpackWorkspace } from '../src/cloud-sync.js';
import { demoState, clone } from '../src/engine.js';
import { createYearState } from '../src/workspace.js';

function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../migrations/0001_cloud_storage.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0002_admin_login.sql', import.meta.url), 'utf8'));
  return { sqlite, prepare(sql) { let args = []; return {
    bind(...values) { args = values; return this; },
    async first() { return sqlite.prepare(sql).get(...args) || null; },
    async all() { return { results: sqlite.prepare(sql).all(...args) }; },
    async run() { return sqlite.prepare(sql).run(...args); },
  }; } };
}
function record(state = demoState()) {
  return { state, activeYear: state.settings.academicYear, years: { [state.settings.academicYear]: { state, snapshots: [], versions: [] } }, revision: crypto.randomUUID(), savedAt: new Date().toISOString(), cloudRevision: 0, cloudPending: true };
}
function api() {
  const DB = database(), worker = createWorker({ authenticate: async () => ({ email: 'owner@example.com' }) });
  const request = (path, options = {}) => worker.fetch(new Request('https://school.example' + path, { ...options, headers: { 'Origin': 'https://school.example', 'X-Scheduling-Client': '1', ...options.headers } }), { DB });
  return { DB, request };
}
const json = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
async function stage(request, packed) {
  for (const [hash, body] of packed.documents) assert.equal((await request('/api/documents/' + hash, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body })).status, 200);
}

test('Access requires a signed, unexpired owner token with the expected audience', async () => {
  const env = { AUTH_MODE:'access', ACCESS_TEAM_DOMAIN: 'https://school.cloudflareaccess.com', ACCESS_AUD: 'school-app', OWNER_EMAIL: 'owner@example.com' };
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey); jwk.kid = 'test-key';
  const resolver = createLocalJWKSet({ keys: [jwk] });
  const sign = (email, aud = env.ACCESS_AUD, expiry = '1h') => new SignJWT({ email }).setProtectedHeader({ alg: 'RS256', kid: jwk.kid }).setIssuer(env.ACCESS_TEAM_DOMAIN).setAudience(aud).setSubject('test-user').setIssuedAt().setExpirationTime(expiry).sign(privateKey);
  const req = token => new Request('https://school.example/api/workspace', { headers: token ? { 'cf-access-jwt-assertion': token } : {} });
  assert.equal((await verifyOwner(req(await sign('owner@example.com')), env, resolver)).email, 'owner@example.com');
  await assert.rejects(verifyOwner(req(), env, resolver), { status: 401 });
  await assert.rejects(verifyOwner(req('forged'), env, resolver), { status: 403 });
  await assert.rejects(verifyOwner(req(await sign('visitor@example.com')), env, resolver), { status: 403 });
  await assert.rejects(verifyOwner(req(await sign('owner@example.com', 'another-app')), env, resolver), { status: 403 });
  await assert.rejects(verifyOwner(req(await sign('owner@example.com', env.ACCESS_AUD, -1)), env, resolver), { status: 403 });
  await assert.rejects(verifyOwner(req(await sign('owner@example.com')), { ...env, ACCESS_AUD: '' }, resolver), { status: 503 });
  const anonymous = await createWorker().fetch(req(), env);
  assert.equal(anonymous.status, 401);
});

test('private admin login verifies the key, signs a secure session, blocks CSRF and logs out', async () => {
  const DB = database(), worker = createWorker();
  const password = 'a-test-only-login-key-with-32-characters';
  const env = { DB, OWNER_EMAIL:'owner@example.com', SESSION_SECRET:'test-only-session-secret-1234567890-abcdef', ADMIN_PASSWORD_HASH:await passwordHash(password) };
  const request = (path, options={}) => worker.fetch(new Request('https://school.example' + path, options), env);
  const login = (key, extra={}) => request('/login', {method:'POST', headers:{Origin:'https://school.example','Content-Type':'application/x-www-form-urlencoded',...extra}, body:new URLSearchParams({email:env.OWNER_EMAIL,password:key})});
  assert.equal((await request('/api/workspace')).status, 401);
  assert.equal((await login('wrong-key-1234567890')).status, 401);
  assert.equal((await login(password,{Origin:'https://foreign.example'})).status, 403);
  const result = await login(password);
  assert.equal(result.status, 303);
  const cookie = result.headers.get('Set-Cookie');
  assert.match(cookie, /__Host-scheduling_session=/); assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/);
  const session = {headers:{Cookie:cookie.split(';')[0]}};
  assert.equal((await request('/api/workspace',session)).status,200);
  assert.equal((await (await request('/api/session',session)).json()).email,env.OWNER_EMAIL);
  await assert.rejects(verifySession(new Request('https://school.example/api/session',session),{...env,SESSION_SECRET:'a-different-session-secret-1234567890'}),{status:401});
  await assert.rejects(verifySession(new Request('https://school.example/api/session',session),{...env,OWNER_EMAIL:'another@example.com'}),{status:401});
  const logout=await request('/logout',{method:'POST',headers:{Origin:'https://school.example',Cookie:cookie}});
  assert.match(logout.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.equal((await request('/api/workspace')).status,401);
  const page=await request('/login');
  assert.equal(page.headers.get('Cache-Control'),'no-store');
  assert.match(page.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
  assert.equal((await createWorker().fetch(new Request('https://school.example/api/workspace'),{})).status,503);
  DB.sqlite.close();
});

test('admin login rate limits guesses and rejects expired or altered session cookies', async () => {
  const DB=database(),worker=createWorker(),password='test-key-abcdefghijklmnopqrstuvwx';
  const env={DB,OWNER_EMAIL:'owner@example.com',SESSION_SECRET:'test-only-session-secret-1234567890-abcdef',ADMIN_PASSWORD_HASH:await passwordHash(password)};
  const login=()=>worker.fetch(new Request('https://school.example/login',{method:'POST',headers:{Origin:'https://school.example','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({email:env.OWNER_EMAIL,password:'incorrect-key-123456789'})}),env);
  for(let i=0;i<10;i++)assert.equal((await login()).status,401);
  assert.equal((await login()).status,429);
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.SESSION_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const now=Math.floor(Date.now()/1000),payload=Buffer.from(JSON.stringify({email:env.OWNER_EMAIL,iat:now-30000,exp:now-1200})).toString('base64url');
  const signature=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(payload))).toString('base64url');
  const request=token=>new Request('https://school.example/api/session',{headers:{Cookie:'__Host-scheduling_session='+token}});
  await assert.rejects(verifySession(request(payload+'.'+signature),env),{status:401});
  await assert.rejects(verifySession(request(payload+'.forged-signature'),env),{status:401});
  DB.sqlite.close();
});

test('D1 publishes complete manifests atomically and refuses stale device writes', async () => {
  const { DB, request } = api();
  const current = record(), packed = await packWorkspace(current); await stage(request, packed);
  const first = await request('/api/workspace', json({ expectedRevision: 0, manifest: packed.manifest }));
  assert.equal(first.status, 200); assert.equal((await first.json()).revision, 1);
  assert.equal((await request('/api/workspace', json({ expectedRevision: 0, manifest: packed.manifest }))).status, 409);
  const remote = await (await request('/api/workspace')).json();
  assert.equal(remote.revision, 1);
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM workspace_history').get().n, 1);
  const restored = await unpackWorkspace(remote, async hash => JSON.stringify(await (await request('/api/documents/' + hash)).json()));
  assert.deepEqual(restored.state, current.state);
  DB.sqlite.close();
});

test('D1 blocks cross-origin writes, missing documents, wrong hashes and wrong years', async () => {
  const { DB, request } = api(), packed = await packWorkspace(record());
  const [hash, body] = [...packed.documents][0];
  assert.equal((await request('/api/documents/' + hash, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: 'https://other.example' }, body })).status, 403);
  assert.equal((await request('/api/documents/' + 'f'.repeat(64), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body })).status, 400);
  assert.equal((await request('/api/workspace', json({ expectedRevision: 0, manifest: packed.manifest }))).status, 400);
  await stage(request, packed);
  const wrong = clone(packed.manifest); wrong.activeYear = 116; wrong.years[0].year = 116;
  assert.equal((await request('/api/workspace', json({ expectedRevision: 0, manifest: wrong }))).status, 400);
  assert.equal((await request('/api/workspace')).status, 200);
  DB.sqlite.close();
});

test('cloud document deduplication preserves academic years, snapshots and published versions', async () => {
  const s = demoState(), current = record(s), next = createYearState(116, s, true);
  current.years[115].snapshots = [{ id: 's1', label: '調整前', at: current.savedAt, state: clone(s) }];
  current.years[115].versions = [{ id: 'v1', name: '正式課表', status: 'published', at: current.savedAt, state: clone(s) }];
  current.years[116] = { state: next, snapshots: [], versions: [] };
  const packed = await packWorkspace(current);
  assert.equal(packed.documents.size, 2);
  assert.doesNotThrow(() => validateManifest(packed.manifest));
  const restored = await unpackWorkspace({ revision: 8, savedAt: current.savedAt, manifest: packed.manifest }, hash => packed.documents.get(hash));
  assert.deepEqual(restored.years, current.years);
  assert.equal(restored.cloudRevision, 8);
  assert.equal(restored.cloudPending, false);
});

test('cloud sync coalesces edits, persists actual data and reloads another browser', async () => {
  const { DB, request } = api(), synced = [];
  const sync = new CloudSync({ fetcher: request, onSynced: event => synced.push(event) });
  assert.equal(await sync.bootstrap(null), null);
  const first = record(), latest = record(); latest.state.teachers[0].name = '最新教師';
  sync.enqueue(first); sync.enqueue(latest); await sync.flush();
  assert.equal(synced.length, 1); assert.equal(synced[0].localRevision, latest.revision);
  assert.equal(sync.pending, false);
  const second = new CloudSync({ fetcher: request });
  const loaded = await second.bootstrap(null);
  assert.equal(loaded.state.teachers[0].name, '最新教師');
  assert.equal(loaded.cloudRevision, 1);
  sync.pause(); second.pause(); DB.sqlite.close();
});

test('offline changes survive retry and conflicting browsers never overwrite the cloud', async () => {
  const { DB, request } = api(); let offline = true, conflicts = 0;
  const pending = record();
  const sync = new CloudSync({ fetcher: (...args) => { if (offline) throw new TypeError('offline'); return request(...args); } });
  assert.equal((await sync.bootstrap(pending)).revision, pending.revision);
  assert.equal(sync.canEdit, true); assert.equal(sync.pending, true);
  offline = false; await sync.reconnect(); assert.equal(sync.revision, 1);
  const other = new CloudSync({ fetcher: request, onConflict: () => conflicts++ });
  const local = await other.bootstrap(null);
  sync.enqueue(record()); await sync.flush();
  local.revision = crypto.randomUUID(); other.enqueue(local);
  await assert.rejects(other.flush(), { status: 409 });
  assert.equal(conflicts, 1); assert.equal(other.paused, true); assert.equal(other.pending, true);
  assert.equal((await (await request('/api/workspace')).json()).revision, 2);
  sync.pause(); other.pause(); DB.sqlite.close();
});

test('database cleanup removes only unreferenced old documents and retains recent history', async () => {
  const { DB, request } = api(); const current = record(), initial = await packWorkspace(current);
  await stage(request, initial);
  await request('/api/workspace', json({ expectedRevision: 0, manifest: initial.manifest }));
  const orphanBody = JSON.stringify(createYearState(117)), orphanHash = await hashDocument(orphanBody);
  await request('/api/documents/' + orphanHash, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: orphanBody });
  DB.sqlite.exec("UPDATE documents SET created_at = '2020-01-01T00:00:00Z'");
  for (let revision = 1; revision < 10; revision++) assert.equal((await request('/api/workspace', json({ expectedRevision: revision, manifest: initial.manifest }))).status, 200);
  assert.equal((await request('/api/documents/' + orphanHash)).status, 404);
  assert.equal((await request('/api/documents/' + [...initial.documents.keys()][0])).status, 200);
  assert.equal(DB.sqlite.prepare('SELECT COUNT(*) n FROM workspace_history').get().n, 10);
  DB.sqlite.close();
});
