// The song library: IndexedDB, this browser only.

const DB = "dawsons-songs";
let opening;

function db() {
  opening ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("songs", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run(mode, fn) {
  const tx = (await db()).transaction("songs", mode);
  const req = fn(tx.objectStore("songs"));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const allSongs = async () => (await run("readonly", (s) => s.getAll())).sort((a, b) => b.createdAt - a.createdAt);
export const saveSong = (song) => run("readwrite", (s) => s.put(song));
export const removeSong = (id) => run("readwrite", (s) => s.delete(id));
