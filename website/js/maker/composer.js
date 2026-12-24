// Rule-based songwriter: description -> ideas (key, chords, hooks) ->
// arrangement (timed notes per part). Pure functions, no audio, no model.
// Ideas and arrangement are separate on purpose: "cover" re-arranges the
// same ideas in another style, "extend" adds sections using the same ideas.
// All progressions/rhythms are generic genre vocabulary, not from any song.

const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
};
export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

// Drum strings are 16 sixteenth-notes: k kick, s snare, c clap, r rim,
// h closed hat, o open hat, d ride, m shaker.
export const GENRES = {
  pop: {
    label: "Pop", words: ["pop", "catchy", "radio", "upbeat"], bpm: [100, 122], scale: "major", kit: "linn",
    verse: [[0, 4, 5, 3], [5, 3, 0, 4]], chorus: [[0, 4, 5, 3], [3, 0, 4, 5]], bridge: [[5, 4, 3, 4]],
    drums: { k: "x.......x.x.....", s: "....x.......x...", h: "x.x.x.x.x.x.x.x." },
    bass: "eighths", comp: "pulse", chords: "piano", bassInst: "electric_bass_finger", lead: "vibraphone", pad: "string_ensemble_1",
  },
  hiphop: {
    label: "Hip-Hop", words: ["hip hop", "hip-hop", "hiphop", "boom bap", "rap"], bpm: [84, 96], scale: "minor", kit: "808",
    verse: [[0, 5, 3, 4], [0, 0, 5, 6]], chorus: [[0, 5, 2, 6]], bridge: [[3, 4, 0, 0]], swing: 0.14,
    drums: { k: "x......x..x.....", s: "....x.......x...", h: "x.x.x.x.x.x.x.x." },
    bass: "syncopated", comp: "stabs", chords: "epiano", bassInst: "synth_bass_1", lead: "flute", pad: "pad_2_warm", sevenths: true,
  },
  trap: {
    label: "Trap", words: ["trap", "drill"], bpm: [134, 148], scale: "minor", kit: "808",
    verse: [[0, 0, 5, 4]], chorus: [[0, 5, 3, 4]], bridge: [[5, 6, 0, 0]],
    drums: { k: "x......x..x.....", c: "........x.......", h: "x.x.x.x.x.xxx.x." },
    bass: "long808", comp: "arp", chords: "piano", bassInst: "synth_bass_1", lead: "celesta", pad: "choir_aahs",
  },
  house: {
    label: "House", words: ["house", "dance", "club", "disco", "edm", "french"], bpm: [120, 126], scale: "minor", kit: "909",
    verse: [[0, 3, 6, 2]], chorus: [[5, 6, 0, 0], [0, 3, 6, 2]], bridge: [[3, 4, 5, 6]], pump: true,
    drums: { k: "x...x...x...x...", c: "....x.......x...", o: "..x...x...x...x.", m: "xxxxxxxxxxxxxxxx" },
    bass: "offbeat", comp: "offbeat", chords: "epiano", bassInst: "synth_bass_1", lead: "lead_2_sawtooth", pad: "pad_3_polysynth", sevenths: true,
  },
  lofi: {
    label: "Lo-fi", words: ["lofi", "lo-fi", "lo fi", "chill", "study", "rainy"], bpm: [70, 84], scale: "major", kit: "lofi",
    verse: [[1, 4, 0, 5], [3, 2, 1, 0]], chorus: [[3, 4, 2, 5]], bridge: [[1, 2, 3, 4]], swing: 0.18,
    drums: { k: "x.......x.x.....", r: "....x.......x...", h: "x.x.x.x.x.x.x.x." },
    bass: "roots", comp: "stabs", chords: "epiano", bassInst: "acoustic_bass", lead: "vibraphone", pad: "pad_2_warm", sevenths: true,
  },
  rock: {
    label: "Rock", words: ["rock", "indie", "punk", "guitar band"], bpm: [112, 140], scale: "mixolydian", kit: "acoustic",
    verse: [[0, 6, 3, 0]], chorus: [[0, 3, 4, 3], [5, 3, 0, 4]], bridge: [[5, 4, 3, 4]],
    drums: { k: "x.......x.x.....", s: "....x.......x...", h: "x.x.x.x.x.x.x.x." },
    bass: "eighths", comp: "strum", chords: "overdriven_guitar", bassInst: "electric_bass_pick", lead: "distortion_guitar", pad: "drawbar_organ",
  },
  country: {
    label: "Country", words: ["country", "folk", "acoustic", "campfire"], bpm: [92, 112], scale: "major", kit: "acoustic",
    verse: [[0, 3, 0, 4]], chorus: [[3, 0, 4, 0]], bridge: [[5, 3, 4, 4]],
    drums: { k: "x.......x.......", r: "....x.......x...", m: "x.x.x.x.x.x.x.x." },
    bass: "rootfifth", comp: "strum", chords: "acoustic_guitar_steel", bassInst: "acoustic_bass", lead: "fiddle", pad: "harmonica",
  },
  rnb: {
    label: "R&B", words: ["r&b", "rnb", "soul", "slow jam", "smooth"], bpm: [66, 86], scale: "dorian", kit: "808",
    verse: [[0, 3, 0, 3], [1, 4, 0, 0]], chorus: [[3, 2, 1, 0]], bridge: [[5, 4, 3, 4]], swing: 0.1, sevenths: true,
    drums: { k: "x......x..x.....", c: "....x.......x...", h: "xxxxxxxxxxxxxxxx" },
    bass: "syncopated", comp: "sustain", chords: "epiano", bassInst: "electric_bass_finger", lead: "alto_sax", pad: "string_ensemble_1",
  },
  jazz: {
    label: "Jazz", words: ["jazz", "swing", "bebop", "lounge"], bpm: [96, 140], scale: "major", kit: "acoustic",
    verse: [[1, 4, 0, 5]], chorus: [[1, 4, 0, 0]], bridge: [[2, 5, 1, 4]], swing: 0.3, sevenths: true,
    drums: { k: "x.......x.......", r: "............x...", d: "x...x.x.x...x.x." },
    bass: "walking", comp: "stabs", chords: "piano", bassInst: "acoustic_bass", lead: "tenor_sax", pad: "vibraphone",
  },
  blues: {
    label: "Blues", words: ["blues"], bpm: [76, 112], scale: "mixolydian", kit: "acoustic",
    verse: [[0, 0, 0, 0, 3, 3, 0, 0, 4, 3, 0, 4]], chorus: [[0, 0, 0, 0, 3, 3, 0, 0, 4, 3, 0, 4]], bridge: [[3, 3, 0, 4]], swing: 0.3, sevenths: true,
    drums: { k: "x.......x.......", s: "....x.......x...", h: "x.x.x.x.x.x.x.x." },
    bass: "walking", comp: "strum", chords: "electric_guitar_clean", bassInst: "acoustic_bass", lead: "harmonica", pad: "drawbar_organ",
  },
  reggaeton: {
    label: "Reggaeton", words: ["reggaeton", "latin", "dembow", "afrobeat"], bpm: [90, 102], scale: "minor", kit: "808",
    verse: [[0, 5, 2, 6]], chorus: [[5, 6, 0, 0]], bridge: [[3, 4, 0, 4]],
    drums: { k: "x...x...x...x...", s: "...x..x....x..x.", h: "x.x.x.x.x.x.x.x." },
    bass: "syncopated", comp: "offbeat", chords: "marimba", bassInst: "synth_bass_1", lead: "pan_flute", pad: "pad_2_warm",
  },
  synthwave: {
    label: "Synthwave", words: ["synthwave", "80s", "retro", "synth pop", "synthpop", "neon"], bpm: [96, 118], scale: "minor", kit: "linn",
    verse: [[0, 5, 2, 6]], chorus: [[5, 6, 0, 0]], bridge: [[3, 4, 5, 4]], pump: true,
    drums: { k: "x.......x.......", c: "....x.......x...", h: "xxxxxxxxxxxxxxxx" },
    bass: "eighths", comp: "arp", chords: "lead_1_square", bassInst: "synth_bass_2", lead: "lead_2_sawtooth", pad: "pad_3_polysynth",
  },
  ambient: {
    label: "Ambient", words: ["ambient", "meditation", "sleep", "space", "calm", "dreamy"], bpm: [60, 72], scale: "major", kit: "lofi",
    verse: [[0, 2, 3, 0]], chorus: [[3, 4, 2, 5]], bridge: [[5, 3, 0, 4]], sevenths: true,
    drums: {}, bass: "roots", comp: "arp", chords: "harp", bassInst: "synth_bass_1", lead: "celesta", pad: "pad_1_new_age",
  },
  cinematic: {
    label: "Cinematic", words: ["cinematic", "orchestral", "epic", "film", "trailer", "classical"], bpm: [72, 96], scale: "minor", kit: "acoustic",
    verse: [[0, 5, 2, 6]], chorus: [[0, 5, 3, 4]], bridge: [[3, 4, 5, 6]],
    drums: { k: "x.......x.....x.", r: "............x..." }, bass: "roots", comp: "arp", chords: "piano", bassInst: "cello", lead: "french_horn", pad: "string_ensemble_1",
  },
  holiday: {
    label: "Holiday", words: ["christmas", "holiday", "winter", "festive", "xmas", "carol"], bpm: [98, 116], scale: "major", kit: "acoustic",
    verse: [[0, 5, 3, 4], [0, 3, 1, 4]], chorus: [[3, 4, 2, 5], [1, 4, 0, 0]], bridge: [[3, 2, 1, 4]], swing: 0.22, sevenths: true,
    drums: { k: "x.......x.......", r: "....x.......x...", m: "x.xxx.xxx.xxx.xx" },
    bass: "walking", comp: "pulse", chords: "piano", bassInst: "acoustic_bass", lead: "glockenspiel", pad: "choir_aahs",
  },
};

// The tags offered as one-click style chips.
export const STYLE_CHIPS = ["pop", "lo-fi", "house", "hip hop", "trap", "r&b", "rock", "jazz", "blues", "christmas", "synthwave", "cinematic", "reggaeton", "country", "ambient", "sad", "happy", "slow", "fast", "piano", "guitar", "strings", "sax", "no drums"];

const INSTRUMENT_WORDS = [
  [/\bpiano\b/, "chords", "piano"],
  [/\b(rhodes|electric piano)\b/, "chords", "epiano"],
  [/\bacoustic guitar\b/, "chords", "acoustic_guitar_nylon"],
  [/\b(electric )?guitar\b/, "chords", "electric_guitar_clean"],
  [/\bsax(ophone)?\b/, "lead", "tenor_sax"],
  [/\btrumpet\b/, "lead", "trumpet"],
  [/\bflute\b/, "lead", "flute"],
  [/\bviolin\b/, "lead", "violin"],
  [/\bbells?\b/, "lead", "glockenspiel"],
  [/\bstrings\b/, "pad", "string_ensemble_1"],
  [/\bchoir\b/, "pad", "choir_aahs"],
  [/\borgan\b/, "pad", "drawbar_organ"],
];

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);
const pick = (rng, list) => list[Math.floor(rng() * list.length)];

export function parsePrompt(text, seed) {
  const t = ` ${String(text || "").toLowerCase()} `;
  const rng = mulberry32(seed ^ hash("spec"));
  // Longest matching keyword wins, so "synth pop" beats "pop".
  let genre = null;
  let best = 0;
  for (const [id, g] of Object.entries(GENRES)) {
    for (const w of g.words) {
      if (t.includes(w) && w.length > best) {
        genre = id;
        best = w.length;
      }
    }
  }
  if (!genre) genre = pick(rng, ["pop", "lofi", "house", "hiphop", "rnb"]);
  const g = GENRES[genre];

  const sad = /\b(sad|melanchol|heartbreak|lonely|dark|moody|minor)/.test(t);
  const happy = /\b(happy|joy|bright|sunny|cheerful|major|uplifting|fun)/.test(t);
  let scale = g.scale;
  if (sad) scale = "minor";
  else if (happy) scale = "major";

  let bpm = Math.round(g.bpm[0] + rng() * (g.bpm[1] - g.bpm[0]));
  const explicit = t.match(/\b(\d{2,3})\s*bpm\b/);
  if (explicit) bpm = Math.min(200, Math.max(50, Number(explicit[1])));
  else if (/\bslow/.test(t)) bpm = Math.round(bpm * 0.85);
  else if (/\b(fast|energetic)/.test(t)) bpm = Math.round(bpm * 1.12);

  let tonic = Math.floor(rng() * 12);
  const key = t.match(/\bin ([a-g])\s?(#|sharp)?(?=\s+(major|minor)\b|\s*[,.]|\s+$)/);
  if (key) {
    tonic = (NOTE_NAMES.indexOf(key[1].toUpperCase()) + (key[2] ? 1 : 0)) % 12;
    if (key[3]) scale = key[3];
  }

  const instruments = {};
  for (const [re, part, inst] of INSTRUMENT_WORDS) if (re.test(t) && !instruments[part]) instruments[part] = inst;

  return { genre, bpm, tonic, scale, instruments, noDrums: /\bno drums\b/.test(t), seed };
}

// Scale degree (any integer) -> MIDI note.
export function degreeToMidi(degree, tonic, scale, base = 60) {
  const s = SCALES[scale];
  const oct = Math.floor(degree / 7);
  return base + tonic + oct * 12 + s[((degree % 7) + 7) % 7];
}

function chordNotes(degree, spec, sevenths, base) {
  const degrees = sevenths ? [0, 2, 4, 6] : [0, 2, 4];
  return degrees.map((d) => degreeToMidi(degree + d, spec.tonic, spec.scale, base));
}

// A 2-bar melodic hook over `prog`, as [{step, len, degree}] in 16ths.
// Chord tones land on strong beats; other notes move by step.
function writeHook(rng, prog, density) {
  const cells = [
    [[0, 4], [4, 4], [8, 8]],
    [[0, 6], [6, 2], [8, 4], [12, 4]],
    [[0, 2], [2, 2], [4, 4], [10, 6]],
    [[2, 2], [4, 2], [6, 6], [12, 4]],
    [[0, 3], [3, 3], [6, 4], [10, 2], [12, 4]],
    [[0, 8], [12, 4]],
  ];
  const usable = density < 0.5 ? [cells[0], cells[5]] : cells;
  const first = pick(rng, usable);
  const second = rng() < 0.55 ? first : pick(rng, usable);
  const notes = [];
  let prev = 7 + pick(rng, [0, 2, 4]);
  [first, second].forEach((cell, bar) => {
    const chord = prog[bar % prog.length];
    for (const [step, len] of cell) {
      let degree;
      if (step % 8 === 0 || rng() < 0.35) {
        const tones = [0, 2, 4, 7, 9, 11].map((d) => chord + d);
        tones.sort((a, b) => Math.abs(a - prev) - Math.abs(b - prev));
        degree = tones[rng() < 0.7 ? 0 : 1];
      } else {
        degree = prev + pick(rng, [-2, -1, -1, 1, 1, 2]);
      }
      degree = Math.min(13, Math.max(4, degree));
      notes.push({ step: bar * 16 + step, len, degree });
      prev = degree;
    }
  });
  return notes;
}

export function writeIdeas(spec) {
  const g = GENRES[spec.genre];
  const rng = mulberry32(spec.seed ^ hash("ideas"));
  const progressions = { verse: pick(rng, g.verse), chorus: pick(rng, g.chorus), bridge: pick(rng, g.bridge) };
  return {
    progressions,
    hooks: {
      verse: writeHook(rng, progressions.verse, 0.3),
      chorus: writeHook(rng, progressions.chorus, 0.8),
      bridge: writeHook(rng, progressions.bridge, 0.3),
    },
  };
}

// Build ideas around a hummed/sung melody: [{note, startSec, durationSec}].
// The hum becomes the chorus hook, and each bar gets the chord that covers
// most of what was sung in it.
export function ideasFromMelody(spec, melody) {
  const ideas = writeIdeas(spec);
  if (!melody || !melody.length) return ideas;
  const sixteenth = 60 / spec.bpm / 4;
  const start = melody[0].startSec;
  const steps = [];
  for (const n of melody) {
    const step = Math.round((n.startSec - start) / sixteenth / 2) * 2;
    const len = Math.max(2, Math.round(n.durationSec / sixteenth / 2) * 2);
    let degree = 7;
    let dist = Infinity;
    for (let d = 0; d < 21; d++) {
      const pc = (degreeToMidi(d, spec.tonic, spec.scale, 0) % 12) - (n.note % 12);
      const off = Math.min(Math.abs(pc), 12 - Math.abs(pc));
      const register = Math.abs(d - 9) * 0.01;
      if (off + register < dist) {
        dist = off + register;
        degree = d;
      }
    }
    if (step < 128) steps.push({ step, len, degree });
  }
  const bars = Math.min(8, Math.max(2, Math.ceil((steps[steps.length - 1].step + 1) / 16)));
  const length = bars <= 2 ? 2 : bars <= 4 ? 4 : 8;
  const chords = [];
  for (let bar = 0; bar < length; bar++) {
    const inBar = steps.filter((s) => s.step >= bar * 16 && s.step < (bar + 1) * 16);
    let bestChord = bar === 0 ? 0 : chords[bar - 1];
    let bestScore = 0;
    for (const chord of [0, 3, 4, 5, 1]) {
      const score = inBar.reduce((sum, s) => sum + ([0, 2, 4].includes((s.degree - chord + 21) % 7) ? s.len * (s.step % 8 === 0 ? 2 : 1) : 0), 0);
      if (score > bestScore) {
        bestScore = score;
        bestChord = chord;
      }
    }
    chords.push(bestChord);
  }
  ideas.progressions.chorus = chords;
  ideas.hooks.chorus = steps.filter((s) => s.step < length * 16);
  return ideas;
}

export function songForm(length = "full", extensions = 0) {
  const s = (type, bars) => ({ type, bars });
  const form =
    length === "short"
      ? [s("intro", 4), s("verse", 8), s("chorus", 8), s("outro", 2)]
      : [s("intro", 4), s("verse", 8), s("chorus", 8), s("verse", 8), s("chorus", 8), s("bridge", 4), s("chorus", 8), s("outro", 4)];
  const outro = form.pop();
  for (let i = 0; i < extensions; i++) form.push(s("verse", 8), s("chorus", 8));
  form.push(outro);
  return form;
}

const DRUM_NAMES = { k: "kick", s: "snare", c: "clap", r: "rim", h: "hat", o: "openhat", d: "ride", m: "shaker" };

function bassLine(style, root, next, spec, sevenths) {
  const note = (d) => degreeToMidi(d, spec.tonic, spec.scale, 36);
  const r = note(root);
  const fifth = note(root + 4);
  switch (style) {
    case "eighths": return [0, 2, 4, 6, 8, 10, 12, 14].map((s) => [s, 2, r]);
    case "offbeat": return [2, 6, 10, 14].map((s) => [s, 2, r]);
    case "syncopated": return [[0, 4, r], [7, 3, r], [10, 2, fifth], [14, 2, r]];
    case "long808": return [[0, 7, r], [7, 3, r], [10, 6, r]];
    case "rootfifth": return [[0, 4, r], [8, 4, fifth]];
    case "walking": {
      const approach = note(next) - 1;
      return [[0, 4, r], [4, 4, note(root + 2)], [8, 4, sevenths ? note(root + 4) : fifth], [12, 4, approach]];
    }
    default: return [[0, 16, r]];
  }
}

function compHits(style) {
  switch (style) {
    case "pulse": return [[0, 4], [4, 4], [8, 4], [12, 4]];
    case "stabs": return [[0, 6], [10, 4]];
    case "offbeat": return [[2, 2], [6, 2], [10, 2], [14, 2]];
    case "strum": return [[0, 4], [4, 2], [6, 4], [10, 2], [12, 4]];
    default: return [[0, 16]];
  }
}

// ideas + style -> { bpm, sections, events, duration }. Times in seconds.
export function arrange(spec, ideas, { length = "full", extensions = 0 } = {}) {
  const g = GENRES[spec.genre];
  const form = songForm(length, extensions);
  const beat = 60 / spec.bpm;
  const sixteenth = beat / 4;
  const swing = g.swing || 0;
  const at = (bar, step) => (bar * 16 + step + (step % 4 === 2 ? swing : step % 2 === 1 ? swing / 2 : 0)) * sixteenth;
  const events = { drums: [], bass: [], chords: [], lead: [], pad: [] };
  const sections = [];
  const rng = mulberry32(spec.seed ^ hash("arrange"));
  let bar = 0;

  form.forEach((section, index) => {
    const { type, bars } = section;
    const harmony = type === "chorus" ? "chorus" : type === "bridge" ? "bridge" : "verse";
    const prog = ideas.progressions[harmony];
    const hook = ideas.hooks[harmony];
    const hookBars = Math.max(2, Math.ceil((Math.max(...hook.map((n) => n.step)) + 1) / 16));
    const full = type === "chorus";
    sections.push({ type, start: bar * 16 * sixteenth, bars });

    for (let i = 0; i < bars; i++, bar++) {
      const degree = prog[i % prog.length];
      const next = prog[(i + 1) % prog.length];
      const lastBar = i === bars - 1;
      const notes = chordNotes(degree, spec, g.sevenths, 48);

      // Drums: thinner outside the chorus, with a fill leading into the next section.
      if (!spec.noDrums && type !== "outro") {
        for (const [code, pattern] of Object.entries(g.drums)) {
          if (type === "intro" && (code === "k" || code === "s" || code === "c") && i < bars / 2) continue;
          if (type === "bridge" && code !== "h" && code !== "m" && code !== "d" && code !== "r") continue;
          for (let step = 0; step < 16; step++) {
            if (pattern[step] !== "x") continue;
            const accent = step % 4 === 0 ? 1 : 0.7;
            events.drums.push({ t: at(bar, step), drum: DRUM_NAMES[code], vel: accent * (full ? 1 : 0.82) * (0.92 + rng() * 0.08) });
          }
        }
        if (lastBar && index < form.length - 2 && g.drums.k) {
          for (const step of [13, 14, 15]) events.drums.push({ t: at(bar, step), drum: "snare", vel: 0.35 + (step - 13) * 0.2 });
        }
        if (full && i === 0 && g.drums.k) events.drums.push({ t: at(bar, 0), drum: "crash", vel: 0.6 });
      }

      if (type !== "intro" || i >= bars / 2) {
        for (const [step, len, midi] of bassLine(type === "outro" || type === "bridge" ? "roots" : g.bass, degree, next, spec, g.sevenths)) {
          events.bass.push({ t: at(bar, step), dur: len * sixteenth * 0.95, midi, vel: step === 0 ? 0.9 : 0.75 });
        }
      }

      if (g.comp === "arp" && type !== "outro") {
        const order = [...notes, notes[1] + 12];
        for (let step = 0; step < 16; step += 2) {
          events.chords.push({ t: at(bar, step), dur: sixteenth * 3, midi: order[(step / 2) % order.length] + 12, vel: step % 8 === 0 ? 0.7 : 0.5 });
        }
      } else {
        for (const [step, len] of compHits(type === "outro" || type === "intro" || type === "bridge" ? "sustain" : g.comp)) {
          notes.forEach((midi, n) => {
            const strum = g.comp === "strum" ? n * 0.012 : 0;
            events.chords.push({ t: at(bar, step) + strum, dur: len * sixteenth * 0.9, midi: midi + 12, vel: (full ? 0.66 : 0.52) - n * 0.02 });
          });
        }
      }

      if (type === "chorus" || type === "bridge" || type === "outro" || (type === "intro" && spec.noDrums)) {
        for (const midi of notes.slice(0, 3)) events.pad.push({ t: at(bar, 0), dur: beat * 4, midi: midi + 12, vel: 0.35 });
      }

      // Melody: the section's hook, with the last pass resolving to the root.
      if (type === "verse" || type === "chorus" || type === "bridge") {
        const offset = (i % hookBars) * 16;
        for (const n of hook) {
          if (n.step < offset || n.step >= offset + 16) continue;
          let d = n.degree;
          if (full && lastBar && n === hook[hook.length - 1]) d = 7;
          events.lead.push({
            t: at(bar, n.step - offset),
            dur: n.len * sixteenth * 0.92,
            midi: degreeToMidi(d, spec.tonic, spec.scale, 60),
            vel: full ? 0.85 : 0.62,
          });
        }
      }

      if (type === "outro" && lastBar) {
        for (const midi of chordNotes(0, spec, g.sevenths, 48)) events.chords.push({ t: at(bar + 1, 0), dur: beat * 3, midi: midi + 12, vel: 0.6 });
        events.bass.push({ t: at(bar + 1, 0), dur: beat * 3, midi: degreeToMidi(0, spec.tonic, spec.scale, 36), vel: 0.8 });
      }
    }
  });

  return {
    bpm: spec.bpm,
    sections,
    events,
    duration: (bar + 1) * 16 * sixteenth + 1.5,
    instruments: {
      chords: spec.instruments.chords || g.chords,
      bass: g.bassInst,
      lead: spec.instruments.lead || g.lead,
      pad: spec.instruments.pad || g.pad,
    },
    kit: g.kit,
    pump: !!g.pump,
    lofi: spec.genre === "lofi",
  };
}

const TITLE_A = ["Velvet", "Amber", "Midnight", "Paper", "Crimson", "Quiet", "Golden", "Ochre", "Silver", "Late", "Slow", "Neon", "Winter", "Open", "Tender"];
const TITLE_B = ["Harbour", "Signal", "Rooftops", "Letters", "Tide", "Windows", "Static", "Avenue", "Orchard", "Lanterns", "Morning", "Echo", "Parade", "Weather", "Lines"];
export function makeTitle(seed) {
  const rng = mulberry32(seed ^ hash("title"));
  return `${pick(rng, TITLE_A)} ${pick(rng, TITLE_B)}`;
}
