// Local-first data store.
// Every record lives in localStorage and carries an `updatedAt` timestamp.
// Changed records are queued in an "outbox" so a sync layer can push them to the cloud later.
// Deletes are soft (deleted: true) so they can sync too.

const DATA_KEY = 'gym.data.v1';
const META_KEY = 'gym.meta.v1';
export const COLLS = ['exercises', 'routines', 'workouts', 'runs', 'bodyweights', 'goals', 'settings', 'foods', 'meals', 'water'];

let db = {};
let meta = {};
const listeners = new Set();

function load() {
  try { db = JSON.parse(localStorage.getItem(DATA_KEY)) || {}; } catch { db = {}; }
  for (const c of COLLS) if (!db[c] || typeof db[c] !== 'object') db[c] = {};
  try { meta = JSON.parse(localStorage.getItem(META_KEY)) || {}; } catch { meta = {}; }
  if (!meta.outbox) meta.outbox = {};
  // v2 added food collections. Older versions skipped those rows while syncing, so pull
  // everything once more (records that are already up to date are simply ignored).
  if ((meta.schema || 0) < 2) { delete meta.lastPull; meta.schema = 2; }
}
load();

// ---- demo mode (tutorial) ----
// Swaps in sample data held only in memory. While it's on, nothing is written to storage and the
// sync layer stands down, so the real data on the device is never touched. Exiting reloads it.
let demo = false;
export const isDemo = () => demo;
export function enterDemo(data) {
  demo = true;
  db = data;
  for (const c of COLLS) if (!db[c] || typeof db[c] !== 'object') db[c] = {};
  meta = { outbox: {} };
  emit();
}
export function exitDemo() {
  demo = false;
  load();
  emit();
}

let warned = false;
let unsaved = false; // the last save didn't fit: what's on screen is newer than what's stored
export const allSaved = () => !unsaved;
function saveData() {
  if (demo) return;
  try { localStorage.setItem(DATA_KEY, JSON.stringify(db)); unsaved = false; }
  catch (err) {
    unsaved = true;
    console.error(err);
    if (!warned) { warned = true; alert('Could not save: device storage may be full. Export a backup from Settings.'); }
  }
}
function saveMeta() { if (demo) return; try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch {} }
function emit(c) { for (const fn of listeners) { try { fn(c); } catch (e) { console.error(e); } } }

export function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
}

/** Non-deleted records in a collection. */
export const all = c => Object.values(db[c]).filter(r => !r.deleted);
/** A record by id (including soft-deleted ones, so history can still show names). */
export const get = (c, id) => (id ? db[c][id] : undefined);

export function put(c, rec) {
  if (!rec.id) rec.id = uid();
  rec.updatedAt = Date.now();
  db[c][rec.id] = rec;
  meta.outbox[c + ':' + rec.id] = rec.updatedAt;
  saveData(); saveMeta(); emit(c);
  return rec;
}

export function remove(c, id) {
  const r = db[c][id];
  if (r) { r.deleted = true; put(c, r); }
}

/** Insert a built-in record only if it has never existed. Call commit() afterwards. */
export function seed(c, rec) {
  if (db[c][rec.id]) return false;
  db[c][rec.id] = { ...rec, updatedAt: 0 };
  meta.outbox[c + ':' + rec.id] = 0;
  return true;
}
export function commit() { saveData(); saveMeta(); emit(); }

// ---- settings (stored as a synced record) ----
const DEFAULT_SETTINGS = { id: 'main', defaultRest: 90, vibrate: true, wakeLock: true, stallAlerts: true };
export function settings() { return { ...DEFAULT_SETTINGS, ...(db.settings.main || {}) }; }
export function setSettings(patch) { put('settings', { ...settings(), ...patch, id: 'main' }); }

// ---- device-only state (never synced) ----
export const getMeta = k => meta[k];
export function setMeta(k, v) {
  meta[k] = v; saveMeta();
  if (demo && k === 'auth') { // a sign-in renewed just as the tour started belongs to the real data
    try { const m = JSON.parse(localStorage.getItem(META_KEY)) || {}; m.auth = v; localStorage.setItem(META_KEY, JSON.stringify(m)); } catch {}
  }
}

// ---- sync hooks (used by the cloud sync layer) ----
export function pending() {
  return Object.entries(meta.outbox).map(([key, at]) => {
    const i = key.indexOf(':');
    const c = key.slice(0, i), id = key.slice(i + 1);
    return { key, at, c, rec: db[c] && db[c][id] };
  }).filter(p => p.rec);
}
/** Clear outbox entries, but only if the record hasn't changed again since it was read. */
export function clearPending(items) {
  for (const { key, at } of items) if (meta.outbox[key] === at) delete meta.outbox[key];
  saveMeta();
}
export const pendingCount = () => Object.keys(meta.outbox).length;

/** Merge a record from elsewhere; newest updatedAt wins. Returns true if applied. */
export function applyRemote(c, rec) {
  if (!rec || !rec.id) return false;
  // Keep collections this version doesn't know yet, so a later update still has them.
  if (!db[c]) { if (typeof c !== 'string' || !/^[a-z_]{1,32}$/.test(c)) return false; db[c] = {}; }
  const cur = db[c][rec.id];
  if (cur && (cur.updatedAt || 0) >= (rec.updatedAt || 0)) return false;
  db[c][rec.id] = rec;
  return true;
}

export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// ---- backup ----
export function exportAll() {
  return { app: 'gym-log', version: 1, exportedAt: Date.now(), data: db };
}
const isNum = v => typeof v === 'number' && isFinite(v), isText = v => typeof v === 'string';
/** The fields each kind of record can't do without. One damaged record must not break a whole screen. */
const SOUND = {
  exercises: r => isText(r.name),
  routines: r => isText(r.name) && Array.isArray(r.items) && r.items.every(i => i && i.exId),
  workouts: r => isNum(r.startedAt) && Array.isArray(r.entries) && r.entries.every(e => e && e.exId && Array.isArray(e.sets) && e.sets.every(s => s && typeof s === 'object')),
  runs: r => isNum(r.date) && r.distance > 0 && r.duration > 0,
  bodyweights: r => isNum(r.date) && isNum(+r.lb),
  goals: r => isText(r.kind) && isNum(r.target),
  settings: r => r.id === 'main',
  foods: r => isText(r.name),
  meals: r => isNum(r.at) && isText(r.name),
  water: r => isNum(r.at),
};
export function importAll(obj) {
  const data = obj && obj.data;
  if (!data || typeof data !== 'object') throw new Error('That file is not a Gym Log backup.');
  let n = 0;
  for (const c of COLLS) {
    for (const rec of Object.values(data[c] || {})) {
      if (!rec || typeof rec !== 'object' || !isText(rec.id) || !SOUND[c](rec)) continue;
      if (applyRemote(c, rec)) { meta.outbox[c + ':' + rec.id] = rec.updatedAt || 0; n++; }
    }
  }
  commit();
  return n;
}
