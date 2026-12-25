// The song being made: clips on tracks, their sounds, playback, undo,
// autosave and export. No DOM in here.

import { getCtx, getMaster, resumeAudio } from "../../studio/js/audio.js";
import { processClipBuffer } from "../../studio/js/clipfx.js";
import { normalize } from "../maker/render.js";

const blank = (name = "My song") => ({ id: uid(), name, clips: [], muted: [], bpm: 100, spec: null });
export const uid = () => crypto.randomUUID().slice(0, 8);
export const state = blank();
const sources = new Map(); // id -> AudioBuffer (the untouched original)
const processed = new Map(); // clip settings -> AudioBuffer
const listeners = new Set();
let undoStack = [];
let redoStack = [];

export const onChange = (fn) => listeners.add(fn);
const emit = () => {
  for (const fn of listeners) fn();
  scheduleSave();
};

export function addSource(buffer) {
  const id = uid();
  sources.set(id, buffer);
  return id;
}
export const source = (id) => sources.get(id);

// ---------------------------------------------------------------- sounds

const soundKey = (c) => `${c.sourceId}|${c.pitch}|${c.speed}|${c.reversed}|${c.echo}`;

// The audio a clip actually plays. `speed` is a stretch factor (bigger = slower).
export async function prepare(clip) {
  const key = soundKey(clip);
  if (!processed.has(key)) {
    processed.set(
      key,
      await processClipBuffer(sources.get(clip.sourceId), {
        reversed: clip.reversed,
        stretch: clip.speed,
        pitch: clip.pitch,
        reverbWet: clip.echo ? 0.35 : 0,
      }),
    );
  }
  return processed.get(key);
}
export const soundOf = (clip) => processed.get(soundKey(clip));
const prepareAll = () => Promise.all(state.clips.map(prepare));

// ---------------------------------------------------------------- editing

const snapshot = () => JSON.stringify(state);
export function checkpoint() {
  undoStack.push(snapshot());
  if (undoStack.length > 100) undoStack.shift();
  redoStack = [];
}
async function restore(json) {
  Object.assign(state, JSON.parse(json), { id: state.id, name: state.name });
  await prepareAll();
  restartIfPlaying();
  emit();
}
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
export async function undo() {
  if (!canUndo()) return;
  redoStack.push(snapshot());
  await restore(undoStack.pop());
}
export async function redo() {
  if (!canRedo()) return;
  undoStack.push(snapshot());
  await restore(redoStack.pop());
}

export const overlaps = (lane, start, len, ignoreId) =>
  state.clips.some((c) => c.id !== ignoreId && c.lane === lane && start < c.start + c.len - 0.01 && c.start < start + len - 0.01);

export function freeLane(start, len) {
  let lane = 0;
  while (overlaps(lane, start, len)) lane++;
  return lane;
}

export async function addClip({ buffer, sourceId, name, emoji, color, start = 0, lane, voice = null, part = null, volume = 1, remember = true }) {
  if (remember) checkpoint();
  const clip = {
    id: uid(),
    sourceId: sourceId || addSource(buffer),
    name,
    emoji,
    color,
    start: Math.max(0, start),
    offset: 0,
    pitch: 0,
    speed: 1,
    reversed: false,
    echo: false,
    volume,
    voice,
    part,
  };
  const sound = await prepare(clip);
  clip.len = sound.duration;
  clip.lane = lane ?? freeLane(clip.start, clip.len);
  if (overlaps(clip.lane, clip.start, clip.len)) clip.lane = freeLane(clip.start, clip.len);
  state.clips.push(clip);
  restartIfPlaying();
  emit();
  return clip;
}

export function update(id, changes) {
  const clip = state.clips.find((c) => c.id === id);
  if (!clip) return;
  Object.assign(clip, changes);
  restartIfPlaying();
  emit();
}

// Change how a clip sounds (pitch, speed, backwards, echo, or a new source).
export async function reshape(id, changes, { keepLength = false } = {}) {
  const clip = state.clips.find((c) => c.id === id);
  if (!clip) return;
  const next = { ...clip, ...changes };
  const ratio = next.speed / clip.speed;
  next.len = clip.len * ratio;
  next.offset = clip.offset * ratio;
  const sound = await prepare(next);
  if (next.sourceId !== clip.sourceId && !keepLength) {
    next.offset = 0;
    next.len = sound.duration;
  } else if (next.reversed !== clip.reversed && next.len < sound.duration) {
    next.offset = Math.max(0, sound.duration - next.offset - next.len);
  }
  checkpoint();
  Object.assign(clip, next);
  restartIfPlaying();
  emit();
}

export function remove(id) {
  checkpoint();
  state.clips = state.clips.filter((c) => c.id !== id);
  restartIfPlaying();
  emit();
}

export function duplicate(id) {
  const clip = state.clips.find((c) => c.id === id);
  if (!clip) return null;
  checkpoint();
  const start = clip.start + clip.len;
  const copy = { ...clip, id: uid(), start };
  if (overlaps(copy.lane, start, copy.len)) copy.lane = freeLane(start, copy.len);
  state.clips.push(copy);
  restartIfPlaying();
  emit();
  return copy;
}

export function split(id, atSec) {
  const clip = state.clips.find((c) => c.id === id);
  if (!clip || atSec <= clip.start + 0.05 || atSec >= clip.start + clip.len - 0.05) return false;
  checkpoint();
  const first = atSec - clip.start;
  const sound = soundOf(clip);
  const loops = sound && clip.len > sound.duration + 0.01;
  state.clips.push({ ...clip, id: uid(), start: atSec, len: clip.len - first, offset: loops ? (clip.offset + first) % sound.duration : clip.offset + first });
  clip.len = first;
  restartIfPlaying();
  emit();
  return true;
}

export function toggleMute(lane) {
  checkpoint();
  state.muted = state.muted.includes(lane) ? state.muted.filter((l) => l !== lane) : [...state.muted, lane];
  restartIfPlaying();
  emit();
}

export const songEnd = () => state.clips.reduce((end, c) => Math.max(end, c.start + c.len), 0);

// ---------------------------------------------------------------- playing

let playing = false;
let startedAt = 0;
let position = 0;
let nodes = [];
let endTimer = null;
const playListeners = new Set();
export const onPlayState = (fn) => playListeners.add(fn);
const emitPlay = () => playListeners.forEach((fn) => fn(playing));

export const isPlaying = () => playing;
export const playhead = () => (playing ? Math.max(0, getCtx().currentTime - startedAt) : position);

function schedule(ctx, destination, from, when) {
  const made = [];
  for (const clip of state.clips) {
    const buffer = soundOf(clip);
    const end = clip.start + clip.len;
    if (!buffer || end <= from || state.muted.includes(clip.lane)) continue;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = clip.offset + clip.len > buffer.duration + 0.01;
    const skip = Math.max(0, from - clip.start);
    const at = when + Math.max(0, clip.start - from);
    const length = end - Math.max(from, clip.start);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(clip.volume, at + 0.005);
    gain.gain.setValueAtTime(clip.volume, at + Math.max(0.005, length - 0.01));
    gain.gain.linearRampToValueAtTime(0, at + length);
    src.connect(gain).connect(destination);
    let offset = clip.offset + skip;
    if (src.loop) offset %= buffer.duration;
    src.start(at, offset);
    src.stop(at + length);
    made.push(src);
  }
  return made;
}

function halt() {
  for (const n of nodes) {
    try {
      n.stop();
    } catch {
      /* already stopped */
    }
  }
  nodes = [];
  clearTimeout(endTimer);
}

export async function play(from = position) {
  await resumeAudio();
  await prepareAll();
  halt();
  const end = songEnd();
  if (from >= end - 0.05) from = 0;
  const ctx = getCtx();
  const when = ctx.currentTime + 0.03;
  startedAt = when - from;
  nodes = schedule(ctx, getMaster(), from, when);
  playing = true;
  endTimer = setTimeout(stop, Math.max(0, end - from + 0.1) * 1000);
  emitPlay();
}

export function pause() {
  if (!playing) return;
  position = playhead();
  playing = false;
  halt();
  emitPlay();
}

export function stop() {
  playing = false;
  position = 0;
  halt();
  emitPlay();
}

export function seek(sec) {
  position = Math.max(0, sec);
  if (playing) play(position);
  else emitPlay();
}

function restartIfPlaying() {
  if (playing) play(playhead());
}

// ---------------------------------------------------------------- export

export async function renderSongBuffer() {
  await prepareAll();
  const rate = 44100;
  const ctx = new OfflineAudioContext(2, Math.ceil((songEnd() + 0.3) * rate), rate);
  schedule(ctx, ctx.destination, 0, 0);
  return normalize(await ctx.startRendering());
}

// ---------------------------------------------------------------- saving
// Every song with something in it is kept, under "My songs".

let opening;
function db() {
  opening ||= new Promise((resolve, reject) => {
    const req = indexedDB.open("dawsons-studio", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("project");
      req.result.createObjectStore("sources");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}
const request = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const read = async (store, fn) => request(fn((await db()).transaction(store).objectStore(store)));
const done = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = tx.onabort = () => reject(tx.error);
  });

const stored = new Set();
let saveTimer = null;
let restored = false;
export const saveStatus = { failed: false };

async function save() {
  const d = await db();
  const tx = d.transaction(["project", "sources"], "readwrite");
  for (const clip of state.clips) {
    for (const id of [clip.sourceId, clip.voice?.rawId]) {
      if (!id || stored.has(id) || !sources.has(id)) continue;
      const b = sources.get(id);
      const channels = [];
      // 16-bit is plenty for autosave and takes half the space.
      for (let c = 0; c < b.numberOfChannels; c++) channels.push(Int16Array.from(b.getChannelData(c), (v) => Math.max(-1, Math.min(1, v)) * 32767));
      tx.objectStore("sources").put({ channels, sampleRate: b.sampleRate }, id);
      stored.add(id);
    }
  }
  const songs = tx.objectStore("project");
  if (state.clips.length) songs.put({ id: state.id, name: state.name, updated: Date.now(), json: snapshot() }, `song:${state.id}`);
  else songs.delete(`song:${state.id}`);
  songs.put(state.id, "currentId");
  await done(tx);
}

async function flush() {
  clearTimeout(saveTimer);
  if (!restored) return false;
  try {
    await save();
    saveStatus.failed = false;
  } catch {
    saveStatus.failed = true;
  }
  return !saveStatus.failed;
}

function scheduleSave() {
  if (!restored) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 600);
}

export async function listSongs() {
  const all = await read("project", (s) => s.getAll());
  return all.filter((r) => r && r.json).sort((a, b) => b.updated - a.updated);
}

async function loadSources(clips) {
  for (const id of new Set(clips.flatMap((c) => [c.sourceId, c.voice?.rawId]).filter(Boolean))) {
    if (sources.has(id)) continue;
    const data = await read("sources", (s) => s.get(id));
    if (!data) continue;
    const buffer = getCtx().createBuffer(data.channels.length, data.channels[0].length, data.sampleRate);
    data.channels.forEach((channel, i) => buffer.copyToChannel(Float32Array.from(channel, (v) => v / 32767), i));
    sources.set(id, buffer);
    stored.add(id);
  }
}

async function show(song) {
  stop();
  await loadSources(song.clips);
  song.clips = song.clips.filter((c) => sources.has(c.sourceId));
  Object.assign(state, blank(), song);
  undoStack = [];
  redoStack = [];
  await prepareAll();
}

// Returns false if the song in front of you could not be kept.
export async function newSong() {
  if (state.clips.length && !(await flush()) && !window.confirm("This song can't be saved here. Start a new one and lose it?")) return false;
  stop();
  const names = await listSongs().then((s) => s.map((r) => r.name), () => []);
  let number = names.length + 1;
  while (names.includes(`Song ${number}`)) number++;
  Object.assign(state, blank(`Song ${number}`));
  undoStack = [];
  redoStack = [];
  emit();
  return true;
}

export async function openSong(id) {
  if (id === state.id) return;
  await flush();
  const record = await read("project", (s) => s.get(`song:${id}`));
  if (!record) return;
  await show({ ...JSON.parse(record.json), id: record.id, name: record.name });
  emit();
}

export async function deleteSong(id) {
  const d = await db();
  const tx = d.transaction("project", "readwrite");
  tx.objectStore("project").delete(`song:${id}`);
  await done(tx);
  if (id === state.id) {
    stop();
    Object.assign(state, blank());
    undoStack = [];
    redoStack = [];
    emit();
  }
}

export function rename(name) {
  state.name = name.trim().slice(0, 40) || state.name;
  emit();
}

export async function restoreSaved() {
  try {
    // Songs autosaved before there was a list lived under "current".
    const legacy = await read("project", (s) => s.get("current"));
    if (legacy) {
      const old = JSON.parse(legacy);
      const id = old.id || uid();
      const d = await db();
      const tx = d.transaction("project", "readwrite");
      if (old.clips.length) tx.objectStore("project").put({ id, name: "My song", updated: Date.now(), json: JSON.stringify({ ...old, id }) }, `song:${id}`);
      tx.objectStore("project").put(id, "currentId");
      tx.objectStore("project").delete("current");
      await done(tx);
    }
    const songs = await listSongs();
    const wanted = new Set(songs.flatMap((r) => JSON.parse(r.json).clips.flatMap((c) => [c.sourceId, c.voice?.rawId])));
    for (const key of await read("sources", (s) => s.getAllKeys())) {
      if (!wanted.has(key)) (await db()).transaction("sources", "readwrite").objectStore("sources").delete(key);
    }
    const currentId = await read("project", (s) => s.get("currentId"));
    const current = songs.find((r) => r.id === currentId);
    if (current) await show({ ...JSON.parse(current.json), id: current.id, name: current.name });
    else if (songs.length) state.name = `Song ${songs.length + 1}`;
  } catch {
    saveStatus.failed = true; // private window or blocked storage: still usable
  }
  restored = true;
  for (const fn of listeners) fn();
}
