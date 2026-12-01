const encoder = new TextEncoder();
const COOKIE = '__Host-scheduling_session';
const SESSION_SECONDS = 8 * 60 * 60;
const fail = (message, status) => Object.assign(new Error(message), { status });
const escape = value => String(value || '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decode = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const hmacKey = secret => crypto.subtle.importKey('raw', encoder.encode(secret), { name:'HMAC', hash:'SHA-256' }, false, ['sign', 'verify']);
function ready(env) {
  if (!env.OWNER_EMAIL || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32 || !/^pbkdf2\$100000\$[\w-]{22}\$[\w-]{43}$/.test(env.ADMIN_PASSWORD_HASH || '')) throw fail('管理者登入尚未設定完成。', 503);
}
export async function passwordHash(password, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const hash = await crypto.subtle.deriveBits({ name:'PBKDF2', salt, iterations:100000, hash:'SHA-256' }, key, 256);
  return `pbkdf2$100000$${encode(salt)}$${encode(hash)}`;
}
async function matchesPassword(password, expected) {
  const actual = await passwordHash(password, decode(expected.split('$')[2]));
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}
async function sessionToken(env) {
  const now = Math.floor(Date.now() / 1000);
  const payload = encode(encoder.encode(JSON.stringify({ email:env.OWNER_EMAIL.toLowerCase(), iat:now, exp:now + SESSION_SECONDS })));
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(env.SESSION_SECRET), encoder.encode(payload));
  return payload + '.' + encode(signature);
}
export async function verifySession(request, env) {
  ready(env);
  try {
    const token = (request.headers.get('Cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
    if (!token || token.length > 2000) throw new Error();
    const [payload, signature, extra] = token.split('.');
    if (extra || !payload || !signature || !(await crypto.subtle.verify('HMAC', await hmacKey(env.SESSION_SECRET), decode(signature), encoder.encode(payload)))) throw new Error();
    const claims = JSON.parse(new TextDecoder().decode(decode(payload)));
    const now = Math.floor(Date.now() / 1000);
    if (claims.email !== env.OWNER_EMAIL.toLowerCase() || !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) || claims.iat > now + 30 || claims.exp <= now || claims.exp - claims.iat !== SESSION_SECONDS) throw new Error();
    return { email:env.OWNER_EMAIL };
  } catch { throw fail('請登入管理者帳號。', 401); }
}
function loginPage(env, message = '', status = 200) {
  return new Response(`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>管理者登入 · 排課工作室</title><style>body{margin:0;background:#edf3ec;color:#243d32;font:17px/1.7 system-ui,sans-serif;display:grid;min-height:100vh;place-items:center}main{box-sizing:border-box;width:min(92vw,440px);padding:38px;background:white;border:1px solid #d5dfd2;border-radius:18px;box-shadow:0 12px 40px #173c2910}h1{font-size:28px;margin:0 0 12px}p{color:#5a6d60}label{display:block;margin:22px 0}input,button{box-sizing:border-box;width:100%;font:inherit;padding:12px;border:1px solid #aebfae;border-radius:8px}input{margin-top:8px}button{background:#214e3d;color:white;cursor:pointer}small{display:block;margin-top:22px;color:#5a6d60}.error{color:#a42b25}a{color:#214e3d}</style><main><h1>管理者登入</h1><p>登入後可讀取與儲存你的學年度課表。</p>${message ? `<p class="error" role="alert">${escape(message)}</p>` : ''}<form action="/login" method="post"><label>管理者信箱<input type="email" name="email" value="${escape(env.OWNER_EMAIL)}" autocomplete="username" required></label><label>登入金鑰<input type="password" name="password" autocomplete="current-password" minlength="16" maxlength="256" required autofocus></label><button type="submit">登入排課工作室</button></form><small>登入有效 8 小時。請使用你的專用登入金鑰。</small><small><a href="https://nheslai.github.io/course-scheduling-playground/">開啟公開試用版</a></small></main></html>`, { status, headers:{ 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store', 'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'same-origin' } });
}
const cookie = (token, maxAge) => `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
export async function handleLogin(request, env, readBody) {
  const url = new URL(request.url);
  try { ready(env); } catch (error) { return loginPage(env, error.message, error.status); }
  if (request.method === 'GET' && url.pathname === '/login') return loginPage(env);
  if (request.method !== 'POST') return loginPage(env, '不支援的操作。', 405);
  if (request.headers.get('Origin') !== url.origin) return loginPage(env, '請從正式登入頁操作。', 403);
  if (url.pathname === '/logout') return new Response(null, { status:303, headers:{ Location:'/login', 'Set-Cookie':cookie('', 0), 'Cache-Control':'no-store' } });
  if (!(request.headers.get('Content-Type') || '').startsWith('application/x-www-form-urlencoded')) return loginPage(env, '登入格式不正確。', 415);
  if (!env.DB) return loginPage(env, '正式資料庫尚未連接。', 503);
  try {
    const data = new URLSearchParams(new TextDecoder().decode(await readBody(request, 8192)));
    const email = (data.get('email') || '').trim().toLowerCase(), password = data.get('password') || '';
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const key = encode(await crypto.subtle.sign('HMAC', await hmacKey(env.SESSION_SECRET), encoder.encode(ip)));
    const now = Math.floor(Date.now() / 1000), window = Math.floor(now / 900);
    const attempt = await env.DB.prepare('INSERT INTO login_attempts (ip_hash, window, attempts) VALUES (?, ?, 1) ON CONFLICT(ip_hash) DO UPDATE SET attempts = CASE WHEN window = excluded.window THEN attempts + 1 ELSE 1 END, window = excluded.window RETURNING attempts').bind(key, window).first();
    if (attempt.attempts > 10) return loginPage(env, '登入嘗試過多，請於 15 分鐘後再試。', 429);
    if (email !== env.OWNER_EMAIL.toLowerCase() || password.length < 16 || password.length > 256 || !(await matchesPassword(password, env.ADMIN_PASSWORD_HASH))) return loginPage(env, '信箱或登入金鑰不正確。', 401);
    await env.DB.prepare('DELETE FROM login_attempts WHERE window < ?').bind(window - 1).run();
    return new Response(null, { status:303, headers:{ Location:'/', 'Set-Cookie':cookie(await sessionToken(env), SESSION_SECONDS), 'Cache-Control':'no-store' } });
  } catch (error) { return loginPage(env, error.status === 413 ? '登入資料過大。' : '登入服務暫時無法使用，請稍後重試。', error.status || 503); }
}
