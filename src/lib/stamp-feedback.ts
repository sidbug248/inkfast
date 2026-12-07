// The stamp's sound and haptic tap. Sound is synthesized, so there is no audio file to ship.
// Both are optional. Browsers can't read system sound settings, so sound starts off.

/** Call during the click, because browsers only allow audio that starts from a person's action. */
export function prepareAudio(): AudioContext | null {
  try {
    const context = new AudioContext();
    void context.resume();
    return context;
  } catch {
    return null;
  }
}

function noiseBuffer(context: AudioContext, seconds: number) {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function burst(context: AudioContext, at: number, seconds: number, type: BiquadFilterType, frequency: number, level: number) {
  const source = context.createBufferSource();
  source.buffer = noiseBuffer(context, seconds);
  const filter = context.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = frequency;
  const gain = context.createGain();
  gain.gain.setValueAtTime(level, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + seconds);
  source.connect(filter).connect(gain).connect(context.destination);
  source.start(at);
}

/** A heavy ka-chunk: a small mechanical click, a low thud that lands with the seal, and the desk's wooden knock under it. */
export function playStampSound(context: AudioContext, delaySeconds: number) {
  const hit = context.currentTime + Math.max(delaySeconds, 0.04);
  burst(context, hit - 0.04, 0.03, "bandpass", 2400, 0.14);
  burst(context, hit, 0.09, "lowpass", 600, 0.5);

  const body = context.createOscillator();
  body.type = "sine";
  body.frequency.setValueAtTime(120, hit);
  body.frequency.exponentialRampToValueAtTime(42, hit + 0.18);
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.85, hit);
  gain.gain.exponentialRampToValueAtTime(0.001, hit + 0.3);
  body.connect(gain).connect(context.destination);
  body.start(hit);
  body.stop(hit + 0.32);

  const knock = context.createOscillator();
  knock.type = "triangle";
  knock.frequency.setValueAtTime(190, hit + 0.01);
  knock.frequency.exponentialRampToValueAtTime(90, hit + 0.08);
  const knockGain = context.createGain();
  knockGain.gain.setValueAtTime(0.35, hit + 0.01);
  knockGain.gain.exponentialRampToValueAtTime(0.001, hit + 0.12);
  knock.connect(knockGain).connect(context.destination);
  knock.start(hit + 0.01);
  knock.stop(hit + 0.14);
  window.setTimeout(() => void context.close(), (delaySeconds + 0.7) * 1000);
}

/** A register printing a line at a time: a dozen short stepper-motor bursts, about a second in all. */
export function playPrintSound(context: AudioContext) {
  const start = context.currentTime;
  for (let i = 0; i < 13; i += 1) burst(context, start + i * 0.078, 0.05, "bandpass", 1600 + (i % 3) * 180, 0.06);
  window.setTimeout(() => void context.close(), 1600);
}

/** A ticket dropping onto the spike: one short, dry tick. */
export function playTickSound(context: AudioContext) {
  const at = context.currentTime;
  burst(context, at, 0.04, "highpass", 3000, 0.18);
  burst(context, at + 0.005, 0.06, "lowpass", 900, 0.25);
  window.setTimeout(() => void context.close(), 400);
}

/** Paper being smoothed flat: two soft brushes of filtered noise, about a second. */
export function playRustleSound(context: AudioContext) {
  const at = context.currentTime;
  burst(context, at, 0.5, "bandpass", 3200, 0.07);
  burst(context, at + 0.25, 0.45, "bandpass", 2200, 0.06);
  window.setTimeout(() => void context.close(), 1200);
}

/**
 * Desktop browsers offer the vibrate call with nothing to vibrate, and a laptop's touch screen can't vibrate
 * either. So this asks for a touch device whose main pointer is a finger and that has no mouse to hover with.
 */
export const canVibrate = () =>
  typeof navigator !== "undefined" &&
  typeof navigator.vibrate === "function" &&
  navigator.maxTouchPoints > 0 &&
  typeof window !== "undefined" &&
  window.matchMedia("(hover: none) and (pointer: coarse)").matches;

/** Short, short, long: the weight of the stamp in one call, where a phone can do it. */
export function tap() {
  if (canVibrate()) navigator.vibrate([30, 25, 70]);
}
