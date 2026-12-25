// Small shared screen helpers.

export const $ = (sel) => document.querySelector(sel);

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

let toastTimer;
export function say(text, { sticky = false, error = false } = {}) {
  const box = $("#toast");
  box.textContent = text;
  box.classList.toggle("is-error", error);
  box.classList.add("is-on");
  clearTimeout(toastTimer);
  if (!sticky) toastTimer = setTimeout(() => box.classList.remove("is-on"), error ? 6000 : 3000);
}

let busy = 0;
export async function working(message, task) {
  busy++;
  document.body.classList.add("is-busy");
  say(message, { sticky: true });
  try {
    const result = await task();
    $("#toast").classList.remove("is-on");
    return result;
  } catch (err) {
    console.error(err);
    say(err.message || "Something went wrong. Try again.", { error: true });
    return null;
  } finally {
    if (!--busy) document.body.classList.remove("is-busy");
  }
}
