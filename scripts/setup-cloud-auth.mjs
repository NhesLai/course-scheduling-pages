import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { passwordHash } from '../server/password-auth.js';

const config = JSON.parse(await readFile('.cloudflare.local.json', 'utf8'));
if ((config.authMode || 'password') !== 'password') throw new Error('此工具僅適用內建管理者登入。');
const file = resolve('.qa/auth/initial-credentials.json');
await mkdir(resolve('.qa/auth'), { recursive:true });
let credentials;
try { credentials = JSON.parse(await readFile(file, 'utf8')); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  const key = randomBytes(32).toString('base64url');
  credentials = { ownerEmail:config.ownerEmail, accountId:config.accountId, databaseId:config.databaseId, key, passwordHash:await passwordHash(key), sessionSecret:randomBytes(48).toString('base64url') };
  await writeFile(file, JSON.stringify(credentials), { flag:'wx', mode:0o600 });
}
if (credentials.ownerEmail !== config.ownerEmail || credentials.accountId !== config.accountId || credentials.databaseId !== config.databaseId) throw new Error('登入金鑰屬於另一個環境，請勿覆寫。');
const result = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'secret', 'bulk', '--config', resolve('.qa/production/wrangler.jsonc')], {
  input:JSON.stringify({ ADMIN_PASSWORD_HASH:credentials.passwordHash, SESSION_SECRET:credentials.sessionSecret }), encoding:'utf8', stdio:['pipe', 'pipe', 'pipe'],
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
await mkdir(resolve('outputs'), { recursive:true });
const output = resolve('outputs/Cloudflare正式版登入金鑰.txt');
await writeFile(output, `排課工作室 Cloudflare 正式版\n管理者：${credentials.ownerEmail}\n登入金鑰：${credentials.key}\n\n請保存在自己的密碼管理器，勿放入 GitHub、試用站或問題回報。\n此檔為私人登入憑證；正式 Worker 只保存加鹽雜湊。\n`, { mode:0o600 });
console.log('管理者登入已設定。私人登入金鑰保存在：' + output);
