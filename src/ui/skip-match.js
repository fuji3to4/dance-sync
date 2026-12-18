// Decide whether a queued file was already analyzed in a folder that existed before this run.
/**
 * @param {string[]} preExistingDirs folder names present before the run started
 * @param {string} base sanitized base name
 * @param {{name:string,size:number}} file
 * @param {(folder:string)=>Promise<object|null>} readMeta parsed meta.json or null
 * @returns {Promise<string|null>} matching folder (original casing) or null
 */
export async function findPreviousResult(preExistingDirs, base, file, readMeta) {
  const lower = base.toLowerCase();
  const re = new RegExp(`^${lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:_\\d+)?$`);
  for (const dir of preExistingDirs) {
    if (!re.test(dir.toLowerCase())) continue;
    const meta = await readMeta(dir);
    if (meta && meta.source_file_name === file.name && meta.source_file_size === file.size) return dir;
  }
  return null;
}
