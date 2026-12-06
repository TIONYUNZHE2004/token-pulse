/**
 * Zero-dependency Web Audio API tactile sound synthesizer inspired by (Not Boring) Software.
 * Randomizes pitch & filter cutoff slightly per trigger so repeated clicks never sound robotic.
 */

let audioCtx: AudioContext | null = null;
let enabled = false;

export function setSoundEnabled(value: boolean): void {
  enabled = value;
}

export function isSoundEnabled(): boolean {
  return enabled;
}

function getContext(): AudioContext | null {
  if (!enabled || typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

function jitter(base: number, pct: number): number {
  return base * (1 + (Math.random() * 2 - 1) * pct);
}

/** Mechanical keycap press "thock" + crisp micro-transient */
export function playKeyClick(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;

  // 1. Short plastic body thock
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(jitter(245, 0.1), now);
  osc.frequency.exponentialRampToValueAtTime(jitter(82, 0.08), now + 0.032);
  gain.gain.setValueAtTime(0.075, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.038);

  // 2. Crisp mechanical tick burst
  const bufferSize = Math.floor(ctx.sampleRate * 0.012);
  const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
  }
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(jitter(2200, 0.16), now);
  filter.Q.setValueAtTime(2.6, now);
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.055, now);
  nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.012);
  noise.connect(filter);
  filter.connect(nGain);
  nGain.connect(ctx.destination);
  noise.start(now);
}

/** Crisp double-detent woodblock snap for switches & toggles */
export function playSwitchDetent(on: boolean): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const baseFreq = on ? 520 : 340;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(jitter(baseFreq, 0.06), now);
  osc.frequency.exponentialRampToValueAtTime(jitter(baseFreq * (on ? 1.25 : 0.78), 0.05), now + 0.045);
  gain.gain.setValueAtTime(0.08, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.06);
}

/** Warm two-note marimba/kalimba chord for Sync complete & Mark Renewed */
export function playSyncChime(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes = [jitter(440, 0.02), jitter(659.25, 0.02)];

  notes.forEach((freq, i) => {
    const start = now + i * 0.055;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.07, start);
    gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.19);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.21);
  });
}

/** Playful harmonic pop when switching Skins */
export function playSkinPop(): void {
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes = [392, 523.25, 659.25];
  notes.forEach((freq, idx) => {
    const t = now + idx * 0.042;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(jitter(freq, 0.015), t);
    gain.gain.setValueAtTime(0.055, t);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.18);
  });
}
