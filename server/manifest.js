const HASH = /^[a-f0-9]{64}$/;
const ID = /^[a-zA-Z0-9_-]{1,80}$/;
const text = (value, max = 100) => typeof value === 'string' && value.trim() && value.length <= max;
export function validateDocument(input) {
  if (!input || input.version !== 1 || !Number.isInteger(input.settings?.academicYear) || input.settings.academicYear < 100 || input.settings.academicYear > 200) throw new Error('學年度資料格式錯誤。');
  for (const [key, limit] of Object.entries({ teachers: 500, classes: 200, subjects: 100, rooms: 200, assignments: 3000, lessons: 6000 })) {
    if (!Array.isArray(input[key]) || input[key].length > limit) throw new Error('課表資料格式錯誤或筆數過多。');
  }
  return input.settings.academicYear;
}
export function validateManifest(input) {
  if (input?.version !== 1 || !Number.isInteger(input.activeYear) || !Array.isArray(input.years) || !input.years.length || input.years.length > 50) throw new Error('雲端學年度索引格式錯誤。');
  const years = new Set(), references = new Map();
  const reference = (hash, year) => {
    if (!HASH.test(hash || '')) throw new Error('雲端資料識別碼錯誤。');
    if (references.has(hash) && references.get(hash) !== year) throw new Error('雲端課表學年度不符。');
    references.set(hash, year);
    return hash;
  };
  const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  const normalized = input.years.map(row => {
    const year = row.year;
    if (!Number.isInteger(year) || year < 100 || year > 200 || years.has(year)) throw new Error('雲端學年度重複或格式錯誤。');
    years.add(year);
    if (!Array.isArray(row.snapshots) || row.snapshots.length > 12 || !Array.isArray(row.versions) || row.versions.length > 40) throw new Error('復原紀錄或版本數量超過限制。');
    const identifiers = new Set();
    const itemId = id => { if (!ID.test(id || '') || identifiers.has(id)) throw new Error('雲端紀錄識別碼重複或格式錯誤。'); identifiers.add(id); return id; };
    const snapshots = row.snapshots.map(s => {
      if (!text(s.label) || !date(s.at)) throw new Error('雲端復原紀錄格式錯誤。');
      return { id: itemId(s.id), label: s.label.trim(), at: s.at, hash: reference(s.hash, year) };
    });
    const versions = row.versions.map(v => {
      if (!text(v.name) || !date(v.at) || !['draft', 'published'].includes(v.status)) throw new Error('雲端課表版本格式錯誤。');
      return { id: itemId(v.id), name: v.name.trim(), at: v.at, status: v.status, hash: reference(v.hash, year) };
    });
    return { year, stateHash: reference(row.stateHash, year), snapshots, versions };
  });
  if (!years.has(input.activeYear)) throw new Error('目前雲端學年度不存在。');
  const manifest = { version: 1, activeYear: input.activeYear, years: normalized };
  if (JSON.stringify(manifest).length > 500000) throw new Error('雲端版本索引過大，請先下載備份。');
  return { manifest, references };
}
