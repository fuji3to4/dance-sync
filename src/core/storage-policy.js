// Pure rules for the in-browser (OPFS) storage UI: when to nag about exporting, byte formatting.
export const EXPORT_WARN_DAYS = 7;
const DAY_MS = 86_400_000;

/**
 * True when there are saved results and they have not been exported within EXPORT_WARN_DAYS
 * (or never). `lastExport` is epoch ms (number or the string localStorage returns), else "never".
 */
export function needsExportWarning({ resultCount, lastExport, now, days = EXPORT_WARN_DAYS }) {
  if (!(resultCount > 0)) return false;
  const t = typeof lastExport === 'string' && lastExport.trim() !== '' ? Number(lastExport) : lastExport;
  if (typeof t !== 'number' || !Number.isFinite(t)) return true;
  return now - t > days * DAY_MS;
}

export function formatBytes(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(1)} ${units[i]}`;
}
