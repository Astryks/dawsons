// The studio screen. Design rule: every action is a big button with a picture
// and a word, and anything can be undone.

import * as P from "./project.js";
import { SOUNDS, transform, trimSilence } from "./voice.js";
import { SHELF, buildSound } from "./sounds.js";
import { getCtx, getMaster, resumeAudio, decode } from "../../studio/js/audio.js";
import { renderSong } from "../maker/render.js";
import { $, el, say, working } from "./ui.js";
import { openPicker, closePanel, initPlay } from "./play.js";
import { GROUPS, instrumentById } from "./catalog.js";
import { parsePrompt, writeIdeas, arrange } from "../maker/composer.js";
import { encodeWav } from "../wav-encoder.js";
import { Mp3Encoder } from "../vendor/lamejs-1.2.7.js";

const LANE_H = 88;
let pps = 60; // pixels per second
let selectedId = null;
let showMore = false;

const selected = () => P.state.clips.find((c) => c.id === selectedId);
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const grid = () => 60 / P.state.bpm / 2;
const snap = (s) => Math.max(0, Math.round(s / grid()) * grid());

// ---------------------------------------------------------------- timeline

function drawWave(canvas, clip) {
  const buffer = P.soundOf(clip);
  if (!buffer) return;
  const width = Math.max(1, Math.min(4000, Math.round(clip.len * pps)));
  canvas.width = width;
  canvas.height = 40;
  const g = canvas.getContext("2d");
  g.fillStyle = "rgba(255,255,255,0.9)";
  const d = buffer.getChannelData(0);
  const perPixel = (clip.len / width) * buffer.sampleRate;
  const start = clip.offset * buffer.sampleRate;
  for (let x = 0; x < width; x += 3) {
    let peak = 0;
    for (let i = 0; i < perPixel * 3; i += 16) peak = Math.max(peak, Math.abs(d[Math.floor(start + x * perPixel + i) % d.length] || 0));
    const h = Math.max(2, Math.min(1, peak) * 38);
    g.fillRect(x, 20 - h / 2, 2, h);
  }
}

const badges = (c) =>
  [c.pitch ? `${c.pitch > 0 ? "⬆" : "⬇"}${Math.abs(c.pitch)}` : "", c.speed > 1.01 ? "🐢" : c.speed < 0.99 ? "🐇" : "", c.reversed ? "◀ backwards" : "", c.echo ? "echo" : ""]
    .filter(Boolean)
    .join(" ");

function clipNode(clip) {
  const isSelected = clip.id === selectedId;
  const node = el(
    "div",
    {
      class: `clip c-${clip.color}${isSelected ? " is-selected" : ""}${clip.lane ? "" : " is-top"}`,
      tabindex: "0",
      role: "button",
      "aria-label": `${clip.name}, track ${clip.lane + 1}, starts at ${fmt(clip.start)}`,
      "data-id": clip.id,
      style: `left:${clip.start * pps}px;top:${clip.lane * LANE_H + 6}px;width:${Math.max(26, clip.len * pps)}px`,
    },
    el("span", { class: "clip__name" }, `${clip.emoji} ${clip.name} ${badges(clip)}`),
    el("canvas", { class: "clip__wave" }),
    isSelected && el("span", { class: "grip grip--flip", title: "Drag left to play it backwards" }, "⇄"),
    isSelected && el("span", { class: "grip grip--pitch", title: "Drag up or down to change how high it is" }, "↕"),
    el("span", { class: "grip grip--size", title: "Drag to make it longer or shorter" }),
  );
  drawWave(node.querySelector("canvas"), clip);
  return node;
}

function render() {
  if (selectedId && !selected()) selectedId = null;
  const lanes = Math.max(4, ...P.state.clips.map((c) => c.lane + 2));
  const seconds = Math.max(P.songEnd() + 10, ($("#scroll").clientWidth || 800) / pps);
  const stage = $("#stage");
  stage.style.width = `${seconds * pps}px`;
  stage.style.height = `${lanes * LANE_H}px`;
  stage.style.setProperty("--beat", `${(60 / P.state.bpm) * pps}px`);

  const used = new Set(P.state.clips.map((c) => c.lane));
  let empty = 0;
  while (used.has(empty)) empty++;
  stage.replaceChildren(
    ...[
    ...Array.from({ length: lanes }, (_, i) => el("div", { class: `lane${P.state.muted.includes(i) ? " is-muted" : ""}`, style: `top:${i * LANE_H}px` })),
    ...P.state.clips.map(clipNode),
    P.state.clips.length ? el("button", { type: "button", class: "addlane", style: `top:${empty * LANE_H + 20}px`, onclick: () => openPicker() }, "➕ Add instrument") : null,
    el("div", { id: "head" }),
    ].filter(Boolean),
  );
  $("#lanes").replaceChildren(
    ...Array.from({ length: lanes }, (_, i) => {
      const off = P.state.muted.includes(i);
      return el("button", { type: "button", class: `lanehead${off ? " is-muted" : ""}`, "aria-pressed": String(off), "aria-label": `Track ${i + 1}: ${off ? "off" : "on"}`, onclick: () => P.toggleMute(i) }, el("strong", {}, P.state.clips.find((c) => c.lane === i)?.emoji || String(i + 1)), el("span", {}, off ? "🔇 off" : "🔊 on"));
    }),
  );
  const ruler = $("#ruler");
  ruler.style.width = stage.style.width;
  ruler.replaceChildren(...Array.from({ length: Math.ceil(seconds / 5) }, (_, i) => el("span", { style: `left:${i * 5 * pps}px` }, fmt(i * 5))));

  $("#welcome").hidden = P.state.clips.length > 0;
  $("#undo").disabled = !P.canUndo();
  $("#redo").disabled = !P.canRedo();
  $("#export").disabled = !P.state.clips.length;
  renderTools();
  moveHead();
  if (P.saveStatus.failed) say("This browser won't let me keep your song. Save it before closing.", { error: true });
}

function moveHead() {
  const head = $("#head");
  if (head) head.style.left = `${P.playhead() * pps}px`;
  $("#time").textContent = `${fmt(P.playhead())} / ${fmt(P.songEnd())}`;
}
function tick() {
  moveHead();
  if (P.isPlaying()) {
    const view = $("#scroll");
    const x = P.playhead() * pps;
    if (x > view.scrollLeft + view.clientWidth - 60 || x < view.scrollLeft) view.scrollLeft = x - 60;
    requestAnimationFrame(tick);
  }
}

// ---------------------------------------------------------------- tools

const tool = (icon, label, onclick, extra = {}) => el("button", { type: "button", class: "tool", onclick, ...extra }, el("span", { "aria-hidden": "true" }, icon), label);

// One change at a time, so quick repeated taps all count.
let shaping = Promise.resolve();
const shape = (changes) => {
  const id = selectedId;
  shaping = shaping.then(() =>
    working("Changing the sound…", async () => {
      const clip = P.state.clips.find((c) => c.id === id);
      if (clip) await P.reshape(id, changes(clip));
    }),
  );
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function renderTools() {
  const bar = $("#tools");
  const clip = selected();
  if (!clip) {
    bar.replaceChildren(el("p", { class: "hint" }, P.state.clips.length ? "Tap a coloured block to change it. Drag it to move it." : "Your song will appear above."));
    return;
  }
  const louder = (by) => () => {
    P.checkpoint();
    P.update(clip.id, { volume: clamp(clip.volume * by, 0.1, 2) });
    say(`Volume ${Math.round(selected().volume * 100)}%`);
  };
  const cut = () => {
    const at = P.playhead();
    // Cut at the red line if it is inside the block, otherwise down the middle.
    P.split(clip.id, at > clip.start + 0.1 && at < clip.start + clip.len - 0.1 ? at : clip.start + clip.len / 2);
  };
  const buttons = [
    el("strong", { class: "tools__name" }, `${clip.emoji} ${clip.name}`),
    tool("⬆️", "Higher", () => shape((c) => ({ pitch: clamp(c.pitch + 2, -12, 12) }))),
    tool("⬇️", "Lower", () => shape((c) => ({ pitch: clamp(c.pitch - 2, -12, 12) }))),
    tool("◀️", "Backwards", () => shape((c) => ({ reversed: !c.reversed })), { "aria-pressed": String(clip.reversed) }),
    clip.voice && tool("🎭", "Change sound", () => openSing(clip.id)),
    clip.part && clip.part.inst !== "drums" && tool("🎼", "Change instrument", () => openPicker(clip.id)),
    tool("📄", "Copy", () => {
      const copy = P.duplicate(clip.id);
      if (copy) {
        selectedId = copy.id;
        render();
      }
    }),
    tool("🗑️", "Delete", () => (P.remove(clip.id), say("Deleted. Press Undo to bring it back."))),
    tool("➕", showMore ? "Less" : "More", () => ((showMore = !showMore), renderTools())),
    ...(showMore
      ? [
          tool("🐢", "Slower", () => shape((c) => ({ speed: clamp(c.speed * 1.25, 0.5, 2) }))),
          tool("🐇", "Faster", () => shape((c) => ({ speed: clamp(c.speed / 1.25, 0.5, 2) }))),
          tool("🌊", "Echo", () => shape((c) => ({ echo: !c.echo })), { "aria-pressed": String(clip.echo) }),
          tool("🔊", "Louder", louder(1.3)),
          tool("🔉", "Quieter", louder(1 / 1.3)),
          tool("✂️", "Cut in two", cut),
        ]
      : []),
  ];
  buttons.push(el("p", { class: "hint tools__help" }, "On the block: drag ⇄ left to play it backwards · drag ↕ up or down to change how high it is · drag the white tab to make it longer."));
  bar.replaceChildren(...buttons.filter(Boolean));
}

// ---------------------------------------------------------------- dragging

let drag = null;
let pressedClip = false;
$("#stage").addEventListener("pointerdown", (e) => {
  const node = e.target.closest(".clip");
  pressedClip = !!node;
  if (!node) return;
  const clip = P.state.clips.find((c) => c.id === node.dataset.id);
  const grip = e.target.closest(".grip")?.classList;
  const kind = grip?.contains("grip--flip") ? "flip" : grip?.contains("grip--pitch") ? "pitch" : grip?.contains("grip--size") ? "size" : "move";
  if (selectedId !== clip.id) {
    selectedId = clip.id;
    render();
  }
  drag = { kind, id: clip.id, x: e.clientX, y: e.clientY, start: clip.start, lane: clip.lane, len: clip.len, moved: false, pitch: clip.pitch };
  e.preventDefault();
});

window.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  if (Math.hypot(dx, dy) > 5) drag.moved = true;
  if (!drag.moved) return;
  const node = document.querySelector(`.clip[data-id="${drag.id}"]`);
  if (!node) return;
  if (drag.kind === "move") {
    drag.newStart = snap(drag.start + dx / pps);
    drag.newLane = Math.max(0, drag.lane + Math.round(dy / LANE_H));
    node.style.left = `${drag.newStart * pps}px`;
    node.style.top = `${drag.newLane * LANE_H + 6}px`;
  } else if (drag.kind === "size") {
    drag.newLen = Math.max(0.2, snap(drag.start + drag.len + dx / pps) - drag.start);
    node.style.width = `${drag.newLen * pps}px`;
  } else if (drag.kind === "pitch") {
    drag.newPitch = clamp(drag.pitch - Math.round(dy / 14), -12, 12);
    say(`Pitch ${drag.newPitch > 0 ? "+" : ""}${drag.newPitch}`);
  } else {
    drag.flip = dx < -30;
    node.style.transform = drag.flip ? "scaleX(-1)" : "";
  }
});

window.addEventListener("pointerup", () => {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.kind === "flip") {
    if (!d.moved || d.flip) shape((c) => ({ reversed: !c.reversed }));
    else render();
  } else if (!d.moved) return;
  else if (d.kind === "pitch") {
    if (d.newPitch !== undefined && d.newPitch !== d.pitch) shape(() => ({ pitch: d.newPitch }));
  } else if (d.kind === "size" && d.newLen !== undefined) {
    const clip = P.state.clips.find((c) => c.id === d.id);
    if (P.overlaps(clip.lane, clip.start, d.newLen, d.id)) render();
    else {
      P.checkpoint();
      P.update(d.id, { len: d.newLen });
    }
  } else if (d.kind === "move" && d.newStart !== undefined) {
    const lane = P.overlaps(d.newLane, d.newStart, d.len, d.id) ? P.freeLane(d.newStart, d.len) : d.newLane;
    P.checkpoint();
    P.update(d.id, { start: d.newStart, lane });
  }
});
window.addEventListener("pointercancel", () => {
  if (drag) {
    drag = null;
    render();
  }
});

// Tapping the time bar or an empty spot moves the red line there.
const seekFrom = (e) => P.seek((e.clientX - $("#ruler").getBoundingClientRect().left) / pps);
$("#ruler").addEventListener("click", seekFrom);
$("#stage").addEventListener("click", (e) => {
  // Selecting redraws the block, so the click can land on the stage itself.
  if (pressedClip || e.target.closest(".clip, .addlane")) return;
  selectedId = null;
  seekFrom(e);
  render();
});
$("#stage").addEventListener("keydown", (e) => {
  const node = e.target.closest(".clip");
  if (node && e.key === "Enter") {
    selectedId = node.dataset.id;
    render();
  }
});

// ---------------------------------------------------------------- adding

async function place(buffer, info, at) {
  const clip = await P.addClip({ buffer, start: at?.start ?? snap(P.playhead()), lane: at?.lane, ...info });
  selectedId = clip.id;
  render();
  document.querySelector(`.clip[data-id="${clip.id}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  return clip;
}

const addShelfItem = (item, at) =>
  working(`Adding ${item.name}…`, async () => {
    await place(await buildSound(item, P.state.bpm), { name: item.name, emoji: item.emoji, color: item.color }, at);
  });

let previewing = null;
async function preview(buffer) {
  await resumeAudio();
  previewing?.stop();
  previewing = getCtx().createBufferSource();
  previewing.buffer = buffer;
  previewing.connect(getMaster());
  previewing.start();
}

function dropTarget(x, y) {
  const box = $("#scroll").getBoundingClientRect();
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
  const stage = $("#stage").getBoundingClientRect();
  return { start: snap((x - stage.left) / pps), lane: Math.max(0, Math.floor((y - stage.top) / LANE_H)) };
}

// Shelf tiles: tap to add, or drag onto the song. Pointer events, so it
// works with a mouse and a finger alike.
function makeDraggable(tile, item) {
  // Safari decides on the very first finger movement whether to scroll, so
  // claim sideways movement straight away and leave up/down to the list.
  let touch = null;
  let sideways = null;
  tile.addEventListener("touchstart", (e) => ((touch = e.touches[0]), (sideways = null)), { passive: true });
  tile.addEventListener(
    "touchmove",
    (e) => {
      const now = e.touches[0];
      sideways ??= Math.abs(now.clientX - touch.clientX) >= Math.abs(now.clientY - touch.clientY);
      if (sideways) e.preventDefault();
    },
    { passive: false },
  );
  tile.addEventListener("pointerdown", (down) => {
    if (down.button !== 0) return;
    let ghost = null;
    const move = (e) => {
      const dx = e.clientX - down.clientX;
      const dy = e.clientY - down.clientY;
      if (!ghost && Math.hypot(dx, dy) < 8) return;
      // A finger moving up or down is scrolling the list, not dragging.
      if (!ghost && e.pointerType === "touch" && sideways === false) return finish();
      ghost ||= document.body.appendChild(el("div", { class: `ghost c-${item.color}` }, `${item.emoji} ${item.name}`));
      ghost.style.left = `${e.clientX}px`;
      ghost.style.top = `${e.clientY}px`;
      $("#scroll").classList.toggle("is-target", !!dropTarget(e.clientX, e.clientY));
    };
    const finish = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    const end = (e) => {
      finish();
      $("#scroll").classList.remove("is-target");
      if (!ghost) return;
      ghost.remove();
      tile.dataset.dragged = "1";
      setTimeout(() => delete tile.dataset.dragged);
      const target = e.type === "pointerup" && dropTarget(e.clientX, e.clientY);
      if (target) addShelfItem(item, target);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  });
  tile.addEventListener("click", () => !tile.dataset.dragged && addShelfItem(item));
}

function buildShelf() {
  $("#shelf").replaceChildren(
    ...SHELF.map((group) =>
      el(
        "section",
        {},
        el("h3", {}, group.title),
        el(
          "div",
          { class: "tiles" },
          ...group.items.map((item) => {
            const add = el("button", { type: "button", class: `tile c-${item.color}`, "aria-label": `Add ${item.name}` }, el("span", { "aria-hidden": "true" }, item.emoji), item.name);
            makeDraggable(add, item);
            const hear = el("button", { type: "button", class: "hear", "aria-label": `Hear ${item.name}`, onclick: () => working("Loading…", async () => preview(await buildSound(item, P.state.bpm))) }, "▶");
            return el("div", { class: "tilewrap" }, add, hear);
          }),
        ),
      ),
    ),
  );
}

async function addFiles(files, at) {
  for (const file of files) {
    await working(`Opening ${file.name}…`, async () => {
      if (file.size > 60e6) throw new Error("That file is too big. Try one under 60 MB.");
      let buffer;
      try {
        buffer = await decode(await file.arrayBuffer());
      } catch {
        throw new Error(`I can't play “${file.name}”. Try an MP3 or WAV file.`);
      }
      await place(buffer, { name: file.name.replace(/\.[^.]+$/, "").slice(0, 30), emoji: "📁", color: "blue" }, at);
    });
  }
}
$("#file").addEventListener("change", (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  addFiles(files);
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  e.preventDefault();
  if (e.dataTransfer?.files.length) addFiles([...e.dataTransfer.files], dropTarget(e.clientX, e.clientY) || undefined);
});

// ---------------------------------------------------------------- singing

const sing = { take: null, result: null, sound: null, clipId: null, recorder: null, stream: null, request: 0 };
const singDialog = $("#sing-dialog");

function showStep(step) {
  for (const node of singDialog.querySelectorAll("[data-step]")) node.hidden = node.dataset.step !== step;
}

function openSing(clipId = null) {
  P.pause();
  sing.clipId = clipId;
  sing.take = sing.result = sing.sound = null;
  $("#sing-more").value = "";
  const clip = clipId && P.state.clips.find((c) => c.id === clipId);
  if (clip) sing.take = P.source(clip.voice.rawId);
  showStep(clip ? "choose" : "start");
  $("#sing-add").disabled = true;
  $("#sing-add").textContent = clip ? "✅ Use this sound" : "✅ Add to my song";
  $("#sing-note").textContent = "";
  for (const b of $("#sounds").children) b.setAttribute("aria-pressed", "false");
  singDialog.showModal();
}

function stopRecording() {
  if (sing.recorder?.state === "recording") sing.recorder.stop();
}

async function startRecording() {
  await resumeAudio();
  try {
    sing.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
  } catch {
    showStep("start");
    $("#mic-help").textContent = "I can't hear you yet. Ask a grown-up to allow the microphone for this site, then tap Record again.";
    return;
  }
  $("#mic-help").textContent = "";
  const run = ++sing.request;
  showStep("count");
  for (let n = 3; n > 0; n--) {
    $("#count").textContent = n;
    await new Promise((r) => setTimeout(r, 700));
    if (run !== sing.request) return;
  }
  const chunks = [];
  const recorder = (sing.recorder = new MediaRecorder(sing.stream));
  recorder.ondataavailable = (e) => chunks.push(e.data);

  const analyser = getCtx().createAnalyser();
  getCtx().createMediaStreamSource(sing.stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const meter = () => {
    if (recorder.state !== "recording") return;
    analyser.getFloatTimeDomainData(samples);
    const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    $("#meter").style.width = `${Math.min(100, peak * 160)}%`;
    requestAnimationFrame(meter);
  };

  const limit = setTimeout(stopRecording, 30000);
  recorder.onstop = async () => {
    clearTimeout(limit);
    sing.stream.getTracks().forEach((t) => t.stop());
    if (run !== sing.request) return;
    showStep("thinking");
    try {
      const raw = await decode(await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer());
      sing.take = trimSilence(raw);
    } catch {
      sing.take = null;
    }
    if (!sing.take) {
      showStep("start");
      $("#mic-help").textContent = "That was very quiet. Try again, a bit closer to the microphone.";
      return;
    }
    showStep("choose");
    chooseSound("me");
  };
  recorder.start();
  showStep("recording");
  meter();
}

async function chooseSound(id) {
  const run = ++sing.request;
  const info = SOUNDS.find((s) => s.id === id) || instrumentById(id);
  for (const b of $("#sounds").children) b.setAttribute("aria-pressed", String(b.dataset.sound === id));
  $("#sing-add").disabled = true;
  $("#sing-note").textContent = `Turning you into ${info.name}…`;
  try {
    const result = await transform(sing.take, id);
    if (run !== sing.request) return;
    sing.result = result;
    sing.sound = info;
    $("#sing-add").disabled = false;
    $("#sing-note").textContent = `Listen! This is you as ${info.name}. Try another, or add it.`;
    preview(result);
  } catch (err) {
    if (run === sing.request) $("#sing-note").textContent = err.message;
  }
}

$("#sounds").append(...SOUNDS.map((s) => el("button", { type: "button", class: "sound", "data-sound": s.id, "aria-pressed": "false", onclick: () => chooseSound(s.id) }, el("span", { "aria-hidden": "true" }, s.emoji), s.name)));
$("#mic").addEventListener("click", startRecording);
$("#mic-stop").addEventListener("click", stopRecording);
$("#sing-again").addEventListener("click", () => {
  sing.request++;
  previewing?.stop();
  sing.clipId = null;
  $("#sing-add").textContent = "✅ Add to my song";
  showStep("start");
});
$("#sing-add").addEventListener("click", () => {
  const { take, result, sound, clipId } = sing;
  singDialog.close();
  working("Adding your sound…", async () => {
    const name = sound.id === "me" ? "My voice" : sound.name;
    if (clipId) {
      await P.reshape(clipId, { sourceId: P.addSource(result), name, emoji: sound.emoji });
    } else {
      await place(result, { name, emoji: sound.emoji, color: "pink", voice: { rawId: P.addSource(take) } });
    }
  });
});
singDialog.addEventListener("close", () => {
  sing.request++;
  stopRecording();
  sing.stream?.getTracks().forEach((t) => t.stop());
  previewing?.stop();
});

// ---------------------------------------------------------------- make me a song

const STYLES = [
  ["😀", "Happy", "happy pop"],
  ["😌", "Chill", "lofi chill"],
  ["🕺", "Dance", "house dance"],
  ["🧢", "Hip hop", "hip hop"],
  ["🤘", "Rock", "rock"],
  ["🎄", "Christmas", "christmas"],
  ["🎷", "Jazz", "jazz"],
  ["🦸", "Hero", "epic cinematic"],
];
// Each part is rendered at full level, so the volumes here are the mix.
const PARTS = [
  ["drums", "Drums", "🥁", "coral", 0.8],
  ["bass", "Bass", "🔊", "blue", 0.6],
  ["chords", "Chords", "🎹", "violet", 0.45],
  ["lead", "Tune", "🎵", "teal", 0.5],
  ["pad", "Background", "☁️", "sun", 0.25],
];

function magic(prompt) {
  $("#magic-dialog").close();
  P.pause();
  working("Making your song… this takes about half a minute.", async () => {
    const spec = parsePrompt(prompt, crypto.getRandomValues(new Uint32Array(1))[0]);
    // Keep the speed of what is already there, so the new layers line up.
    if (P.state.clips.length) spec.bpm = P.state.bpm;
    const song = arrange(spec, writeIdeas(spec), { length: "short" });
    const made = [];
    for (const [part, name, emoji, color, volume] of PARTS) {
      if (!song.events[part].length) continue;
      say(`Making the ${name.toLowerCase()}…`, { sticky: true });
      const { buffer } = await renderSong(song, { only: part });
      made.push({ buffer, name, emoji, color, volume });
    }
    P.checkpoint();
    if (!P.state.clips.length) P.state.bpm = spec.bpm;
    if (!P.state.clips.length || !P.state.spec) P.state.spec = spec;
    for (const clip of made) await P.addClip({ ...clip, start: 0, remember: false });
    selectedId = null;
    P.seek(0);
    render();
    await P.play(0);
  });
}
$("#styles").append(...STYLES.map(([emoji, name, prompt]) => el("button", { type: "button", class: "sound", onclick: () => magic(prompt) }, el("span", { "aria-hidden": "true" }, emoji), name)));

// ---------------------------------------------------------------- saving

function mp3Blob(buffer) {
  const encoder = new Mp3Encoder(2, buffer.sampleRate, 192);
  const toInt = (data) => Int16Array.from(data, (v) => Math.max(-1, Math.min(1, v)) * 32767);
  const left = toInt(buffer.getChannelData(0));
  const right = toInt(buffer.getChannelData(Math.min(1, buffer.numberOfChannels - 1)));
  const out = [];
  for (let i = 0; i < left.length; i += 1152) out.push(encoder.encodeBuffer(left.subarray(i, i + 1152), right.subarray(i, i + 1152)));
  out.push(encoder.flush());
  return new Blob(out, { type: "audio/mpeg" });
}

function download(format) {
  P.rename($("#song-name").value);
  const name = P.state.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "My song";
  $("#export-dialog").close();
  working("Saving your song…", async () => {
    const buffer = await P.renderSongBuffer();
    const blob = format === "mp3" ? mp3Blob(buffer) : new Blob([encodeWav(buffer)], { type: "audio/wav" });
    const url = URL.createObjectURL(blob);
    el("a", { href: url, download: `${name}.${format}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  });
}

// ---------------------------------------------------------------- my songs

const songsDialog = $("#songs-dialog");

async function listMySongs() {
  let songs = [];
  try {
    songs = await P.listSongs();
  } catch {
    /* storage blocked: the list stays empty */
  }
  $("#songs-list").replaceChildren(
    ...(songs.length
      ? songs.map((song) => {
          const here = song.id === P.state.id;
          return el(
            "li",
            {},
            el("span", {}, `${here ? "▶ " : ""}${song.name}`, el("small", {}, here ? "open now" : new Date(song.updated).toLocaleDateString())),
            el("button", {
              type: "button",
              onclick: () => {
                songsDialog.close();
                closePanel();
                selectedId = null;
                working("Opening…", () => P.openSong(song.id));
              },
            }, "Open"),
            el("button", {
              type: "button",
              "aria-label": `Delete ${song.name}`,
              onclick: async () => {
                if (!window.confirm(`Delete “${song.name}” for good?`)) return;
                await P.deleteSong(song.id);
                listMySongs();
              },
            }, "🗑️"),
          );
        })
      : [el("li", {}, el("span", {}, "No saved songs yet. Add a sound and it is kept here."))]),
  );
}

$("#songs").addEventListener("click", async () => {
  P.pause();
  songsDialog.showModal();
  listMySongs();
});
$("#songs-new").addEventListener("click", async () => {
  songsDialog.close();
  closePanel();
  selectedId = null;
  if (await P.newSong()) say("New song. Your other songs are under My songs.");
});

// ---------------------------------------------------------------- record sound from another tab

// Only Chrome-family browsers on a computer can share a tab's sound.
const canRecordTab = !!navigator.mediaDevices?.getDisplayMedia && /Chrome|Edg\//.test(navigator.userAgent) && !/Android|Mobi/.test(navigator.userAgent);
let tabRecorder = null;

async function recordTab() {
  if (tabRecorder) return;
  P.pause();
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  } catch {
    return; // the child closed the picker
  }
  const tracks = stream.getAudioTracks();
  const end = () => stream.getTracks().forEach((t) => t.stop());
  if (!tracks.length) {
    end();
    return say("No sound was shared. Choose a browser tab and switch on “Share tab audio”.", { error: true });
  }
  const chunks = [];
  const recorder = (tabRecorder = new MediaRecorder(new MediaStream(tracks)));
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const limit = setTimeout(() => recorder.state === "recording" && recorder.stop(), 180000);
  recorder.onstop = () => {
    clearTimeout(limit);
    tabRecorder = null;
    end();
    $("#recbar").hidden = true;
    working("Adding your recording…", async () => {
      const buffer = trimSilence(await decode(await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer()));
      if (!buffer) throw new Error("That recording was silent. Try again while something is playing.");
      await place(buffer, { name: "Recorded sound", emoji: "🎧", color: "blue" });
    });
  };
  tracks[0].addEventListener("ended", () => recorder.state === "recording" && recorder.stop());
  recorder.start();
  $("#recbar").hidden = false;
}
$("#record-tab").hidden = !canRecordTab;
$("#record-tab").addEventListener("click", recordTab);
$("#recbar-stop").addEventListener("click", () => tabRecorder?.stop());

// ---------------------------------------------------------------- wiring

const playButton = $("#play");
playButton.addEventListener("click", () => {
  if (P.isPlaying()) P.pause();
  else if (P.state.clips.length) P.play();
  else say("Add a sound first, then press Play.");
});
$("#stop").addEventListener("click", () => {
  P.stop();
  $("#scroll").scrollLeft = 0;
});
P.onPlayState((playing) => {
  playButton.replaceChildren(el("span", { "aria-hidden": "true" }, playing ? "⏸" : "▶"), playing ? "Pause" : "Play");
  tick();
});
$("#undo").addEventListener("click", () => working("Undoing…", P.undo));
$("#redo").addEventListener("click", () => working("Redoing…", P.redo));
$("#zoom-in").addEventListener("click", () => ((pps = Math.min(240, pps * 1.4)), render()));
$("#zoom-out").addEventListener("click", () => ((pps = Math.max(12, pps / 1.4)), render()));
for (const id of ["sing", "welcome-sing"]) $(`#${id}`).addEventListener("click", () => openSing());
for (const id of ["sing", "magic", "upload", "export"]) $(`#${id}`).addEventListener("click", closePanel);
for (const id of ["instrument", "welcome-instrument"]) $(`#${id}`).addEventListener("click", () => openPicker());
for (const id of ["magic", "welcome-magic"]) $(`#${id}`).addEventListener("click", () => $("#magic-dialog").showModal());
for (const id of ["upload", "welcome-upload"]) $(`#${id}`).addEventListener("click", () => $("#file").click());
$("#export").addEventListener("click", () => {
  $("#song-name").value = P.state.name;
  $("#export-dialog").showModal();
});
$("#save-mp3").addEventListener("click", () => download("mp3"));
$("#save-wav").addEventListener("click", () => download("wav"));
for (const button of document.querySelectorAll("[data-close]")) button.addEventListener("click", () => button.closest("dialog").close());

document.addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]") || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  const mod = e.metaKey || e.ctrlKey;
  const clip = selected();
  if (e.code === "Space" && e.target.tagName !== "BUTTON") {
    e.preventDefault();
    playButton.click();
  } else if (mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    (e.shiftKey ? $("#redo") : $("#undo")).click();
  } else if (clip && (e.key === "Delete" || e.key === "Backspace")) {
    e.preventDefault();
    P.remove(clip.id);
  } else if (clip && /^Arrow/.test(e.key)) {
    e.preventDefault();
    const start = snap(clip.start + (e.key === "ArrowLeft" ? -grid() : e.key === "ArrowRight" ? grid() : 0));
    const lane = Math.max(0, clip.lane + (e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0));
    if (!P.overlaps(lane, start, clip.len, clip.id)) {
      P.checkpoint();
      P.update(clip.id, { start, lane });
    }
  }
});
$("#scroll").addEventListener("scroll", () => {
  $("#lanes").style.transform = `translateY(${-$("#scroll").scrollTop}px)`;
  $("#ruler").style.transform = `translateX(${-$("#scroll").scrollLeft}px)`;
});
window.addEventListener("resize", () => render());

// iPad only lets sound start from inside a tap, so wake audio on the first one.
for (const type of ["pointerup", "keydown"]) document.addEventListener(type, () => resumeAudio(), { capture: true, once: true });

initPlay((clip) => {
  selectedId = clip.id;
  render();
  document.querySelector(`.clip[data-id="${clip.id}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
});

// Sing as any instrument, not just the pictured ones.
$("#sing-more").append(
  ...GROUPS.filter((g) => g.title !== "Noises").map((g) => el("optgroup", { label: g.title }, ...g.items.map((i) => el("option", { value: i.id }, i.name)))),
);
$("#sing-more").addEventListener("change", (e) => e.target.value && chooseSound(e.target.value));

P.onChange(render);
buildShelf();
render();
P.restoreSaved();
