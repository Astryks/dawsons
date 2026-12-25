// Every instrument a layer can use: a few big friendly ones up front, then the
// whole General MIDI set by family. Sound sources: THIRD_PARTY_NOTICES.md.

// Family: title, emoji, playable range (MIDI), then the sound names.
const FAMILIES = [
  ["Pianos", "🎹", 48, 84, "acoustic_grand_piano bright_acoustic_piano electric_grand_piano honkytonk_piano electric_piano_1 electric_piano_2 harpsichord clavinet"],
  ["Bells and mallets", "🔔", 60, 96, "celesta glockenspiel music_box vibraphone marimba xylophone tubular_bells dulcimer"],
  ["Organs", "⛪", 48, 84, "drawbar_organ percussive_organ rock_organ church_organ reed_organ accordion harmonica tango_accordion"],
  ["Guitars", "🎸", 45, 76, "acoustic_guitar_nylon acoustic_guitar_steel electric_guitar_jazz electric_guitar_clean electric_guitar_muted overdriven_guitar distortion_guitar guitar_harmonics"],
  ["Basses", "🔊", 28, 52, "acoustic_bass electric_bass_finger electric_bass_pick fretless_bass slap_bass_1 slap_bass_2 synth_bass_1 synth_bass_2"],
  ["Strings", "🎻", 48, 84, "violin viola cello contrabass tremolo_strings pizzicato_strings orchestral_harp timpani"],
  ["Orchestra and choir", "👼", 48, 79, "string_ensemble_1 string_ensemble_2 synth_strings_1 synth_strings_2 choir_aahs voice_oohs synth_choir orchestra_hit"],
  ["Brass", "🎺", 48, 79, "trumpet trombone tuba muted_trumpet french_horn brass_section synth_brass_1 synth_brass_2"],
  ["Saxes and reeds", "🎷", 48, 82, "soprano_sax alto_sax tenor_sax baritone_sax oboe english_horn bassoon clarinet"],
  ["Flutes and pipes", "🪈", 60, 91, "piccolo flute recorder pan_flute blown_bottle shakuhachi whistle ocarina"],
  ["Synth leads", "🤖", 55, 84, "lead_1_square lead_2_sawtooth lead_3_calliope lead_4_chiff lead_5_charang lead_6_voice lead_7_fifths lead_8_bass__lead"],
  ["Synth pads", "☁️", 48, 79, "pad_1_new_age pad_2_warm pad_3_polysynth pad_4_choir pad_5_bowed pad_6_metallic pad_7_halo pad_8_sweep"],
  ["Space sounds", "🛸", 48, 79, "fx_1_rain fx_2_soundtrack fx_3_crystal fx_4_atmosphere fx_5_brightness fx_6_goblins fx_7_echoes fx_8_scifi"],
  ["Around the world", "🌍", 52, 81, "sitar banjo shamisen koto kalimba bagpipe fiddle shanai"],
  ["Drums and percussion", "🪘", 48, 79, "tinkle_bell agogo steel_drums woodblock taiko_drum melodic_tom synth_drum reverse_cymbal"],
  ["Noises", "🐦", 48, 72, "guitar_fret_noise breath_noise seashore bird_tweet telephone_ring helicopter applause"],
];

const pretty = (gm) => {
  const words = gm.replace(/^(lead|pad|fx)_\d_/, "").replace(/__/g, " ").replace(/_/g, " ");
  return words[0].toUpperCase() + words.slice(1);
};

export const GROUPS = FAMILIES.map(([title, emoji, low, high, names]) => ({
  title,
  items: names.split(" ").map((gm) => ({ id: gm, name: pretty(gm), emoji, low, high })),
}));

const byId = new Map(GROUPS.flatMap((g) => g.items).map((i) => [i.id, i]));
const friendly = (id, name, emoji, extra) => ({ ...byId.get(id), id, name, emoji, ...extra });

export const DRUMS = { id: "drums", name: "Drum pads", emoji: "🥁" };

export const FAVOURITES = [
  DRUMS,
  { id: "piano", name: "Piano", emoji: "🎹", low: 48, high: 84 },
  friendly("acoustic_guitar_nylon", "Guitar", "🎸"),
  friendly("overdriven_guitar", "Rock guitar", "🤘"),
  friendly("electric_bass_finger", "Bass", "🔊"),
  friendly("violin", "Violin", "🎻"),
  friendly("cello", "Cello", "🎻", { low: 36, high: 67 }),
  friendly("flute", "Flute", "🪈"),
  friendly("trumpet", "Trumpet", "🎺"),
  friendly("tenor_sax", "Sax", "🎷", { low: 48, high: 76 }),
  { id: "epiano", name: "Electric piano", emoji: "✨", low: 48, high: 84 },
  friendly("choir_aahs", "Choir", "👼"),
  friendly("xylophone", "Xylophone", "🌈"),
  friendly("steel_drums", "Steel drums", "🏝️"),
  friendly("synth_bass_1", "Robot bass", "🤖", { low: 28, high: 52 }),
  friendly("kalimba", "Kalimba", "🌍"),
];

export const instrumentById = (id) => FAVOURITES.find((i) => i.id === id) || byId.get(id);
