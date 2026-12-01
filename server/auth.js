import { createRemoteJWKSet, jwtVerify } from 'jose';

const resolvers = new Map();
export async function verifyOwner(request, env, keyResolver = null) {
  const team = String(env.ACCESS_TEAM_DOMAIN || '').replace(/\/$/, '');
  if (!/^https:\/\/[a-zA-Z0-9-]+\.cloudflareaccess\.com$/.test(team) || !env.ACCESS_AUD || !env.OWNER_EMAIL) {
    const error = new Error('正式版登入尚未完成設定。'); error.status = 503; throw error;
  }
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) { const error = new Error('請先登入正式版。'); error.status = 401; throw error; }
  try {
    if (!keyResolver) {
      if (!resolvers.has(team)) resolvers.set(team, createRemoteJWKSet(new URL(`${team}/cdn-cgi/access/certs`)));
      keyResolver = resolvers.get(team);
    }
    const { payload } = await jwtVerify(token, keyResolver, { issuer: team, audience: env.ACCESS_AUD, algorithms: ['RS256'], requiredClaims: ['exp', 'sub', 'email'] });
    if (typeof payload.email !== 'string' || payload.email.toLowerCase() !== String(env.OWNER_EMAIL).toLowerCase()) throw new Error('Forbidden owner');
    return { email: payload.email, id: payload.sub };
  } catch {
    const error = new Error('登入已過期或此帳號沒有使用權限。'); error.status = 403; throw error;
  }
}
