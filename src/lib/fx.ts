import confetti from 'canvas-confetti';
import { useStore } from './store.ts';

const YES = '#C8F135';
const NO = '#FF4F8B';
const PARTY = ['#C8F135', '#FF4F8B', '#FF8A2A', '#FFD23F', '#8FB8FF', '#F5EFE2'];

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function burst(side: 'yes' | 'no', origin?: { x: number; y: number }) {
  if (reduced()) return;
  confetti({ particleCount: 70, spread: 70, startVelocity: 38, ticks: 140, scalar: 0.9, origin: origin ?? { x: 0.5, y: 0.7 }, colors: side === 'yes' ? [YES, '#F5EFE2', '#FFD23F'] : [NO, '#F5EFE2', '#FF8A2A'], disableForReducedMotion: true, zIndex: 450 });
}

export function party() {
  if (reduced()) return;
  const end = Date.now() + 900;
  const frame = () => {
    confetti({ particleCount: 6, angle: 60, spread: 60, origin: { x: 0, y: 0.75 }, colors: PARTY, zIndex: 450 });
    confetti({ particleCount: 6, angle: 120, spread: 60, origin: { x: 1, y: 0.75 }, colors: PARTY, zIndex: 450 });
    if (Date.now() < end) requestAnimationFrame(frame);
  };
  frame();
}

export function originOf(el: Element | null): { x: number; y: number } | undefined {
  if (!el) return undefined;
  const r = el.getBoundingClientRect();
  return { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight };
}

// ---- tiny synth sound effects (no audio files) ----
let ctx: AudioContext | null = null;
function tone(freq: number, start: number, dur: number, type: OscillatorType = 'square', gain = 0.05) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, ctx.currentTime + start);
  g.gain.setValueAtTime(0, ctx.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, ctx.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + start);
  o.stop(ctx.currentTime + start + dur + 0.02);
}

export function sfx(kind: 'bet' | 'win' | 'tick' | 'pop' | 'level' | 'loss' | 'coin' | 'jackpot') {
  if (useStore.getState().muted) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    return;
  }
  switch (kind) {
    case 'bet':
      tone(520, 0, 0.08);
      tone(780, 0.07, 0.12);
      break;
    case 'win':
      [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.09, 0.18, 'triangle', 0.07));
      break;
    case 'level':
      [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.07, 0.16, 'square', 0.045));
      break;
    case 'loss':
      tone(330, 0, 0.15, 'sawtooth', 0.03);
      tone(247, 0.13, 0.25, 'sawtooth', 0.03);
      break;
    case 'tick':
      tone(1400, 0, 0.025, 'square', 0.02);
      break;
    case 'pop':
      tone(880, 0, 0.05, 'sine', 0.05);
      break;
    case 'coin':
      // short bright blip, pitch wobbles so a run of them sounds like coins, not a metronome
      tone(1800 + Math.random() * 500, 0, 0.04, 'triangle', 0.025);
      break;
    case 'jackpot':
      [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, i * 0.08, 0.22, 'triangle', 0.07));
      [1046, 1318, 1568].forEach((f, i) => tone(f, 0.5 + i * 0.05, 0.4, 'square', 0.03));
      break;
  }
}
