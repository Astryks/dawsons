// Playing instruments live, turning what was played (or written for you) into
// audio. No DOM in here.

import { renderOffline } from "../vendor/smplr-1.1.0.mjs";
import { loadInstrument, normalize } from "../maker/render.js";
import { writeIdeas, arrange, degreeToMidi, mulberry32 } from "../maker/composer.js";
import { getCtx, getMaster, loadSample } from "../../studio/js/audio.js";

// Pads sit on the home row so a child can drum with two hands.
export const PADS = [
  { id: "kick", name: "Kick", emoji: "🦶", path: "lm2/kick", key: "a", color: "coral" },
  { id: "snare", name: "Snare", emoji: "🥁", path: "lm2/snare-m", key: "s", color: "blue" },
  { id: "clap", name: "Clap", emoji: "👏", path: "lm2/clap", key: "d", color: "violet" },
  { id: "hat", name: "Hat", emoji: "🎩", path: "lm2/hhclosed", key: "f", color: "teal" },
  { id: "open", name: "Open hat", emoji: "💨", path: "lm2/hhopen", key: "g", color: "sun" },
  { id: "tom", name: "Tom", emoji: "🛢️", path: "sonicpi/drum_tom_mid_hard", key: "h", color: "pink" },
  { id: "crash", name: "Cymbal", emoji: "💥", path: "sonicpi/drum_cymbal_hard", key: "j", color: "coral" },
  { id: "cowbell", name: "Cowbell", emoji: "🐮", path: "sonicpi/drum_cowbell", key: "k", color: "blue" },
];

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (midi) => NAMES[((midi % 12) + 12) % 12];

// The keys to show. "Easy" leaves only notes that sound good together.
export function keysFor(inst, { easy, tonic = 0, scale = "major", octave = 0 }) {
  const middle = Math.round((inst.low + inst.high) / 2);
  const base = tonic + 12 * Math.floor((middle - tonic) / 12) + 12 * octave;
  if (easy) {
    const steps = scale === "minor" ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9];
    return "asdfghjkl;".split("").map((key, i) => ({ key, midi: base + steps[i % 5] + 12 * Math.floor(i / 5), black: false }));
  }
  const c = 12 * Math.floor(middle / 12) + 12 * octave;
  return "awsedftgyhujkolp;".split("").map((key, i) => ({ key, midi: c + i, black: [1, 3, 6, 8, 10].includes(i % 12) }));
}

// ---------------------------------------------------------------- live

const live = new Map();
export function loadLive(inst) {
  if (!live.has(inst.id)) {
    const ready =
      inst.id === "drums"
        ? Promise.all(PADS.map((p) => loadSample(p.path))).then((buffers) => ({
            play(id) {
              const src = getCtx().createBufferSource();
              src.buffer = buffers[PADS.findIndex((p) => p.id === id)];
              src.connect(getMaster());
              src.start();
              return () => {};
            },
          }))
        : loadInstrument(getCtx(), inst.id, getMaster()).then((player) => ({
            play: (midi) => player.start({ note: midi, velocity: 100 }),
          }));
    ready.catch(() => live.delete(inst.id));
    live.set(inst.id, ready);
  }
  return live.get(inst.id);
}

export function clickAt(time, accent) {
  const ctx = getCtx();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = accent ? 1500 : 1000;
  gain.gain.setValueAtTime(0.3, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.06);
  osc.connect(gain).connect(getMaster());
  osc.start(time);
  osc.stop(time + 0.07);
}

// ---------------------------------------------------------------- rendering

// notes: [{ t, dur, midi, vel }] or, for drums, [{ t, pad, vel }]
export async function renderNotes(inst, notes, length) {
  if (inst.id === "drums") {
    const buffers = {};
    for (const n of notes) buffers[n.pad] ||= await loadSample(PADS.find((p) => p.id === n.pad).path);
    const ctx = new OfflineAudioContext(2, Math.ceil(length * 44100), 44100);
    for (const n of notes) {
      const src = ctx.createBufferSource();
      src.buffer = buffers[n.pad];
      const gain = ctx.createGain();
      gain.gain.value = (n.vel ?? 0.9) * (n.pad === "hat" || n.pad === "open" ? 0.45 : 0.9);
      src.connect(gain).connect(ctx.destination);
      src.start(n.t);
    }
    return normalize(await ctx.startRendering());
  }
  // Move by whole octaves until the part sits where this instrument plays.
  const sorted = notes.map((n) => n.midi).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const inRange = median >= inst.low && median <= inst.high;
  const shift = inRange ? 0 : Math.round(((inst.low + inst.high) / 2 - median) / 12) * 12;
  let failed = false;
  const result = await renderOffline(
    async (ctx) => {
      try {
        const player = await loadInstrument(ctx, inst.id, ctx.destination);
        for (const n of notes) {
          player.start({ note: n.midi + shift, velocity: Math.round((n.vel ?? 0.8) * 127), time: n.t, duration: n.dur });
        }
      } catch {
        failed = true;
      }
    },
    { sampleRate: 44100, channels: 2, duration: length },
  );
  if (failed) throw new Error("That instrument didn't download. Check the internet and try again.");
  return normalize(result.audioBuffer);
}

// ---------------------------------------------------------------- written for you

const ROLE_OF = { tune: "lead", chords: "chords", bass: "bass", beat: "drums" };
const PAD_OF = { kick: "kick", snare: "snare", clap: "clap", hat: "hat", shaker: "hat", ohh: "open", ride: "open", tom: "tom" };

const BEATS = [
  { kick: [0, 8, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  { kick: [0, 4, 8, 12], clap: [4, 12], open: [2, 6, 10, 14] },
  { kick: [0, 7, 8], clap: [4, 12], hat: [0, 4, 6, 8, 12, 14] },
];

// If "Make me a song" set the style, follow its chords exactly; otherwise loop
// a familiar four-chord pattern under whatever is already there.
export function makePart(role, { spec, bpm, songEnd, seed }) {
  if (spec) {
    const song = arrange(spec, writeIdeas(spec), { length: "short" });
    const events = song.events[ROLE_OF[role]];
    if (events.length) {
      const notes =
        role === "beat"
          ? events.map((e) => ({ t: e.t, pad: PAD_OF[e.drum] || "hat", vel: e.vel }))
          : events.map((e) => ({ t: e.t, dur: e.dur, midi: e.midi, vel: e.vel }));
      return { notes, length: song.duration };
    }
  }
  const rng = mulberry32(seed);
  const step = 60 / bpm / 4;
  const bar = step * 16;
  const bars = Math.min(16, Math.max(4, Math.ceil(songEnd / bar / 4) * 4 || 4));
  const notes = [];
  const progression = [0, 4, 5, 3];
  const beat = BEATS[Math.floor(rng() * BEATS.length)];
  const rhythm = [[0, 4], [4, 2], [6, 2], [8, 4], [12, 4]];
  let motif = [];
  for (let i = 0; i < bars; i++) {
    const at = i * bar;
    const degree = progression[i % 4];
    if (role === "beat") {
      for (const [pad, steps] of Object.entries(beat)) for (const s of steps) notes.push({ t: at + s * step, pad, vel: s % 4 ? 0.7 : 1 });
    } else if (role === "chords") {
      [0, 2, 4].forEach((n, k) => notes.push({ t: at + k * 0.015, dur: bar * 0.95, midi: degreeToMidi(degree + n, 0, "major", 60), vel: 0.6 }));
    } else if (role === "bass") {
      for (const s of [0, 6, 8]) notes.push({ t: at + s * step, dur: step * (s === 6 ? 2 : 5), midi: degreeToMidi(degree, 0, "major", 36), vel: 0.9 });
    } else {
      // A two-bar tune that comes back, so it sounds like a melody.
      if (i < 2) {
        let previous = degree + 4;
        motif[i] = rhythm.map(([s, len]) => {
          previous = s % 8 === 0 ? degree + [0, 2, 4, 7][Math.floor(rng() * 4)] : previous + [-1, 1, -2, 2][Math.floor(rng() * 4)];
          return { s, len, offset: previous - degree };
        });
      }
      for (const n of motif[i % 2]) notes.push({ t: at + n.s * step, dur: n.len * step * 0.95, midi: degreeToMidi(degree + n.offset, 0, "major", 60), vel: 0.8 });
    }
  }
  return { notes, length: bars * bar };
}
