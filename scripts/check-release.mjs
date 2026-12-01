import { execFileSync } from 'node:child_process';

const requested = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(requested || '')) throw new Error('請指定已在 GitHub 試用確認的完整 40 碼 source SHA。');
const current = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (current !== requested) throw new Error('目前工作區不是指定的已測試版本。');
if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) throw new Error('工作區尚有未提交變更，禁止發布。');
const url = 'https://nheslai.github.io/course-scheduling-playground/release.json';
const res = await fetch(`${url}?sha=${requested}`, { cache: 'no-store' });
if (!res.ok) throw new Error('無法確認公開試用版，請先完成 GitHub Pages 試用發布。');
const release = await res.json();
if (release.target !== 'public' || release.sourceSha !== requested) throw new Error('GitHub 公開試用版尚未發布此版本，禁止部署正式資料庫。');
console.log(`Verified public trial ${release.version} at ${requested}. Production promotion is manual.`);
