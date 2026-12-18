# Dance Sync Analyzer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser-only research tool that batch-analyzes dance videos (MediaPipe pose + essentia.js music analysis), writes time-aligned dance/music features, raw data and candidate sync metrics as CSV/JSON, and offers a simple synchronized review viewer.

**Architecture:** Plain ES modules, no bundler, served by a tiny Node static server. All math lives in pure modules under `src/core/` and `src/audio/audio-analysis.js`, tested with `node --test` (essentia.js runs in Node too). Browser-only glue (WebCodecs frame decoding, MediaPipe, File System Access, UI) is thin and verified in Chrome with a determinism smoke page. Analysis stores its recompute inputs (`dance.json`, `audio.json`, `meta.json`) so offset/downbeat edits recompute every table without re-processing the video.

**Tech Stack:** JavaScript (ES2022 modules), Node 22 (tests, dev server), `@mediapipe/tasks-vision@1.4.0`, `essentia.js@0.1.3`, `mp4box@2.6.0`, `uplot@1.6.32`, `fflate@0.8.4`. Target browser: desktop Chrome/Edge.

**Spec:** `docs/superpowers/specs/2026-12-18-dance-sync-design.md` (read it first; it carries the why).

## Global Constraints

- Everything runs locally; no video, audio or result is sent off the machine. Libraries come from `node_modules` (pinned by `package-lock.json`) and models from `models/`, never from a CDN at runtime.
- License: AGPL-3.0 for the whole app (`LICENSE` at repo root).
- Feature grid: **30 Hz**, uniform, from t=0 to video duration.
- Exact mode processes **every** decoded video frame in order; same video + same settings + CPU delegate ⇒ byte-identical `frames.csv`, `beats.csv`, `hits.csv`, `sections.csv`, `landmarks_raw.csv`.
- Default model **heavy**, selectable full/lite. Default delegate **GPU**, selectable CPU.
- Low-confidence handling: NaN (empty in CSV); gaps **≤ 0.2 s** linearly interpolated; longer gaps excluded from sync metrics, hit detection and correlations.
- Sections: **16 beats** (4 bars of 4/4). Bar 1 = first beat in active music unless `meta.downbeat_time` is set.
- Hit/beat windows reported: **±50 ms and ±100 ms**. Cross-correlation lag range **±0.5 s**.
- Music frame analysis at 44.1 kHz mono, frame 2048, hop **1470** (= exactly 30 Hz). Low band < **150 Hz**, high band > **4000 Hz**.
- Audio align weak-correlation warning threshold: r < **0.3**.
- CSV: UTF-8 **with BOM**, header row, NaN/null → empty cell.
- UI text is Japanese.
- Sign conventions (document in README):
  - `offset_ms = (hit_t − beat_t)·1000`, positive = late (後ノリ).
  - xcorr `lag > 0` = motion lags music.
  - `meta.audio_offset_ms > 0` shifts all music events later on the video timeline.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Portrait phone video stored rotated** (tkhd rotation matrix): exact mode must feed MediaPipe an upright image, as `<video>` displays it. Test in Task 9 (`rotation.test.js` + smoke check on a portrait clip).
2. **No person detected for long stretches or the whole video**: no crash; metrics are `null`, `low_conf_ratio` reflects it. Test in Task 5 and Task 7.
3. **Audio with no usable beat** (talk only, silence, < 5 s clip): `bpm`/beats empty or flagged, all tables still written, no exception. Test in Task 6 and Task 7.
4. **Japanese/special characters** in file names and metadata (commas, quotes, newlines): valid CSV, safe and unique folder names. Test in Task 2.
5. **Unsupported codec (HEVC/.mov)**: a clear Japanese error on that video, and the batch continues with the next one. Test in Task 9 (`UnsupportedVideoError`) and Task 10 (manual).

---

## File Structure

```
index.html                 app shell (tabs: 分析 / 振り返り), import map → node_modules
styles.css
LICENSE                    AGPL-3.0 text
README.md                  setup, run, conventions, ffmpeg conversion
package.json               type: module; scripts: test, serve, models
scripts/serve.mjs          static server with explicit MIME types (Windows registry MIME for .js is unreliable)
scripts/fetch-models.mjs   downloads pose_landmarker_{heavy,full,lite}.task to models/
src/versions.js            library + model versions recorded in summary
src/core/config.js         DEFAULTS, JOINTS, FEATURE_JOINTS
src/core/csv.js            toCSV / parseCSV
src/core/naming.js         folder-name sanitize/unique
src/core/signal.js         grid resampling, gap interpolation, smoothing, derivatives, correlation, stats
src/core/pose-select.js    target person selection/tracking
src/core/pose-preprocess.js  PoseFrame[] → normalized 30 Hz position table
src/core/dance-features.js speeds, energy, extension, bounce, hits, body tempo
src/core/align.js          music-file ↔ recording offset from onset envelopes
src/core/beats.js          offset application, bar/beat/section labelling
src/core/sync-metrics.js   candidate sync metrics
src/core/recompute.js      dance + audio + meta → frames/beats/hits/sections/summary
src/audio/audio-analysis.js  essentia-based analysis (Node + browser)
src/audio/essentia-loader.js browser loader
src/audio/audio-decode.js  browser: file → mono 44.1 kHz Float32Array
src/video/rotation.js      rotation matrix → degrees, draw-with-rotation sizing
src/video/frame-source.js  exact (mp4box + WebCodecs) and preview (<video> + rVFC) iterators
src/video/pose-runner.js   PoseLandmarker wrapper
src/io/sinks.js            MemorySink / DirSink / ZipSink
src/io/results.js          writeResult / loadResult / rebuildIndex
src/pipeline/analyze-video.js  one video end-to-end
src/ui/batch-view.js       分析 tab
src/ui/viewer-view.js      振り返り tab
src/ui/charts.js           uPlot setup, cursor sync, beat/hit markers
src/ui/overlay.js          skeleton drawing
src/main.js                tab wiring
dev/smoke.html             determinism smoke page
tests/*.test.js            node --test
tests/helpers/essentia-node.js, tests/helpers/synth.js
```

## Shared Types (JSDoc; every task uses these names)

```js
/** @typedef {{x:number,y:number,z:number,visibility:number,presence:number}} Landmark  // image coords, 0..1 */
/** @typedef {{x:number,y:number,z:number,visibility:number}} WorldLandmark */
/** @typedef {{image:Landmark[], world:WorldLandmark[]}} PoseDetection            // 33 each */
/** @typedef {{t:number, detected:boolean, numPoses:number, targetIndex:number, image:Landmark[]|null, world:WorldLandmark[]|null}} PoseFrame */
/** @typedef {{width:number,height:number,duration:number,codec:string,rotation:0|90|180|270}} VideoInfo  // width/height = upright display size */
/** @typedef {Object<string, number[]>} Table  // equal-length columns, always has 't' (seconds) */
/** @typedef {{grid:Table, hits:{t:number,strength:number}[], tempo:Table, stats:{low_conf_ratio:number, segments:number}}} DanceResult */
/** @typedef {{source:'video'|'file', bpm:number|null, beatConfidence:number|null, beats:number[], key:string|null, scale:string|null, keyStrength:number|null, alignOffset:number|null, alignR:number|null, frames:Table}} AudioResult
 *  frames columns: t, rms, onset, low, high, centroid, chroma_0..chroma_11, music_active (0/1); times on the MUSIC timeline already mapped to video time (alignOffset applied), audio_offset_ms NOT applied */
/** @typedef {{title:string, genre:string, dancer:string, self:'self'|'other', take:string, source:'self'|'web', notes:string, music_file:string, audio_offset_ms:number, downbeat_time:number|null}} Meta */
/** @typedef {{mode:'exact'|'preview', model:'heavy'|'full'|'lite', delegate:'GPU'|'CPU'} & typeof DEFAULTS} Settings */
/** @typedef {{frames:object[], beats:object[], hits:object[], sections:object[], summary:object}} Result  // row arrays ready for toCSV */
```

`DEFAULTS` (Task 1, `src/core/config.js`):

```js
export const DEFAULTS = {
  grid_hz: 30, vis_threshold: 0.5, cut_jump_torso_per_s: 15, max_interp_gap_s: 0.2,
  savgol_window: 7, savgol_order: 2,
  hit_pre_window_s: 0.3, hit_min_drop_ratio: 0.5, hit_peak_percentile: 75, hit_min_interval_s: 0.15,
  hit_include_half_beats: false,
  tempo_window_s: 6, tempo_hop_s: 1, tempo_min_period_s: 0.25, tempo_max_period_s: 2,
  xcorr_max_lag_s: 0.5, section_beats: 16,
  audio_frame: 2048, audio_hop: 1470, low_band_hz: 150, high_band_hz: 4000,
  silence_rel_rms: 0.1, align_weak_r: 0.3, bounce_median_s: 2,
};
export const JOINTS = { nose:0, l_shoulder:11, r_shoulder:12, l_elbow:13, r_elbow:14, l_wrist:15, r_wrist:16,
  l_hip:23, r_hip:24, l_knee:25, r_knee:26, l_ankle:27, r_ankle:28 };
export const FEATURE_JOINTS = ['nose','l_wrist','r_wrist','l_elbow','r_elbow','l_knee','r_knee','l_ankle','r_ankle','hip_c'];
export const CORE_JOINTS = ['l_shoulder','r_shoulder','l_hip','r_hip'];   // visibility gate + torso
```

---

### Task 1: Project scaffold, dev server, models, versions

**Files:**
- Create: `package.json`, `.gitignore`, `LICENSE`, `scripts/serve.mjs`, `scripts/fetch-models.mjs`, `src/core/config.js`, `src/versions.js`
- Test: `tests/versions.test.js`

**Interfaces:**
- Produces: `DEFAULTS`, `JOINTS`, `FEATURE_JOINTS`, `CORE_JOINTS` (above); `VERSIONS = {app:'0.1.0', '@mediapipe/tasks-vision':'1.4.0', 'essentia.js':'0.1.3', mp4box:'2.6.0', uplot:'1.6.32', fflate:'0.8.4', pose_model_url_base:string}`; `npm test`, `npm run serve` (http://localhost:8000), `npm run models`.

- [ ] **Step 1:** `npm init -y`; set `"type":"module"`, `"license":"AGPL-3.0-only"`, scripts `test: "node --test tests/"`, `serve: "node scripts/serve.mjs"`, `models: "node scripts/fetch-models.mjs"`. `npm install --save-exact @mediapipe/tasks-vision@1.4.0 essentia.js@0.1.3 mp4box@2.6.0 uplot@1.6.32 fflate@0.8.4`.
- [ ] **Step 2:** `.gitignore`: `node_modules/`, `models/*.task`, `samples/`, `out/`. Download the AGPL text: `curl -sL https://www.gnu.org/licenses/agpl-3.0.txt -o LICENSE`; check that it starts with "GNU AFFERO GENERAL PUBLIC LICENSE".
- [ ] **Step 3:** Write the failing test `tests/versions.test.js`: for each dependency key in `VERSIONS` that exists in `package.json` dependencies, `assert.equal(VERSIONS[k], pkg.dependencies[k])`.
- [ ] **Step 4:** Run `npm test`. Expected: FAIL (module not found).
- [ ] **Step 5:** Create `src/core/config.js` (verbatim from Shared Types) and `src/versions.js`, with `pose_model_url_base = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_{v}/float16/1/pose_landmarker_{v}.task'`.
- [ ] **Step 6:** `scripts/serve.mjs`: `node:http` static server rooted at the repo, port 8000, with explicit MIME map (`.html .js .mjs .css .json .wasm→application/wasm .task→application/octet-stream .csv`). Path-traversal guard: resolved path must stay inside root, else 403. `scripts/fetch-models.mjs`: download the 3 models to `models/`, skipping existing ones, and print the sha256 of each.
- [ ] **Step 7:** Run `npm test` → PASS. Run `npm run models`. Expected: 3 files in `models/`. Run `npm run serve`, then `curl -sI localhost:8000/node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm`. Expected: `Content-Type: application/wasm`.
- [ ] **Step 8:** Commit `chore: scaffold project, dev server, model fetcher`.

### Task 2: CSV and folder naming

**Files:** Create `src/core/csv.js`, `src/core/naming.js`; Test `tests/csv.test.js`, `tests/naming.test.js`

**Interfaces:**
- Produces: `toCSV(rows: object[], columns?: string[]) → string` (BOM `﻿` + header + CRLF rows; columns default to the keys of the first row; `NaN`/`null`/`undefined` → empty; numbers via `String(n)`; quote fields containing `,` `"` `\r` `\n` and double inner quotes). `parseCSV(text) → object[]` (strips BOM; empty → `NaN` for columns whose other values are numeric, else `''`; numeric-looking → Number). `tableToRows(table: Table, columns?: string[]) → object[]`. `sanitizeName(fileName) → string`. `uniqueName(base, existing: Set<string>) → string`.

- [ ] **Step 1: Write failing tests**
  - `toCSV` starts with `﻿`; `toCSV([{a:1,b:NaN}])` → `'﻿a,b\r\n1,\r\n'`.
  - A title `'恋, "ダンス"\n2'` round-trips exactly through `parseCSV(toCSV(...))`.
  - `parseCSV` of a numeric column with an empty cell gives `NaN`.
  - `tableToRows({t:[0,1],x:[2,3]})` → `[{t:0,x:2},{t:1,x:3}]`.
  - `sanitizeName('練習 1/2:take?.mp4')` → `'練習 1_2_take_'` (extension dropped; `\/:*?"<>|` and control chars → `_`; trimmed; trailing dots/spaces removed; empty → `'video'`).
  - `uniqueName('a', new Set(['a','a_2']))` → `'a_3'`.
- [ ] **Step 2:** Run `node --test tests/csv.test.js tests/naming.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests → PASS.
- [ ] **Step 5:** Commit `feat: csv and folder naming utilities`.

### Task 3: Signal utilities

**Files:** Create `src/core/signal.js`; Test `tests/signal.test.js`

**Interfaces:**
- Produces:
  - `makeGrid(duration, hz) → number[]`: `i/hz` for `i = 0 .. floor(duration*hz)`.
  - `resampleLinear(srcT, srcV, gridT, maxGapS = Infinity) → number[]`: NaN outside the source range, across NaN neighbours, or where the bracketing samples are more than `maxGapS` apart.
  - `fillShortGaps(v, maxGapSamples) → number[]`: linear fill of interior NaN runs of length ≤ maxGapSamples.
  - `savgol(v, window, order) → number[]`: applied per contiguous non-NaN run; runs shorter than the window are copied unchanged.
  - `derivative(v, hz) → number[]`: central difference, one-sided at run ends; NaN where neighbours are NaN.
  - `median(v)` and `percentile(v, p)`: both ignore NaN; NaN if empty.
  - `pearson(a, b, mask?) → number`: NaN if fewer than 3 valid pairs or zero variance.
  - `xcorrLag(a, b, hz, maxLagS, mask?) → {r:number, lag:number}`: maximizes `pearson(a[t], b[t−k])` over `k ∈ [−K, K]`, `K = round(maxLagS·hz)`; `lag = k/hz`; parabolic refinement on r; returns `{r:NaN, lag:NaN}` if nothing is valid.
  - `autocorrPeak(v, minLag, maxLag) → {lag:number, r:number}` (lags in samples, NaN-aware).
  - `rollingMedian(v, window)`.
  - `circularStats(phases01: number[]) → {R:number, meanDeg:number}`: meanDeg in (−180, 180].

- [ ] **Step 1: Write failing tests** (one `test()` each):
  - `makeGrid(1, 30).length === 31`.
  - `resampleLinear([0,1],[0,10],[0.5])` → `[5]`; source gap 0.5 s with `maxGapS = 0.2` → NaN inside the gap.
  - `fillShortGaps([0,NaN,NaN,3], 2)` → `[0,1,2,3]`; with `maxGapSamples = 1` the NaNs stay.
  - `savgol` of a quadratic (window 7, order 2) is exact to 1e-9.
  - `derivative` of `sin(2πt)` at 30 Hz is within 0.05 of `2π·cos`.
  - `xcorrLag(a, b, 30, 0.5)` with `a[t] = b[t − 3]` (a lags b by 0.1 s) → `lag ≈ +0.1 ± 0.01`, `r > 0.95`.
  - `circularStats([0.1,0.1,0.1])` → `R ≈ 1`, `meanDeg ≈ 36`; uniform phases → `R < 0.1`; `[0.9]` → `meanDeg ≈ −36`.
  - `autocorrPeak` of a period-15 sine → `lag = 15`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: signal processing utilities`.

### Task 4: Target selection and pose preprocessing

**Files:** Create `src/core/pose-select.js`, `src/core/pose-preprocess.js`; Test `tests/pose.test.js`, `tests/helpers/synth.js`

**Interfaces:**
- Consumes: `JOINTS`, `CORE_JOINTS`, `FEATURE_JOINTS`, `DEFAULTS`, signal utils.
- Produces:
  - `selectTarget(detections: PoseDetection[], prevCenter: {x,y}|null, width, height) → {index:number, center:{x,y}|null}`. With no `prevCenter`, pick the largest bounding-box area in pixels. With one, pick the detection whose hip-center pixel position is nearest to `prevCenter`. Return `index = -1` for an empty list.
  - `preprocessPoses(frames: PoseFrame[], info: VideoInfo, cfg = DEFAULTS) → {grid: Table, stats:{low_conf_ratio, segments}}`. Grid columns: `t`, `segment`, `low_conf`; for each FEATURE_JOINT `j`: `j_ax`, `j_ay` (absolute pixel coords ÷ segment torso length) and `j_x`, `j_y` (relative to hip_c, torso units). y points up: negate pixel y.
  - `tests/helpers/synth.js`: `makePoseFrames({duration, fps, width, height, fn: (t) => ({hip:[px,py], torso:px, overrides?: {jointName:[px,py]}, visibility?: number})})` builds plausible 33-landmark frames.
- Algorithm (decided):
  1. Pixel coords: `x·width`, `y·height` (fixes portrait aspect).
  2. A frame is valid if detected and min visibility over CORE_JOINTS ≥ `vis_threshold`.
  3. A new segment starts when hip_c pixel speed between consecutive valid frames exceeds `cut_jump_torso_per_s × torso_px`.
  4. Torso length per segment = median over valid frames of the distance from the shoulder midpoint to the hip midpoint (px).
  5. Resample each column to the 30 Hz grid over `[0, info.duration]`, with `resampleLinear(maxGapS = 2/grid_hz)` inside a segment, never across segments.
  6. `fillShortGaps(round(max_interp_gap_s·grid_hz))`.
  7. `low_conf = 1` wherever any FEATURE_JOINT column is still NaN; a grid point takes the segment of its nearest valid source frame.

- [ ] **Step 1: Write failing tests**
  - `selectTarget`: two people (areas 100 and 400 px²) with no prev → picks the 400 one; next frame the small one moved near prevCenter and the big one is far → stays with the nearest.
  - Portrait 1080×1920, torso 400 px → `l_wrist_x` of a wrist 400 px right of the hip equals `1.0 ± 1e-6` (aspect respected).
  - Visibility 0.2 for 0.1 s → those grid rows are interpolated, `low_conf = 0`; for 0.5 s → `low_conf = 1` and positions NaN.
  - Hip jumps 600 px in one frame (torso 300) → `stats.segments === 2`; each segment's scale uses its own torso.
  - No person detected at all → every row `low_conf = 1`, `stats.low_conf_ratio === 1`, no throw.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: target selection and pose preprocessing`.

### Task 5: Dance features, hits, body tempo

**Files:** Create `src/core/dance-features.js`; Test `tests/dance.test.js`

**Interfaces:**
- Consumes: `preprocessPoses` output, signal utils.
- Produces: `computeDanceFeatures({grid, stats}, cfg = DEFAULTS) → DanceResult`. It adds to `grid`, per FEATURE_JOINT `j`: `j_speed`, `j_accel`, `j_jerk` (magnitudes, torso/s, /s², /s³, from savgol-smoothed `j_ax/j_ay`; NaN where `low_conf`). Plus:
  - `body_speed` = mean of the 10 speeds
  - `motion_energy` = sum of the squared speeds
  - `extension` = mean distance of l/r wrist and l/r ankle from hip_c
  - `bounce` = `hip_c_ay − rollingMedian(hip_c_ay, bounce_median_s·hz)`

  Also `hits` (from `detectHits`), `tempo` (Table `t`, `body_tempo_bpm`), `stats`.
- `detectHits(t, bodySpeed, cfg) → {t, strength}[]`. A hit is a local minimum i of body_speed with all of:
  - `prePeak = max(body_speed in [t_i − hit_pre_window_s, t_i))` ≥ `percentile(body_speed, hit_peak_percentile)`
  - `prePeak − s_i ≥ hit_min_drop_ratio·prePeak`
  - more than `hit_min_interval_s` after the previous hit (keep the stronger one)

  `strength = prePeak − s_i`. NaN neighbourhoods are skipped.
- `bodyTempo(t, energy, cfg) → Table`: windows of `tempo_window_s` every `tempo_hop_s`; `autocorrPeak` over lags `[min, max]_period_s·hz`; `bpm = 60/(lag/hz)`; NaN if the window is > 50% NaN or r < 0.1.

- [ ] **Step 1: Write failing tests** (using synth frames):
  - A wrist moving 1 torso/s to the right at constant speed → `r_wrist_speed ≈ 1 ± 0.05` away from the edges.
  - Move-then-freeze every 0.5 s (0.3 s moving, 0.2 s still) → hits found within ±1 frame of each freeze onset; count = number of cycles ± 1.
  - Whole body bobbing vertically as a 1 Hz sinusoid (energy ∝ cos², so its period is 0.5 s) → median `body_tempo_bpm ≈ 120 ± 3`.
  - All low_conf → `hits = []`, all tempo NaN, no throw.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: dance features, hit detection, body tempo`.

### Task 6: Audio analysis (essentia) and music-file alignment

**Files:** Create `src/audio/audio-analysis.js`, `src/core/align.js`, `src/audio/essentia-loader.js`, `tests/helpers/essentia-node.js`; Test `tests/audio.test.js`, `tests/align.test.js`; extend `tests/helpers/synth.js` with `clickTrack({bpm, seconds, sr=44100, leadSilence=0})` (kick: 60 Hz sine burst 80 ms; hat: noise burst 20 ms on off-beats).

**Interfaces:**
- Produces:
  - `analyzeAudio(essentia, mono44k: Float32Array, cfg = DEFAULTS) → Omit<AudioResult,'source'|'alignOffset'|'alignR'>`. Times are on the signal's own timeline. Frames: 30 Hz rows from `FrameGenerator(frame 2048, hop 1470)`, row i at t = i·1470/44100.
    - From essentia `Windowing('hann')`, `Spectrum`, `SpectralPeaks` → `HPCP` (12 bins → `chroma_0..11`).
    - In JS from the magnitude spectrum: `rms` (time-domain frame), `low` (energy < 150 Hz), `high` (energy > 4000 Hz), `centroid` (Hz), `onset` (half-wave-rectified spectral flux).
    - `music_active = rms ≥ silence_rel_rms × median(rms)`.
    - Whole signal: `RhythmExtractor2013(method 'multifeature')` → bpm, `beats` = ticks, beatConfidence; `KeyExtractor` → key/scale/strength.
    - Fewer than 4 ticks or a signal < 5 s → `bpm = null`, `beats = []`, `beatConfidence = null`; no throw. Free every essentia vector (`.delete()`).
  - `onsetEnvelope(essentia, mono44k, hz) → number[]`: the same flux, at hop `44100/hz`.
  - `alignOffset(envRec: number[], envMusic: number[], hz: number) → {offset:number, r:number}`. Video time `v = musicTime + offset`. Coarse pass: envelopes block-averaged to 10 Hz, full lag search. Fine pass: original hz, ±0.2 s around the coarse best, parabolic refinement. r = Pearson at the best lag over the overlap.
  - `loadEssentia() → Promise<Essentia>` (browser; imports `node_modules/essentia.js/dist/essentia-wasm.es.js` and `essentia.js-core.es.js`). `tests/helpers/essentia-node.js` exports `getEssentia()` built from the package's Node entry (`import pkg from 'essentia.js'; new pkg.Essentia(pkg.EssentiaWASM)`). Confirm the actual export shape in `node_modules/essentia.js` before writing either.

- [ ] **Step 1: Write failing tests**
  - 120 BPM click track, 30 s → `bpm` within 120 ± 1; median beat interval 0.5 ± 0.01; `frames.t.length === floor(30·30) ± 1`; `low` is higher on beat frames than off-beat frames.
  - Same track with 3 s leading silence → `music_active` is 0 for rows with t < 2.9 and 1 for t > 3.5.
  - 3 s of white noise → `bpm === null` or beats < 4 handled; no throw.
  - `alignOffset`: recording = music delayed 2.37 s + noise at SNR 10 dB → offset 2.37 ± 0.01, r > 0.5; unrelated noise → r < 0.3.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: essentia audio analysis and music alignment`.

### Task 7: Beats, sync metrics, recompute

**Files:** Create `src/core/beats.js`, `src/core/sync-metrics.js`, `src/core/recompute.js`; Test `tests/recompute.test.js`

**Interfaces:**
- Consumes: DanceResult, AudioResult, Meta, Settings, signal utils.
- Produces:
  - `applyAudioOffset(audio, offsetMs, gridT) → {beats:number[], frames:Table}`. Beats shift by +offset. Frame columns are resampled to `gridT` from times `t + offset`. Beats where `music_active` (at the shifted time) is 0 are dropped.
  - `labelBeats(beats, downbeatTime: number|null, sectionBeats) → {t, beat_index, bar, beat_in_bar, section}[]`. `i0` = index of the beat nearest `downbeatTime` (or 0). `bar = floor((i−i0)/4)+1`, `beat_in_bar = mod(i−i0, 4)+1`, `section = floor((i−i0)/sectionBeats)` (negative before the downbeat).
  - `hitBeatStats(hits, beats, includeHalf) → {rows, summary:{hit_count, hit_offset_mean_ms, hit_offset_sd_ms, hit_within_50ms_ratio, hit_within_100ms_ratio, hit_phase_R, hit_phase_mean_deg}}`
  - `tempoRatio(bodyBpm, bpm) → {tempo_ratio, tempo_ratio_nearest, tempo_ratio_dev}` (nearest of [0.25, 0.5, 1, 2, 4] in log space; dev = ratio/nearest − 1)
  - `energyXcorr(grid, audioFrames, mask, cfg) → {xcorr_energy_rms_r, _lag_ms, xcorr_energy_onset_r, _lag_ms, xcorr_energy_low_r, _lag_ms}`
  - `recompute({dance, audio, meta, settings, videoInfo, versions}) → Result`
    - `frames` rows: grid + corrected audio columns + `excluded` (= low_conf ∨ ¬music_active).
    - `beats` rows: label fields + per-beat (window [t_k, t_{k+1})) `motion_energy_mean`, `body_speed_max`, `extension_mean`, `rms_mean`, `low_mean`, `onset_mean`, `hit` (0/1), `hit_offset_ms`.
    - `hits` rows: `t`, `strength`, `nearest_beat_t`, `offset_ms`, `phase`, `bar`, `beat_in_bar`, `excluded`.
    - `sections` rows: `section`, `start_t`, `end_t`, `n_beats`, means and variances of motion_energy/body_speed/extension/rms/low/onset, section xcorr r/lag (energy vs rms), `hit_count`, `hit_offset_mean_ms`. Only sections ≥ 0.
    - `summary` (nested, see spec §10): `meta`, `video`, `mode`, `settings`, `versions`, `audio`{source, bpm, beat_confidence, key, scale, align_offset_s, align_r, align_warning}, `dance`{low_conf_ratio, excluded_ratio, segments, hit_count, body_tempo_bpm (median)}, `sync`{all metrics above + section_energy_rms_corr}, `downbeat_time_used`, `audio_offset_ms`.

    Unavailable metrics → `null` (not NaN) in summary. Excluded hits (in low_conf or inactive music) are reported but left out of the stats.

- [ ] **Step 1: Write failing tests** (hand-built DanceResult/AudioResult; no essentia):
  - Beats every 0.5 s, hits at beat + 30 ms → `hit_offset_mean_ms ≈ 30`, `hit_within_50ms_ratio = 1`, `hit_phase_R > 0.99`, `hit_phase_mean_deg ≈ 21.6`.
  - Same with `meta.audio_offset_ms = 30` → `hit_offset_mean_ms ≈ 0`.
  - `downbeat_time = 1.0` with beats from 0.0 → beat at 1.0 has `bar = 1, beat_in_bar = 1`, beat at 0.5 has `bar = 0, beat_in_bar = 4`; sections hold 16 beats; no section < 0 in output.
  - motion_energy = rms delayed 0.1 s → `xcorr_energy_rms_lag_ms ≈ 100 ± 34`, `r > 0.9`.
  - `tempoRatio(60, 120)` → `{0.5, 0.5, 0}`.
  - Beats during `music_active = 0` are dropped; hits inside a low_conf span have `excluded = 1` and do not count.
  - `bpm = null`, `beats = []`, and all dance NaN → `recompute` still returns every table (possibly empty) and summary metrics are `null`; `JSON.stringify(summary)` has no `NaN`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: beat labelling, sync metrics, recompute`.

### Task 8: Output sinks and result files

**Files:** Create `src/io/sinks.js`, `src/io/results.js`; Test `tests/results.test.js`

**Interfaces:**
- Produces:
  - Sink interface `{writeText(path, text): Promise<void>, readText(path): Promise<string|null>, listDirs(): Promise<string[]>}`.
  - `MemorySink` (Map-backed; for tests).
  - `DirSink(dirHandle)` (File System Access; creates subdirectories).
  - `ZipSink` with `flush(zipName)` (fflate `zipSync`, triggers a download; `listDirs` returns `[]`).
  - `landmarkRows(frames: PoseFrame[]) → object[]`: columns `t, detected, num_poses, target_index`, then for i in 0..32 `img{i}_x, _y, _z, _vis, _pres`, `world{i}_x, _y, _z, _vis`.
  - `writeResult(sink, folder, {result, landmarks, dance, audio, meta})` writes `folder/` + `landmarks_raw.csv`, `frames.csv`, `beats.csv`, `hits.csv`, `sections.csv`, `summary.json`, `dance.json`, `audio.json`, `meta.json`. JSON writes NaN as null; `dance.json`/`audio.json` must round-trip so that `recompute` on loaded data gives identical CSVs.
  - `loadResult(sink, folder) → {dance, audio, meta, summary, landmarks: object[]}`.
  - `rebuildIndex(sink)`: reads every `*/summary.json` and writes `all_videos_summary.csv`, one row per video, nested keys flattened with `_` (e.g. `meta_title`, `sync_hit_offset_mean_ms`), excluding `settings_*` and `versions_*`, rows sorted by folder.
  - `hasResult(sink, folder) → Promise<boolean>`: true if `summary.json` exists.

- [ ] **Step 1: Write failing tests** (MemorySink):
  - After `writeResult`, all 9 files exist.
  - `loadResult` then `recompute` gives `toCSV` output byte-identical to the originally written CSVs.
  - `rebuildIndex` over two folders (one titled `'恋, ダンス'`) gives 2 rows that parse back correctly.
  - `hasResult` is true/false as expected.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: result writing, loading and index`.

### Task 9: Browser pipeline — decode, rotation, pose, analyze-video, smoke page

**Files:** Create `src/video/rotation.js`, `src/video/frame-source.js`, `src/video/pose-runner.js`, `src/audio/audio-decode.js`, `src/pipeline/analyze-video.js`, `dev/smoke.html`, `index.html` (import map only for now); Test `tests/rotation.test.js`

**Interfaces:**
- Produces:
  - `rotationFromMatrix(matrix: number[9]) → 0|90|180|270` (mp4box `tkhd` matrix, 16.16 fixed point).
  - `uprightSize(w, h, rot) → {width, height}`.
  - `class UnsupportedVideoError extends Error` (Japanese message: 「この動画形式はブラウザで読み込めません。H.264 の mp4 に変換してください（README 参照）」).
  - `probeVideo(file) → Promise<VideoInfo>`.
  - `async function* exactFrames(file, info) → AsyncGenerator<{t:number, image:OffscreenCanvas}>`:
    - mp4box demux; `VideoDecoder` configured with the avcC/hvcC description; `isConfigSupported` false → throw UnsupportedVideoError.
    - Yields every frame in presentation order. t = timestamp/1e6 relative to the first frame.
    - Each frame is drawn rotated into a reused OffscreenCanvas sized `uprightSize`; the VideoFrame is closed immediately.
    - Backpressure: keep `decodeQueueSize` ≤ 8.
  - `async function* previewFrames(videoEl) → AsyncGenerator<{t, image:HTMLVideoElement}>`: muted 1× playback, rVFC `mediaTime`.
  - `createPoseRunner({model, delegate}) → Promise<{detect(image, tMs): PoseDetection[], close()}>`: `FilesetResolver.forVisionTasks('/node_modules/@mediapipe/tasks-vision/wasm')`, `modelAssetPath: '/models/pose_landmarker_{model}.task'`, `runningMode 'VIDEO'`, `numPoses 3`.
  - `decodeToMono44k(arrayBuffer) → Promise<Float32Array>`: `decodeAudioData`, then `OfflineAudioContext(1, …, 44100)`.
  - `analyzeVideo({file, musicFile|null, meta, settings, essentia, onProgress(p:{stage:string, ratio:number}), signal: AbortSignal}) → Promise<{result, landmarks, dance, audio, videoInfo}>`:
    1. probe
    2. audio: video track, plus the music file if given. Align with `onsetEnvelope` at 100 Hz + `alignOffset`, analyze the music, shift all times by `offset`, `source = 'file'`; `align_warning` if r < 0.3.
    3. frames (exact or preview), with `selectTarget` per frame
    4. `preprocessPoses` → `computeDanceFeatures`
    5. `recompute`

    Progress stages: `'音声解析'`, `'骨格検出'`, `'特徴量計算'`. Abort throws `AbortError`.
  - `dev/smoke.html`: pick a video file and run `analyzeVideo` twice with CPU delegate, exact mode, lite model. Print summary JSON, the SHA-256 of each CSV for both runs, and `IDENTICAL` or `DIFFERENT`.

- [ ] **Step 1: Write failing test** `tests/rotation.test.js`:
  - identity matrix → 0
  - `[0,65536,0,-65536,0,0,0,0,1073741824]` → 90
  - 180 and 270 matrices → 180 and 270
  - `uprightSize(1920,1080,90)` → `{width:1080, height:1920}`
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement rotation.js → PASS.
- [ ] **Step 4:** Implement the remaining browser modules and the smoke page. Add the import map to `index.html` and `dev/smoke.html`, mapping `mp4box`, `fflate`, `uplot`, `@mediapipe/tasks-vision` to their `node_modules` ESM entry files (check each package's `exports`/`module` field).
- [ ] **Step 5: Smoke-verify in Chrome** (`npm run serve`, open `http://localhost:8000/dev/smoke.html`) with the user's short sample clip in `samples/`. If none is there, ask the user for one (portrait phone clip, ≤ 20 s). Expected:
  - the console has no errors
  - summary has a non-null bpm for a music clip
  - `low_conf_ratio < 0.2` for a clear full-body clip
  - `IDENTICAL` for both runs
  - on a portrait clip, the overlay check (draw landmarks of frame 0 on the canvas in the smoke page) shows the skeleton upright on the person

  An HEVC/.mov file shows the UnsupportedVideoError message.
- [ ] **Step 6:** Commit `feat: browser decode, pose runner and analyze pipeline`.

### Task 10: 分析 (batch) tab

**Files:** Create `src/ui/batch-view.js`, `src/main.js`, `styles.css`; Modify `index.html`

**Interfaces:**
- Consumes: `analyzeVideo`, `DirSink`, `ZipSink`, `writeResult`, `rebuildIndex`, `hasResult`, `sanitizeName`, `uniqueName`, `loadEssentia`.
- Produces: `mountBatchView(root, {onResult(folder, payload)})`; `payload` = the `analyzeVideo` return plus `{sink, folder}` (consumed by the viewer for 「直前の結果を開く」).

Behavior (decided):
- 「出力フォルダを選ぶ」 → `showDirectoryPicker({mode:'readwrite'})`. Without the API: banner 「このブラウザではフォルダ保存ができないため、動画ごとに ZIP をダウンロードします」 and use ZipSink.
- Drop zone and file input (multiple, video/*) add rows. Each row has:
  - status
  - 曲名, ジャンル, 踊り手, 自分/他人 (select), テイク, 出典 (self/web select), メモ
  - 音楽ファイル (file input, optional)
  - ずれ補正(ms) (number, default 0)
  - 1拍目(秒) (number, blank = auto)
  - remove button
- 「選択行に一括適用」 copies the selected row's 曲名/ジャンル/踊り手/自分他人/出典 to all checked rows.
- Settings: モード (正確・全フレーム = exact, default / 高速プレビュー = preview, with the note 「結果は再現しません」), モデル (heavy default), 計算 (GPU default / CPU), 「出力済みはスキップ」 (checked).
- 開始/停止. Videos run sequentially; folder = `uniqueName(sanitizeName(file.name), existing dirs)`. Skip when `hasResult` and the skip box is checked. On error: row status 「エラー: <message>」 and continue. After each success: `writeResult`, then `rebuildIndex` (DirSink) or `flush` (ZipSink).
- Progress: per-row bar (stage + %), overall n/N, plus the note 「処理中はこのタブを前面に表示したままにしてください。PC がスリープしないようにしてください」.

- [ ] **Step 1:** Implement.
- [ ] **Step 2: Manual verify in Chrome.** Queue 2 sample videos, one with a music file. Expected:
  - 2 subfolders with 9 files each, plus `all_videos_summary.csv`, which opens in Excel with correct Japanese
  - re-running with skip on → both 「スキップ」
  - a renamed `.txt` file queued as video → error row; the next video still runs
- [ ] **Step 3:** Commit `feat: batch analysis tab`.

### Task 11: 振り返り (viewer) tab

**Files:** Create `src/ui/viewer-view.js`, `src/ui/charts.js`, `src/ui/overlay.js`; Modify `src/main.js`, `index.html`, `styles.css`

**Interfaces:**
- Consumes: `loadResult`, `recompute`, `writeResult`, `rebuildIndex`, `toCSV`, `JOINTS`.
- Produces:
  - `mountViewerView(root)` with `open({sink, folder, videoFile})`.
  - `createCharts(el, {frames, beats, hits}, {onSeek(t)}) → {setTime(t), update(data), destroy()}`.
  - `drawSkeleton(ctx, landmarksRow, videoInfo, displayRect)`.

Behavior (decided):
- Open from:
  - 「直前の結果を開く」 (from the batch tab's `onResult`)
  - 「フォルダから開く」: pick the result subfolder and the video file. The folder name is matched; warn if `summary.video.file` differs from the chosen video's name.
- Layout per spec §11. Video with a canvas overlay of the target skeleton (nearest landmarks row by t). Low_conf frames are drawn grey.
- uPlot charts:
  1. `motion_energy`
  2. `rms` + `onset` (normalized to max 1)

  Both share x-axis sync, a playhead line, vertical beat lines (bar starts thicker) and hit dots. Clicking a chart seeks the video. Use `requestVideoFrameCallback` to drive `setTime`.
- 現在値パネル at the playhead: bar:beat, motion_energy, body_speed, l/r wrist speed, extension, rms, onset, low_conf.
- サマリー: `summary.sync`, `summary.audio`, `summary.dance` as a table (null → 「—」), with `align_warning` shown in red.
- Correction controls:
  - ずれ補正(ms) input
  - 「再生位置に一番近い拍を1拍目にする」 button (seek by clicking a beat line, then press it — this replaces the spec's click-on-line idea with click-to-seek + button)
  - 「再計算して保存」: updates meta, runs `recompute`, `writeResult` to the same folder (DirSink) and `rebuildIndex`, then redraws. No video re-processing.

- [ ] **Step 1:** Implement.
- [ ] **Step 2: Manual verify in Chrome** on a result from Task 10. Expected:
  - the playhead and current values follow playback
  - clicking a chart seeks
  - setting ずれ補正 = 50 and recomputing shifts `hit_offset_mean_ms` by −50 and rewrites `summary.json` and `all_videos_summary.csv`
  - setting the downbeat relabels bar lines
- [ ] **Step 3:** Commit `feat: review viewer tab`.

### Task 12: README and end-to-end check

**Files:** Create `README.md`

- [ ] **Step 1:** README (Japanese):
  - purpose
  - requirements (Node 22, Chrome/Edge)
  - setup: `npm install`, `npm run models`, `npm run serve`, then open `http://localhost:8000`
  - recording tips (fixed camera, full body, music from a speaker or attach the original file)
  - HEVC conversion: `ffmpeg -i in.mov -c:v libx264 -crf 18 -c:a aac out.mp4`
  - output files and every column group
  - sign conventions (Global Constraints)
  - reproducibility notes (exact + CPU = identical; GPU may differ slightly; preview mode is not reproducible)
  - license AGPL-3.0
- [ ] **Step 2:** Run `npm test` → all PASS. Run the smoke page once more → `IDENTICAL`.
- [ ] **Step 3:** Commit `docs: README`.
