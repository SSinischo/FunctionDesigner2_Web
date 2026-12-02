// Port of src/core/Types.h
export const Mode = Object.freeze({ Waveform: 0, Spectral: 1 });

export const kTableSize = 2048;
export const kDefaultFrames = 256;
export const kMinFrames = 16;
export const kMaxFrames = 512;
export const kMaxHarmonic = kTableSize / 2;
export const kNumMipLevels = 11;
export const kSpectralBins = 512;
export const kDrawnHarmonics = 512; // whole harmonics the user can draw (the harmonics view scrolls and zooms)
export const kHarmonicTicks = 32; // grid steps per harmonic: the finest harmonics grid is 1/32
export const kMaxHarmonicTick = kDrawnHarmonics * kHarmonicTicks;
export const kThumbHarmonics = 64; // harmonics a spectral-mode node thumbnail shows
export const kDisplaySize = 512;
export const kViewHarmonics = 512;
export const kThumbSize = 48;
export const kSweepSteps = 32;
export const kNumParamSlots = 16;

export const kFrameCountChoices = [16, 32, 64, 128, 256, 512];

export function clampFrameCount(frames) {
  let best = kDefaultFrames;
  for (const c of kFrameCountChoices) if (c <= frames) best = c;
  return frames < kMinFrames ? kMinFrames : best;
}

export function mipLevelSize(level) {
  const size = 4 * (kMaxHarmonic >> level);
  return size > kTableSize ? kTableSize : (size < 64 ? 64 : size);
}
