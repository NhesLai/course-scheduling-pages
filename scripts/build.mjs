import { cp, mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
const dist = resolve('dist');
if (!dist.endsWith(`${process.platform === 'win32' ? '\\' : '/'}dist`)) throw new Error('Invalid output directory');
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
for (const file of ['index.html', 'favicon.svg', 'src', 'LICENSE', 'NOTICE.md', 'README.md']) await cp(file, resolve(dist, file), { recursive: true });
await cp('index.html', resolve(dist, '404.html'));
console.log('Built static site in dist/ (no dependencies).');
