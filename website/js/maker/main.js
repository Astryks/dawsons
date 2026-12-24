// The Create page: prompt -> two song versions -> library -> player.

import { parsePrompt, writeIdeas, ideasFromMelody, arrange, makeTitle, GENRES, STYLE_CHIPS, NOTE_NAMES } from "./composer.js";
import { renderSong, mixVocal } from "./render.js";
import { allSongs, saveSong, removeSong } from "./store.js";
import { encodeWav } from "../wav-encoder.js";
import { detectNotes } from "../pitch.js";

const $ = (sel) => document.querySelector(sel);
const audio = $("#player-audio");

let songs = [];
let view = "all";
let selectedId = null;
let playingId = null;
let playingUrl = null;
let mode = "simple";
let idea = null; // { buffer, notes, name }
let busy = false;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
const status = (text) => ($("#create-status").textContent = text);
const wavBlob = (buffer) => new Blob([encodeWav(buffer)], { type: "audio/wav" });

async function decodeBlob(blob) {
  const ctx = new OfflineAudioContext(2, 1, 44100);
  return ctx.decodeAudioData(await blob.arrayBuffer());
}

// Cover art: soft colour fields, seeded per song.
function cover(seed) {
  const hues = [8, 22, 345, 36, 285, 12];
  const h = (n) => hues[(seed >>> n) % hues.length];
  return `linear-gradient(180deg, hsl(${h(0)} 62% 46%) 0 46%, hsl(${h(5)} 55% 24%) 46% 54%, hsl(${h(9)} 70% 36%) 54% 100%)`;
}
function art(song, cls = "art") {
  const node = el("div", { class: cls });
  node.style.background = cover(song.coverSeed);
  return node;
}

const scoreOf = (song) => arrange(song.spec, song.ideas, { length: song.length, extensions: song.extensions });

// ------------------------------------------------------------- creating

// Compose, render and save one song. Used by every action that makes audio.
async function produce({ spec, ideas, title, prompt, lyrics, length, extensions = 0, coverSeed, parent = null }) {
  const record = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    title,
    prompt,
    lyrics,
    spec,
    ideas,
    length,
    extensions,
    coverSeed: coverSeed ?? spec.seed,
    liked: false,
    parent,
  };
  const arrangement = scoreOf(record);
  const { buffer, fallbacks } = await renderSong(arrangement, { onStatus: (s) => status(`${title}: ${s}`) });
  record.duration = buffer.duration;
  record.sections = arrangement.sections;
  record.audio = wavBlob(buffer);
  await saveSong(record);
  songs.unshift(record);
  selectedId = record.id;
  renderList();
  renderDetail();
  return fallbacks;
}

async function guard(task) {
  if (busy) {
    status("Still working on the last one…");
    return;
  }
  busy = true;
  document.body.classList.add("is-busy");
  try {
    const fallbacks = await task();
    status(
      fallbacks && fallbacks.length
        ? `Done. Couldn't load the real sound for ${[...new Set(fallbacks)].join(", ")}, so a simpler one stands in.`
        : "Done.",
    );
  } catch (err) {
    console.error(err);
    status(err && err.name === "QuotaExceededError" ? "Your browser's storage is full. Delete some songs and try again." : `Something went wrong: ${err.message || err}`);
  } finally {
    busy = false;
    document.body.classList.remove("is-busy");
  }
}

function readForm() {
  const custom = mode === "custom";
  const prompt = (custom ? $("#style").value : $("#prompt").value).trim();
  return {
    prompt,
    lyrics: custom && !$("#instrumental").checked ? $("#lyrics").value.trim() : "",
    title: custom ? $("#title").value.trim() : "",
    length: $("#length").value,
  };
}

function create() {
  return guard(async () => {
    const form = readForm();
    if (!form.prompt && !idea) throw new Error("Describe the song first (or add a hum).");
    const fallbacks = [];
    for (let version = 1; version <= 2; version++) {
      const seed = newSeed();
      const spec = parsePrompt(form.prompt, seed);
      const ideas = idea ? ideasFromMelody(spec, idea.notes) : writeIdeas(spec);
      const title = form.title ? `${form.title}${version === 2 ? " (v2)" : ""}` : makeTitle(seed);
      status(`Writing version ${version} of 2…`);
      fallbacks.push(...(await produce({ spec, ideas, title, prompt: form.prompt || "from your melody", lyrics: form.lyrics, length: form.length })));
    }
    return fallbacks;
  });
}

// Keep one suffix, not "(remix) (extended) (House cover)".
const baseTitle = (title) => title.replace(/( \((v2|remix|extended|your vocal|[^()]+ cover)\))+$/, "");

const derive = (song, changes, suffix) =>
  guard(() =>
    produce({
      spec: song.spec,
      ideas: song.ideas,
      prompt: song.prompt,
      lyrics: song.lyrics,
      length: song.length,
      extensions: song.extensions,
      coverSeed: song.coverSeed,
      parent: song.id,
      title: `${baseTitle(song.title)} ${suffix}`,
      ...changes,
    }),
  );

// Same words and style, new music.
function remix(song) {
  const seed = newSeed();
  const spec = { ...song.spec, seed };
  return derive(song, { spec, ideas: writeIdeas(spec), coverSeed: seed }, "(remix)");
}

// Same melody and chords, different style.
function coverAs(song, genre) {
  const g = GENRES[genre];
  const spec = { ...song.spec, genre, scale: song.spec.scale, instruments: {}, noDrums: false, bpm: Math.round((g.bpm[0] + g.bpm[1]) / 2) };
  return derive(song, { spec, prompt: g.label }, `(${g.label} cover)`);
}

const extend = (song) => derive(song, { extensions: song.extensions + 1 }, "(extended)");

// ------------------------------------------------------------- your audio

function setIdea(next) {
  idea = next;
  const box = $("#idea-chip");
  box.replaceChildren();
  if (!idea) return;
  box.append(
    el("span", {}, `${idea.name}: ${idea.notes.length} notes heard`),
    el("button", { type: "button", "aria-label": "Remove your audio", onclick: () => setIdea(null) }, "✕"),
  );
}

async function useAudio(blob, name) {
  status("Listening for your melody…");
  try {
    const buffer = await decodeBlob(blob);
    if (buffer.duration > 60) throw new Error("Use a clip under 60 seconds: a hum or a hook is plenty.");
    const notes = detectNotes(buffer);
    if (!notes.length) throw new Error("No clear melody heard. Hum or sing single notes, close to the mic.");
    setIdea({ buffer, notes, name });
    status("Got it. The chorus will be built from your melody.");
  } catch (err) {
    status(err.message || "Couldn't read that audio file.");
  }
}

async function record(button, onDone) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch {
    status("Microphone access was blocked. Allow it in your browser to record.");
    return null;
  }
  const recorder = new MediaRecorder(stream);
  const chunks = [];
  const label = button.textContent;
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    button.textContent = label;
    button.classList.remove("is-recording");
    onDone(new Blob(chunks, { type: recorder.mimeType }));
  };
  recorder.start();
  button.textContent = "■ Stop";
  button.classList.add("is-recording");
  return recorder;
}

let hummer = null;
async function toggleHum() {
  if (hummer && hummer.state === "recording") return hummer.stop();
  hummer = await record($("#hum"), (blob) => useAudio(blob, "Your hum"));
}

// Plays the song while the mic records, then saves the two mixed together.
let singer = null;
async function toggleSing(song, button) {
  if (singer && singer.state === "recording") return singer.stop();
  if (busy) return status("Wait for the current song to finish first.");
  let startedAt = 0;
  singer = await record(button, (blob) => {
    audio.pause();
    audio.onended = next;
    guard(async () => {
      status("Mixing your vocal…");
      const [bed, vocal] = await Promise.all([decodeBlob(song.audio), decodeBlob(blob)]);
      // The mic hears you late by roughly the output + input delay; trim that.
      const mixed = await mixVocal(bed, vocal, { offsetSec: startedAt + 0.12 });
      const take = { ...song, id: crypto.randomUUID(), createdAt: Date.now(), title: `${baseTitle(song.title)} (your vocal)`, audio: wavBlob(mixed), instrumentalOf: song.instrumentalOf || song.id, parent: song.id, liked: false };
      await saveSong(take);
      songs.unshift(take);
      selectedId = take.id;
      renderList();
      renderDetail();
    });
  });
  if (!singer) return;
  const recordingStart = performance.now();
  load(song);
  audio.loop = false;
  $("#player-loop").setAttribute("aria-pressed", "false");
  audio.currentTime = 0;
  audio.onended = () => singer.state === "recording" && singer.stop();
  await audio.play();
  startedAt = (performance.now() - recordingStart) / 1000;
}

// ------------------------------------------------------------- player

function load(song) {
  if (playingId === song.id) return;
  if (playingUrl) URL.revokeObjectURL(playingUrl);
  playingId = song.id;
  playingUrl = URL.createObjectURL(song.audio);
  audio.src = playingUrl;
  $("#player").hidden = false;
  $("#player-title").textContent = song.title;
  $("#player-sub").textContent = describe(song);
  $("#player-art").style.background = cover(song.coverSeed);
}

function toggle(song) {
  selectedId = song.id;
  if (playingId === song.id && !audio.paused) audio.pause();
  else {
    load(song);
    audio.play();
  }
  renderDetail();
}

const visible = () => songs.filter((s) => (view === "liked" ? s.liked : true) && `${s.title} ${s.prompt}`.toLowerCase().includes($("#search").value.trim().toLowerCase()));

function step(delta) {
  const list = visible();
  if (!list.length) return;
  const i = list.findIndex((s) => s.id === playingId);
  const song = list[(i + delta + list.length) % list.length];
  toggle(song);
  renderList();
}
const next = () => step(1);

// ------------------------------------------------------------- lists

const describe = (s) => `${GENRES[s.spec.genre].label} · ${s.spec.bpm} BPM · ${NOTE_NAMES[s.spec.tonic]} ${s.spec.scale}`;

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const fileName = (title) => title.replace(/[^\w\- ()]+/g, "").trim() || "song";

async function like(song) {
  song.liked = !song.liked;
  await saveSong(song);
  renderList();
  renderDetail();
}

function renderList() {
  const list = $("#songs");
  const shown = visible();
  list.replaceChildren(
    ...shown.map((song) => {
      const playing = playingId === song.id && !audio.paused;
      return el(
        "li",
        { class: `song${song.id === selectedId ? " is-selected" : ""}`, onclick: () => ((selectedId = song.id), renderList(), renderDetail()) },
        el(
          "button",
          { type: "button", class: "song__play", "aria-label": `${playing ? "Pause" : "Play"} ${song.title}`, onclick: (e) => (e.stopPropagation(), toggle(song), renderList()) },
          art(song),
          el("span", {}, playing ? "❚❚" : "▶"),
        ),
        el("div", { class: "song__text" }, el("strong", {}, song.title), el("small", {}, song.prompt), el("small", {}, `${describe(song)} · ${fmt(song.duration)}`)),
        el("button", { type: "button", class: `like${song.liked ? " is-on" : ""}`, "aria-label": "Like", "aria-pressed": String(song.liked), onclick: (e) => (e.stopPropagation(), like(song)) }, "♥"),
      );
    }),
  );
  $("#empty").hidden = shown.length > 0;
}

function renderDetail() {
  const panel = $("#detail");
  const song = songs.find((s) => s.id === selectedId);
  panel.replaceChildren();
  panel.hidden = !song;
  if (!song) return;

  const covers = el(
    "select",
    { "aria-label": "Cover in another style", onchange: (e) => e.target.value && coverAs(song, e.target.value) },
    el("option", { value: "" }, "Cover as…"),
    ...Object.entries(GENRES).filter(([id]) => id !== song.spec.genre).map(([id, g]) => el("option", { value: id }, g.label)),
  );
  const stems = el(
    "select",
    {
      "aria-label": "Download one instrument",
      onchange: (e) => {
        const part = e.target.value;
        e.target.value = "";
        if (!part) return;
        guard(async () => {
          const { buffer, fallbacks } = await renderSong(scoreOf(song), { only: part, onStatus: status });
          download(wavBlob(buffer), `${fileName(song.title)} - ${part}.wav`);
          return fallbacks;
        });
      },
    },
    el("option", { value: "" }, "Get a stem…"),
    ...["drums", "bass", "chords", "lead", "pad"].map((p) => el("option", { value: p }, p)),
  );
  const sing = el("button", { type: "button" }, "🎤 Sing over it");
  sing.addEventListener("click", () => toggleSing(song.instrumentalOf ? songs.find((s) => s.id === song.instrumentalOf) || song : song, sing));

  const lyricLines = (song.lyrics || "").split("\n");
  panel.append(
    art(song, "detail__art"),
    el("input", {
      class: "detail__title",
      value: song.title,
      "aria-label": "Song title",
      onchange: async (e) => {
        song.title = e.target.value.trim() || song.title;
        await saveSong(song);
        renderList();
      },
    }),
    el("p", { class: "muted" }, describe(song)),
    el(
      "div",
      { class: "actions" },
      sing,
      el("button", { type: "button", onclick: () => remix(song) }, "Remix"),
      el("button", { type: "button", onclick: () => extend(song) }, "Extend"),
      covers,
      el("button", { type: "button", onclick: () => reuse(song) }, "Reuse prompt"),
      el("button", { type: "button", onclick: () => download(song.audio, `${fileName(song.title)}.wav`) }, "Download"),
      stems,
      el("button", { type: "button", class: "danger", onclick: () => destroy(song) }, "Delete"),
    ),
    el("h3", {}, "Structure"),
    el(
      "div",
      { class: "structure" },
      ...song.sections.map((s) => el("button", { type: "button", "data-start": String(s.start), style: `flex:${s.bars}`, onclick: () => (load(song), (audio.currentTime = s.start), audio.play()) }, s.type)),
    ),
    el("h3", {}, "Lyrics"),
    song.lyrics ? el("div", { class: "lyrics" }, ...lyricLines.map((line) => el("p", { class: /^\s*\[/.test(line) ? "tag" : "" }, line))) : el("p", { class: "muted" }, "Instrumental."),
  );
}

function reuse(song) {
  setMode(song.lyrics ? "custom" : "simple");
  $("#prompt").value = song.prompt;
  $("#style").value = song.prompt;
  $("#lyrics").value = song.lyrics || "";
  $("#instrumental").checked = !song.lyrics;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function destroy(song) {
  if (!confirm(`Delete "${song.title}"? This can't be undone.`)) return;
  await removeSong(song.id);
  songs = songs.filter((s) => s.id !== song.id);
  if (playingId === song.id) {
    audio.pause();
    audio.removeAttribute("src");
    playingId = null;
    $("#player").hidden = true;
  }
  selectedId = null;
  renderList();
  renderDetail();
}

// ------------------------------------------------------------- wiring

function setMode(next_) {
  mode = next_;
  for (const b of document.querySelectorAll("[data-mode]")) b.setAttribute("aria-selected", String(b.dataset.mode === mode));
  $("#simple-fields").hidden = mode !== "simple";
  $("#custom-fields").hidden = mode !== "custom";
}

function setView(next_) {
  view = next_;
  for (const b of document.querySelectorAll("[data-view]")) b.classList.toggle("is-active", b.dataset.view === view);
  $("#list-title").textContent = view === "liked" ? "Liked songs" : "Your songs";
  renderList();
}

for (const b of document.querySelectorAll("[data-mode]")) b.addEventListener("click", () => setMode(b.dataset.mode));
for (const b of document.querySelectorAll("[data-view]")) b.addEventListener("click", () => setView(b.dataset.view));
$("#chips").append(
  ...STYLE_CHIPS.map((chip) =>
    el("button", {
      type: "button",
      onclick: () => {
        const box = mode === "custom" ? $("#style") : $("#prompt");
        box.value = box.value.trim() ? `${box.value.trim().replace(/,$/, "")}, ${chip}` : chip;
      },
    }, chip),
  ),
);
$("#create").addEventListener("click", create);
$("#hum").addEventListener("click", toggleHum);
$("#upload").addEventListener("change", (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (file) useAudio(file, file.name);
});
$("#search").addEventListener("input", renderList);

const playBtn = $("#player-play");
const seek = $("#player-seek");
playBtn.addEventListener("click", () => (audio.paused ? audio.play() : audio.pause()));
$("#player-prev").addEventListener("click", () => step(-1));
$("#player-next").addEventListener("click", next);
$("#player-loop").addEventListener("click", (e) => {
  audio.loop = !audio.loop;
  e.currentTarget.setAttribute("aria-pressed", String(audio.loop));
});
$("#player-volume").addEventListener("input", (e) => (audio.volume = Number(e.target.value)));
seek.addEventListener("input", () => audio.duration && (audio.currentTime = (Number(seek.value) / 1000) * audio.duration));
audio.onended = next;
for (const type of ["play", "pause"]) {
  audio.addEventListener(type, () => {
    playBtn.textContent = audio.paused ? "▶" : "❚❚";
    playBtn.setAttribute("aria-label", audio.paused ? "Play" : "Pause");
    renderList();
  });
}
audio.addEventListener("timeupdate", () => {
  seek.value = audio.duration ? String((audio.currentTime / audio.duration) * 1000) : "0";
  $("#player-time").textContent = `${fmt(audio.currentTime)} / ${fmt(audio.duration || 0)}`;
  if (selectedId !== playingId) return;
  const buttons = [...document.querySelectorAll(".structure button")];
  const current = buttons.filter((b) => Number(b.dataset.start) <= audio.currentTime).pop();
  for (const b of buttons) b.classList.toggle("is-now", b === current);
});
document.addEventListener("keydown", (e) => {
  if (e.code !== "Space" || !playingId || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName)) return;
  e.preventDefault();
  playBtn.click();
});

setMode("simple");
allSongs()
  .then((saved) => {
    songs = saved;
    selectedId = songs[0]?.id || null;
    renderList();
    renderDetail();
  })
  .catch(() => status("This browser is blocking storage, so songs can't be saved (private window?)."));
