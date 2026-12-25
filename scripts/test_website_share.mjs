// Checks share links and page protections for website/. Run: node scripts/test_website_share.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { escapeHtml, encodeSharedState, decodeSharedState, cleanPatternTrack } from "../website/js/share-state.js";
import { DEMO_SONGS } from "../website/js/demo-songs.js";

const site = fileURLToPath(new URL("../website/", import.meta.url));
const track = (extra = {}) => ({ kind: "pattern", name: "Drums", family: "drums", hits: [{ step: 0, sound: "kick" }], totalSteps: 16, ...extra });
const oldEncode = (state) => encodeURIComponent(btoa(JSON.stringify(state)));
const ATTACK = '<img src=x onerror="window.__pwned=1">';

test("a script in a track name is escaped", () => {
  const { tracks } = decodeSharedState(oldEncode({ bpm: 100, tracks: [track({ name: ATTACK })] }));
  assert.equal(tracks[0].name, ATTACK);
  assert.equal(escapeHtml(tracks[0].name), "&lt;img src=x onerror=&quot;window.__pwned=1&quot;&gt;");
});

test("app.js never puts a name into markup unescaped", () => {
  const js = readFileSync(`${site}js/app.js`, "utf8");
  assert.doesNotMatch(js, /[>}"]\$\{(track|t)\.name\}</);
  assert.doesNotMatch(js, /(track__name">|project=")\$\{name\}/);
});

test("old links still open, new links carry any language", () => {
  assert.equal(decodeSharedState(oldEncode({ song: null, bpm: 90, tracks: [track({ name: "Café" })] })).tracks[0].name, "Café");
  const state = { song: null, bpm: 90, tracks: [track({ name: "🥁 太鼓 “x” → y", loop: true, pitchSemitones: -3 })] };
  const got = decodeSharedState(encodeSharedState(state));
  assert.equal(got.bpm, 90);
  assert.equal(got.tracks[0].name, "🥁 太鼓 “x” → y");
  assert.deepEqual(got.tracks[0].hits, state.tracks[0].hits);
  assert.equal(got.tracks[0].loop, true);
  assert.equal(got.tracks[0].pitchSemitones, -3);
});

test("every demo song's patterns survive sharing unchanged", () => {
  let checked = 0;
  for (const song of DEMO_SONGS) {
    const patterns = [...song.layers.filter((l) => l.pattern).map((l) => ({ family: l.family, ...l.pattern }))];
    if (song.drumsPattern) patterns.push({ family: "drums", ...song.drumsPattern });
    for (const p of patterns) {
      const safe = cleanPatternTrack(track({ name: "x", family: p.family, hits: p.hits, totalSteps: p.totalSteps }));
      assert.equal(safe.totalSteps, p.totalSteps, song.title);
      assert.deepEqual(safe.hits, p.hits, `${song.title} ${p.family}`);
      checked++;
    }
  }
  assert.ok(checked > 0);
});

test("bad data is refused or clamped", () => {
  for (const bad of ["", "%%%", "not base64!", oldEncode(null), oldEncode({}), oldEncode({ tracks: "x" }), "A".repeat(200001)]) assert.equal(decodeSharedState(bad), null);
  for (const family of ["constructor", "__proto__", '"><img>', 5, undefined]) assert.equal(cleanPatternTrack(track({ family })), null);
  const t = cleanPatternTrack(track({
    totalSteps: 1e9, name: "a".repeat(5000), pitchSemitones: ATTACK, pan: 99, reverbWet: "1",
    hits: [{ step: -1, sound: "kick" }, { step: 2, sound: ATTACK }, { step: "3", sound: "kick" }, null, { step: 4, sound: "snare", extra: 1 }],
  }));
  assert.equal(t.totalSteps, 1024);
  assert.equal(t.name.length, 120);
  assert.equal(t.pitchSemitones, 0);
  assert.equal(t.pan, 1);
  assert.equal(t.reverbWet, 0);
  assert.deepEqual(t.hits, [{ step: 4, sound: "snare" }]);
  assert.equal(decodeSharedState(oldEncode({ bpm: 1e9, tracks: Array(500).fill(track()) })).tracks.length, 64);
  assert.equal(decodeSharedState(oldEncode({ tracks: Array(60).fill(track({ totalSteps: 1024 })) })).tracks.length, 8);
});

test("every page has a content policy and no inline scripts", () => {
  const pages = readdirSync(site, { recursive: true }).filter((f) => f.endsWith(".html"));
  assert.ok(pages.length >= 10);
  for (const page of pages) {
    const html = readFileSync(site + page, "utf8");
    assert.match(html, /http-equiv="Content-Security-Policy" content="[^"]*script-src 'self';/, page);
    assert.doesNotMatch(html, /<script(?![^>]*(\ssrc=|ld\+json))/, page);
    assert.doesNotMatch(html, /\son[a-z]+="/, page);
    assert.doesNotMatch(html, /releases\/download/, page);
  }
});

test("every page has one h1, and the public pages link to privacy", () => {
  const pages = readdirSync(site).filter((f) => f.endsWith(".html")).concat("app/index.html", "studio/index.html");
  for (const p of pages) assert.equal(readFileSync(site + p, "utf8").match(/<h1[\s>]/g)?.length, 1, p);
  for (const p of pages.filter((f) => !["studio/index.html", "privacy.html"].includes(f))) assert.match(readFileSync(site + p, "utf8"), /privacy\.html"/, p);
});

test("Discover asks YouTube for nothing until a video is pressed", () => {
  assert.doesNotMatch(readFileSync(`${site}js/discover.js`, "utf8"), /<iframe/);
  assert.doesNotMatch(readFileSync(`${site}discover.html`, "utf8"), /<iframe|ytimg/);
});

test("no page offers the desktop app as if it could be downloaded", () => {
  for (const f of readdirSync(site).filter((n) => /\.(html|txt)$/.test(n))) {
    const text = readFileSync(site + f, "utf8");
    if (/desktop app/i.test(text)) assert.match(text, /coming soon/i, f);
  }
});
