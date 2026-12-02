import { cp, mkdir, rm, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const dist = resolve('dist');
const target = process.argv.find(x => x.startsWith('--target='))?.slice(9) || process.env.APP_TARGET || 'personal';
if (!['personal', 'public', 'cloud'].includes(target)) throw new Error('Unknown build target');
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const sourceSha = process.env.SOURCE_COMMIT || process.env.GITHUB_SHA || 'local';
const runtime = { channel: target, storage: target === 'cloud' ? 'd1' : 'local', version: pkg.version, sourceSha, feedbackRepository: 'NhesLai/course-scheduling-playground', productionUrl: process.env.PRODUCTION_URL || '' };
if (!dist.endsWith(`${process.platform === 'win32' ? '\\' : '/'}dist`)) throw new Error('Invalid output directory');
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
for (const file of ['index.html', 'favicon.svg', 'src', 'templates', 'LICENSE', 'NOTICE.md', 'README.md']) await cp(file, resolve(dist, file), { recursive: true });
await writeFile(resolve(dist, 'src/runtime-config.js'), `export default ${JSON.stringify(runtime)};\n`);
await writeFile(resolve(dist, 'release.json'), JSON.stringify({ version: pkg.version, sourceSha, target, builtAt: new Date().toISOString() }, null, 2));
const scripts = (await readdir('src')).filter(name => name.endsWith('.js') || name.endsWith('.css')).sort();
const digest = createHash('sha256');
digest.update(JSON.stringify(runtime));
for (const name of scripts) digest.update(await readFile(resolve('src', name)));
const release = digest.digest('hex').slice(0, 12);
// GitHub Pages can cache stable URLs across releases. Version the full module
// graph (including worker dependencies), not just the entry-point script.
for (const name of scripts.filter(name => name.endsWith('.js'))) {
  const path = resolve(dist, 'src', name);
  const source = await readFile(path, 'utf8');
  await writeFile(path, source.replace(/(['"])(\.\/[^'"?]+\.js)\1/g, (_, quote, url) => `${quote}${url}?v=${release}${quote}`));
}
const html = (await readFile('index.html', 'utf8')).replace('./src/app.js', `./src/app.js?v=${release}`).replace('./src/style.css', `./src/style.css?v=${release}`);
await writeFile(resolve(dist, 'index.html'), html);
await writeFile(resolve(dist, '404.html'), html);
console.log(`Built static site in dist/ (release ${release}, no dependencies).`);
