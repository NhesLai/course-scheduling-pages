export const identityKey = value => String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase('zh-TW');
export const teacherLabel = teacher => teacher ? [teacher.code, teacher.name].filter(Boolean).join(' ') : '';
export function resolveTeacher(teachers, value) {
  const query = identityKey(value);
  if (!query) return null;
  const coded = teachers.filter(t => t.code && identityKey(t.code) === query);
  if (coded.length === 1) return coded[0];
  const named = teachers.filter(t => identityKey(t.name) === query || identityKey(teacherLabel(t)) === query);
  if (named.length === 1) return named[0];
  const partial = teachers.filter(t => identityKey(teacherLabel(t)).includes(query));
  return partial.length === 1 ? partial[0] : null;
}
