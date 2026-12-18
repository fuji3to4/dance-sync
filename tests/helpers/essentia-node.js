import pkg from 'essentia.js';

let instance = null;

/** Node-side Essentia instance (WASM is embedded and initializes synchronously). */
export function getEssentia() {
  if (!instance) instance = new pkg.Essentia(pkg.EssentiaWASM);
  return instance;
}
