// Browser-only loader. The ES builds embed the WASM binary (data URI), so no extra fetch is needed;
// the Emscripten module initializes asynchronously and exposes EssentiaJS once the runtime is up.
import { EssentiaWASM } from '../../node_modules/essentia.js/dist/essentia-wasm.es.js';
import Essentia from '../../node_modules/essentia.js/dist/essentia.js-core.es.js';

let pending = null;

/** @returns {Promise<Essentia>} a shared Essentia instance */
export function loadEssentia() {
  if (!pending) {
    pending = new Promise((resolve, reject) => {
      const ready = () => {
        try { resolve(new Essentia(EssentiaWASM)); } catch (e) { reject(e); }
      };
      if (typeof EssentiaWASM.EssentiaJS === 'function') return ready();
      const prev = EssentiaWASM.onRuntimeInitialized;
      EssentiaWASM.onRuntimeInitialized = () => {
        if (typeof prev === 'function') prev();
        ready();
      };
    });
  }
  return pending;
}
