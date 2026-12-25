// Turns an arrangement into audio, offline. Instruments are the same
// licensed sample sets the Studio already uses (see THIRD_PARTY_NOTICES.md);
// if one can't be fetched, that part falls back to a plain oscillator and
// the caller is told, rather than the song failing.

import { SplendidGrandPiano, ElectricPiano, Soundfont, Scheduler, renderOffline } from "../vendor/smplr-1.1.0.mjs";
import { sampleExt } from "../../studio/js/audio.js";

const SAMPLE_RATE = 44100;

const KITS = {
  acoustic: { kick: "sonicpi/drum_heavy_kick", snare: "sonicpi/drum_snare_hard", clap: "lm2/clap", rim: "lm2/stick-m", hat: "sonicpi/drum_cymbal_closed", openhat: "sonicpi/drum_cymbal_open", ride: "sonicpi/drum_cymbal_soft", crash: "sonicpi/drum_cymbal_hard", shaker: "lm2/cabasa" },
  linn: { kick: "lm2/kick", snare: "lm2/snare-m", clap: "lm2/clap", rim: "lm2/stick-m", hat: "lm2/hhclosed", openhat: "lm2/hhopen", ride: "lm2/ride", crash: "lm2/crash", shaker: "lm2/cabasa" },
  808: { kick: "tr808/bd2575", snare: "tr808/sd5050", clap: "tr808/cp", rim: "tr808/rs", hat: "tr808/ch", openhat: "tr808/oh25", ride: "tr808/cy7525", crash: "tr808/cy5050", shaker: "tr808/ma" },
  909: { kick: "tr808/bd5010", snare: "tr808/sd7575", clap: "lm2/clap", rim: "tr808/rs", hat: "tr808/ch", openhat: "tr808/oh25", ride: "lm2/ride", crash: "lm2/crash", shaker: "tr808/ma" },
  lofi: { kick: "lm2/kick", snare: "sonicpi/drum_snare_soft", clap: "lm2/clap", rim: "lm2/stick-m", hat: "sonicpi/drum_cymbal_closed", openhat: "sonicpi/drum_cymbal_open", ride: "lm2/ride", crash: "sonicpi/drum_cymbal_soft", shaker: "lm2/cabasa" },
};
const DRUM_GAIN = { kick: 1, snare: 0.75, clap: 0.65, rim: 0.55, hat: 0.3, openhat: 0.28, ride: 0.3, crash: 0.35, shaker: 0.22 };
const PART_GAIN = { chords: 0.7, bass: 0.95, lead: 0.85, pad: 0.45 };
const SEND = { drums: 0.06, chords: 0.22, bass: 0, lead: 0.28, pad: 0.45 };

const bytes = new Map();
async function fetchBytes(path) {
  const url = new URL(`../../studio/samples/${path}.${sampleExt()}`, import.meta.url).href;
  if (!bytes.has(url)) {
    const p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.arrayBuffer();
    });
    p.catch(() => bytes.delete(url));
    bytes.set(url, p);
  }
  return (await bytes.get(url)).slice(0);
}

const withTimeout = (promise, ms) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error("timed out")), ms))]);

// smplr only starts notes due within its lookahead and queues the rest on a
// wall-clock timer, which offline rendering outruns. Looking ahead past the
// end of the song makes every note start immediately.
export async function loadInstrument(ctx, name, destination) {
  const opts = { destination };
  if (ctx.length) opts.scheduler = Scheduler(ctx, { lookaheadMs: (ctx.length / ctx.sampleRate + 1) * 1000 });
  let inst;
  if (name === "piano") inst = SplendidGrandPiano(ctx, { ...opts, decayTime: 0.6 });
  else if (name === "epiano") inst = ElectricPiano(ctx, { ...opts, instrument: "WurlitzerEP200" });
  else inst = Soundfont(ctx, { ...opts, kit: "FluidR3_GM", instrument: name });
  await withTimeout(inst.ready || inst.load, 25000);
  return inst;
}

function oscillatorNote(ctx, dest, part, ev) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  osc.type = part === "bass" ? "sine" : part === "lead" ? "triangle" : "sawtooth";
  osc.frequency.value = 440 * Math.pow(2, (ev.midi - 69) / 12);
  filter.type = "lowpass";
  filter.frequency.value = part === "bass" ? 600 : 2200;
  gain.gain.setValueAtTime(0, ev.t);
  gain.gain.linearRampToValueAtTime(ev.vel * (part === "bass" ? 0.5 : 0.14), ev.t + 0.02);
  gain.gain.setTargetAtTime(0, ev.t + ev.dur, 0.08);
  osc.connect(filter).connect(gain).connect(dest);
  osc.start(ev.t);
  osc.stop(ev.t + ev.dur + 0.5);
}

function impulse(ctx, seconds) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3);
  }
  return buf;
}

function masterBus(ctx, lofi) {
  const input = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.ratio.value = 3;
  comp.attack.value = 0.01;
  comp.release.value = 0.2;
  const out = ctx.createGain();
  out.gain.value = 0.9;
  if (lofi) {
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 6500;
    input.connect(lp).connect(comp);
  } else {
    input.connect(comp);
  }
  comp.connect(out).connect(ctx.destination);
  const reverb = ctx.createConvolver();
  reverb.buffer = impulse(ctx, 2.2);
  const wet = ctx.createGain();
  wet.gain.value = 0.5;
  reverb.connect(wet).connect(input);
  return { input, reverb };
}

// Scale the loudest peak to -1 dBFS so every song plays at a similar level.
export function normalize(buffer) {
  let peak = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    for (const v of buffer.getChannelData(ch)) peak = Math.max(peak, Math.abs(v));
  }
  if (peak > 0.001) {
    const k = 0.89 / peak;
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const d = buffer.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] *= k;
    }
  }
  return buffer;
}

// `only` renders a single part (a stem). Returns { buffer, fallbacks }.
export async function renderSong(song, { only = null, onStatus = () => {} } = {}) {
  const parts = ["drums", "bass", "chords", "lead", "pad"].filter((p) => (!only || p === only) && song.events[p].length);
  const fallbacks = [];
  const result = await renderOffline(
    async (ctx) => {
      const master = masterBus(ctx, song.lofi);
      const pumpGain = ctx.createGain();
      pumpGain.connect(master.input);
      if (song.pump && !only) {
        const beat = 60 / song.bpm;
        for (let t = 0; t < song.duration; t += beat) {
          pumpGain.gain.setValueAtTime(0.45, t);
          pumpGain.gain.linearRampToValueAtTime(1, t + beat * 0.6);
        }
      }
      const buses = {};
      for (const part of parts) {
        const bus = ctx.createGain();
        bus.gain.value = part === "drums" ? 0.9 : PART_GAIN[part];
        bus.connect(part === "drums" ? master.input : pumpGain);
        if (SEND[part]) {
          const send = ctx.createGain();
          send.gain.value = SEND[part];
          bus.connect(send).connect(master.reverb);
        }
        buses[part] = bus;
      }

      for (const part of parts) {
        onStatus(`Recording ${part}…`);
        if (part === "drums") {
          const kit = KITS[song.kit] || KITS.acoustic;
          const loaded = {};
          await Promise.all(
            [...new Set(song.events.drums.map((e) => e.drum))].map(async (name) => {
              try {
                loaded[name] = await ctx.decodeAudioData(await fetchBytes(kit[name]));
              } catch {
                fallbacks.push(name);
              }
            }),
          );
          for (const ev of song.events.drums) {
            if (!loaded[ev.drum]) continue;
            const src = ctx.createBufferSource();
            src.buffer = loaded[ev.drum];
            const g = ctx.createGain();
            g.gain.value = ev.vel * DRUM_GAIN[ev.drum];
            src.connect(g).connect(buses.drums);
            src.start(ev.t);
          }
          continue;
        }
        try {
          const inst = await loadInstrument(ctx, song.instruments[part], buses[part]);
          for (const ev of song.events[part]) inst.start({ note: ev.midi, velocity: Math.round(ev.vel * 127), time: ev.t, duration: ev.dur });
        } catch {
          fallbacks.push(part);
          for (const ev of song.events[part]) oscillatorNote(ctx, buses[part], part, ev);
        }
      }
      onStatus("Mixing…");
    },
    { sampleRate: SAMPLE_RATE, channels: 2, duration: song.duration },
  );
  const buffer = result.audioBuffer;
  return { buffer: only ? buffer : normalize(buffer), fallbacks };
}

// Lays a recorded vocal over an instrumental, with light reverb and levelling.
export async function mixVocal(instrumental, vocal, { offsetSec = 0, vocalGain = 1.2 } = {}) {
  const ctx = new OfflineAudioContext(2, instrumental.length, instrumental.sampleRate);
  const master = masterBus(ctx, false);
  const bed = ctx.createBufferSource();
  bed.buffer = instrumental;
  const bedGain = ctx.createGain();
  bedGain.gain.value = 0.8;
  bed.connect(bedGain).connect(master.input);
  bed.start(0);

  const voice = ctx.createBufferSource();
  voice.buffer = vocal;
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 90;
  const level = ctx.createDynamicsCompressor();
  level.threshold.value = -24;
  level.ratio.value = 4;
  const g = ctx.createGain();
  g.gain.value = vocalGain;
  const send = ctx.createGain();
  send.gain.value = 0.25;
  voice.connect(hp).connect(level).connect(g).connect(master.input);
  g.connect(send).connect(master.reverb);
  voice.start(0, Math.max(0, offsetSec));
  return normalize(await ctx.startRendering());
}
