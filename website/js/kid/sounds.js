// The sound shelf: ready-made beats (built from drum one-shots at the
// song's speed), loops and single hits. Licences: see THIRD_PARTY_NOTICES.md.

import { loadSample } from "../../studio/js/audio.js";
import { processClipBuffer } from "../../studio/js/clipfx.js";

const KIT = { k: "lm2/kick", s: "lm2/snare-m", c: "lm2/clap", h: "lm2/hhclosed", o: "lm2/hhopen", t: "lm2/tambourine", m: "lm2/cabasa" };

// 16 steps per bar.
const beat = (name, emoji, pattern) => ({ name, emoji, color: "coral", pattern });
const loop = (name, emoji, file, color) => ({ name, emoji, color, file: `loops/${file}` });
const hit = (name, emoji, file) => ({ name, emoji, color: "sun", file });

export const SHELF = [
  {
    title: "Beats",
    items: [
      beat("Boom clap", "👏", { k: "x.......x.x.....", c: "....x.......x...", h: "x.x.x.x.x.x.x.x." }),
      beat("Dance", "🕺", { k: "x...x...x...x...", c: "....x.......x...", o: "..x...x...x...x." }),
      beat("Hip hop", "🧢", { k: "x......x..x.....", s: "....x.......x...", h: "x.x.x.x.x.x.x.x." }),
      beat("Rock", "🤘", { k: "x.......x.x.....", s: "....x.......x...", h: "x.x.x.x.x.x.x.x." }),
      beat("Chill", "😌", { k: "x.........x.....", s: "....x.......x...", m: "x.x.x.x.x.x.x.x." }),
      beat("Jingle", "🎄", { k: "x.......x.......", c: "....x.......x...", t: "x.x.x.x.x.x.x.x." }),
    ],
  },
  {
    title: "Music",
    items: [
      loop("Piano dream", "🎹", "ambi_piano", "violet"),
      loop("Choir", "👼", "ambi_choir", "violet"),
      loop("Guitar", "🎸", "guit_em9", "teal"),
      loop("Guitar slide", "🎸", "guit_e_slide", "teal"),
      loop("Sparkle", "✨", "guit_harmonics", "teal"),
      loop("Deep bass", "🔊", "bass_woodsy_c", "blue"),
      loop("Wobbly bass", "〰️", "bass_voxy_c", "blue"),
      loop("Jungle", "🌴", "loop_safari", "coral"),
      loop("Bongos", "🪘", "loop_tabla", "coral"),
      loop("Space", "🚀", "loop_electric", "violet"),
    ],
  },
  {
    title: "Single hits",
    items: [
      hit("Kick", "🦶", "sonicpi/drum_heavy_kick"),
      hit("Snare", "🥁", "sonicpi/drum_snare_hard"),
      hit("Clap", "👏", "lm2/clap"),
      hit("Cymbal", "💥", "sonicpi/drum_cymbal_hard"),
      hit("Drum roll", "🎉", "sonicpi/drum_roll"),
      hit("Cowbell", "🐮", "sonicpi/drum_cowbell"),
      hit("Snap", "🫰", "sonicpi/perc_snap"),
      hit("Scratch", "💿", "sonicpi/vinyl_scratch"),
    ],
  },
];

export async function buildSound(item, bpm) {
  if (item.file) {
    const buffer = await loadSample(item.file);
    if (!item.file.startsWith("loops/")) return buffer;
    // Stretch loops to a whole number of beats so they stay in time.
    const beatSec = 60 / bpm;
    const beats = Math.max(1, Math.round(buffer.duration / beatSec));
    return processClipBuffer(buffer, { stretch: (beats * beatSec) / buffer.duration });
  }
  const step = 60 / bpm / 4;
  const rate = 44100;
  // Two bars, exactly, so copies and stretched loops stay in time.
  const ctx = new OfflineAudioContext(2, Math.round(32 * step * rate), rate);
  for (const [code, pattern] of Object.entries(item.pattern)) {
    const buffer = await loadSample(KIT[code]);
    for (let i = 0; i < 32; i++) {
      if (pattern[i % 16] !== "x") continue;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = code === "k" ? 0.9 : code === "s" || code === "c" ? 0.7 : 0.3;
      src.connect(gain).connect(ctx.destination);
      src.start(i * step);
    }
  }
  return ctx.startRendering();
}
