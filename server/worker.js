import { verifyOwner } from './auth.js';
import { verifySession, handleLogin } from './password-auth.js';
import { validateDocument, validateManifest } from './manifest.js';

const HASH = /^[a-f0-9]{64}$/;
const MAX_DOCUMENT_BYTES = 1800000;
const response = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Cookie' } });
const failure = (message, status) => response({ error: message }, status);
async function limitedBody(request, limit) {
  if (Number(request.headers.get('Content-Length')) > limit) throw Object.assign(new Error('資料過大，請先下載 JSON 備份。'), { status: 413 });
  const reader = request.body?.getReader();
  if (!reader) throw new Error('缺少儲存資料。');
  const chunks = []; let size = 0;
  while (true) {
    const { value, done } = await reader.read(); if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw Object.assign(new Error('資料過大，請先下載 JSON 備份。'), { status: 413 }); }
    chunks.push(value);
  }
  const body = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  return body;
}
const authenticateOwner = (request, env) => env.AUTH_MODE === 'access' ? verifyOwner(request, env) : verifySession(request, env);
export function createWorker({ authenticate = authenticateOwner } = {}) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      if (['/login', '/logout'].includes(url.pathname)) return handleLogin(request, env, limitedBody);
      if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
      try {
        const owner = await authenticate(request, env);
        if (url.pathname === '/api/session' && request.method === 'GET') return response({ email: owner.email, storage: 'd1', auth:env.AUTH_MODE === 'access' ? 'access' : 'password' });
        if (!env.DB) return failure('正式資料庫尚未連接。', 503);
        if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(request.method)) {
          if (request.headers.get('Origin') !== url.origin || request.headers.get('X-Scheduling-Client') !== '1') return failure('儲存來源不符，請從正式網站操作。', 403);
        }
        const documentHash = url.pathname.startsWith('/api/documents/') ? url.pathname.slice('/api/documents/'.length) : null;
        if (documentHash !== null) {
          if (!HASH.test(documentHash)) return failure('資料識別碼錯誤。', 400);
          if (request.method === 'GET') {
            const row = await env.DB.prepare('SELECT body FROM documents WHERE hash = ?').bind(documentHash).first();
            if (!row) return failure('雲端課表資料不存在。', 404);
            return new Response(row.body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Cookie' } });
          }
          if (request.method === 'PUT') {
            if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return failure('請使用 JSON 格式。', 415);
            const bytes = await limitedBody(request, MAX_DOCUMENT_BYTES);
            const actualHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
            if (actualHash !== documentHash) return failure('資料驗證失敗，請重新同步。', 400);
            const body = new TextDecoder().decode(bytes);
            const year = validateDocument(JSON.parse(body));
            await env.DB.prepare("INSERT INTO documents (hash, academic_year, body) VALUES (?, ?, ?) ON CONFLICT(hash) DO UPDATE SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')").bind(documentHash, year, body).run();
            return response({ hash: documentHash });
          }
          return failure('不支援的操作。', 405);
        }
        if (url.pathname !== '/api/workspace') return failure('找不到此服務。', 404);
        if (request.method === 'GET') {
          const row = await env.DB.prepare("SELECT revision, manifest_json, updated_at FROM workspace WHERE id = 'school'").first();
          return response({ revision: row?.revision || 0, manifest: row?.manifest_json ? JSON.parse(row.manifest_json) : null, savedAt: row?.updated_at || null });
        }
        if (request.method !== 'POST') return failure('不支援的操作。', 405);
        if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return failure('請使用 JSON 格式。', 415);
        const input = JSON.parse(new TextDecoder().decode(await limitedBody(request, 600000)));
        if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) return failure('雲端版本識別碼錯誤。', 400);
        const { manifest, references } = validateManifest(input.manifest);
        const hashes = [...references.keys()];
        const existing = await env.DB.prepare('SELECT hash, academic_year FROM documents WHERE hash IN (SELECT value FROM json_each(?))').bind(JSON.stringify(hashes)).all();
        if (existing.results.length !== hashes.length || existing.results.some(row => references.get(row.hash) !== row.academic_year)) return failure('部分課表尚未上傳完成，請重新同步。', 400);
        const row = await env.DB.prepare("UPDATE workspace SET revision = revision + 1, manifest_json = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = 'school' AND revision = ? RETURNING revision, updated_at").bind(JSON.stringify(manifest), input.expectedRevision).first();
        if (!row) return failure('另一個裝置已更新雲端資料。請先下載目前備份，再重新載入雲端版本。', 409);
        return response({ revision: row.revision, savedAt: row.updated_at });
      } catch (error) {
        if (error.status) return failure(error.message, error.status);
        if (error instanceof SyntaxError || /格式|識別碼|學年度|版本|限制|缺少/.test(error.message)) return failure(error.message, 400);
        return failure('雲端服務暫時無法完成操作，本機資料仍保留。', 503);
      }
    },
  };
}
export default createWorker();
