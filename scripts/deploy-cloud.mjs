import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const sha = process.argv[2];
const run = (args, env = process.env) => {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
};
// The public GitHub trial must show this exact committed version first.
run(['scripts/check-release.mjs', sha || '']);
const config = JSON.parse(await readFile('.cloudflare.local.json', 'utf8').catch(() => { throw new Error('請先完成 Cloudflare 登入、建立 D1 與 Access，並設定 .cloudflare.local.json。'); }));
if (!/^[a-f0-9-]{36}$/.test(config.databaseId || '') || !/^https:\/\/[a-zA-Z0-9-]+\.cloudflareaccess\.com$/.test(config.teamDomain || '') || !config.audience || !/^[^@\s]+@[^@\s]+$/.test(config.ownerEmail || '')) throw new Error('Cloudflare 正式版連線設定不完整。');
run(['--check', 'src/app.js']);
run(['--test', ...(process.platform === 'win32' ? ['--test-isolation=none'] : []), 'tests/cloud.test.mjs', 'tests/combined-weeks.test.mjs', 'tests/engine.test.mjs', 'tests/management.test.mjs', 'tests/years-weeks.test.mjs']);
run(['scripts/build.mjs', '--target=cloud'], { ...process.env, SOURCE_COMMIT: sha });
const wrangler = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
Object.assign(wrangler, { main: resolve('server/worker.js'), ...(config.accountId ? { account_id: config.accountId } : {}), vars: { OWNER_EMAIL: config.ownerEmail, ACCESS_TEAM_DOMAIN: config.teamDomain, ACCESS_AUD: config.audience } });
wrangler.assets.directory = resolve('dist');
wrangler.d1_databases = [{ binding: 'DB', database_name: config.databaseName || 'nhes-course-scheduling-production', database_id: config.databaseId, migrations_dir: resolve('migrations') }];
const directory = resolve('.qa/production'); await mkdir(directory, { recursive: true });
const configPath = resolve(directory, 'wrangler.jsonc');
await writeFile(configPath, JSON.stringify(wrangler, null, 2));
run(['node_modules/wrangler/bin/wrangler.js', 'd1', 'migrations', 'apply', 'DB', '--remote', '--config', configPath]);
run(['node_modules/wrangler/bin/wrangler.js', 'deploy', '--config', configPath]);
