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
