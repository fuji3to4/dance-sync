// Folder/file naming helpers (pure, browser-safe).
export function sanitizeName(fileName) {
  let s = String(fileName ?? '');
  s = s.replace(/\.[^./\\]*$/, ''); // drop extension
  s = s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  s = s.replace(/[. ]+$/, '');
  return s || 'video';
}

export function uniqueName(base, existing) {
  if (!existing.has(base)) return base;
  let n = 2;
  while (existing.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}
