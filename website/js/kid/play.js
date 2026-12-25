// "Add instrument": pick any instrument, then play it on big keys or drum pads
// (and record it on top of the song), or have a part written for you. Every
// result becomes its own layer.

import * as P from "./project.js";
import { $, el, say, working } from "./ui.js";
import { GROUPS, FAVOURITES } from "./catalog.js";
import { PADS, keysFor, noteName, loadLive, clickAt, renderNotes, makePart } from "./instruments.js";
import { getCtx, resumeAudio } from "../../studio/js/audio.js";

let onAdded = () => {}; // main.js selects and reveals the new block
let inst = null;
let easy = true;
let octave = 0;
let keys = [];
let changing = null; // block whose instrument is being swapped

// ---------------------------------------------------------------- picking

const picker = $("#pick-dialog");

const card = (item, extra = "") =>
  el("button", { type: "button", class: `sound ${extra}`, onclick: () => chosen(item) }, el("span", { "aria-hidden": "true" }, item.emoji), item.name);

function fillPicker(query = "") {
  const q = query.trim().toLowerCase();
  const allowed = (i) => !(changing && i.id === "drums") && (!q || i.name.toLowerCase().includes(q));
  $("#pick-favourites").replaceChildren(...(q ? [] : FAVOURITES.filter(allowed).map((i) => card(i))));
  $("#pick-all").replaceChildren(
    ...GROUPS.map((group) => {
      const items = group.items.filter((i) => allowed(i) || (q && group.title.toLowerCase().includes(q) && !(changing && i.id === "drums")));
      return items.length ? el("section", {}, el("h3", {}, `${items[0].emoji} ${group.title}`), el("div", { class: "grid grid--small" }, ...items.map((i) => card(i, "sound--small")))) : null;
    }).filter(Boolean),
  );
  $("#pick-none").hidden = !!($("#pick-all").childElementCount || $("#pick-favourites").childElementCount);
}

export function openPicker(clipId = null) {
  changing = clipId;
  $("#pick-title").textContent = clipId ? "Which instrument instead?" : "Pick an instrument";
  $("#pick-search").value = "";
  $("#pick-everything").open = false;
  fillPicker();
  picker.showModal();
}
$("#pick-search").addEventListener("input", (e) => {
  fillPicker(e.target.value);
  $("#pick-everything").open = !!e.target.value.trim();
});

function chosen(item) {
  picker.close();
  if (changing) swapInstrument(changing, item);
  else openPanel(item);
}

function swapInstrument(clipId, item) {
  const clip = P.state.clips.find((c) => c.id === clipId);
  if (!clip) return;
  working(`Changing to ${item.name}…`, async () => {
    const buffer = await renderNotes(item, clip.part.notes, clip.part.length);
    await P.reshape(clipId, { sourceId: P.addSource(buffer), name: layerName(item, clip.part.role), emoji: item.emoji, part: { ...clip.part, inst: item.id } }, { keepLength: true });
  });
}

// ---------------------------------------------------------------- layers

// "Piano chords", but plain "Bass" and "Drum beat".
function layerName(item, role) {
  if (item.id === "drums") return "Drum beat";
  return !role || item.name.toLowerCase().includes(role) ? item.name : `${item.name} ${role}`;
}

const VOLUME = { beat: 0.8, bass: 0.6, chords: 0.45, tune: 0.55 };
const COLOUR = { beat: "coral", bass: "blue", chords: "violet", tune: "teal" };

async function addLayer(item, notes, length, role, start) {
  const buffer = await renderNotes(item, notes, length);
  const used = new Set(P.state.clips.map((c) => c.lane));
  let lane = 0;
  while (used.has(lane)) lane++;
  const clip = await P.addClip({
    buffer,
    name: layerName(item, role),
    emoji: item.emoji,
    color: COLOUR[role] || (item.id === "drums" ? "coral" : "sun"),
    start,
    lane,
    volume: VOLUME[role] || 0.8,
    part: { inst: item.id, notes, length, role },
  });
  onAdded(clip);
}

function writeForMe(role) {
  const item = inst;
  closePanel();
  working(`Writing a ${role} for ${item.name}…`, async () => {
    const { notes, length } = makePart(role, {
      spec: P.state.clips.length ? P.state.spec : null,
      bpm: P.state.bpm,
      songEnd: P.songEnd(),
      seed: crypto.getRandomValues(new Uint32Array(1))[0],
    });
    await addLayer(item, notes, length, role, 0);
    P.seek(0);
    await P.play(0);
  });
}

// ---------------------------------------------------------------- panel

const panel = $("#play-panel");
let player = null;

export const panelOpen = () => !panel.hidden;

async function openPanel(item) {
  stopRecording(true);
  releaseAll();
  P.pause();
  inst = item;
  octave = 0;
  player = null;
  panel.hidden = false;
  document.body.classList.add("is-playing-instrument");
  drawPanel();
  const wanted = item;
  $("#play-status").textContent = `Getting the ${item.name.toLowerCase()} ready…`;
  try {
    await resumeAudio();
    const loaded = await loadLive(item);
    if (inst !== wanted) return;
    player = loaded;
    $("#play-status").textContent = item.id === "drums" ? "Tap the pads, or press A S D F G H J K." : "Tap the keys, or use the letters on your keyboard.";
    drawPanel();
  } catch {
    if (inst === wanted) $("#play-status").textContent = "That instrument didn't download. Check the internet, then pick it again.";
  }
}

export function closePanel() {
  stopRecording(true);
  releaseAll();
  panel.hidden = true;
  inst = null;
  document.body.classList.remove("is-playing-instrument");
}

function drawPanel() {
  const drums = inst.id === "drums";
  $("#play-name").textContent = `${inst.emoji} ${inst.name}`;
  $("#play-record").disabled = !player;
  $("#play-write").replaceChildren(
    ...(drums ? [["beat", "Make a beat"]] : [["tune", "Make a tune"], ["chords", "Make chords"], ["bass", "Make a bass"]]).map(([role, label]) =>
      el("button", { type: "button", onclick: () => writeForMe(role) }, `✨ ${label}`),
    ),
  );
  $("#play-options").hidden = drums;
  $("#play-easy").setAttribute("aria-pressed", String(easy));
  keys = drums ? PADS.map((p) => ({ key: p.key, id: p.id, pad: p })) : keysFor(inst, { easy, tonic: P.state.spec?.tonic ?? 0, scale: P.state.spec?.scale ?? "major", octave }).map((k) => ({ ...k, id: k.midi }));
  const board = $("#play-keys");
  board.className = drums ? "pads" : easy ? "easykeys" : "piano";
  board.replaceChildren(...keys.map(keyNode));
}

const COLOURS = ["coral", "sun", "teal", "blue", "violet"];
function keyNode(k, i) {
  const look = k.pad ? `pad c-${k.pad.color}` : easy ? `easy c-${COLOURS[i % 5]}` : `key${k.black ? " key--black" : ""}`;
  const node = el(
    "button",
    { type: "button", class: look, "data-id": String(k.id), disabled: !player, "aria-label": k.pad ? k.pad.name : noteName(k.midi) },
    k.pad ? el("span", { "aria-hidden": "true" }, k.pad.emoji) : null,
    el("b", {}, k.pad ? k.pad.name : noteName(k.midi)),
    el("small", {}, k.key.toUpperCase()),
  );
  node.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    noteOn(k.id);
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      noteOff(k.id);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  });
  node.addEventListener("click", (e) => {
    if (e.detail) return; // taps and clicks are handled above; this is Enter
    noteOn(k.id);
    setTimeout(() => noteOff(k.id), 300);
  });
  return node;
}

// ---------------------------------------------------------------- notes

const held = new Map(); // id -> { stop, note }

function noteOn(id) {
  if (!player || held.has(id)) return;
  const stop = player.play(id);
  let note = null;
  if (take?.recording) {
    const t = getCtx().currentTime - take.t0;
    if (t > -0.2) {
      note = inst.id === "drums" ? { t: Math.max(0, t), pad: id, vel: 0.9 } : { t: Math.max(0, t), midi: id, dur: 0.3, vel: 0.8 };
      take.notes.push(note);
    }
  }
  held.set(id, { stop, note });
  document.querySelector(`#play-keys [data-id="${id}"]`)?.classList.add("is-down");
}

function noteOff(id) {
  const h = held.get(id);
  if (!h) return;
  held.delete(id);
  h.stop?.();
  if (h.note && take && inst.id !== "drums") h.note.dur = Math.max(0.12, getCtx().currentTime - take.t0 - h.note.t);
  document.querySelector(`#play-keys [data-id="${id}"]`)?.classList.remove("is-down");
}
const releaseAll = () => [...held.keys()].forEach(noteOff);

const typing = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || document.querySelector("dialog[open]");
document.addEventListener(
  "keydown",
  (e) => {
    if (!panelOpen() || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") return closePanel();
    const k = keys.find((x) => x.key === e.key.toLowerCase());
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) noteOn(k.id);
  },
  true,
);
document.addEventListener("keyup", (e) => {
  const k = panelOpen() && keys.find((x) => x.key === e.key.toLowerCase());
  if (k) noteOff(k.id);
});
window.addEventListener("blur", releaseAll);

// ---------------------------------------------------------------- recording

let take = null;
const recordButton = $("#play-record");
const label = (text) => (recordButton.textContent = text);

async function startRecording() {
  await resumeAudio();
  const ctx = getCtx();
  P.pause();
  const from = P.playhead() >= P.songEnd() - 0.05 ? 0 : P.playhead();
  const beat = 60 / P.state.bpm;
  const first = ctx.currentTime + 0.15;
  const t = { recording: false, notes: [], from, beat, t0: first + 4 * beat, timers: [], clicks: [] };
  take = t;
  const wait = (time, fn) => t.timers.push(setTimeout(fn, Math.max(0, (time - ctx.currentTime) * 1000)));
  for (let i = 0; i < 4; i++) {
    clickAt(first + i * beat, i === 0);
    wait(first + i * beat, () => label(`Get ready… ${4 - i}`));
  }
  recordButton.classList.add("is-recording");
  label("Get ready…");
  wait(t.t0, () => {
    t.recording = true;
    label("⏹ Stop recording");
    // Play the other layers to sing along to; with none, tick the beat instead.
    if (P.songEnd() > from + 0.1) P.play(from);
    else t.ticker = setInterval(() => clickAt(ctx.currentTime + 0.01, false), beat * 1000);
  });
  wait(t.t0 + 60, () => stopRecording(false));
}

function stopRecording(discard) {
  const t = take;
  if (!t) return;
  releaseAll();
  take = null;
  t.timers.forEach(clearTimeout);
  clearInterval(t.ticker);
  P.pause();
  recordButton.classList.remove("is-recording");
  label("⏺ Record me playing");
  if (discard || !t.recording) return;
  if (!t.notes.length) return say("I didn't hear any notes. Press Record and play after the four ticks.");
  const item = inst;
  // Nudge each note onto the nearest quarter-beat so it sounds in time.
  const grid = t.beat / 4;
  const notes = t.notes.map((n) => ({ ...n, t: Math.max(0, Math.round((t.from + n.t) / grid) * grid - t.from) }));
  // Two taps that land on the same beat would just double the volume.
  const once = [...new Map(notes.map((n) => [`${n.pad ?? n.midi}@${n.t}`, n])).values()];
  const bar = t.beat * 4;
  const length = Math.ceil((Math.max(...notes.map((n) => n.t + (n.dur || 0.5))) - 0.01) / bar) * bar;
  closePanel();
  working("Adding what you played…", async () => {
    await addLayer(item, once, length, "", t.from);
    P.seek(t.from);
    await P.play(t.from);
  });
}

recordButton.addEventListener("click", () => (take ? stopRecording(false) : startRecording()));
$("#play-close").addEventListener("click", closePanel);
$("#play-change").addEventListener("click", () => {
  closePanel();
  openPicker();
});
$("#play-easy").addEventListener("click", () => {
  releaseAll();
  easy = !easy;
  drawPanel();
});
for (const [id, step] of [["#play-lower", -1], ["#play-higher", 1]]) {
  $(id).addEventListener("click", () => {
    releaseAll();
    octave = Math.max(-2, Math.min(2, octave + step));
    drawPanel();
  });
}

export function initPlay(callback) {
  onAdded = callback;
}
