// Turns a recording into an instrument, a drum beat, or a funny voice.
// Everything runs in the browser; the recording is never uploaded.

import { renderOffline } from "../vendor/smplr-1.1.0.mjs";
import { detectNotes } from "../pitch.js";
import { loadInstrument, normalize } from "../maker/render.js";
import { processClipBuffer } from "../../studio/js/clipfx.js";
import { loadSample } from "../../studio/js/audio.js";
import { instrumentById } from "./catalog.js";

export const SOUNDS = [
  { id: "me", name: "My voice", emoji: "🙂" },
  { id: "piano", name: "Piano", emoji: "🎹", gm: "piano", low: 48, high: 84 },
  { id: "guitar", name: "Guitar", emoji: "🎸", gm: "acoustic_guitar_nylon", low: 45, high: 76 },
  { id: "rock", name: "Rock guitar", emoji: "🤘", gm: "overdriven_guitar", low: 45, high: 76 },
  { id: "violin", name: "Violin", emoji: "🎻", gm: "violin", low: 55, high: 88 },
  { id: "flute", name: "Flute", emoji: "🪈", gm: "flute", low: 62, high: 90 },
  { id: "trumpet", name: "Trumpet", emoji: "🎺", gm: "trumpet", low: 55, high: 82 },
  { id: "sax", name: "Sax", emoji: "🎷", gm: "tenor_sax", low: 48, high: 76 },
  { id: "bells", name: "Bells", emoji: "🔔", gm: "glockenspiel", low: 72, high: 100 },
  { id: "choir", name: "Choir", emoji: "👼", gm: "choir_aahs", low: 50, high: 79 },
  { id: "bass", name: "Bass", emoji: "🔊", gm: "synth_bass_1", low: 28, high: 52 },
  { id: "drums", name: "Drums", emoji: "🥁" },
  { id: "chipmunk", name: "Chipmunk", emoji: "🐿️" },
  { id: "monster", name: "Monster", emoji: "👹" },
  { id: "robot", name: "Robot", emoji: "🤖" },
];

// Trim the quiet start and end so the sound lands where the child expects.
export function trimSilence(buffer) {
  const d = buffer.getChannelData(0);
  let a = 0;
  let b = d.length - 1;
  while (a < b && Math.abs(d[a]) < 0.02) a++;
  while (b > a && Math.abs(d[b]) < 0.02) b--;
  a = Math.max(0, a - Math.round(buffer.sampleRate * 0.03));
  b = Math.min(d.length - 1, b + Math.round(buffer.sampleRate * 0.15));
  if (b - a < buffer.sampleRate * 0.2) return null;
  const ctx = new OfflineAudioContext(1, 1, buffer.sampleRate);
  const out = ctx.createBuffer(1, b - a, buffer.sampleRate);
  out.copyToChannel(d.subarray(a, b), 0);
  return normalize(out);
}

async function resampled(buffer, rate) {
  const ctx = new OfflineAudioContext(1, Math.ceil(buffer.duration * rate), rate);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);
  src.start();
  return ctx.startRendering();
}

// Sung notes, tidied: tiny blips dropped, split notes rejoined.
async function sungNotes(buffer) {
  const notes = [];
  // Half the sample rate keeps pitch accuracy and makes long takes quick.
  for (const n of detectNotes(await resampled(buffer, 22050))) {
    const last = notes[notes.length - 1];
    if (last && Math.abs(n.note - last.note) <= 0 && n.startSec - (last.startSec + last.durationSec) < 0.1) {
      last.durationSec = n.startSec + n.durationSec - last.startSec;
    } else if (n.durationSec >= 0.1) {
      notes.push({ ...n });
    }
  }
  return notes;
}

async function playAs(buffer, sound) {
  const notes = await sungNotes(buffer);
  if (!notes.length) throw new Error("I couldn't hear a tune. Try singing “la la la”, a bit louder.");
  // Move the whole tune by octaves until it sits where this instrument plays.
  const middle = [...notes].sort((x, y) => x.note - y.note)[Math.floor(notes.length / 2)].note;
  const target = (sound.low + sound.high) / 2;
  const shift = Math.round((target - middle) / 12) * 12;
  let failed = false;
  const result = await renderOffline(
    async (ctx) => {
      try {
        const inst = await loadInstrument(ctx, sound.gm, ctx.destination);
        for (const n of notes) inst.start({ note: n.note + shift, velocity: 100, time: n.startSec, duration: n.durationSec + 0.05 });
      } catch {
        failed = true;
      }
    },
    { sampleRate: 44100, channels: 2, duration: buffer.duration + 0.8 },
  );
  if (failed) throw new Error("That instrument didn't download. Check the internet and tap it again.");
  return normalize(result.audioBuffer);
}

// Beatbox: each burst becomes a kick (dull), snare (middle) or hat (hissy).
async function playAsDrums(buffer) {
  const d = buffer.getChannelData(0);
  const rate = buffer.sampleRate;
  const size = Math.round(rate * 0.01);
  const hits = [];
  let previous = 0;
  let last = -1;
  for (let i = 0; i + size * 4 < d.length; i += size) {
    let energy = 0;
    for (let j = i; j < i + size; j++) energy += d[j] * d[j];
    energy = Math.sqrt(energy / size);
    if (energy > 0.08 && energy > previous * 1.8 && i - last > rate * 0.11) {
      let crossings = 0;
      for (let j = i + 1; j < i + size * 4; j++) if (d[j] >= 0 !== d[j - 1] >= 0) crossings++;
      const brightness = crossings / 0.04;
      hits.push({ t: i / rate, path: brightness < 1500 ? "lm2/kick" : brightness < 6000 ? "lm2/snare-m" : "lm2/hhclosed" });
      last = i;
    }
    previous = energy;
  }
  if (!hits.length) throw new Error("I couldn't hear any beats. Try “boom, tss, ka” close to the microphone.");
  const loaded = {};
  for (const h of hits) loaded[h.path] ||= await loadSample(h.path);
  const ctx = new OfflineAudioContext(2, Math.ceil((buffer.duration + 0.5) * 44100), 44100);
  for (const h of hits) {
    const src = ctx.createBufferSource();
    src.buffer = loaded[h.path];
    src.connect(ctx.destination);
    src.start(h.t);
  }
  return normalize(await ctx.startRendering());
}

async function robot(buffer) {
  const ctx = new OfflineAudioContext(1, buffer.length, buffer.sampleRate);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const ring = ctx.createGain();
  ring.gain.value = 0;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 70;
  lfo.connect(ring.gain);
  src.connect(ring).connect(ctx.destination);
  src.start();
  lfo.start();
  return normalize(await ctx.startRendering());
}

export async function transform(buffer, soundId) {
  if (soundId === "me") return buffer;
  if (soundId === "chipmunk") return processClipBuffer(buffer, { pitch: 7 });
  if (soundId === "monster") return processClipBuffer(buffer, { pitch: -7 });
  if (soundId === "robot") return robot(buffer);
  if (soundId === "drums") return playAsDrums(buffer);
  const sound = SOUNDS.find((s) => s.id === soundId) || { ...instrumentById(soundId), gm: soundId };
  return playAs(buffer, sound);
}
