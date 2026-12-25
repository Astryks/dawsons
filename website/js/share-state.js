// Everything a share link or a saved project can put into the page goes
// through here first: escapeHtml() for text placed into markup, and
// strict checks for the project data itself (a link can contain anything).
import { FAMILY_PALETTES, DEFAULT_STEPS } from "./pattern-editor.js";

const MAX_ENCODED_LENGTH = 200000;
const MAX_TRACKS = 64;
const MAX_STEPS = 1024;
const MAX_TOTAL_STEPS = 8192; // across all tracks: each step is real audio in memory
const MAX_NAME_LENGTH = 120;

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function clampNumber(value, min, max, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function cleanName(value) {
  const name = typeof value === "string" ? Array.from(value).slice(0, MAX_NAME_LENGTH).join("").trim() : "";
  return name || "Track";
}

export function cleanFamily(value) {
  return typeof value === "string" && Object.hasOwn(FAMILY_PALETTES, value) ? value : null;
}

export function cleanBpm(value) {
  return Math.round(clampNumber(value, 40, 240, 120));
}

/** Mixer/effect settings shared by pattern and audio tracks. */
export function cleanTrackSettings(data) {
  return {
    muted: data.muted === true,
    solo: data.solo === true,
    pan: clampNumber(data.pan, -1, 1, 0),
    pitchSemitones: Math.round(clampNumber(data.pitchSemitones, -24, 24, 0)),
    reverbWet: clampNumber(data.reverbWet, 0, 1, 0),
    delayWet: clampNumber(data.delayWet, 0, 1, 0),
    startOffsetSec: clampNumber(data.startOffsetSec, 0, 3600, 0),
    loop: data.loop === true,
  };
}

/** A safe copy of one pattern track, or null if it isn't one we can play. */
export function cleanPatternTrack(data) {
  if (!data || typeof data !== "object" || data.kind !== "pattern") return null;
  const family = cleanFamily(data.family);
  if (!family) return null;
  const totalSteps = Number.isInteger(data.totalSteps) ? Math.min(MAX_STEPS, Math.max(1, data.totalSteps)) : DEFAULT_STEPS;
  const sounds = new Set(FAMILY_PALETTES[family].map((s) => s.key));
  const hits = [];
  for (const hit of Array.isArray(data.hits) ? data.hits.slice(0, MAX_STEPS * 4) : []) {
    if (!hit || !Number.isInteger(hit.step) || hit.step < 0 || hit.step >= totalSteps) continue;
    if (family !== "drums" && typeof hit.note === "number" && hit.note >= 0 && hit.note <= 127) hits.push({ step: hit.step, note: hit.note });
    else if (sounds.has(hit.sound)) hits.push({ step: hit.step, sound: hit.sound });
  }
  return { kind: "pattern", name: cleanName(data.name), family, hits, totalSteps, ...cleanTrackSettings(data) };
}

/** base64 of UTF-8 JSON, so any name works (btoa alone rejects emoji and most scripts). */
export function encodeSharedState(state) {
  let binary = "";
  for (const byte of new TextEncoder().encode(JSON.stringify(state))) binary += String.fromCharCode(byte);
  return encodeURIComponent(btoa(binary));
}

/** The checked contents of a share link, or null if it isn't a valid one. */
export function decodeSharedState(encoded) {
  let raw;
  try {
    if (typeof encoded !== "string" || encoded.length > MAX_ENCODED_LENGTH) return null;
    const binary = atob(decodeURIComponent(encoded));
    let json;
    try {
      json = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
    } catch {
      json = binary; // links made before UTF-8 encoding, with names like "Café"
    }
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.tracks)) return null;
  const tracks = [];
  let steps = 0;
  for (const data of raw.tracks.slice(0, MAX_TRACKS)) {
    const track = cleanPatternTrack(data);
    if (!track || steps + track.totalSteps > MAX_TOTAL_STEPS) continue;
    steps += track.totalSteps;
    tracks.push(track);
  }
  return { song: typeof raw.song === "string" ? raw.song : null, bpm: cleanBpm(raw.bpm), tracks };
}
