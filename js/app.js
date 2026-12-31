import * as S from './store.js';
import { SEED_EXERCISES } from './seed.js';
import { FOOD_DB, FOOD_BY_ID } from './foods-db.js';
import { scanCanvas, nativeDetector } from './barcode.js';
import { lineChart, sparkline } from './charts.js';
import * as Sync from './sync.js';
import * as Push from './push.js';
import { buildDemo } from './demo.js';
import * as Tour from './tour.js';
import { buildDays, SPLIT, DAY_TITLE } from './days.js';
import { buildHome, HOME_MINUTES, HOW } from './home.js';

const VERSION = '1.39.0'; // keep in step with version.json when publishing
const DAY = 86400000;
const app = document.getElementById('app');
const tabbar = document.getElementById('tabbar');
const restEl = document.getElementById('rest');
const sheetEl = document.getElementById('sheet');
const toastEl = document.getElementById('toast');

// ---------- first-run seed ----------
// New built-ins arrive with app updates. Skip one if the user already made an exercise with the
// same name, so the list doesn't get duplicates.
let added = false;
const normName = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const haveNames = new Set(S.all('exercises').map(e => normName(e.name)));
for (const e of SEED_EXERCISES) {
  if (!S.get('exercises', e.id) && haveNames.has(normName(e.name))) continue;
  added = S.seed('exercises', e) || added;
}
if (added) S.commit();
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch {}

// ---------- utils ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const clone = o => JSON.parse(JSON.stringify(o));
const fmtNum = (n, d = 0) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: d });

// ---------- motion ----------
// Same feel as the Isabella app: a springy curve (slight overshoot) for things that move,
// a smooth one for things that arrive. Both live in styles.css as --spring / --smooth.
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const curve = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || 'ease-out';
const SPRING = curve('--spring'), SMOOTH = curve('--smooth');
function move(el, frames, ms, easing) { if (!el || calm()) return null; try { return el.animate(frames, { duration: ms, easing }); } catch { return null; } }
const POP = [{ scale: .86 }, { scale: 1 }];
let popSel = null; // plays once, right after the next render
// iOS only shows :active press states when the page listens for touches.
document.addEventListener('touchstart', () => {}, { passive: true });

function fmtClock(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
/** "1:02:03", "28:30", "28.30" -> seconds. A bare number counts as `bare` units ('sec' or 'min'). */
function parseClock(str, bare = 'sec') {
  const v = String(str ?? '').trim();
  if (!v) return null;
  const parts = v.split(/[:.]/).map(p => (p === '' ? 0 : Number(p)));
  if (parts.some(p => isNaN(p) || p < 0)) return null;
  if (parts.length === 1) return Math.round(bare === 'min' ? parts[0] * 60 : parts[0]);
  return Math.round(parts.reduce((a, p) => a * 60 + p, 0));
}
function fmtDur(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
}
const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
// Weeks run Sunday–Saturday (heatmap columns, "this week", week streak, weekly goals).
function weekStart(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - d.getDay()); return d.getTime(); }
function shiftDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }
const isoDate = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
function fromIso(v) { const [y, m, d] = String(v).split('-').map(Number); return y ? new Date(y, m - 1, d, 12).getTime() : null; }
function dateLabel(t) {
  const diff = Math.round((startOfDay(Date.now()) - startOfDay(t)) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const d = new Date(t);
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
function relDays(t) {
  const d = Math.round((startOfDay(Date.now()) - startOfDay(t)) / DAY);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d} days ago`;
  if (d < 60) { const w = Math.floor(d / 7); return `${w} week${w > 1 ? 's' : ''} ago`; }
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
const timeOfDay = t => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const e1rm = (lb, reps) => (lb > 0 && reps > 0 ? (reps === 1 ? lb : lb * (1 + reps / 30)) : 0);
const fmtPace = (sec, mi) => (mi > 0 && sec > 0 ? fmtClock(sec / mi) : '—');
const num = v => (v === '' || v == null ? '' : v);
/** A number as typed. "2,5" is 2.5, but "1,200" is twelve hundred (unless this phone writes decimals with a comma). */
const COMMA_DECIMAL = (1.5).toLocaleString().includes(',');
function toNum(v) {
  let s = String(v ?? '').trim();
  if (!COMMA_DECIMAL && /^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replace(/,/g, '');
  const n = parseFloat(s.replace(',', '.'));
  return isFinite(n) ? n : NaN;
}
/** A number for a text box: at most 2 decimals and never "1,010", which would read back as 1.01. */
const boxNum = n => String(Math.round((+n || 0) * 100) / 100);
/** The next round amount up (d > 0) or down (d < 0). "−" never makes a small amount bigger. */
function stepAmount(q, step, d) {
  const n = d > 0 ? Math.floor(q / step + 1e-9) * step + step : Math.ceil(q / step - 1e-9) * step - step;
  return n > 0 ? Math.round(n * 100) / 100 : q > 0 ? q : step;
}

// ---------- icons ----------
const P = {
  dumbbell: '<path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/>',
  history: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  chart: '<path d="M4 19.5h16M7 16v-4.5M12 16V7.5M17 16v-8"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  chev: '<path d="M9.5 6l6 6-6 6"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeOff: '<path d="M4 4l16 16M9.9 5.8A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.9 3.7M6.3 7.6C3.9 9.3 2.5 12 2.5 12s3.5 6.5 9.5 6.5c1.5 0 2.8-.4 4-1M10 10.1a2.8 2.8 0 0 0 3.9 3.9"/>',
  barcode: '<path d="M4 6v12M7 6v12M10.5 6v12M13 6v12M16.5 6v12M20 6v12"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  grip: '<path d="M5 8.5h14M5 12h14M5 15.5h14"/>',
  up: '<path d="M12 18.5V5.5M6.5 11L12 5.5l5.5 5.5"/>',
  flat: '<path d="M4 15l5-5 4 4 7-7M4 19.5h16"/>',
  down: '<path d="M12 5.5v13M6.5 13l5.5 5.5 5.5-5.5"/>',
  timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 10v3.5l2 1.5M9.5 2.5h5"/>',
  run: '<circle cx="15" cy="4.5" r="1.8"/><path d="M7 21l3.2-6.2L13.5 17v4M5.5 11.5l3-3.5 4.5 1 2 3.5 3.5 1M10.2 14.8l1.3-5.3"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4zM8 6H5v1.5A3 3 0 0 0 8 10.5M16 6h3v1.5a3 3 0 0 1-3 3M12 13v4M8.5 20h7M10 17h4"/>',
  cloud: '<path d="M7 18h10.5a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 7.3 9.6 4.2 4.2 0 0 0 7 18z"/>',
  pause: '<path d="M9 6.5v11M15 6.5v11"/>',
  resume: '<path d="M8.5 5.5v13l10-6.5z"/>',
  play: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l5.5-3.5z"/>',
  pencil: '<path d="M4 20l4.2-1 10.3-10.3a2.1 2.1 0 0 0-3-3L5.2 16 4 20zM13.8 7.2l3 3"/>',
  food: '<path d="M7 3v7.5M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 10.5V21M17.5 21V3c-2.3 1.3-3.7 4-3.7 7.5V14h3.7"/>',
  flame: '<path d="M12 21c-3.6 0-6.5-2.6-6.5-6.2 0-2.6 1.5-4.4 3-6 .4 1.6 1.3 2.7 2.4 3.2C10.6 8.6 12 5.6 14.5 3c.3 3 1.6 4.6 2.8 6.2 1 1.4 1.7 3 1.7 5.1 0 4-3.2 6.7-7 6.7z"/>',
};
const icon = (n, s = 22) => `<svg class="i" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n]}</svg>`;

// ---------- domain helpers ----------
const TYPES = { weight: 'Weight × reps', bodyweight: 'Bodyweight reps', time: 'Timed hold', cardio: 'Cardio (time + level)' };
const TYPE_SHORT = { weight: 'lb × reps', bodyweight: 'reps', time: 'time', cardio: 'time + level' };
const GROUPS = ['Chest', 'Back', 'Legs', 'Shoulders', 'Arms', 'Core', 'Cardio', 'Other'];
const REST_OPTS = [0, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300];

const ex = id => S.get('exercises', id);
const exName = id => (ex(id) ? ex(id).name : 'Unknown exercise');
const exType = id => (ex(id) ? ex(id).type : 'weight');
const finished = () => S.all('workouts').filter(w => w.endedAt).sort((a, b) => b.startedAt - a.startedAt);
const runList = () => S.all('runs').sort((a, b) => b.date - a.date);
const activities = () => [...finished().map(w => w.startedAt), ...S.all('runs').map(r => r.date)];
const newSet = (kind = '') => ({ id: S.uid(), lb: '', reps: '', sec: '', lvl: '', done: false, ...(kind === 'burn' ? { burn: true } : kind === 'warm' ? { warm: true } : {}) });
// Burn sets (drop sets) are just a marker: no numbers, only that one was done. They count toward
// the set total, but not toward suggestions, PRs or charts. (Older burn sets may still hold numbers.)
const isBurn = s => !!(s && s.burn);
// Warm-up sets sit before the work sets. Like burn sets they stay out of suggestions, records,
// charts, set counts and volume.
const isWarm = s => !!(s && s.warm);
const setKind = s => (isBurn(s) ? 'burn' : isWarm(s) ? 'warm' : 'work');
const workSets = sets => sets.filter(s => setKind(s) === 'work');
/** Position of set j among sets of its own kind (warm-up, work and burn sets are numbered apart). */
function kindIndex(en, j) {
  const k0 = setKind(en.sets[j]);
  let n = 0;
  for (let k = 0; k < j; k++) if (setKind(en.sets[k]) === k0) n++;
  return n;
}
function setLabel(en, j) {
  const k = setKind(en.sets[j]);
  if (k === 'work') return String(kindIndex(en, j) + 1);
  const L = k === 'burn' ? 'B' : 'W';
  return en.sets.filter(x => setKind(x) === k).length > 1 ? `${L}${kindIndex(en, j) + 1}` : L;
}

function activeWorkout() {
  const id = S.getMeta('activeWorkoutId');
  const w = id && S.get('workouts', id);
  return w && !w.deleted && !w.endedAt ? w : null;
}

/** Work sets (or warm-up / burn sets, by kind) from the most recent finished workout that had them. */
function lastSession(exId, excludeWid, kind = 'work') {
  for (const w of finished()) {
    if (w.id === excludeWid) continue;
    for (const en of w.entries) {
      if (en.exId !== exId) continue;
      const sets = en.sets.filter(s => s.done && setKind(s) === kind);
      if (sets.length) return sets;
    }
  }
  return null;
}

/** Every finished session of an exercise, oldest first. */
function sessionsFor(exId) {
  const out = [];
  for (const w of finished()) for (const en of w.entries) {
    if (en.exId !== exId) continue;
    const all = en.sets.filter(s => s.done), sets = workSets(all);
    if (sets.length) out.push({ w, at: w.startedAt, sets, all });
  }
  return out.reverse();
}

function bests(exId, { skipSetId = null, excludeWorkout = null } = {}) {
  const b = { e1rm: 0, lb: 0, reps: 0, sec: 0, lvl: 0, best: null, any: false };
  for (const w of S.all('workouts')) {
    if (w.id === excludeWorkout) continue;
    for (const en of w.entries) {
      if (en.exId !== exId) continue;
      for (const s of en.sets) {
        if (!s.done || setKind(s) !== 'work' || s.id === skipSetId) continue;
        b.any = true;
        const lb = +s.lb || 0, reps = +s.reps || 0, sec = +s.sec || 0;
        const e = e1rm(lb, reps);
        if (e > b.e1rm) { b.e1rm = e; b.best = s; }
        b.lb = Math.max(b.lb, lb); b.reps = Math.max(b.reps, reps); b.sec = Math.max(b.sec, sec);
        b.lvl = Math.max(b.lvl, +s.lvl || 0);
      }
    }
  }
  return b;
}

/** A checked set that still needs its numbers (✓ was tapped with empty boxes). */
function setMissing(t, s) {
  if (isBurn(s)) return false; // burn sets carry no numbers
  if (t === 'time' || t === 'cardio') return !(+s.sec > 0); // the level is optional
  return !(+s.reps > 0) || (t === 'weight' && (s.lb === '' || s.lb == null));
}

/**
 * Re-mark personal records for one exercise in a workout, in the order sets were checked.
 * A set is a PR if it beats all history from other workouts plus the sets checked before it
 * (and only once there IS history). Returns true if a set newly became a PR.
 */
function recomputePRs(w, exId) {
  const t = exType(exId);
  const sets = w.entries.filter(en => en.exId === exId).flatMap(en => en.sets);
  const before = new Set(sets.filter(s => s.pr).map(s => s.id));
  sets.forEach(s => { s.pr = false; });
  const hist = bests(exId, { excludeWorkout: w.id });
  if (!hist.any) return false;
  const run = { e1rm: hist.e1rm, lb: hist.lb, reps: hist.reps, sec: hist.sec, lvl: hist.lvl };
  let fresh = false;
  sets.filter(s => s.done && setKind(s) === 'work' && !setMissing(t, s))
    .sort((a, b) => (a.doneAt || 0) - (b.doneAt || 0))
    .forEach(s => {
      const lb = +s.lb || 0, reps = +s.reps || 0, sec = +s.sec || 0, lvl = +s.lvl || 0, e = e1rm(lb, reps);
      const pr = t === 'weight' ? (e > run.e1rm + 0.01 || lb > run.lb)
        : t === 'bodyweight' ? (reps > run.reps || (lb > 0 && lb > run.lb))
          : t === 'cardio' ? (sec > run.sec || lvl > run.lvl)
            : sec > run.sec;
      s.pr = pr;
      if (pr && !before.has(s.id)) fresh = true;
      run.e1rm = Math.max(run.e1rm, e); run.lb = Math.max(run.lb, lb);
      run.reps = Math.max(run.reps, reps); run.sec = Math.max(run.sec, sec); run.lvl = Math.max(run.lvl, lvl);
    });
  return fresh;
}

function wStats(w) {
  let sets = 0, vol = 0, prs = 0;
  for (const en of w.entries) for (const s of en.sets) {
    if (!s.done || isWarm(s)) continue;
    sets++;
    if (exType(en.exId) === 'weight') vol += (+s.lb || 0) * (+s.reps || 0);
    if (s.pr) prs++;
  }
  return { sets, vol, prs, dur: wLen(w) / 1000 };
}
/**
 * Time paused before `end`. `breaks` holds each pause as [from, to], so ending a workout at its last
 * set only leaves out the pauses before that set. (Workouts from before v1.36.0 only have the total.)
 */
function pausedMs(w, end) {
  const br = w.breaks || [];
  const loose = Math.max(0, (w.paused || 0) - br.reduce((n, [a, b]) => n + b - a, 0));
  return br.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, end) - Math.max(a, w.startedAt)), loose);
}
/** Workout length in ms up to `end`, leaving out time spent paused. */
function wLen(w, end = w.endedAt || w.pausedAt || Date.now()) { return Math.max(0, end - w.startedAt - pausedMs(w, end)); }
/** When a workout that started at w.startedAt has to end to come out at `len` ms, pauses left out. */
function endForLen(w, len) {
  const br = (w.breaks || []).slice().sort((x, y) => x[0] - y[0]);
  let end = w.startedAt + len + Math.max(0, (w.paused || 0) - br.reduce((n, [a, b]) => n + b - a, 0));
  for (const [a, b] of br) if (b > w.startedAt && a < end) end += b - Math.max(a, w.startedAt);
  return end;
}

function weekStreak() {
  const weeks = new Set(activities().map(weekStart));
  let w = weekStart(Date.now());
  if (!weeks.has(w)) w = weekStart(shiftDays(w, -7)); // the current week isn't over yet
  let n = 0;
  while (weeks.has(w)) { n++; w = weekStart(shiftDays(w, -7)); }
  return n;
}

function fmtSetShort(t, s) {
  if (!s) return '—';
  if (isBurn(s)) return 'Burn';
  if (t === 'time') return fmtClock(+s.sec);
  if (t === 'cardio') return fmtClock(+s.sec) + (+s.lvl > 0 ? ` · L${fmtNum(s.lvl, 1)}` : '');
  if (t === 'bodyweight') return (+s.lb > 0 ? `+${fmtNum(s.lb, 1)} × ` : '') + (s.reps || 0);
  return `${fmtNum(s.lb, 1)} × ${s.reps || 0}`;
}
function fmtSetLong(t, s) {
  if (isBurn(s)) return 'Burn set';
  if (t === 'time') return fmtClock(+s.sec);
  if (t === 'cardio') return fmtClock(+s.sec) + (+s.lvl > 0 ? ` at level ${fmtNum(s.lvl, 1)}` : '');
  if (t === 'bodyweight') return (+s.lb > 0 ? `+${fmtNum(s.lb, 1)} lb × ${s.reps}` : `${s.reps} reps`);
  return `${fmtNum(s.lb, 1)} lb × ${s.reps}`;
}

// ---------- progression (double progression, pushed hard) ----------
// Work inside a rep range. Beat your reps at the same weight until the best set hits the top, then go
// heavier at once. (Waiting for every set to hit the top, 12/12/12, only proves the first ones were easy.)
// The new weight comes from what you can really lift (est. 1RM), not a flat jump. The last set is all-out,
// except on heavy free-weight lifts where failing is dangerous: those stop one rep short.
const LOWER_BODY = new Set(['ex_squat_barbell', 'ex_front_squat', 'ex_deadlift', 'ex_romanian_deadlift', 'ex_leg_press', 'ex_hip_thrust']);

function progCfg(e) {
  let repMin = 8, repMax = 12, inc = 5;
  if (e.type === 'bodyweight') {
    const hard = /pull-up|chin-up|dip/i.test(e.name || '');
    repMin = hard ? 5 : 8; repMax = hard ? 10 : 15;
  } else if (e.type === 'weight') {
    if ((e.rest || 0) >= 150) { repMin = 5; repMax = 8; } else { repMin = 6; repMax = 10; }
    if (LOWER_BODY.has(e.id)) inc = 10;
  } else if (e.type === 'cardio') {
    repMin = 5; repMax = 10; inc = 1; // minutes, minutes, levels
  }
  return { repMin: (!oldRange(e) && +e.repMin) || repMin, repMax: (!oldRange(e) && +e.repMax) || repMax, inc: +e.inc || inc };
}
/** Up to v1.36 the edit form saved the default 8–12 with every exercise. That isn't a range someone picked. */
const oldRange = e => e.type === 'weight' && !e.rangeSet && +e.repMin === 8 && +e.repMax === 12 && (e.rest || 0) < 150;
const defaultRange = e => progCfg({ ...e, repMin: 0, repMax: 0 });

/** Heavy free-weight lifts: failing one can pin or hurt you, so the last set stops one rep short. */
const HEAVY_FREE = /deadlift|squat|lunge|step-up|good morning|bench press|floor press|overhead press|push press|military|behind-the-neck|z press|\bclean|snatch|jerk|rack pull|skull|jm press|barbell row|pendlay|press \(barbell\)|thruster|get-up/i;
const EASY_TO_BAIL = /smith|dumbbell|machine|cable|plate-loaded|kettlebell|band|goblet|landmine|belt squat/i;
const stopShort = e => e.type === 'weight' && HEAVY_FREE.test(e.name || '') && !EASY_TO_BAIL.test(e.name || '');

/**
 * Coming back after a break: a gap of 2+ weeks between gym workouts that is also far longer than this
 * person's usual gap. Returns the break and how often this exercise was done since.
 */
function comeback(exId, wid) {
  const w = wid && S.get('workouts', wid), now = (w && w.startedAt) || Date.now();
  const at = finished().filter(x => !x.home && x.id !== wid && x.startedAt < now).map(x => x.startedAt);
  let i = 0, to = now;
  for (; i < at.length && now - to <= 60 * DAY; i++) { if (to - at[i] >= 14 * DAY) break; to = at[i]; }
  if (i >= at.length || now - to > 60 * DAY) return null;
  const from = at[i], days = Math.round((to - from) / DAY), usual = at.slice(i, i + 10).map((t, k, a) => t - a[k + 1]).filter(x => x > 0).sort((a, b) => a - b);
  if (usual.length < 3 || to - from < 3 * usual[Math.floor(usual.length / 2)]) return null;
  const sess = sessionsFor(exId).filter(s => s.w.id !== wid && s.at < now), before = sess.filter(s => s.at <= from).pop();
  if (!before || sess.some(s => s.at > from && s.at < to)) return null; // kept it up at home
  const since = sess.filter(s => s.at >= to).length;
  return { days, since, sets: before.sets, ease: days >= 60 ? 0.8 : days >= 21 ? 0.9 : 0.95 };
}

/** What to aim for next session, based on the last one. Returns {mode, text (HTML), targets[]}; lifts also get `goal`, just the numbers. `count` = sets planned, `home` = a home workout. */
function suggest(exId, wid, count = 0, home = !!(wid && S.get('workouts', wid)?.home)) {
  const e = ex(exId);
  if (!e) return null;
  const c = progCfg(e);
  const last = lastSession(exId, wid);
  if (!last) {
    return {
      mode: 'new', targets: [],
      text: e.type === 'time' ? 'First time: hold as long as you can with good form.'
        : e.type === 'cardio' ? `First time: pick a level you can keep up for ${c.repMin}–${c.repMax} minutes.`
        : e.type === 'bodyweight' ? `First time: do as many clean reps as you can. Goal range is ${c.repMin}–${c.repMax}.`
          : `First time: pick a weight where ${c.repMax} reps is about all you’ve got.`,
    };
  }
  if (e.type === 'time') {
    return { mode: 'reps', targets: last.map(s => ({ sec: (+s.sec || 0) + 5 })), text: `Add 5 seconds: aim for <b>${last.map(s => fmtClock((+s.sec || 0) + 5)).join(' / ')}</b>.` };
  }
  if (e.type === 'cardio') {
    // Double progression on time: add a minute at the same level until you reach the top of the
    // time range, then go up a level and drop back to the bottom.
    const top = c.repMax * 60, step = s => ({ ...s, sec: Math.min(top, Math.floor((+s.sec || 0) / 60) * 60 + 60) });
    const fmtC = s => `${fmtClock(s.sec)}${+s.lvl > 0 ? ` at level ${fmtNum(s.lvl, 1)}` : ''}`;
    const L = Math.max(...last.map(s => +s.lvl || 0));
    if (last.every(s => (+s.sec || 0) >= top)) {
      if (!L) return { mode: 'weight', targets: last.map(s => ({ sec: s.sec, lvl: '' })), text: `You hit ${c.repMax} minutes. Time to turn up the level.` };
      const t = { sec: c.repMin * 60, lvl: L + c.inc };
      return { mode: 'weight', targets: last.map(() => t), text: `You hit ${c.repMax} minutes. Go up a level: <b>${fmtC(t)}</b>.` };
    }
    const targets = last.map(s => ({ sec: step(s).sec, lvl: s.lvl ?? '' }));
    return { mode: 'reps', targets, text: `Add a minute: <b>${targets.map(fmtC).join(' / ')}</b>. Go up a level once you hit ${c.repMax} minutes.` };
  }
  const bw = e.type === 'bodyweight';
  const W = Math.max(...last.map(s => +s.lb || 0));
  const isWork = s => (+s.lb || 0) === W; // lighter sets are treated as warm-ups and left alone
  const work = last.filter(isWork).map(s => +s.reps || 0);
  const best = Math.max(...work);
  // As many targets as there are sets today (an extra set takes the last one's numbers).
  const today = wid && (S.get('workouts', wid)?.entries || []).find(x => x.exId === exId);
  const n = count || (today && workSets(today.sets).length) || last.length;
  const base = Array.from({ length: Math.max(n, last.length) }, (_, i) => last[i] || last[last.length - 1]);
  const build = (lb, repsFor) => { let k = 0; return base.map(s => isWork(s) ? { lb, reps: repsFor(+s.reps || 0, k++) } : { lb: s.lb, reps: s.reps }); };
  const weightTxt = lb => bw ? (lb > 0 ? `+${fmtNum(lb, 1)} lb × ` : '') : `${fmtNum(lb, 1)} lb × `;
  const list = (targets, all = true) => {
    const heavy = targets.filter((_, i) => isWork(base[i])), now = targets.slice(0, n).filter((_, i) => isWork(base[i]));
    const plus = all && isWork(base[n - 1]) ? '+' : ''; // the all-out set can be a lighter one at the end
    return `<b>${weightTxt(heavy[0].lb)}${(now.length ? now : heavy).map(x => x.reps).join(' / ')}${plus}</b>${bw && !W ? ' reps' : ''}`;
  };
  const short = stopShort(e);
  const finish = n > 1 ? (short ? 'Last set: stop 1 rep short of failure.' : 'Last set all-out.') : (short ? 'Stop 1 rep short of failure.' : 'Go all-out.');
  const out = (mode, targets, text) => ({ mode, targets, allOut: true, text, goal: list(targets) });
  // The same reps on three or more sets: the first ones had about two more in them.
  const flat = work.length > 2 && work.every(x => x === best);

  const cb = e.type === 'weight' && !W ? null : comeback(exId, wid);
  if (cb && cb.since < 3) {
    const W0 = Math.max(...cb.sets.map(s => +s.lb || 0)), step = Math.min(c.inc, 5), near = x => Math.round(Math.round(x / step) * step * 100) / 100;
    const weeks = Math.round(cb.days / 7), was = cb.sets.filter(s => (+s.lb || 0) === W0).map(s => +s.reps || 0);
    if (!cb.since) {
      const bar = BARBELL_NAMES.test(e.name || '') && W >= 45 ? 45 : 0; // an empty bar is as light as it gets
      const lb = W ? Math.min(W, Math.max(bar, near(W * cb.ease))) || W : '';
      const easy = build(lb, x => Math.max(1, Math.min(c.repMax, lb && lb < W ? x : Math.floor(x * cb.ease))));
      return { mode: 'hold', targets: easy, goal: list(easy, false), text: `First time back after ${weeks} weeks. Start easy: ${list(easy, false)}. Stop with 2 reps left.` };
    }
    if (W && W < W0 && best >= c.repMin) {
      const lb = cb.since === 1 ? Math.min(W0, Math.max(W + step, near(W0 * 0.95))) : W0;
      if (best < c.repMax || W + c.inc < lb) {
        const up = build(lb, (x, k) => Math.min(c.repMax, was[Math.min(k, was.length - 1)] || x));
        return out('weight', up, `Building back up: ${list(up)}. ${finish} You did ${bw ? '+' : ''}${fmtNum(W0, 1)} lb before your break.`);
      }
    }
  }

  if (best >= c.repMax) {
    if (bw && !W && home) {
      const up = build('', () => c.repMin); // no weight to add at home: make the move harder and climb again
      return out('weight', up, `You hit ${best} reps. ${/backpack/i.test(e.name) ? 'Put more in the backpack' : 'Wear a loaded backpack or take 3 seconds on the way down'} and start again: ${list(up)}. ${finish}`);
    }
    if (bw && !W) {
      const up = build('', x => x + 1);
      return out('weight', up, `You hit ${best} reps. Add weight (+${c.inc} lb with a belt or vest) or pick a harder variation. Otherwise beat it: ${list(up)}.`);
    }
    const body = bw ? (latestBw() || 150) : 0;
    const max = e1rm(body + W, Math.min(best + (flat ? 2 : 0), 20)); // the formula runs wild on very high reps
    const repsAt = lb => Math.floor(30 * (max / (body + lb) - 1) + 1e-6);
    // The weight you could lift for one rep more than the bottom of the range, in whole jumps, at most
    // 15% up (7.5% on heavy free-weight lifts).
    const ideal = max / (1 + (c.repMin + 1) / 30) - body;
    const most = Math.max(1, Math.floor((bw ? 2 * c.inc : W * (short ? 0.075 : 0.15)) / c.inc + 1e-6));
    const nw = Math.round((W + c.inc * Math.min(most, Math.max(1, Math.floor((ideal - W) / c.inc + 1e-6)))) * 100) / 100;
    if (W && repsAt(nw) < c.repMin - 1 && best < 20) {
      // Light weights: the smallest jump is a big one (20 → 25 lb is +25%). Earn it with more reps first.
      const need = Math.min(20, Math.ceil(30 * ((body + W + c.inc) * (1 + (c.repMin - 1) / 30) / (body + W) - 1) - 1e-6));
      const up = build(W, x => Math.min(need, x + 1));
      return out('reps', up, `+${fmtNum(c.inc, 1)} lb is a big jump from here. Earn it: ${list(up)}. ${finish} Go heavier once you hit ${need}.`);
    }
    const first = Math.min(c.repMax, Math.max(c.repMin - 1, repsAt(nw)));
    const up = build(nw, (x, k) => Math.max(1, c.repMin - 1, first - (flat ? +!!k : best - x))); // later sets drop off like they did last time
    return out('weight', up, `You hit ${best} reps. Go heavier: ${list(up)}. ${finish}`);
  }
  const targets = build(W, (x, k) => Math.min(c.repMax, x + (flat && !k ? 2 : 1)));
  if (best < c.repMin) return out('hold', targets, `Same weight, build back up: ${list(targets)}. ${finish} Get set 1 to ${c.repMin}+.`);
  return out('reps', targets, `${flat ? 'Set 1 had more in it. Push' : 'Add a rep'}: ${list(targets)}. ${finish} Go heavier once you hit ${c.repMax}.`);
}
/** Is set j the last work set of this exercise today? That's the all-out one. */
const isLastWork = (en, j) => setKind(en.sets[j]) === 'work' && !en.sets.slice(j + 1).some(x => setKind(x) === 'work');

/** Values the set inputs suggest (and use when you tap ✓ with empty boxes). */
function targetsFor(exId, wid) {
  const s = suggest(exId, wid);
  return s && s.targets.length ? s.targets : (lastSession(exId, wid) || []);
}

// ---------- stall alerts ----------
// A lift counts as stalled only when its best estimated max hasn't gone up for a whole window
// of sessions, so one bad day never triggers it. Legs get a longer window than arms, and the
// window grows after a year of logging that lift (gains naturally slow down).
const STALL_TIPS = [
  'Reset: drop the weight about 10% and build back up over 2–3 weeks.',
  'Change the rep range for a few weeks, e.g. heavier sets of 4–6.',
  'Check sleep, food and protein. Eating under maintenance often stalls strength.',
];
function stallWindowDays(e, firstAt) {
  let d = e.group === 'Legs' ? 42 : BARBELL_NAMES.test(e.name) ? 28 : 21;
  if (Date.now() - firstAt > 365 * DAY) d = Math.round(d * 1.5);
  return d;
}
function stallFor(exId) {
  if (S.settings().stallAlerts === false) return null;
  const e = ex(exId);
  if (!e || (e.type !== 'weight' && e.type !== 'bodyweight')) return null;
  const sess = sessionsFor(exId);
  if (sess.length < 6) return null;
  if (sess[sess.length - 1].w.home) return null; // at home the move gets harder, not the number (js/home.js)
  const bw = e.type === 'bodyweight' ? (latestBw() || 150) : 0;
  const score = s => Math.max(...s.sets.map(z => e1rm(bw + (+z.lb || 0), +z.reps || 0)));
  let best = 0, bestAt = 0, after = 0;
  if ((comeback(exId, null) || { since: 9 }).since < 6) return null; // still building back up after a break
  for (const s of sess) {
    const v = score(s);
    if (v > best * 1.005) { best = v; bestAt = s.at; after = 0; } else after++;
  }
  const now = Date.now(), win = stallWindowDays(e, sess[0].at);
  if (!bestAt || after < 4 || now - bestAt < win * DAY) return null;
  if (now - sess[sess.length - 1].at > 21 * DAY) return null; // not training it lately
  if ((S.settings().stallHide || {})[exId] === bestAt) return null;
  const weeks = Math.floor((now - bestAt) / (7 * DAY));
  return { weeks, bestAt, best, sessions: after };
}

// ---------- goals ----------
const GOAL_KINDS = { lift: 'Lift a weight', bodyweight: 'Reach a body weight', run_dist: 'Run a distance', run_pace: 'Hit a running pace', weekly: 'Workouts per week' };

function goalCurrent(g) {
  switch (g.kind) {
    case 'lift': return liftBestFor(g.exId, g.reps || 1);
    case 'bodyweight': { const l = S.all('bodyweights').sort((a, b) => b.date - a.date)[0]; return l ? l.lb : null; }
    case 'run_dist': { const r = S.all('runs'); return r.length ? Math.max(...r.map(x => x.distance)) : null; }
    case 'run_pace': { const r = S.all('runs'); return r.length ? Math.min(...r.map(x => x.duration / x.distance)) : null; }
    case 'weekly': return activities().filter(t => t >= weekStart(Date.now())).length;
  }
  return null;
}
/** Heaviest weight lifted for at least `reps` reps in one set (null if never logged). */
function liftBestFor(exId, reps = 1) {
  let best = null;
  for (const w of S.all('workouts')) for (const en of w.entries) {
    if (en.exId !== exId) continue;
    for (const s of en.sets) {
      if (!s.done || setKind(s) !== 'work') continue;
      if (reps > 1 && (+s.reps || 0) < reps) continue; // a plain weight goal counts any set, as before
      best = Math.max(best ?? 0, +s.lb || 0);
    }
  }
  return best;
}
const repsTag = g => (g.kind === 'lift' && g.reps > 1 ? ` × ${g.reps}` : '');
function goalStart(g) {
  if (g.start != null) return g.start;
  if (g.kind === 'bodyweight') { const f = S.all('bodyweights').sort((a, b) => a.date - b.date)[0]; return f ? f.lb : null; }
  if (g.kind === 'run_pace') { const r = runList(); const o = r[r.length - 1]; return o ? o.duration / o.distance : null; }
  return 0;
}
function goalProgress(g) {
  const cur = goalCurrent(g);
  if (g.kind === 'weekly') return { cur, frac: Math.min(1, cur / g.target), done: cur >= g.target };
  if (cur == null) return { cur, frac: 0, done: !!g.achievedAt };
  const start = goalStart(g);
  const lowerBetter = g.kind === 'run_pace' || (g.kind === 'bodyweight' && start != null && g.target < start);
  const done = lowerBetter ? cur <= g.target : cur >= g.target;
  if (done || g.achievedAt) return { cur, frac: 1, done: true };
  const s = start ?? cur, span = g.target - s;
  return { cur, frac: span === 0 ? 0 : Math.max(0, Math.min(1, (cur - s) / span)), done: false };
}
function goalFmt(g, v) {
  if (v == null) return '—';
  if (g.kind === 'run_dist') return `${fmtNum(v, 2)} mi`;
  if (g.kind === 'run_pace') return `${fmtClock(v)} /mi`;
  if (g.kind === 'weekly') return String(v);
  return `${fmtNum(v, 1)} lb`;
}
function goalTitle(g) {
  switch (g.kind) {
    case 'lift': return `${exName(g.exId)}: ${fmtNum(g.target, 1)} lb${repsTag(g)}`;
    case 'bodyweight': return `Body weight ${fmtNum(g.target, 1)} lb`;
    case 'run_dist': return `Run ${fmtNum(g.target, 2)} miles`;
    case 'run_pace': { const t = fmtClock(g.target); return `Run ${/^(8|11|18)\b|^8\d/.test(t) ? 'an' : 'a'} ${t} /mi pace`; }
    case 'weekly': return `${g.target} workouts a week`;
  }
  return 'Goal';
}
let goalsOpen = false;          // "Reached" list unfolded (this visit)
const goalParty = new Set();    // goals celebrated during this visit to Progress
const shortDate = t => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(new Date(t).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
function goalCard(g) {
  const p = goalProgress(g), weekly = g.kind === 'weekly';
  const badge = p.done ? `<span class="badge">${weekly ? 'Done this week' : 'Reached'}</span>` : `<span class="muted small">${Math.round(p.frac * 100)}%</span>`;
  const sub = p.cur == null
    ? (g.kind === 'bodyweight' ? 'Log your weight to track this.' : g.kind === 'lift' ? (g.reps > 1 && sessionsFor(g.exId).length ? `No set of ${g.reps}+ reps yet.` : 'Log this lift to start tracking.') : 'Log a run to start tracking.')
    : `Now ${goalFmt(g, p.cur)}${repsTag(g)}${weekly ? ' this week' : ''} · Goal ${goalFmt(g, g.target)}${repsTag(g)}`;
  return `<button class="card goal ${p.done ? 'reached' : ''}" data-act="open" data-screen="goal" data-id="${g.id}">
    <div class="goal-top"><b class="clamp">${esc(goalTitle(g))}</b>${badge}</div>
    <div class="goal-bar"><i style="width:${(p.frac * 100).toFixed(1)}%"></i></div>
    <div class="muted small">${sub}</div></button>`;
}
function goalPartyCard(g, anim) {
  const bits = anim ? Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2 + (i % 2) * .2, d = 70 + (i * 37) % 60;
    return `<i style="--x:${(Math.cos(a) * d * 1.6).toFixed(0)}px;--y:${(Math.sin(a) * d).toFixed(0)}px;--r:${(i * 47) % 360}deg;--d:${(i % 4) * 40}ms;--c:${['var(--gold)', 'var(--accent)', 'var(--kcal)', '#fff'][i % 4]}"></i>`;
  }).join('') : '';
  return `<div class="card goal party${anim ? ' anim' : ''}">
    ${anim ? `<div class="confetti" aria-hidden="true">${bits}</div>` : ''}
    <div class="goal-top"><span class="party-tag">${icon('check', 14)} Goal reached${g.achievedAt ? ' · ' + shortDate(g.achievedAt) : ''}</span>
      <button class="icon-btn" data-act="open" data-screen="goal" data-id="${g.id}" aria-label="Edit goal">${icon('chev', 18)}</button></div>
    <b class="party-title">${esc(goalTitle(g))}</b>
    <div class="goal-bar"><i style="width:100%"></i></div>
    ${nextGoalBtns(g) ? `<div class="party-next"><span class="muted small">Keep going:</span>${nextGoalBtns(g)}</div>` : ''}</div>`;
}
/** The next step up from a reached goal. Lifts offer more weight or one more rep. */
function nextGoals(g) {
  const cur = goalCurrent(g);
  switch (g.kind) {
    case 'lift': {
      const e = ex(g.exId), step = e && BARBELL_NAMES.test(e.name) ? 10 : 5;
      const base = Math.max(g.target, (g.reps || 1) > 1 ? g.target : cur || 0);
      return [{ label: `${fmtNum(Math.ceil((base + step) / 5) * 5, 1)} lb${repsTag(g)}`, target: Math.ceil((base + step) / 5) * 5, reps: g.reps || null },
        { label: `${fmtNum(g.target, 1)} lb × ${(g.reps || 1) + 1}`, target: g.target, reps: (g.reps || 1) + 1 }];
    }
    case 'bodyweight': { const down = g.start != null && g.target < g.start; const t = (down ? Math.min(g.target, cur ?? g.target) - 5 : Math.max(g.target, cur ?? g.target) + 5); return [{ label: `${fmtNum(t, 1)} lb`, target: t }]; }
    case 'run_dist': { const t = Math.max(g.target, cur || 0) + (g.target < 2 ? 0.5 : 1); return [{ label: `${fmtNum(t, 2)} mi`, target: t }]; }
    case 'run_pace': { const t = Math.min(g.target, cur ?? g.target) - 15; return t > 120 ? [{ label: `${fmtClock(t)} /mi`, target: t }] : []; }
  }
  return [];
}
function nextGoalBtns(g, compact = false) {
  const nx = g.nextId && S.get('goals', g.nextId);
  if (nx && !nx.deleted) return compact ? '<span class="faint small">Next goal set</span>' : '';
  const list = nextGoals(g);
  if (!list.length) return '';
  if (compact) return `<button class="chip" data-act="goal-next" data-id="${g.id}" data-i="0">Next</button>`;
  return list.map((n, i) => `<button class="chip accent-chip" data-act="goal-next" data-id="${g.id}" data-i="${i}">${icon('plus', 14)}${esc(n.label)}</button>`).join('');
}

/** Whether the logged data still shows a reached goal (deleting or fixing a typo can undo it). */
function goalStillMet(g) {
  if (g.kind === 'bodyweight') { // weight goes up and down: any weigh-in that hit it counts
    const start = goalStart(g), down = start != null && g.target < start;
    return S.all('bodyweights').some(b => (down ? +b.lb <= g.target : +b.lb >= g.target));
  }
  return goalProgress({ ...g, achievedAt: null }).done;
}
function checkGoals() {
  for (const g of S.all('goals')) {
    if (g.kind === 'weekly') continue;
    if (g.achievedAt) {
      if (!goalStillMet(g)) {
        g.achievedAt = null;
        S.put('goals', g);
        const seen = { ...(S.getMeta('goalsSeen') || {}) }; delete seen[g.id]; S.setMeta('goalsSeen', seen);
      }
      continue;
    }
    if (goalProgress(g).done) {
      g.achievedAt = Date.now();
      S.put('goals', g);
      toast('Goal reached: ' + goalTitle(g), 'gold');
    }
  }
}

// ---------- navigation ----------
let nav = { tab: 'workout', screen: null, id: null, opts: {} };
const stack = [];
history.replaceState({ d: 0 }, '');

// The browser's own history mirrors `stack`, so swiping back works. Going back in it takes a moment
// (popstate arrives later) while adding to it is instant. Only one step back is ever on its way, and
// anything opened meanwhile is added once it lands. Otherwise the two get out of step and Back does nothing.
let histAt = 0;       // how many screens deep the browser's history is
let goingBack = null; // a history.go() is on its way (timer, in case the browser never answers)
function syncHistory() {
  if (goingBack) return;
  if (histAt > stack.length) {
    goingBack = setTimeout(landed, 1000);
    history.go(stack.length - histAt);
  } else while (histAt < stack.length) history.pushState({ d: ++histAt }, '');
}
function landed() {
  clearTimeout(goingBack); goingBack = null;
  histAt = (history.state && history.state.d) || 0;
  syncHistory();
}

let navDir = 0; // how the next new screen arrives: 1 slides in from the right, -1 from the left, 0 rises
function go(tab) {
  if (tab !== 'progress') { goalParty.clear(); goalsOpen = false; }
  stack.length = 0;
  nav = { tab, screen: null, id: null, opts: {} };
  navDir = 0;
  render(true);
  syncHistory();
}
function open(screen, id = null, opts = {}) {
  if (ON_OPEN[screen]) ON_OPEN[screen](id);
  stack.push(nav);
  nav = { tab: nav.tab, screen, id, opts };
  navDir = 1;
  render(true);
  syncHistory();
}
function back(n = 1) {
  if (!stack.length) nav = { ...nav, screen: null };
  while (n-- > 0 && stack.length) nav = stack.pop();
  navDir = -1;
  render(true);
  syncHistory();
}
window.addEventListener('popstate', e => {
  if (goingBack) { landed(); return; } // our own step back: the screen has already changed
  if (!sheetEl.hidden) closeSheet();
  histAt = (e.state && e.state.d) || 0;
  let changed = false;
  while (stack.length > histAt) { nav = stack.pop(); changed = true; }
  if (changed) { navDir = -1; render(true); }
});

// ---------- theme ----------
// Settings → Look: accent color + background. Saved in settings (so it syncs) and in localStorage
// 'gym.theme' so index.html can paint the right colors before the app loads.
const ACCENTS = {
  teal: ['Teal', '#2dd4bf', '#14b8a6', '#00201b'],
  blue: ['Blue', '#4f9dff', '#2f80ed', '#001a33', { '--run': '#2dd4bf' }, 'Runs and water switch to teal so they stand apart from the accent.'],
  volt: ['Volt', '#c8f04a', '#a8d020', '#1a2400'],
  orange: ['Orange', '#ff8a3d', '#f06c14', '#2a1200', { '--burn': '#fb7185', '--burn-soft': 'rgba(251, 113, 133, .14)' }, 'Burn sets switch to rose so they stand apart from the accent.'],
  violet: ['Violet', '#a78bfa', '#8b5cf6', '#1a0f3d', { '--violet': '#f472b6' }, 'Protein bars switch to pink so they stand apart from the accent.'],
  red: ['Red', '#ff5a66', '#e63946', '#2b0508', { '--danger': '#ef4444', '--danger-fill': '#b91c1c' }, 'Delete buttons use a deeper red.'],
  pink: ['Pink', '#f472b6', '#ec4899', '#2b0a1c'],
  gold: ['Gold', '#f5c542', '#e0a800', '#2a1f00', { '--gold': '#d4dce4', '--gold-rgb': '212, 220, 228', '--gold-soft': 'rgba(212, 220, 228, .12)' }, 'Records (PRs) switch to silver so they stand apart from the accent.'],
};
const THEME_DEFAULTS = { '--run': '#60a5fa', '--burn': '#fb923c', '--burn-soft': 'rgba(251, 146, 60, .14)', '--violet': '#a78bfa', '--danger': '#f87171', '--danger-fill': '#dc2626', '--gold': '#f5b942', '--gold-rgb': '245, 185, 66', '--gold-soft': 'rgba(245, 185, 66, .14)' };
const hexRGB = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mixHex = (a, b, p) => { const A = hexRGB(a), B = hexRGB(b); return '#' + A.map((v, i) => Math.round(B[i] + (v - B[i]) * p).toString(16).padStart(2, '0')).join(''); };
const rgbOf = h => hexRGB(h).join(', ');
// t1/t2: secondary and small grey text; st1/st2: the same inside panels. Lighter backgrounds need lighter greys to stay readable.
const BGS = {
  black: ['Pure black', () => ({ bg: '#000000', s1: '#0e1012', s2: '#16191c', s3: '#1f2327', line: '#1c2024', glass: 'rgba(28, 31, 35, .62)', rest: 'rgba(34, 38, 43, .8)', live: '#1c1f23', sheet: 'rgba(22, 25, 28, .86)', ss2: '#23272c', ss3: '#2c3137', sline: '#2a2f35', tour: '#2c333a', t1: '#8e969f', t2: '#777f89', st1: '#9aa2ab', st2: '#848c96' })],
  charcoal: ['Charcoal', () => ({ bg: '#121214', s1: '#1c1c1f', s2: '#26262a', s3: '#303035', line: '#2a2a2e', glass: 'rgba(46, 46, 51, .66)', rest: 'rgba(48, 48, 53, .84)', live: '#2e2e33', sheet: 'rgba(38, 38, 42, .88)', ss2: '#323237', ss3: '#3b3b41', sline: '#3a3a40', tour: '#3a3a40', t1: '#a0a8b1', t2: '#878f99', st1: '#a8b0b8', st2: '#939ba5' })],
  tinted: ['Tinted', a => {
    const m = (b, p) => mixHex(a, b, p), glass = m('#26262a', .14), rest = m('#2a2a2e', .14), sheet = m('#1e1e22', .12);
    return { bg: m('#050505', .07), s1: m('#0f0f11', .10), s2: m('#19191c', .15), s3: m('#222226', .18), line: m('#1c1c1f', .14),
      glass: `rgba(${rgbOf(glass)}, .66)`, rest: `rgba(${rgbOf(rest)}, .84)`, live: rest, sheet: `rgba(${rgbOf(sheet)}, .88)`,
      ss2: m('#2a2a2f', .15), ss3: m('#333338', .16), sline: m('#313136', .15), tour: m('#313136', .15), t1: '#a6aeb6', t2: '#8d959f', st1: '#aeb6be', st2: '#9aa2ac' };
  }],
};
const themeOf = st => [ACCENTS[st.accent] ? st.accent : 'teal', BGS[st.bg] ? st.bg : 'black'];
let themeKey = '';
function applyTheme() {
  if (S.isDemo()) return; // the tour's sample data keeps your colors
  const [ak, bk] = themeOf(S.settings());
  if (themeKey === ak + bk) return;
  themeKey = ak + bk;
  const a = ACCENTS[ak], b = BGS[bk][1](a[1]);
  const v = { ...THEME_DEFAULTS, ...(a[4] || {}),
    '--accent': a[1], '--accent-rgb': rgbOf(a[1]), '--accent-strong': a[2], '--on-accent': a[3],
    '--bg': b.bg, '--bg-rgb': rgbOf(b.bg), '--surface': b.s1, '--surface-2': b.s2, '--surface-3': b.s3, '--line': b.line,
    '--glass': b.glass, '--rest-bg': b.rest, '--live-ring': b.live, '--sheet-bg': b.sheet,
    '--sheet-s2': b.ss2, '--sheet-s3': b.ss3, '--sheet-line': b.sline, '--tour-line': b.tour,
    '--muted': b.t1, '--faint': b.t2, '--sheet-muted': b.st1, '--sheet-faint': b.st2 };
  const root = document.documentElement.style;
  for (const k in v) root.setProperty(k, v[k]);
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = b.bg;
  try { localStorage.setItem('gym.theme', JSON.stringify(v)); } catch {}
}
function lookHTML() {
  const [ak, bk] = themeOf(S.settings());
  return `<div class="section-head"><h2>Look</h2></div>
    <div class="card pad look">
      <div class="look-label">Accent color · ${ACCENTS[ak][0]}</div>
      <div class="swatches">${Object.entries(ACCENTS).map(([k, a]) => `<button class="swatch${k === ak ? ' on' : ''}" data-act="set-accent" data-k="${k}" style="--c:${a[1]};color:${a[3]}" aria-label="${a[0]}" aria-pressed="${k === ak}">${k === ak ? icon('check', 18) : ''}</button>`).join('')}</div>
      <div class="look-label">Background</div>
      <div class="chips">${Object.entries(BGS).map(([k, b]) => `<button class="chip${k === bk ? ' on' : ''}" data-act="set-bg" data-k="${k}" aria-pressed="${k === bk}">${b[0]}</button>`).join('')}</div>
      ${ACCENTS[ak][5] || bk === 'tinted' ? `<p class="faint small look-note">${[ACCENTS[ak][5], bk === 'tinted' ? 'Tinted gives the background a hint of the accent color.' : ''].filter(Boolean).join(' ')}</p>` : ''}
    </div>`;
}

// ---------- render ----------
function render(top = false) {
  applyTheme();
  if (document.body.classList.contains('reordering')) return; // mid-drag: the drop renders
  let html;
  try {
    html = nav.screen ? SCREENS[nav.screen](nav.id, nav.opts) : TABS[nav.tab]();
  } catch (err) {
    console.error(err);
    html = `${topBar('Something went wrong')}<div class="empty">${esc(err.message)}</div>`;
  }
  // A new screen moves in once (rises on a tab, slides sideways on open/back). Redraws of the same
  // screen don't replay it: --off skips the part that already played.
  const now = performance.now();
  const view = nav.screen ? `${nav.screen}:${nav.id}` : nav.tab === 'workout' ? `workout:${!!activeWorkout()}` : nav.tab;
  const same = view === lastView;
  const keys = same && now - enterAt > 900 ? rowKeys() : null;
  if (!same) {
    lastView = view; enterAt = now;
    app.dataset.enter = navDir > 0 ? 'push' : navDir < 0 ? 'pop' : 'rise';
    clearTimeout(enterT); enterT = setTimeout(() => app.classList.remove('in'), 1000);
  }
  navDir = 0;
  app.classList.toggle('in', now - enterAt < 900 && !calm() && !Tour.running());
  app.style.setProperty('--off', Math.round(now - enterAt) + 'ms');
  app.innerHTML = html;
  // a few new sets or exercises on the same screen ease in where they land
  if (keys) { const add = [...app.querySelectorAll(ROWS)].filter(el => !keys.has(rowKey(el))); if (add.length < 4) add.forEach(el => move(el, [{ opacity: 0, translate: '0 -10px', scale: .97 }, { opacity: 1, translate: '0 0', scale: 1 }], 450, SMOOTH)); }
  if (popSel) { move(app.querySelector(popSel), POP, 500, SPRING); popSel = null; }
  renderTabbar();
  tick();
  syncWakeLock();
  if (top) { window.scrollTo(0, 0); tabbar.classList.remove('mini'); scrollAnchor = 0; }
  const h1 = app.querySelector(':scope > header.top:not(.sticky):not(.bar) h1');
  navbarEl.firstElementChild.textContent = h1 ? h1.textContent : '';
  bigTitle = h1;
  onScroll();
}
let lastView = '', enterAt = -1e4, enterT;
const ROWS = '.swipe[data-set], .entry[data-entry]';
const rowKey = el => el.dataset.set ? 's' + el.dataset.set : 'e' + el.dataset.entry;
const rowKeys = () => new Set([...app.querySelectorAll(ROWS)].map(rowKey));

// The bar is drawn once and kept, so its highlight can glide from tab to tab.
const TAB_LIST = [['workout', 'Workout', 'dumbbell'], ['food', 'Nutrition', 'food'], ['progress', 'Progress', 'chart'], ['history', 'History', 'history']]; // Settings: the gear on the Workout page
function renderTabbar() {
  const fresh = !tabbar.firstElementChild;
  if (fresh) tabbar.innerHTML = `<i class="tab-pill"></i>` + TAB_LIST.map(([k, label, ic]) =>
    `<button class="tab" data-act="tab" data-tab="${k}">${icon(ic)}<span>${label}</span>${k === 'workout' ? '<i class="live"></i>' : ''}</button>`).join('');
  tabbar.classList.toggle('has-live', !!activeWorkout());
  const i = TAB_LIST.findIndex(([k]) => k === nav.tab);
  tabbar.querySelectorAll('.tab').forEach((b, n) => b.classList.toggle('on', n === i));
  const pill = tabbar.firstElementChild;
  if (pill.style.getPropertyValue('--i') === String(i)) return;
  if (fresh || calm()) { pill.style.transition = 'none'; pill.style.setProperty('--i', i); pill.offsetWidth; pill.style.transition = ''; }
  else { pill.style.setProperty('--i', i); move(pill, [{ scale: '1 1' }, { scale: '1.14 .9', offset: .3 }, { scale: '1 1' }], 480, 'ease-out'); }
}

// Scrolling down shrinks the tab bar a little; scrolling back up brings it back. Once a big title
// scrolls away, a small one shows in a glass bar at the top (tap it to jump back up).
const navbarEl = document.getElementById('navbar');
let scrollAnchor = 0, bigTitle = null;
function onScroll() {
  const y = Math.max(0, window.scrollY);
  if (!tabbar.classList.contains('mini')) {
    if (y < scrollAnchor) scrollAnchor = y;
    else if (y > scrollAnchor + 12 && y > 60) { tabbar.classList.add('mini'); scrollAnchor = y; }
  } else if (y > scrollAnchor) scrollAnchor = y;
  else if (y < scrollAnchor - 12 || y < 30) { tabbar.classList.remove('mini'); scrollAnchor = y; }
  // measured live: safe areas and fonts can settle after the screen is drawn
  navbarEl.classList.toggle('show', !!bigTitle && bigTitle.getBoundingClientRect().bottom < navbarEl.offsetHeight - 4);
}
window.addEventListener('scroll', onScroll, { passive: true });
navbarEl.addEventListener('click', () => window.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' }));

const topBar = (title, right = '') =>
  `<header class="top bar"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back')}</button><div class="bar-title">${title}</div><div class="bar-right">${right}</div></header>`;
const notFound = () => `${topBar('')}<div class="empty">This item no longer exists.</div>`;

// ---------- clocks & rest timer ----------
let rest = S.getMeta('rest') || null;
let restMode = null;

let drawnDay = startOfDay(Date.now()); // "Today" on screen means this day
function tick() {
  const now = Date.now();
  if (startOfDay(now) !== drawnDay) { drawnDay = startOfDay(now); safeRender(); } // past midnight: redraw, so today is today
  const w = activeWorkout();
  document.querySelectorAll('[data-clock="workout"]').forEach(el => { el.textContent = w ? fmtClock(wLen(w, w.pausedAt || now) / 1000) : ''; });
  const runEls = document.querySelectorAll('[data-clock="run"]');
  if (runEls.length) {
    const t = fmtClock(runElapsed() / 1000);
    runEls.forEach(el => { el.textContent = t; });
    updatePace();
  }
  const restEls = document.querySelectorAll('[data-clock="rest"]');
  if (restEls.length) {
    const left = rest ? (rest.endAt - now) / 1000 : 0;
    restEls.forEach(el => { el.textContent = left > 0 ? fmtClock(Math.ceil(left)) : 'Rest over'; });
  }
  renderRest(now);
}
setInterval(tick, 250);

const restAlertText = label => `${label} · time for your next set`;
function startRest(sec, label, setId = null) {
  rest = { endAt: Date.now() + sec * 1000, total: sec, label, alerted: false, setId };
  S.setMeta('rest', rest);
  restMode = null;
  renderRest();
  Push.scheduleAt(rest.endAt, restAlertText(label));
}
function clearRest() {
  if (rest && rest.endAt > Date.now()) Push.cancel(); // only if the lock-screen alert hasn't fired yet
  rest = null; S.setMeta('rest', null); restMode = null; renderRest();
}

function renderRest(now = Date.now()) {
  if (!rest) {
    if (!restEl.hidden) { restEl.hidden = true; restMode = null; }
    document.body.classList.remove('has-rest');
    return;
  }
  const left = (rest.endAt - now) / 1000;
  if (left <= 0 && !rest.alerted) { rest.alerted = true; S.setMeta('rest', rest); if (left > -3) restAlert(); }
  if (left < -8) { clearRest(); return; }
  const mode = left > 0 ? 'run' : 'done';
  if (mode !== restMode) {
    restMode = mode;
    restEl.className = 'rest ' + mode;
    restEl.innerHTML = mode === 'run'
      ? `<div class="rest-bar"><i></i></div><div class="rest-row"><div class="rest-info"><span class="rest-label">Rest · ${esc(rest.label)}</span><span class="rest-time"></span></div><div class="rest-btns"><button class="btn sm ghost" data-act="rest-adj" data-d="-15">−15</button><button class="btn sm ghost" data-act="rest-adj" data-d="15">+15</button><button class="btn sm" data-act="rest-skip">Skip</button></div></div>`
      : `<div class="rest-row"><div class="rest-info"><span class="rest-label">Rest over</span><span class="rest-time">Next set</span></div><button class="btn sm" data-act="rest-skip">Dismiss</button></div>`;
  }
  if (restEl.hidden) { restEl.hidden = false; move(restEl, [{ opacity: 0, translate: '0 28px', scale: .94 }, { opacity: 1, translate: '0 0', scale: 1 }], 550, SPRING); }
  document.body.classList.add('has-rest');
  if (mode === 'run') {
    restEl.querySelector('.rest-time').textContent = fmtClock(Math.ceil(left));
    restEl.querySelector('.rest-bar i').style.width = Math.min(100, (1 - left / rest.total) * 100) + '%';
  }
}

function restAlert() {
  const st = S.settings();
  if (st.vibrate && navigator.vibrate) navigator.vibrate([250, 120, 250]);
}

let wakeLock = null, wakeBusy = false;
async function syncWakeLock() {
  if (!('wakeLock' in navigator) || wakeBusy) return;
  const w = activeWorkout();
  const want = !!w && !w.pausedAt && S.settings().wakeLock && document.visibilityState === 'visible'; // paused: let the screen sleep
  wakeBusy = true;
  try {
    if (want && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!want && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {} finally { wakeBusy = false; }
}
document.addEventListener('visibilitychange', () => { tick(); syncWakeLock(); });

// ---------- toast & sheets ----------
let toastT;
function toast(msg, kind = '') {
  toastEl.textContent = msg;
  toastEl.className = 'toast show ' + kind;
  clearTimeout(toastT);
  toastT = setTimeout(() => { toastEl.className = 'toast'; }, 2400);
}

/** A toast with an Undo button; stays up a little longer. */
function toastUndo(msg, undo) {
  toastEl.innerHTML = `${esc(msg)}<button class="toast-act">Undo</button>`;
  toastEl.className = 'toast show act';
  toastEl.querySelector('button').onclick = () => { clearTimeout(toastT); toastEl.className = 'toast'; undo(); };
  clearTimeout(toastT);
  toastT = setTimeout(() => { toastEl.className = 'toast'; }, 5000);
}

let sheetState = null;
/** layout: '' = bottom panel sized to its content, 'top' = fixed-height panel pinned to the top */
function openSheet(html, state, layout = '') {
  const cls = 'sheet' + (layout ? ' ' + layout : '');
  // Already open in the same spot: the new content slides in sideways instead of the panel rising again.
  const swap = !sheetEl.hidden && sheetEl.className.replace(' swap', '') === cls;
  if (!sheetEl.hidden && !swap) sheetGhost();
  // An older message would sit on the panel's buttons. One with Undo stays, moved to the top (see styles.css).
  if (sheetEl.hidden && !toastEl.classList.contains('act')) { clearTimeout(toastT); toastEl.className = 'toast'; }
  sheetState = state;
  sheetEl.className = cls + (swap ? ' swap' : '');
  sheetEl.innerHTML = `<div class="sheet-backdrop" data-act="close-sheet"></div><div class="sheet-panel">${sheetGrab()}${html}</div>`;
  sheetEl.hidden = false;
  document.body.classList.add('no-scroll');
  if (swap) for (const c of sheetEl.querySelector('.sheet-panel').children) if (!c.classList.contains('sheet-grab')) move(c, [{ opacity: 0, translate: '28px 0' }, { opacity: 1, translate: '0 0' }], 420, SMOOTH);
}
function closeSheet() {
  const s = sheetState;
  sheetState = null;
  sheetGhost();
  sheetEl.hidden = true;
  sheetEl.innerHTML = '';
  document.body.classList.remove('no-scroll');
  if (s && s.kind === 'confirm') s.res(false);
  if (s && s.onClose) s.onClose();
}
/** The pull handle on bottom panels; panels that redraw themselves put it back with this. */
function sheetGrab() { return sheetEl.classList.contains('top') ? '' : '<div class="sheet-grab"></div>'; }
/* The real panel closes at once, so nothing waits on motion. A lifeless copy slides away. */
function sheetGhost() {
  const panel = sheetEl.querySelector('.sheet-panel');
  if (sheetEl.hidden || !panel || calm()) return;
  const g = sheetEl.cloneNode(true), top = sheetEl.classList.contains('top');
  g.removeAttribute('id'); g.inert = true; g.setAttribute('aria-hidden', 'true'); g.classList.add('sheet-ghost');
  g.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'));
  const gp = g.querySelector('.sheet-panel');
  const from = parseFloat(panel.style.translate.split(' ')[1]) || 0; // mid-drag
  document.body.append(g);
  const body = panel.querySelector('.sheet-body'), gBody = gp.querySelector('.sheet-body');
  if (body && gBody) gBody.scrollTop = body.scrollTop;
  const to = top ? -(panel.offsetTop + panel.offsetHeight + 20) : Math.max(from, sheetEl.clientHeight - panel.offsetTop + 20);
  gp.style.translate = `0 ${to}px`;
  move(gp, [{ translate: `0 ${from}px` }, { translate: `0 ${to}px` }], 300, 'cubic-bezier(.4, 0, .7, .4)');
  const b = g.querySelector('.sheet-backdrop'); b.style.opacity = 0;
  move(b, [{ opacity: parseFloat(sheetEl.querySelector('.sheet-backdrop').style.opacity || 1) }, { opacity: 0 }], 300, 'ease-out');
  setTimeout(() => g.remove(), 320);
}
/* Pull a bottom panel down by its top edge or title to close it. */
let pull = null;
sheetEl.addEventListener('pointerdown', e => {
  if (e.button || sheetEl.classList.contains('top') || !e.isPrimary) return;
  const panel = e.target.closest('.sheet-panel');
  if (!panel || e.target.closest('button, input, select, textarea, a, .sheet-body')) return;
  const y = e.clientY - panel.getBoundingClientRect().top;
  if (y > 64 && !e.target.closest('.sheet-head, h3')) return;
  pull = { y: e.clientY, t: e.timeStamp, d: 0, v: 0, panel, id: e.pointerId };
  try { panel.setPointerCapture(e.pointerId); } catch {}
});
sheetEl.addEventListener('pointermove', e => {
  if (!pull || e.pointerId !== pull.id) return;
  const raw = e.clientY - pull.y, d = raw > 0 ? raw : -Math.sqrt(-raw) * 2; // a little give upward
  pull.v = (d - pull.d) / Math.max(1, e.timeStamp - pull.t); pull.t = e.timeStamp; pull.d = d;
  pull.panel.style.translate = `0 ${d}px`;
  const b = sheetEl.querySelector('.sheet-backdrop');
  if (b) b.style.opacity = Math.max(0, 1 - Math.max(0, d) / pull.panel.offsetHeight);
});
const letGo = e => {
  if (!pull || e.pointerId !== pull.id) return;
  const { d, v, panel } = pull; pull = null;
  if (e.type === 'pointerup' && (d > 120 || (d > 24 && v > .5))) return closeSheet();
  const at = panel.style.translate; panel.style.translate = '';
  const b = sheetEl.querySelector('.sheet-backdrop'); if (b) b.style.opacity = '';
  if (d) move(panel, [{ translate: at }, { translate: '0 0' }], 450, SPRING);
};
sheetEl.addEventListener('pointerup', letGo);
sheetEl.addEventListener('pointercancel', letGo);
function confirmBox(title, msg, ok = 'OK', danger = false, cancel = 'Cancel', extra = '') {
  return new Promise(res => {
    openSheet(`<div class="sheet-pad"><h3>${esc(title)}</h3>${msg ? `<p class="muted">${esc(msg)}</p>` : ''}${extra}
      <div class="row gap" style="margin-top:18px"><button class="btn block" data-act="close-sheet">${esc(cancel)}</button>
      <button class="btn block ${danger ? 'danger' : 'primary'}" data-act="confirm-yes">${esc(ok)}</button></div></div>`, { kind: 'confirm', res });
  });
}

function openPicker(target) {
  openSheet(`<div class="sheet-head"><input id="pick-q" class="input" placeholder="Search or create exercise" autocomplete="off" enterkeyhint="search">
    <button class="btn ghost sm" data-act="close-sheet">Cancel</button></div><div class="sheet-body" id="pick-list"></div>`, { kind: 'picker', target }, 'top');
  renderPickList('');
}
// ---------- search: forgiving matching ----------
// "lat raise" finds Lateral Raise (words can be the start of a word, in any order), gym shorthand
// is understood (db, bb, ohp, rdl…), and a typo or two still matches. Lower score = better match.
const ABBREV = {
  db: 'dumbbell', dbs: 'dumbbell', bb: 'barbell', kb: 'kettlebell', ez: 'ez', sm: 'smith',
  ohp: 'overhead press', rdl: 'romanian deadlift', sldl: 'stiff leg deadlift', dl: 'deadlift', bss: 'bulgarian split squat',
  tris: 'triceps', bis: 'biceps',
  pecs: 'pec', delts: 'delt', lats: 'lat', quads: 'quad', glutes: 'glute', hams: 'hamstring', abs: 'ab',
  ext: 'extension', inc: 'incline', dec: 'decline', flys: 'fly', flyes: 'fly', flye: 'fly',
  situp: 'sit up', pushup: 'push up', pullup: 'pull up', chinup: 'chin up', pb: 'peanut butter', pbj: 'peanut butter jelly',
};
// Words people add that many names leave out ("bicep curl" → Barbell Curl): nice to match, not required.
const OPTIONAL_WORDS = new Set(['bicep', 'biceps', 'tricep', 'triceps', 'exercise', 'workout']);
const searchWords = s => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
function queryWords(q) {
  const out = [];
  for (const w of searchWords(q)) (ABBREV[w] ? ABBREV[w].split(' ') : [w]).forEach(x => out.push(x));
  return out;
}
/** Optimal-string-alignment distance (typo distance with swapped letters counting as one), capped. */
function typoDist(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev; prev = cur;
  }
  return prev[b.length];
}
const typoAllow = w => (w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0); // "incline" must not match "decline"
/** How well one query word fits one name word: 0 exact, 1 start of the word, 3 inside it, 10+ typo; null = no. */
function wordCost(q, t) {
  if (q === t) return 0;
  if (t.startsWith(q)) return 1;
  if (q.length >= 3 && t.includes(q)) return 3;
  const max = typoAllow(q);
  if (!max) return null;
  let d = typoDist(q, t, max);                                       // whole word: "laterl" → lateral
  if (q.length < t.length) d = Math.min(d, typoDist(q, t.slice(0, q.length), max)); // still typing: "latr" → late…
  return d <= max ? 10 + d * 5 : null;
}
/** Score text against a query; Infinity if some query word has no match. loose = allow unmatched words. */
function searchScore(q, text, loose = false) {
  const qw = Array.isArray(q) ? q : queryWords(q);
  if (!qw.length) return 0;
  const tw = searchWords(text);
  const joined = tw.map((w, i) => w + (tw[i + 1] || ''));            // "skullcrusher" → skull + crusher
  let total = 0, last = -1, matched = 0;
  for (const w of qw) {
    let best = null, at = -1;
    tw.forEach((t, i) => {
      let c = wordCost(w, t);
      if (i < tw.length - 1 && w.length > t.length) { const j = wordCost(w, joined[i]); if (j != null && (c == null || j + 1 < c)) c = j + 1; }
      if (c != null && (best == null || c < best)) { best = c; at = i; }
    });
    if (best == null) { if (OPTIONAL_WORDS.has(w)) { total += 4; continue; } if (!loose) return Infinity; total += 30; continue; }
    matched++;
    total += best + (at < last ? 0.5 : 0);                            // words out of order: slightly worse
    last = at;
  }
  if (!matched) return Infinity;
  const nq = qw.join(''), nt = tw.join('');
  if (nq.length >= 4 && nt.includes(nq)) total = Math.min(total, 1); // "pulldown" vs "pull down"
  return total + (tw.length - matched) * 0.2;                          // shorter names first
}
const isTypoScore = s => s >= 10;

function renderPickList(q) {
  const list = document.getElementById('pick-list');
  if (!list) return;
  const qq = q.trim().toLowerCase();
  const all = S.all('exercises');
  const row = (e, sub) => `<button class="pick-item" data-act="pick" data-id="${e.id}"><span>${esc(e.name)}</span><small>${sub}</small></button>`;
  let h = '';
  if (!qq) {
    // no search: everything, grouped by muscle
    const groups = {};
    for (const e of all.sort((a, b) => a.name.localeCompare(b.name))) (groups[GROUPS.includes(e.group) ? e.group : 'Other'] ||= []).push(e);
    for (const g of GROUPS) if (groups[g]) h += `<div class="pick-group">${g}</div>` + groups[g].map(e => row(e, TYPE_SHORT[e.type])).join('');
  } else {
    // search: best matches first; if nothing fits every word, show the closest ones
    const qw = queryWords(qq);
    const rank = loose => all.map(e => ({ e, s: searchScore(qw, e.name, loose) })).filter(x => x.s < Infinity)
      .sort((a, b) => a.s - b.s || a.e.name.localeCompare(b.e.name));
    let found = rank(false), close = false;
    if (!found.length) { found = rank(true).slice(0, 8); close = true; }
    if (!all.some(e => normName(e.name) === normName(qq))) {
      h += `<button class="pick-item create" data-act="pick-create">${icon('plus', 18)}<span>Create “${esc(q.trim())}”</span></button>`;
    }
    if (found.length) h += `<div class="pick-group">${close ? 'Closest matches' : 'Best matches'}</div>` +
      found.slice(0, 60).map(({ e }) => row(e, `${GROUPS.includes(e.group) ? e.group : 'Other'} · ${TYPE_SHORT[e.type]}`)).join('');
  }
  list.innerHTML = h || '<p class="muted" style="padding:16px">No exercises found.</p>';
  list.scrollTop = 0; // best matches stay in view while typing
}

// ---------- set editor: big +/− buttons instead of the keyboard ----------
const SET_STEPS = {
  lb: { big: 5, fine: 2.5 },
  reps: { big: 1, fine: 0 },
  sec: { big: 15, fine: 5 },
  lvl: { big: 1, fine: 0 },
};
/** Cardio time moves in whole minutes (fine: 15 s); a timed hold in 15 s (fine: 5 s). */
const stepsFor = (t, f) => (t === 'cardio' && f === 'sec' ? { big: 60, fine: 15 } : SET_STEPS[f]);
const stepText = (f, n) => (f !== 'sec' ? String(n) : n >= 60 ? `${n / 60}m` : `${n}s`);

function setSheetCtx() {
  const st = sheetState, w = activeWorkout();
  if (!st || st.kind !== 'set' || !w) return null;
  const en = w.entries.find(x => x.id === st.entryId);
  const j = en ? en.sets.findIndex(x => x.id === st.setId) : -1;
  return en && j >= 0 ? { w, en, j, s: en.sets[j], t: exType(en.exId) } : null;
}

function openSetSheet(entryId, setId, focusField) {
  const w = activeWorkout();
  const en = w && w.entries.find(x => x.id === entryId);
  const j = en ? en.sets.findIndex(x => x.id === setId) : -1;
  if (j < 0) return;
  const s = en.sets[j], t = exType(en.exId);
  // start from what's logged, else the suggested target, else empty
  const h = hintFor(en, j, targetsFor(en.exId, w.id), w.id);
  const pick = f => (s[f] !== '' && s[f] != null ? s[f] : (h[f] !== '' && h[f] != null ? h[f] : ''));
  const draft = t === 'time' ? { sec: pick('sec') } : t === 'cardio' ? { sec: pick('sec'), lvl: pick('lvl') } : { lb: pick('lb'), reps: pick('reps') };
  openSheet('', { kind: 'set', entryId, setId, draft, focusField, onClose: () => render() });
  renderSetSheet();
}

function renderSetSheet() {
  const c = setSheetCtx();
  const panel = sheetEl.querySelector('.sheet-panel');
  if (!c || !panel) return;
  const { en, j, s, t } = c, d = sheetState.draft;
  const burn = isBurn(s);
  const p = (lastSession(en.exId, c.w.id, setKind(s)) || [])[kindIndex(en, j)];
  const field = (f, label) => {
    const st = stepsFor(t, f);
    const shown = f === 'sec' ? (d.sec !== '' ? fmtClock(d.sec) : '') : num(d[f]);
    const small = f === 'lb' ? (st.fine ? `<div class="ss-fine"><button data-act="ss-step" data-f="lb" data-d="-${st.fine}">−${st.fine}</button><button data-act="ss-step" data-f="lb" data-d="${st.fine}">+${st.fine}</button></div>` : '')
      : f === 'sec' ? `<div class="ss-fine"><button data-act="ss-step" data-f="sec" data-d="-${st.fine}">−${stepText(f, st.fine)}</button><button data-act="ss-step" data-f="sec" data-d="${st.fine}">+${stepText(f, st.fine)}</button></div>` : '';
    return `<div class="ss-field"><div class="ss-label">${label}</div>
      <div class="ss-row">
        <button class="ss-btn" data-act="ss-step" data-f="${f}" data-d="-${st.big}">−${stepText(f, st.big)}</button>
        <input class="ss-val" data-f="${f}" inputmode="${f === 'reps' ? 'numeric' : 'decimal'}" value="${esc(shown)}" placeholder="${f === 'sec' && t === 'cardio' ? 'min' : '–'}" aria-label="${label}">
        <button class="ss-btn" data-act="ss-step" data-f="${f}" data-d="${st.big}">+${stepText(f, st.big)}</button>
      </div>${small}</div>`;
  };
  const fields = t === 'time' ? field('sec', 'Time')
    : t === 'cardio' ? field('sec', 'Time') + field('lvl', 'Level')
    : field('lb', t === 'bodyweight' ? 'Added weight (lb)' : 'Weight (lb)') + field('reps', 'Reps');
  const restOn = rest && rest.endAt > Date.now();
  panel.innerHTML = sheetGrab() + `<div class="sheet-pad set-sheet">
    <div class="ss-head">
      <div style="min-width:0"><div class="ss-title clamp">${esc(exName(en.exId))}</div>
        <div class="muted small">${burn ? `<span class="burn-text">Burn set${setLabel(en, j) === 'B' ? '' : ' ' + setLabel(en, j).slice(1)}</span>` : `Set ${setLabel(en, j)}`}${s.done ? ' · logged' : ''}${p ? ` · last time ${fmtSetShort(t, p)}` : ''}</div></div>
      ${restOn ? `<div class="ss-rest">${icon('timer', 16)}<span data-clock="rest"></span></div>` : ''}
    </div>
    ${fields}
    <div class="ss-actions">
      ${s.done ? `<button class="btn primary big block" data-act="close-sheet">Done</button>`
        : `<button class="btn big" data-act="close-sheet">Close</button><button class="btn primary big block" data-act="ss-log">${icon('check', 18)} Log set</button>`}
    </div>
  </div>`;
  tick();
}

/** Write the panel's numbers into the set (and re-check records if it's already logged). */
function applySetDraft() {
  const c = setSheetCtx();
  if (!c) return;
  Object.assign(c.s, sheetState.draft);
  if (c.s.done) {
    if (recomputePRs(c.w, c.en.exId)) toast('New personal record!', 'gold');
    checkGoals();
  }
  S.put('workouts', c.w);
}

function setSheetStep(f, delta) {
  if (!sheetState || sheetState.kind !== 'set') return;
  const d = sheetState.draft;
  let v = (+d[f] || 0) + delta;
  v = f === 'lb' || f === 'lvl' ? Math.max(0, Math.round(v * 100) / 100) : Math.max(0, Math.round(v));
  d[f] = v;
  applySetDraft();
  renderSetSheet();
}

function onSetSheetInput(el) {
  if (!sheetState || sheetState.kind !== 'set') return;
  const f = el.dataset.f, v = el.value.trim();
  if (f === 'sec') {
    // cardio: a bare number is minutes ("7" = 7:00, "7.30" = 7:30), since the number pad has no colon
    const c = setSheetCtx();
    const sec = parseClock(v, c && c.t === 'cardio' ? 'min' : 'sec');
    sheetState.draft.sec = v === '' ? '' : (sec ?? sheetState.draft.sec);
  } else {
    const n = Math.max(0, toNum(v));
    sheetState.draft[f] = v === '' ? '' : (isNaN(n) ? sheetState.draft[f] : (f === 'reps' ? Math.round(n) : f === 'lvl' ? Math.round(n * 10) / 10 : n));
  }
  applySetDraft();
}

// Track the visible part of the screen so bottom panels sit above the iPhone keyboard.
function syncViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement.style;
  root.setProperty('--vv-h', vv.height + 'px');
  root.setProperty('--vv-top', vv.offsetTop + 'px');
  document.body.classList.toggle('kb-open', window.innerHeight - vv.height > 120);
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncViewport);
  window.visualViewport.addEventListener('scroll', syncViewport);
  syncViewport();
}

function openRestSheet(exId) {
  const e = ex(exId);
  if (!e) return;
  openSheet(`<div class="sheet-pad"><h3>Rest timer</h3><p class="muted">${esc(e.name)}. Starts automatically each time you complete a set.</p>
    <div class="chips">${REST_OPTS.map(s => `<button class="chip ${(e.rest || 0) === s ? 'on' : ''}" data-act="set-rest" data-ex="${exId}" data-s="${s}">${s ? fmtClock(s) : 'Off'}</button>`).join('')}</div></div>`, { kind: 'rest' });
}

// ---------- workout flow ----------
function defaultWorkoutName(t = Date.now()) {
  const h = new Date(t).getHours();
  return h < 12 ? 'Morning workout' : h < 17 ? 'Afternoon workout' : 'Evening workout';
}
// Workout "day" names. A freestyle workout is named from its exercises when you finish
// (chest/shoulders = Push, back = Pull, legs = Legs, a mix = Upper or Full body); tap a chip to change it.
const DAYS = ['Push', 'Pull', 'Legs', 'Upper', 'Lower', 'Full body', 'Arms', 'Cardio'];
const TIME_NAME = /^(morning|afternoon|evening) workout$/i;
function guessDay(entries) {
  const c = { push: 0, pull: 0, legs: 0, arms: 0, cardio: 0 };
  for (const en of entries) {
    const e = ex(en.exId), n = en.sets.length;
    if (!e || !n) continue;
    if (e.type === 'cardio') c.cardio += n;
    else if (e.group === 'Chest' || e.group === 'Shoulders') c.push += n;
    else if (e.group === 'Back') c.pull += n;
    else if (e.group === 'Legs') c.legs += n;
    else if (e.group === 'Arms') c.arms += n;
  }
  const main = c.push + c.pull + c.legs;
  if (!main) return c.arms ? 'Arms' : c.cardio ? 'Cardio' : null;
  if (c.legs / main >= 0.7) return 'Legs';
  if (c.push / main >= 0.7) return 'Push';
  if (c.pull / main >= 0.7) return 'Pull';
  if (c.legs / main <= 0.2) return 'Upper';
  return 'Full body';
}
/** The day chip to preselect: the current name if it's a day, a guess if it's still the time-of-day name. */
const dayFor = (name, entries) => DAYS.includes(name) ? name : !(name || '').trim() || TIME_NAME.test(name) ? guessDay(entries) : null;
const wName = w => (w.name || '').trim() || 'Workout'; // the name box can be cleared
const dayChips = (sel, act, id = '') => `<div class="chips day-chips">${DAYS.map(d =>
  `<button class="chip ${d === sel ? 'on' : ''}" data-act="${act}" data-day="${d}"${id ? ` data-id="${id}"` : ''}>${d}</button>`).join('')}</div>`;
/** Rename finished workouts and routines still called "Morning/Afternoon/Evening workout" from their exercises. */
function nameOldWorkouts() {
  if (S.isDemo()) return;
  for (const w of finished()) {
    if (!TIME_NAME.test(w.name || '')) continue;
    const d = guessDay(w.entries);
    if (d) { w.name = d; S.put('workouts', w); }
  }
  for (const r of S.all('routines')) {
    if (!TIME_NAME.test(r.name || '')) continue;
    const d = guessDay((r.items || []).map(it => ({ exId: it.exId, sets: Array.from({ length: Math.max(1, +it.sets || 1) }) })));
    if (d) { r.name = d; S.put('routines', r); }
  }
}
let finishDay = null;

function makeEntry(exId, count) {
  const last = lastSession(exId);
  const n = count || (last ? last.length : exType(exId) === 'cardio' ? 1 : 3);
  return { id: S.uid(), exId, sets: Array.from({ length: n }, newSet) };
}
// --- warm-ups ---
const BARBELL_NAMES = /barbell|^(deadlift|squat|front squat|romanian deadlift|bench press|overhead press|sumo deadlift)$/i;
/** Suggested warm-ups for a working weight W: a few lighter sets that build up to it. */
function warmupPlan(e, W) {
  const r5 = x => Math.round(x / 5) * 5;
  const bar = BARBELL_NAMES.test(e.name || '');
  const steps = bar ? [[0.5, 5], [0.7, 3], ...(W >= 225 ? [[0.85, 2]] : [])] : [[0.5, 8], [0.75, 4]];
  const out = [];
  if (bar && W > 65) out.push({ lb: 45, reps: 10 });
  for (const [f, reps] of steps) {
    const lb = r5(W * f);
    if (lb <= 0 || lb >= W || (bar && lb <= 45) || out.some(x => x.lb >= lb)) continue;
    out.push({ lb, reps });
  }
  return out;
}
/** The weight of today's first work set: what's typed, else the suggestion, else last time's best. */
function workingWeight(en, wid) {
  const j = en.sets.findIndex(x => setKind(x) === 'work');
  const s = en.sets[j];
  if (s && +s.lb > 0) return +s.lb;
  const h = j >= 0 ? hintFor(en, j, targetsFor(en.exId, wid), wid) : {};
  if (+h.lb > 0) return +h.lb;
  const last = lastSession(en.exId, wid);
  return last ? Math.max(...last.map(x => +x.lb || 0)) : 0;
}

// --- supersets: consecutive entries (or routine items) sharing the same `ss` id ---
/** Keep superset ids tidy: a group must be consecutive and have 2+ members, else it's split/cleared. */
function normalizeSS(list) {
  const seen = new Set();
  for (let i = 0; i < list.length;) {
    const id = list[i].ss;
    if (!id) { i++; continue; }
    let k = i;
    while (k + 1 < list.length && list[k + 1].ss === id) k++;
    const fresh = seen.has(id) ? S.uid() : id; // the same id further down is a separate group
    seen.add(fresh);
    for (let x = i; x <= k; x++) list[x].ss = k > i ? fresh : null;
    i = k + 1;
  }
  return list;
}
/** Link or unlink item i with item i+1. */
function toggleSS(list, i) {
  const a = list[i], b = list[i + 1];
  if (!a || !b) return;
  if (a.ss && a.ss === b.ss) {
    const tail = S.uid();
    for (let x = i + 1; x < list.length && list[x].ss === a.ss; x++) list[x].ss = tail;
  } else {
    const id = a.ss || S.uid(), old = b.ss;
    for (let x = i + 1; x < list.length && (x === i + 1 || (old && list[x].ss === old)); x++) list[x].ss = id;
    a.ss = id;
  }
  normalizeSS(list);
}
/** Where an entry sits in its superset: null, or {first, last, i, size, members}. */
function ssPos(list, i) {
  const id = list[i] && list[i].ss;
  if (!id) return null;
  let a = i, b = i;
  while (a > 0 && list[a - 1].ss === id) a--;
  while (b < list.length - 1 && list[b + 1].ss === id) b++;
  return { first: i === a, last: i === b, size: b - a + 1, members: list.slice(a, b + 1) };
}
const ssJoin = (list, i, act) => {
  const on = list[i].ss && list[i].ss === list[i + 1].ss;
  return `<div class="ss-join-wrap${on ? ' on' : ''}"><button class="ss-join${on ? ' on' : ''}" data-act="${act}" data-i="${i}">${icon('link', 14)}${on ? 'Superset' : 'Superset with next'}</button></div>`;
};

function startWorkout(routine) {
  if (activeWorkout()) { toast('Finish your current workout first'); go('workout'); return; }
  const w = { id: S.uid(), name: routine ? routine.name : defaultWorkoutName(), routineId: routine ? routine.id : null, startedAt: Date.now(), endedAt: null, entries: [] };
  if (routine && routine.plan) w.plan = routine.items.map(it => it.exId); // from a built day: what was offered, see js/days.js
  if (routine && routine.home) w.home = routine.home; // minutes, see js/home.js
  if (routine) for (const it of routine.items) if (ex(it.exId)) w.entries.push({ ...makeEntry(it.exId, it.sets), ss: it.ss || null });
  normalizeSS(w.entries);
  S.put('workouts', w);
  S.setMeta('activeWorkoutId', w.id);
  go('workout');
}
// --- Push / Pull / Leg days built from the log (js/days.js) ---
const splitDays = () => buildDays({ workouts: finished(), ex, all: S.all('exercises'), guess: guessDay, isWork: s => setKind(s) === 'work' });
function startDay(d) {
  const day = splitDays().days[d];
  if (day) startWorkout({ id: null, name: d, items: day.items, plan: true });
}
// --- home workouts (js/home.js) ---
const homePlan = minutes => buildHome({ workouts: finished(), all: S.all('exercises'), isWork: s => setKind(s) === 'work', topOf: e => (e.type === 'time' ? 60 : progCfg(e).repMax), minutes });
const lastHomeMin = () => { const w = finished().find(x => x.home); return w && HOME_MINUTES.includes(w.home) ? w.home : 20; };
function startHome(minutes) {
  startWorkout({ id: null, name: 'Home workout', items: homePlan(minutes).items, plan: true, home: minutes });
}
function homeCard() {
  const last = finished().find(x => x.home);
  return `<div class="card home-card">
    <div class="routine-main" data-act="open" data-screen="home" data-id="home">
      <div class="routine-name">Home workout</div>
      <div class="muted small">Full body · no equipment · no jumping</div>
      <div class="faint small">${last ? 'Last done ' + relDays(last.startedAt) : 'Not done yet'}</div>
    </div>
    <div class="home-mins">${HOME_MINUTES.map(m => `<button class="btn sm" data-act="start-home" data-min="${m}" aria-label="Start a ${m} minute home workout">${m} min</button>`).join('')}</div>
  </div>`;
}
function viewHomeWorkout(id, opts = {}) {
  const min = opts.min || lastHomeMin(), x = homePlan(min), sets = x.items.reduce((n, i) => n + i.sets, 0);
  return `${topBar('')}
    <div class="detail-title"><h2>Home workout</h2><div class="muted">${x.items.length} exercises · ${sets} sets · about ${x.minutes} min</div></div>
    <div class="seg seg-wide home-seg">${HOME_MINUTES.map(m => `<button class="${m === min ? 'on' : ''}" data-act="home-min" data-min="${m}">${m} min</button>`).join('')}</div>
    <button class="btn primary big block day-start" data-act="start-home" data-min="${min}">Start ${min} min workout</button>
    <div class="card list">${x.items.map(it => {
      const e = ex(it.exId), s = suggest(it.exId, null, it.sets, true);
      return `<button class="row-item day-item" data-act="open" data-screen="exercise" data-id="${it.exId}"><div style="min-width:0">
        <div class="day-ex">${esc(e.name)}${it.tag === 'up' ? ' <span class="badge">Harder version</span>' : ''}</div>
        <div class="small muted">${it.sets} sets · ${s.mode === 'new' ? (e.type === 'time' ? '<b>hold as long as you can</b>' : `<b>as many as you can</b>, goal ${progCfg(e).repMin}–${progCfg(e).repMax}`) : dayGoal(s, it.sets)}</div>
        ${HOW[e.name] ? `<div class="small faint">${HOW[e.name]}</div>` : ''}</div>${icon('chev', 18)}</button>`;
    }).join('')}</div>
    <p class="faint small" style="margin:10px 2px 0">Do the exercises in pairs and rest after the second one. Once a set reaches the top reps, you get a harder version next time. Short on time? Tap Finish whenever you need to, everything you did counts.</p>`;
}
/** The numbers of a suggestion on one line, for days not started yet. */
const dayGoal = (s, n) => !s ? '' : s.goal ? s.goal : s.targets.length ? `<b>${s.targets.slice(0, n).map(z => fmtClock(z.sec) + (+z.lvl > 0 ? ` at level ${fmtNum(z.lvl, 1)}` : '')).join(' / ')}</b>` : s.text;
function dayCards() {
  const { days, next } = splitDays();
  if (!next) return '';
  const several = SPLIT.filter(d => days[d]).length > 1;
  return `${SPLIT.map(d => {
      const x = days[d];
      if (!x) return `<div class="card routine day-card off"><div class="routine-main"><div class="routine-name">${DAY_TITLE[d]}</div><div class="muted small">Log one ${d === 'Legs' ? 'leg' : d.toLowerCase()} workout and this day builds itself.</div></div></div>`;
      const names = x.items.map(i => exName(i.exId));
      return `<div class="card routine day-card">
        <div class="routine-main" data-act="open" data-screen="day" data-id="${d}">
          <div class="routine-name">${DAY_TITLE[d]}${d === next && several ? ' <span class="badge up-next">Up next</span>' : ''}</div>
          <div class="muted small clamp">${esc(names.slice(0, 4).join(', '))}${names.length > 4 ? ` +${names.length - 4} more` : ''}</div>
          <div class="faint small">${x.last ? 'Last trained ' + relDays(x.last) : 'Not done yet'}</div>
        </div>
        <button class="btn primary sm" data-act="start-day" data-day="${d}" aria-label="Start ${DAY_TITLE[d]}">Start</button>
      </div>`;
    }).join('')}`;
}
const DAY_TAGS = { main: 'Main lift', new: 'New', back: 'Back again' };
function viewDay(d) {
  const x = SPLIT.includes(d) && splitDays().days[d];
  if (!x) return notFound();
  const sets = x.items.reduce((n, i) => n + i.sets, 0), low = d === 'Legs' ? 'leg' : d.toLowerCase();
  const gap = x.items.find(i => i.tag === 'new' || i.tag === 'back');
  return `${topBar('')}
    <div class="detail-title"><h2>${DAY_TITLE[d]}</h2><div class="muted">${x.items.length} exercises · ${sets} sets${x.last ? ` · last trained ${relDays(x.last)}` : ''}</div></div>
    <button class="btn primary big block day-start" data-act="start-day" data-day="${d}">Start ${DAY_TITLE[d]}</button>
    <div class="card list">${x.items.map(it => {
      const e = ex(it.exId), s = suggest(it.exId, null, it.sets);
      return `<button class="row-item day-item" data-act="open" data-screen="exercise" data-id="${it.exId}"><div style="min-width:0">
        <div class="day-ex">${esc(e.name)}${it.tag ? ` <span class="badge tag-${it.tag}">${DAY_TAGS[it.tag]}</span>` : ''}</div>
        <div class="small muted">${it.sets} set${it.sets > 1 ? 's' : ''} · ${dayGoal(s, it.sets)}</div></div>${icon('chev', 18)}</button>`;
    }).join('')}</div>
    <p class="faint small" style="margin:10px 2px 0">Built from your own training and updated after every workout. Main lifts stay, the rest take turns.${gap ? ` You haven’t trained the muscle ${esc(exName(gap.exId))} works in a while, so it’s added.` : ''} Skip an exercise twice and it stops showing up in your ${low} days.</p>`;
}
function discardWorkout(w) {
  S.remove('workouts', w.id);
  S.setMeta('activeWorkoutId', null);
  clearRest();
  checkGoals();
  render(true);
}
/**
 * Value to suggest for set j: same set last session, else last set last session, else the set above.
 * Burn sets have no numbers, so no suggestion.
 */
function hintFor(en, j, prev, wid) {
  const k = kindIndex(en, j);
  if (setKind(en.sets[j]) !== 'work') return {}; // burn sets have no numbers; warm-ups come filled in
  const p = prev[k] || prev[prev.length - 1];
  if (p) return p;
  for (let i = j - 1; i >= 0; i--) {
    const s = en.sets[i];
    if (setKind(s) === 'work' && [s.lb, s.reps, s.sec, s.lvl].some(v => v !== '' && v != null)) return s;
  }
  return {};
}
function findSet(w, el) {
  const card = el.closest('[data-entry]');
  const en = card && w.entries.find(x => x.id === card.dataset.entry);
  if (!en) return {};
  const row = el.closest('[data-set]');
  const j = row ? en.sets.findIndex(x => x.id === row.dataset.set) : -1;
  return { en, j, s: en.sets[j] };
}

// ---------- views: workout tab ----------
function viewHome() {
  const routines = S.all('routines').sort((a, b) => a.name.localeCompare(b.name));
  const wk = activities().filter(t => t >= weekStart(Date.now())).length;
  const fins = finished(), built = dayCards();
  return `<header class="top"><h1>Workout</h1><button class="icon-btn gear-btn" data-act="open" data-screen="settings" aria-label="Settings">${icon('gear', 22)}</button></header>
    ${updateBanner()}
    <div class="stats3">
      <div class="stat"><b>${wk}</b><span>this week</span></div>
      <div class="stat"><b>${weekStreak()}</b><span>week streak</span></div>
      <div class="stat"><b>${fins.length + S.all('runs').length}</b><span>all time</span></div>
    </div>
    <div class="section-head"><h2>Ready to go</h2></div>
    ${fins[0] && fins[0].home ? homeCard() + built : built + homeCard()}
    <div class="stack">
      <button class="btn ${built ? '' : 'primary '}big block" data-act="start">${icon('plus')} Start empty workout</button>
      <button class="btn big block" data-act="open" data-screen="run" data-id="new">${icon('run')} Log a run</button>
    </div>
    <div class="section-head"><h2>${built ? 'My routines' : 'Routines'}</h2><button class="btn ghost sm" data-act="open" data-screen="routine" data-id="new">${icon('plus', 18)} New</button></div>
    ${routines.length ? routines.map(r => {
      const names = r.items.map(i => exName(i.exId));
      const last = fins.find(w => w.routineId === r.id);
      return `<div class="card routine">
        <div class="routine-main" data-act="open" data-screen="routine" data-id="${r.id}">
          <div class="routine-name">${esc(r.name)}</div>
          <div class="muted small clamp">${esc(names.slice(0, 4).join(', '))}${names.length > 4 ? ` +${names.length - 4} more` : ''}</div>
          <div class="faint small">${last ? 'Last done ' + relDays(last.startedAt) : 'Not done yet'}</div>
        </div>
        <button class="btn primary sm" data-act="start" data-routine="${r.id}">Start</button>
      </div>`;
    }).join('') : `<div class="empty">No routines yet. Build one like “Push Day” and start it with one tap. Your weights from last time come with it.</div>`}`;
}

function viewActive(w) {
  return `<header class="top sticky wk-head">
      <div class="wk-title"><input class="title-input" data-bind="w-name" value="${esc(w.name)}" aria-label="Workout name" enterkeyhint="done">
        <div class="muted small row wk-clock${w.pausedAt ? ' paused' : ''}" style="gap:5px">${icon(w.pausedAt ? 'pause' : 'timer', 15)}${w.pausedAt ? '<b>Paused</b> · ' : ''}<span data-clock="workout"></span></div></div>
      <button class="icon-btn gear-btn" data-act="open" data-screen="settings" aria-label="Settings">${icon('gear', 20)}</button>
      <button class="icon-btn wk-pause${w.pausedAt ? ' on' : ''}" data-act="pause-workout" aria-label="${w.pausedAt ? 'Resume workout' : 'Pause workout'}">${icon(w.pausedAt ? 'resume' : 'pause', 20)}</button>
      <button class="btn primary sm" data-act="finish">Finish</button>
    </header>
    ${S.getMeta('tipLogFlow') ? '' : `<div class="tip">${icon('check', 16)}<span>Tap <b>✓</b> the moment you finish a set. That starts your rest right away. Change the numbers afterwards by tapping them.</span><button class="icon-btn" data-act="dismiss-tip" aria-label="Dismiss tip">${icon('x', 16)}</button></div>`}
    ${w.entries.map((en, i) => entryCard(w, en, i) + (i < w.entries.length - 1 ? ssJoin(w.entries, i, 'ss-toggle') : '')).join('') || `<div class="empty">Add your first exercise to get going.</div>`}
    <div class="stack">
      <button class="btn block" data-act="pick-ex" data-for="workout">${icon('plus')} Add exercise</button>
      <button class="btn ghost danger-text block" data-act="discard">Discard workout</button>
    </div>`;
}

function entryCard(w, en, i = -1) {
  const e = ex(en.exId) || { name: 'Unknown exercise', type: 'weight', rest: 0 };
  const t = e.type;
  const prev = lastSession(en.exId, w.id) || [];
  const sug = suggest(en.exId, w.id);
  const stall = stallFor(en.exId);
  const targets = sug && sug.targets.length ? sug.targets : prev;
  const cols = t === 'weight' ? ['lb', 'Reps'] : t === 'bodyweight' ? ['+lb', 'Reps'] : t === 'cardio' ? ['Time', 'Level'] : ['Time'];
  const sugIcon = { weight: 'up', reps: 'plus', hold: 'back', new: 'chev' };
  const pos = i >= 0 ? ssPos(w.entries, i) : null;
  const warm = en.sets.filter(isWarm), anyDone = en.sets.some(x => x.done);
  const warmBtn = t !== 'weight' ? '' : !warm.length && !anyDone ? `<button class="btn ghost sm warm-btn" data-act="add-warmup">${icon('plus', 15)} Warm-up sets</button>`
    : warm.length && !warm.some(x => x.done) ? `<button class="btn ghost sm warm-btn muted-btn" data-act="remove-warmup">${icon('minus', 15)} Remove warm-ups</button>` : '';
  return `<section class="card entry${pos ? ` ss${pos.first ? ' ss-first' : ''}${pos.last ? ' ss-last' : ''}` : ''}" data-entry="${en.id}">
    <div class="entry-head">
      <button class="entry-name" data-act="open" data-screen="exercise" data-id="${en.exId}">${esc(e.name)}</button>
      <button class="chip" data-act="rest-sheet" data-ex="${en.exId}" aria-label="Rest timer">${icon('timer', 14)}${e.rest ? fmtClock(e.rest) : 'Off'}</button>
      <button class="icon-btn" data-act="remove-entry" aria-label="Remove exercise">${icon('x', 18)}</button>
    </div>
    ${sug ? `<div class="sug sug-${sug.mode}">${icon(sugIcon[sug.mode] || 'chev', 15)}<span>${sug.text}</span></div>` : ''}
    ${w.home && HOW[e.name] ? `<p class="faint small how">${HOW[e.name]}</p>` : ''}
    ${stall ? `<button class="stall-tag" data-act="open" data-screen="exercise" data-id="${en.exId}">${icon('flat', 14)}<span>Stalled ~${stall.weeks} wk · tap for ideas</span></button>` : ''}
    ${warmBtn}
    <div class="set-grid set-head t-${t}"><span>Set</span><span>Last time</span>${cols.map(c => `<span>${c}</span>`).join('')}<span></span></div>
    ${en.sets.map((s, j) => `<div class="swipe" data-set="${s.id}"><button class="swipe-del" data-act="swipe-del" aria-label="Delete set" tabindex="-1">Delete</button>${setRow(t, en, s, j, prev, targets, w.id, !!(sug && sug.allOut))}</div>`).join('')}
    <div class="entry-foot">
      <button class="btn ghost sm" data-act="add-set">${icon('plus', 16)} Add set</button>
      ${t === 'weight' || t === 'bodyweight' ? `<button class="btn ghost sm burn-btn" data-act="add-burn">${icon('flame', 16)} Burn set</button>` : ''}
      ${en.sets.length > 1 ? `<button class="btn ghost sm muted-btn" data-act="remove-set">${icon('minus', 16)} Remove set</button>` : ''}
    </div>
  </section>`;
}

/** One tappable number cell in a set row. Tapping opens the +/− panel instead of the keyboard. */
function setCell(f, value, placeholder, need, label) {
  const has = value !== '' && value != null;
  const text = has ? value : (placeholder !== '' && placeholder != null ? placeholder : '–');
  return `<button class="set-in${has ? '' : ' ph'}${need ? ' need' : ''}" data-act="edit-set" data-f="${f}" aria-label="${label}">${esc(text)}</button>`;
}

function setRow(t, en, s, j, prev, targets, wid, allOut = false) {
  const h = hintFor(en, j, targets, wid);
  const burn = isBurn(s), kind = setKind(s);
  const p = (kind !== 'work' ? (lastSession(en.exId, wid, kind) || []) : prev)[kindIndex(en, j)];
  const missing = s.done && setMissing(t, s);
  let inputs;
  if (burn) {
    return `<div class="set-grid set t-${t} burn ${s.done ? 'done' : ''}" data-set="${s.id}">
    <span class="set-no" aria-label="Burn set">${setLabel(en, j)}</span>
    <span class="burn-fill">Burn set</span>
    <button class="check" data-act="toggle-set" aria-label="${s.done ? 'Undo burn set' : 'Complete burn set'}">${icon('check', 18)}</button>
  </div>`;
  }
  if (t === 'cardio') {
    inputs = setCell('sec', s.sec !== '' && s.sec != null ? fmtClock(s.sec) : '', h.sec ? fmtClock(h.sec) : '5:00', missing, 'Time')
      + setCell('lvl', num(s.lvl), num(h.lvl), false, 'Level');
  } else if (t === 'time') {
    inputs = setCell('sec', s.sec !== '' && s.sec != null ? fmtClock(s.sec) : '', h.sec ? fmtClock(h.sec) : '0:30', missing, 'Time');
  } else {
    const lbPh = t === 'bodyweight' ? (+h.lb > 0 ? h.lb : '0') : num(h.lb);
    inputs = setCell('lb', num(s.lb), lbPh, missing && t === 'weight' && (s.lb === '' || s.lb == null), 'Weight')
      + setCell('reps', num(s.reps), num(h.reps) + (allOut && +h.reps > 0 && isLastWork(en, j) ? '+' : ''), missing && !(+s.reps > 0), 'Reps');
  }
  return `<div class="set-grid set t-${t} ${s.done ? 'done' : ''} ${s.pr ? 'pr' : ''} ${kind === 'warm' ? 'warm' : ''}" data-set="${s.id}">
    <span class="set-no"${kind === 'warm' ? ' aria-label="Warm-up set"' : ''}>${setLabel(en, j)}</span>
    <span class="prev">${p ? fmtSetShort(t, p) : '—'}</span>
    ${inputs}
    <button class="check" data-act="toggle-set" aria-label="${s.done ? 'Undo set' : 'Complete set'}">${s.pr ? '<b>PR</b>' : icon('check', 18)}</button>
  </div>`;
}

function viewWorkoutDetail(id, opts = {}) {
  const w = S.get('workouts', id);
  if (!w || w.deleted) return notFound();
  const st = wStats(w);
  return `${topBar('')}
    ${opts.summary ? `<div class="banner">${icon('check')} Workout saved${st.prs ? ` · ${st.prs} new PR${st.prs > 1 ? 's' : ''}` : ''}</div>` : ''}
    <div class="detail-title"><button class="title-edit" data-act="edit-day" data-id="${w.id}" aria-label="Change workout type"><h2>${esc(wName(w))}</h2>${icon('pencil', 16)}</button><div class="muted">${dateLabel(w.startedAt)} · ${timeOfDay(w.startedAt)}</div></div>
    <div class="stats3">
      <button class="stat stat-edit" data-act="edit-time" data-id="${w.id}" aria-label="Edit workout time"><b>${fmtDur(st.dur)}</b><span>duration ${icon('pencil', 11)}</span></button>
      <div class="stat"><b>${st.sets}</b><span>sets</span></div>
      <div class="stat"><b>${fmtNum(st.vol)}</b><span>lb volume</span></div>
    </div>
    ${w.entries.map(en => {
      const t = exType(en.exId);
      return `<div class="card d-entry${en.ss ? ' ss' : ''}">${en.ss && ssPos(w.entries, w.entries.indexOf(en))?.first ? `<div class="ss-tag">${icon('link', 12)} Superset</div>` : ''}<button class="d-entry-name" data-act="open" data-screen="exercise" data-id="${en.exId}">${esc(exName(en.exId))}</button>
        ${(() => { const d = { ...en, sets: en.sets.filter(s => s.done) };
          return d.sets.map((s, i) => `<div class="d-set"><span class="n${isBurn(s) ? ' burn-text' : isWarm(s) ? ' faint' : ''}">${setLabel(d, i)}</span><span>${fmtSetLong(t, s)}</span>${s.pr ? '<span class="badge">PR</span>' : ''}</div>`).join(''); })()}</div>`;
    }).join('')}
    <div class="stack">
      <button class="btn block" data-act="save-as-routine" data-id="${w.id}">Save as routine</button>
      <button class="btn ghost danger-text block" data-act="delete-workout" data-id="${w.id}">Delete workout</button>
    </div>`;
}

/** Ends a pause: the paused stretch is added to the time left out of the workout's length. */
function resumeWorkout(w) {
  if (!w.pausedAt) return;
  const now = Math.max(Date.now(), w.pausedAt);
  w.paused = (w.paused || 0) + now - w.pausedAt;
  (w.breaks ||= []).push([w.pausedAt, now]);
  w.pausedAt = null;
}
/** When the last set of a workout was checked (null if no set has a time). */
function lastSetAt(w) {
  let t = 0;
  for (const en of w.entries) for (const s of en.sets) if (s.done && s.doneAt > t) t = s.doneAt;
  return t || null;
}
const toLocalInput = t => { const d = new Date(t); return `${isoDate(t)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function openTimeSheet(id) {
  const w = S.get('workouts', id);
  if (!w || !w.endedAt) return;
  const last = lastSetAt(w);
  const lastOk = last && last > w.startedAt && last < w.endedAt - 60000;
  const len = Math.round(wLen(w) / 60000); // minutes, paused time left out
  openSheet(`<div class="sheet-pad">
    <h3>Workout time</h3>
    <p class="muted">Forgot to tap Finish? Fix when it started and how long it took.</p>
    ${lastOk ? `<button class="btn block" data-act="time-last" data-id="${id}" style="margin:0 0 14px">${icon('check', 18)} End at last set: ${timeOfDay(last)} (${fmtDur(wLen(w, last) / 1000)})</button>` : ''}
    <label class="field"><span>Started</span><input class="input" type="datetime-local" id="wt-start" value="${toLocalInput(w.startedAt)}"></label>
    <div class="field-row">
      <label class="field"><span>Hours</span><input class="input" id="wt-h" type="number" inputmode="numeric" min="0" value="${Math.floor(len / 60)}" placeholder="0"></label>
      <label class="field"><span>Minutes</span><input class="input" id="wt-m" type="number" inputmode="numeric" min="0" max="59" value="${len % 60}" placeholder="0"></label>
    </div>
    <div class="ss-actions"><button class="btn big" data-act="close-sheet">Cancel</button><button class="btn primary big block" data-act="time-save" data-id="${id}">Save</button></div>
  </div>`, { kind: 'wtime' });
}
function setWorkoutTime(id, start, end) {
  const w = S.get('workouts', id);
  if (!w) return;
  w.startedAt = start; w.endedAt = end;
  S.put('workouts', w);
  closeSheet();
  toast(`Workout time set to ${fmtDur(wLen(w) / 1000)}`);
  render();
}

// ---------- views: runs ----------
let runForm = null;    // form being edited
let newRunDraft = null; // survives leaving the screen mid-run
const rcGet = () => S.getMeta('runClock') || { acc: 0, startAt: null };
function runElapsed() { const c = rcGet(); return c.acc + (c.startAt ? Date.now() - c.startAt : 0); }

function runFormSeconds() {
  const typed = parseClock(runForm && runForm.time, 'min');
  if (typed) return typed;
  return runForm && !runForm.id ? Math.round(runElapsed() / 1000) : 0;
}
function paceHTML() {
  if (!runForm) return '';
  const mi = toNum(runForm.dist);
  const sec = runFormSeconds();
  return mi > 0 && sec > 0 ? `Pace <b>${fmtPace(sec, mi)}</b> /mi` : 'Enter distance and time to see your pace';
}
function updatePace() { const el = document.getElementById('run-pace'); if (el) { const h = paceHTML(); if (el.innerHTML !== h) el.innerHTML = h; } }

function viewRun() {
  const f = runForm;
  if (!f) return notFound();
  const editing = !!f.id;
  if (!editing && !f.dateSet) f.date = isoDate(Date.now()); // a draft from days ago is still today's run, unless a date was picked
  const c = rcGet();
  const running = !!c.startAt, hasTime = runElapsed() > 0;
  return `${topBar(editing ? 'Edit run' : 'Log a run', `<button class="btn primary sm" data-act="save-run">Save</button>`)}
    ${editing ? '' : `<div class="card stopwatch"><div class="big-time" data-clock="run">0:00</div>
      <div class="row" style="justify-content:center">
        ${running ? `<button class="btn big wide" data-act="run-pause">Pause</button>` : `<button class="btn primary big wide" data-act="run-start">${hasTime ? 'Resume' : 'Start stopwatch'}</button>`}
        ${hasTime && !running ? `<button class="btn big ghost" data-act="run-reset">Reset</button>` : ''}
      </div></div>`}
    <div class="field-row">
      <label class="field"><span>Distance (mi)</span><input class="input" inputmode="decimal" data-bind="run-dist" value="${esc(f.dist)}" placeholder="3.1"></label>
      <label class="field"><span>Time</span><input class="input" inputmode="decimal" data-bind="run-time" value="${esc(f.time)}" placeholder="${editing ? 'mm:ss' : 'stopwatch'}"></label>
    </div>
    <div class="pace-line" id="run-pace">${paceHTML()}</div>
    <label class="field"><span>Date</span><input class="input" type="date" data-bind="run-date" value="${esc(f.date)}" max="${isoDate(Date.now())}"></label>
    <label class="field"><span>Notes</span><textarea class="input" data-bind="run-notes" rows="2" placeholder="Route, treadmill, how it felt…">${esc(f.notes)}</textarea></label>
    ${editing ? `<div class="stack"><button class="btn ghost danger-text block" data-act="delete-run">Delete run</button></div>` : ''}`;
}

// ---------- views: routines ----------
let routineDraft = null;
function viewRoutine() {
  const r = routineDraft;
  if (!r) return notFound();
  return `${topBar(r.id ? 'Edit routine' : 'New routine', `<button class="btn primary sm" data-act="save-routine">Save</button>`)}
    <label class="field"><span>Name</span><input class="input" data-bind="r-name" value="${esc(r.name)}" placeholder="e.g. Push Day"></label>
    <div class="section-head"><h2>Exercises</h2></div>
    ${r.items.length ? `<div class="card list r-list">${r.items.map((it, i) => `<div class="r-item${it.ss ? ' ss' : ''}" data-i="${i}">
        <div class="r-top"><div class="r-name">${esc(exName(it.exId))}</div>
          <button class="icon-btn" data-act="r-remove" aria-label="Remove">${icon('x', 18)}</button></div>
        <div class="r-ctrl">
          <div class="stepper"><button class="icon-btn" data-act="r-sets" data-d="-1" aria-label="Fewer sets">${icon('minus', 18)}</button><span>${it.sets} set${it.sets > 1 ? 's' : ''}</span><button class="icon-btn" data-act="r-sets" data-d="1" aria-label="More sets">${icon('plus', 18)}</button></div>
          <div class="row" style="gap:2px"><button class="icon-btn" data-act="r-move" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${icon('up', 18)}</button><button class="icon-btn" data-act="r-move" data-d="1" ${i === r.items.length - 1 ? 'disabled' : ''} aria-label="Move down">${icon('down', 18)}</button></div>
        </div></div>${i < r.items.length - 1 ? ssJoin(r.items, i, 'r-ss') : ''}`).join('')}</div>` : `<div class="empty">No exercises yet.</div>`}
    <div class="stack">
      <button class="btn block" data-act="pick-ex" data-for="routine">${icon('plus')} Add exercise</button>
      ${r.id ? `<button class="btn ghost danger-text block" data-act="delete-routine">Delete routine</button>` : ''}
    </div>`;
}

// ---------- views: exercises ----------
function viewExercise(id, opts = {}) {
  const e = ex(id);
  if (!e || e.deleted) return notFound();
  const t = e.type;
  const sess = sessionsFor(id);
  const b = bests(id);
  const metric = opts.metric || (t === 'weight' ? 'e1rm' : t === 'cardio' ? 'time' : 'max');

  let records = '';
  if (t === 'weight') {
    records = `<div class="stat"><b>${b.best ? `${fmtNum(b.best.lb, 1)}×${b.best.reps}` : '—'}</b><span>best set</span></div>
      <div class="stat"><b>${b.e1rm ? fmtNum(b.e1rm) : '—'}</b><span>est. 1RM (lb)</span></div>
      <div class="stat"><b>${b.lb ? fmtNum(b.lb, 1) : '—'}</b><span>heaviest (lb)</span></div>`;
  } else if (t === 'bodyweight') {
    records = `<div class="stat"><b>${b.reps || '—'}</b><span>most reps</span></div>
      <div class="stat"><b>${b.lb ? '+' + fmtNum(b.lb, 1) : '—'}</b><span>most added lb</span></div>
      <div class="stat"><b>${sess.length}</b><span>sessions</span></div>`;
  } else if (t === 'cardio') {
    records = `<div class="stat"><b>${b.sec ? fmtClock(b.sec) : '—'}</b><span>longest</span></div>
      <div class="stat"><b>${b.lvl ? fmtNum(b.lvl, 1) : '—'}</b><span>highest level</span></div>
      <div class="stat"><b>${sess.length}</b><span>sessions</span></div>`;
  } else {
    records = `<div class="stat"><b>${b.sec ? fmtClock(b.sec) : '—'}</b><span>longest hold</span></div>
      <div class="stat"><b>${sess.length}</b><span>sessions</span></div><div class="stat"><b>${sess.length ? relDays(sess[sess.length - 1].at) : '—'}</b><span>last done</span></div>`;
  }

  let points = [], fmtY = v => fmtNum(v), title = '';
  if (t === 'weight') {
    if (metric === 'top') { title = 'Top weight (lb)'; points = sess.map(s => ({ x: s.at, y: Math.max(...s.sets.map(z => +z.lb || 0)) })); }
    else { title = 'Estimated 1-rep max (lb)'; points = sess.map(s => ({ x: s.at, y: Math.max(...s.sets.map(z => e1rm(+z.lb || 0, +z.reps || 0))) })); }
  } else if (t === 'bodyweight') {
    title = 'Most reps in a set'; points = sess.map(s => ({ x: s.at, y: Math.max(...s.sets.map(z => +z.reps || 0)) }));
  } else if (t === 'cardio') {
    if (metric === 'level') { title = 'Level'; points = sess.map(s => ({ x: s.at, y: Math.max(...s.sets.map(z => +z.lvl || 0)) })); }
    else { title = 'Time'; fmtY = v => fmtClock(v); points = sess.map(s => ({ x: s.at, y: s.sets.reduce((a, z) => a + (+z.sec || 0), 0) })); }
  } else {
    title = 'Longest hold'; fmtY = v => fmtClock(v); points = sess.map(s => ({ x: s.at, y: Math.max(...s.sets.map(z => +z.sec || 0)) }));
  }

  return `${topBar('', `<button class="btn ghost sm" data-act="open" data-screen="exercise-edit" data-id="${id}">Edit</button>`)}
    <div class="detail-title"><h2>${esc(e.name)}</h2><div class="muted">${esc(e.group || 'Other')} · ${TYPES[t]}</div></div>
    <button class="chip" data-act="rest-sheet" data-ex="${id}" style="margin:0 0 14px">${icon('timer', 14)} Rest ${e.rest ? fmtClock(e.rest) : 'off'}</button>
    ${(() => {
      const sug = suggest(id, null, 0, !!(sess.length && sess[sess.length - 1].w.home)), c = progCfg(e);
      return sug ? `<div class="card pad next-card"><div class="card-head"><span class="card-title">Next session</span>
        ${t !== 'time' ? `<button class="faint small" data-act="open" data-screen="exercise-edit" data-id="${id}">${c.repMin}–${c.repMax} ${t === 'cardio' ? 'min' : 'reps'}${t === 'weight' ? ` · +${c.inc} lb` : ''}</button>` : ''}</div>
        <p>${sug.text}</p>${sug.targets.length ? `<p class="faint small" style="margin-top:6px">Last time: ${(lastSession(id) || []).map(z => fmtSetShort(t, z)).join(' · ')}</p>` : ''}</div>` : '';
    })()}
    ${(() => {
      const st = stallFor(id);
      return st ? `<div class="card pad stall-card"><div class="card-head"><span class="card-title">${icon('flat', 16)} Stalled about ${st.weeks} weeks</span>
        <button class="faint small" data-act="stall-hide" data-id="${id}" data-at="${st.bestAt}">Hide</button></div>
        <p class="small">Your best (est. 1RM ${fmtNum(st.best)}) was ${relDays(st.bestAt)}, and the ${st.sessions} sessions since haven’t beaten it. That happens. Some ideas:</p>
        <ul class="stall-tips">${STALL_TIPS.map(t => `<li>${t}</li>`).join('')}</ul></div>` : '';
    })()}
    <div class="stats3">${records}</div>
    <div class="card pad">
      <div class="card-head"><span class="card-title">${title}</span>
        ${t === 'weight' ? `<div class="seg"><button class="${metric === 'e1rm' ? 'on' : ''}" data-act="ex-metric" data-m="e1rm">1RM</button><button class="${metric === 'top' ? 'on' : ''}" data-act="ex-metric" data-m="top">Top</button></div>`
          : t === 'cardio' ? `<div class="seg"><button class="${metric === 'time' ? 'on' : ''}" data-act="ex-metric" data-m="time">Time</button><button class="${metric === 'level' ? 'on' : ''}" data-act="ex-metric" data-m="level">Level</button></div>` : ''}</div>
      ${points.length ? lineChart(points, { fmtY }) : '<div class="chart-empty">Log this exercise to see your progress here.</div>'}
      ${t === 'weight' && points.length ? '<p class="faint small" style="margin:8px 0 0">Est. 1RM uses the Epley formula: what you could likely lift once, based on weight × reps.</p>' : ''}
    </div>
    ${sess.length ? `<div class="section-head"><h2>History</h2></div><div class="card list">${sess.slice().reverse().slice(0, 30).map(s => `
      <button class="row-item" data-act="open" data-screen="workout" data-id="${s.w.id}"><div style="min-width:0">
        <div class="small muted">${dateLabel(s.at)}</div>
        <div class="clamp">${s.all.filter(z => !isWarm(z)).map(z => isBurn(z) ? '<span class="burn-text">Burn</span>' : fmtSetShort(t, z) + (z.pr ? ' ★' : '')).join(' · ')}</div></div>${icon('chev', 18)}</button>`).join('')}</div>` : ''}`;
}

let exDraft = null;
function viewExerciseEdit() {
  const e = exDraft;
  if (!e) return notFound();
  return `${topBar(e.id ? 'Edit exercise' : 'New exercise', `<button class="btn primary sm" data-act="save-exercise">Save</button>`)}
    <label class="field"><span>Name</span><input class="input" data-bind="x-name" value="${esc(e.name)}" placeholder="e.g. Cable Lateral Raise"></label>
    <label class="field"><span>Type</span><select class="input" data-bind="x-type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${e.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <div class="field-row">
      <label class="field"><span>Muscle group</span><select class="input" data-bind="x-group">${GROUPS.map(g => `<option ${e.group === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
      <label class="field"><span>Rest timer</span><select class="input" data-bind="x-rest">${REST_OPTS.map(s => `<option value="${s}" ${(e.rest || 0) === s ? 'selected' : ''}>${s ? fmtClock(s) : 'Off'}</option>`).join('')}</select></label>
    </div>
    ${e.type === 'cardio' ? `<div class="section-head"><h2>Progression</h2></div>
      <p class="muted small" style="margin:-2px 2px 12px">Add a minute at the same level until you reach the longest time, then go up a level and drop back to the shortest.</p>
      <div class="field-row three">
        <label class="field"><span>Min minutes</span><input class="input" inputmode="numeric" data-bind="x-repMin" value="${esc(e.repMin)}"></label>
        <label class="field"><span>Max minutes</span><input class="input" inputmode="numeric" data-bind="x-repMax" value="${esc(e.repMax)}"></label>
        <label class="field"><span>Add (levels)</span><input class="input" inputmode="decimal" data-bind="x-inc" value="${esc(e.inc)}"></label>
      </div>` : ''}
    ${e.type !== 'time' && e.type !== 'cardio' ? `<div class="section-head"><h2>Progression</h2></div>
      <p class="muted small" style="margin:-2px 2px 12px">Beat your reps at the same weight. Once a set reaches the top of the range, the app picks a heavier weight from your real strength, in steps of the number under Add.</p>
      <div class="field-row three">
        <label class="field"><span>Min reps</span><input class="input" inputmode="numeric" data-bind="x-repMin" value="${esc(e.repMin)}"></label>
        <label class="field"><span>Max reps</span><input class="input" inputmode="numeric" data-bind="x-repMax" value="${esc(e.repMax)}"></label>
        <label class="field"><span>Add (lb)</span><input class="input" inputmode="decimal" data-bind="x-inc" value="${esc(e.inc)}"></label>
      </div>` : ''}
    ${e.id ? `<div class="stack"><button class="btn ghost danger-text block" data-act="delete-exercise">Delete exercise</button>
      <p class="faint small center">Past workouts keep their history.</p></div>` : ''}`;
}

function viewExerciseList() {
  const items = S.all('exercises').sort((a, b) => a.name.localeCompare(b.name));
  const groups = {};
  for (const e of items) (groups[GROUPS.includes(e.group) ? e.group : 'Other'] ||= []).push(e);
  return `${topBar('Exercises', `<button class="btn ghost sm" data-act="open" data-screen="exercise-edit" data-id="new">${icon('plus', 18)} New</button>`)}
    ${GROUPS.filter(g => groups[g]).map(g => `<div class="section-head"><h2>${g}</h2></div><div class="card list">${groups[g].map(e => `
      <button class="row-item" data-act="open" data-screen="exercise" data-id="${e.id}"><span>${esc(e.name)}</span>
        <span class="meta small">${e.rest ? fmtClock(e.rest) : 'no rest'} ${icon('chev', 18)}</span></button>`).join('')}</div>`).join('')}`;
}

// ---------- views: goals ----------
let goalDraft = null;
function goalNowText(g) {
  const reps = g.kind === 'lift' ? Math.max(1, parseInt(g.repsText, 10) || 1) : 1;
  const cur = goalCurrent({ ...g, target: 1, reps });
  if (cur == null) return g.kind === 'lift' && reps > 1 ? `No set of ${reps}+ reps logged for this yet.` : 'No data logged for this yet.';
  const note = g.kind === 'lift' ? (reps > 1 ? ` (heaviest set of ${reps}+ reps)` : ' (heaviest set)') : g.kind === 'weekly' ? ' this week' : '';
  return `Right now: <b class="text">${goalFmt(g, cur)}</b>${note}`;
}
function viewGoal() {
  const g = goalDraft;
  if (!g) return notFound();
  const lifts = S.all('exercises').filter(e => e.type === 'weight').sort((a, b) => a.name.localeCompare(b.name));
  if (g.kind === 'lift' && !lifts.some(e => e.id === g.exId)) {
    // the picker must show the lift this goal is really for, even one that's no longer in the list
    const own = g.id && g.exId && ex(g.exId);
    if (own) lifts.unshift(own);
    else g.exId = (lifts.find(e => e.id === 'ex_bench_press_barbell') || lifts[0] || {}).id || null;
  }
  const label = { lift: 'Target weight (lb)', bodyweight: 'Target body weight (lb)', run_dist: 'Distance in one run (mi)', run_pace: 'Pace per mile (mm:ss)', weekly: 'Workouts per week (lifting + runs)' }[g.kind];
  const ph = { lift: '225', bodyweight: '180', run_dist: '5', run_pace: '8:00', weekly: '4' }[g.kind];
  return `${topBar(g.id ? 'Edit goal' : 'New goal', `<button class="btn primary sm" data-act="save-goal">Save</button>`)}
    <label class="field"><span>Goal type</span><select class="input" data-bind="g-kind">${Object.entries(GOAL_KINDS).map(([k, v]) => `<option value="${k}" ${g.kind === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    ${g.kind === 'lift' ? `<label class="field"><span>Exercise</span><select class="input" data-bind="g-ex">${lifts.map(e => `<option value="${e.id}" ${g.exId === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label>` : ''}
    ${g.kind === 'lift' ? `<div class="field-row">
      <label class="field"><span>${label}</span><input class="input" inputmode="decimal" data-bind="g-target" value="${esc(g.targetText)}" placeholder="${ph}"></label>
      <label class="field"><span>Reps</span><input class="input" inputmode="numeric" data-bind="g-reps" value="${esc(g.repsText || '')}" placeholder="1"></label></div>`
    : `<label class="field"><span>${label}</span><input class="input" inputmode="decimal" data-bind="g-target" value="${esc(g.targetText)}" placeholder="${ph}"></label>`}
    <p class="muted small goal-now" style="margin:0 2px">${goalNowText(g)}</p>
    ${(() => { const r = g.id && S.get('goals', g.id); return r && r.achievedAt && r.kind !== 'weekly' ? `<p class="gold small" style="margin:8px 2px 0">${icon('check', 14)} Reached ${shortDate(r.achievedAt)}. Changing the target starts it over.</p>` : ''; })()}
    ${g.id ? `<div class="stack"><button class="btn ghost danger-text block" data-act="delete-goal">Delete goal</button></div>` : ''}`;
}

// ---------- views: history ----------
function viewHistory() {
  const items = [
    ...finished().map(w => ({ kind: 'w', at: w.startedAt, w })),
    ...runList().map(r => ({ kind: 'r', at: r.date, r })),
  ].sort((a, b) => b.at - a.at);
  let h = `<header class="top"><h1>History</h1></header>`;
  if (!items.length) return h + `<div class="empty">Finished workouts and runs show up here.</div>`;
  let month = '';
  for (const it of items) {
    const m = new Date(it.at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    if (m !== month) { month = m; h += `<div class="section-head"><h2>${m}</h2></div>`; }
    if (it.kind === 'w') {
      const w = it.w, st = wStats(w);
      h += `<button class="card hist" data-act="open" data-screen="workout" data-id="${w.id}">
        <div class="hist-top"><b>${esc(wName(w))}</b><span class="muted small">${dateLabel(w.startedAt)}</span></div>
        <div class="muted small">${fmtDur(st.dur)} · ${st.sets} sets${st.vol ? ` · ${fmtNum(st.vol)} lb` : ''}${st.prs ? ` · <span class="gold">${st.prs} PR${st.prs > 1 ? 's' : ''}</span>` : ''}</div>
        <div class="faint small clamp">${esc(w.entries.map(en => exName(en.exId)).join(', '))}</div></button>`;
    } else {
      const r = it.r;
      h += `<button class="card hist" data-act="open" data-screen="run" data-id="${r.id}">
        <div class="hist-top"><b class="row" style="gap:6px">${icon('run', 18)} Run · ${fmtNum(r.distance, 2)} mi</b><span class="muted small">${dateLabel(r.date)}</span></div>
        <div class="muted small">${fmtClock(r.duration)} · ${fmtPace(r.duration, r.distance)} /mi</div>
        ${r.notes ? `<div class="faint small clamp">${esc(r.notes)}</div>` : ''}</button>`;
    }
  }
  return h;
}

// ---------- views: progress ----------
let runMetric = 'pace';
let bwInput = '';

function heatmap() {
  const days = new Map();
  for (const t of activities()) { const k = startOfDay(t); days.set(k, (days.get(k) || 0) + 1); }
  const weeks = 18;
  const first = shiftDays(weekStart(Date.now()), -7 * (weeks - 1));
  const today = startOfDay(Date.now());
  let cells = '';
  for (let i = 0; i < weeks * 7; i++) {
    const k = startOfDay(shiftDays(first, i));
    const n = days.get(k) || 0;
    cells += `<i class="hm l${Math.min(n, 2)}${k === today ? ' today' : ''}${k > today ? ' future' : ''}" title="${new Date(k).toDateString()}${n ? ` · ${n} session${n > 1 ? 's' : ''}` : ''}"></i>`;
  }
  const labels = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => `<span class="hm-day">${d}</span>`).join('');
  return `<div class="heatmap">${labels}${cells}</div><div class="hm-legend"><span>${new Date(first).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span><span>Each column is a week</span><span>Today</span></div>`;
}

function viewProgress() {
  const now = Date.now();
  const acts = activities();
  const ms = new Date(); ms.setDate(1); ms.setHours(0, 0, 0, 0);
  const monthStart = ms.getTime();
  const sec = {};

  sec.goals = () => {
  let h = '';
  const goals = S.all('goals').sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  h += `<div class="section-head"><h2>Goals</h2><button class="btn ghost sm" data-act="open" data-screen="goal" data-id="new">${icon('plus', 18)} New</button></div>`;
  // Reached goals celebrate the first time they're seen here, stay on top for this visit, then fold into "Reached".
  const seen = S.getMeta('goalsSeen') || {}, fresh = [];
  const reached = [], active = [], party = [];
  for (const g of goals) {
    const p = goalProgress(g);
    if (g.kind === 'weekly' || !p.done) { active.push(g); continue; }
    if (!seen[g.id]) { fresh.push(g.id); goalParty.add(g.id); }
    (goalParty.has(g.id) ? party : reached).push(g);
  }
  if (fresh.length) S.setMeta('goalsSeen', { ...seen, ...Object.fromEntries(fresh.map(id => [id, Date.now()])) });
  h += party.map(g => goalPartyCard(g, fresh.includes(g.id))).join('');
  h += active.map(goalCard).join('');
  if (!goals.length) h += `<div class="empty">Set a goal like “Bench 225 lb”, “Run 5 miles” or “Reach 180 lb” and track it here.</div>`;
  else if (!active.length && !party.length) h += `<div class="empty">Every goal reached. Tap <b>Next</b> on one below, or <b>New</b>.</div>`;
  if (reached.length) {
    reached.sort((x, y) => (y.achievedAt || 0) - (x.achievedAt || 0));
    h += `<button class="goals-fold" data-act="goals-fold" aria-expanded="${goalsOpen}">${icon('check', 16)}<span>Reached · ${reached.length}</span>${icon(goalsOpen ? 'down' : 'chev', 16)}</button>`;
    if (goalsOpen) h += `<div class="card list">${reached.map(g => `
      <div class="row-item goal-done" role="button" tabindex="0" data-act="open" data-screen="goal" data-id="${g.id}">
        <span style="min-width:0"><span class="clamp block">${esc(goalTitle(g))}</span><small class="faint">${g.achievedAt ? 'Reached ' + shortDate(g.achievedAt) : 'Reached'}</small></span>
        ${nextGoalBtns(g, true)}</div>`).join('')}</div>`;
  }
  return h; };

  sec.consistency = () => {
  let h = '';
  h += `<div class="section-head"><h2>Consistency</h2></div>
    <div class="stats3">
      <div class="stat"><b>${acts.filter(t => t >= weekStart(now)).length}</b><span>this week</span></div>
      <div class="stat"><b>${weekStreak()}</b><span>week streak</span></div>
      <div class="stat"><b>${acts.filter(t => t >= monthStart).length}</b><span>this month</span></div>
    </div>
    <div class="card pad">${heatmap()}</div>`;

  return h; };

  sec.strength = () => {
  let h = '';
  const list = S.all('exercises').map(e => ({ e, s: sessionsFor(e.id) })).filter(x => x.s.length)
    .sort((a, b) => b.s[b.s.length - 1].at - a.s[a.s.length - 1].at);
  h += `<div class="section-head"><h2>Strength &amp; records</h2></div>`;
  h += list.length ? `<div class="card list">${list.map(({ e, s }) => {
    const b = bests(e.id);
    let right, vals;
    if (e.type === 'weight') {
      right = b.best ? `<b>${fmtNum(b.best.lb, 1)} × ${b.best.reps}</b><small>1RM ${fmtNum(b.e1rm)}</small>` : '';
      vals = s.map(x => Math.max(...x.sets.map(z => e1rm(+z.lb || 0, +z.reps || 0))));
    } else if (e.type === 'bodyweight') {
      right = `<b>${b.reps} reps</b>${b.lb ? `<small>+${fmtNum(b.lb, 1)} lb max</small>` : '<small>best set</small>'}`;
      vals = s.map(x => Math.max(...x.sets.map(z => +z.reps || 0)));
    } else if (e.type === 'cardio') {
      right = `<b>${fmtClock(b.sec)}</b><small>${b.lvl ? `level ${fmtNum(b.lvl, 1)} max` : 'longest'}</small>`;
      vals = s.map(x => x.sets.reduce((a, z) => a + (+z.sec || 0), 0));
    } else {
      right = `<b>${fmtClock(b.sec)}</b><small>longest</small>`;
      vals = s.map(x => Math.max(...x.sets.map(z => +z.sec || 0)));
    }
    return `<button class="pr-row" data-act="open" data-screen="exercise" data-id="${e.id}">
      <div class="pr-main"><div class="pr-name clamp">${esc(e.name)}</div><div class="faint small">${s.length} session${s.length > 1 ? 's' : ''} · ${relDays(s[s.length - 1].at)}</div></div>
      ${sparkline(vals.slice(-12))}<div class="pr-val">${right}</div></button>`;
  }).join('')}</div>` : `<div class="empty">Finish a workout to see strength charts and personal records.</div>`;

  return h; };

  // workout length (ignore sessions accidentally left running for hours)
  sec.length = () => {
  let h = '';
  const timed = finished().filter(w => wLen(w) < 5 * 3600 * 1000);
  h += `<div class="section-head"><h2>Workout length</h2></div>`;
  if (timed.length) {
    const mins = w => wLen(w) / 60000;
    const recent = timed.filter(w => w.startedAt >= now - 30 * DAY);
    const avg = recent.length ? recent.reduce((a, w) => a + mins(w), 0) / recent.length : 0;
    const monthMins = timed.filter(w => w.startedAt >= monthStart).reduce((a, w) => a + mins(w), 0);
    const pts = timed.slice(0, 40).reverse().map(w => ({ x: w.startedAt, y: mins(w) }));
    h += `<div class="stats3">
        <div class="stat"><b>${avg ? fmtDur(avg * 60) : '—'}</b><span>avg (30 days)</span></div>
        <div class="stat"><b>${fmtDur(Math.max(...timed.map(mins)) * 60)}</b><span>longest</span></div>
        <div class="stat"><b>${monthMins ? fmtDur(monthMins * 60) : '—'}</b><span>this month</span></div>
      </div>
      <div class="card pad"><div class="card-head"><span class="card-title">Minutes per workout</span></div>
      ${lineChart(pts, { fmtY: v => `${Math.round(v)}m`, color: 'var(--violet)' })}</div>`;
  } else {
    h += `<div class="empty">Finish a workout to see how long your sessions take.</div>`;
  }

  return h; };

  sec.running = () => {
  let h = '';
  const rs = runList();
  h += `<div class="section-head"><h2>Running</h2>${rs.length ? `<div class="seg"><button class="${runMetric === 'pace' ? 'on' : ''}" data-act="run-metric" data-m="pace">Pace</button><button class="${runMetric === 'dist' ? 'on' : ''}" data-act="run-metric" data-m="dist">Distance</button></div>` : ''}</div>`;
  if (rs.length) {
    const monthMi = rs.filter(r => r.date >= monthStart).reduce((a, r) => a + r.distance, 0);
    const best = Math.min(...rs.map(r => r.duration / r.distance));
    const longest = Math.max(...rs.map(r => r.distance));
    const asc = rs.slice().reverse();
    const pts = asc.map(r => ({ x: r.date, y: runMetric === 'pace' ? r.duration / r.distance : r.distance }));
    h += `<div class="stats3">
        <div class="stat"><b>${fmtNum(monthMi, 1)}</b><span>mi this month</span></div>
        <div class="stat"><b>${fmtClock(best)}</b><span>best pace /mi</span></div>
        <div class="stat"><b>${fmtNum(longest, 2)}</b><span>longest (mi)</span></div>
      </div>
      <div class="card pad"><div class="card-head"><span class="card-title">${runMetric === 'pace' ? 'Pace per mile (higher on chart = faster)' : 'Distance (mi)'}</span></div>
      ${lineChart(pts, runMetric === 'pace' ? { fmtY: v => fmtClock(v), invert: true, color: 'var(--run)' } : { fmtY: v => fmtNum(v, 1), color: 'var(--run)' })}</div>`;
  } else {
    h += `<div class="empty">Log a run to see pace and distance trends.</div>`;
  }

  return h; };

  sec.bodyweight = () => {
  // summary only; tap it for the Body weight screen (log box + every entry)
  const bws = S.all('bodyweights').sort((a, b) => a.date - b.date);
  return `<div class="section-head"><h2>Body weight</h2></div>
    ${bws.length ? `<div class="card pad"><button class="bw-open" data-act="open" data-screen="bodyweight" aria-label="Body weight details">${bwSummary(bws)}</button></div>`
      : `<div class="card list"><button class="row-item" data-act="open" data-screen="bodyweight"><span>Log your weight</span>${icon('chev', 18)}</button></div>`}`;
  };

  const hidden = progressHidden();
  const body = progressOrder().filter(k => !hidden.includes(k)).map(k => sec[k]()).join('').replace('class="section-head"', 'class="section-head first"');
  return `<header class="top"><h1>Progress</h1></header>${body || '<div class="empty" style="margin-top:8px">All sections are hidden.</div>'}
    <button class="btn ghost block reorder-btn" data-act="section-order" data-set="progress">Edit sections</button>`;
}

// ---------- body weight ----------
function bwSummary(bws) {
  const latest = bws[bws.length - 1];
  const ref = [...bws].reverse().find(b => b.date <= Date.now() - 30 * DAY) || bws[0];
  const diff = latest.lb - ref.lb;
  let h = `<div class="bw-now"><b>${fmtNum(latest.lb, 1)}</b> lb <span class="muted small">${dayWord(startOfDay(latest.date))}</span>
    ${ref !== latest ? `<span class="delta ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff > 0 ? '+' : diff < 0 ? '−' : '±'}${fmtNum(Math.abs(diff), 1)} lb since ${dayWord(startOfDay(ref.date))}</span>` : ''}</div>`;
  if (bws.length > 1) h += lineChart(bws.map(b => ({ x: b.date, y: b.lb })), { fmtY: v => fmtNum(v, 1), color: 'var(--gold)' });
  return h;
}
const bwLogRow = hasData => `<div class="row" style="margin-top:${hasData ? 14 : 0}px"><input class="input" inputmode="decimal" data-bind="bw" value="${esc(bwInput)}" placeholder="Today's weight (lb)"><button class="btn primary" data-act="log-bw">Log</button></div>`;
function viewBodyweight() {
  const bws = S.all('bodyweights').sort((a, b) => a.date - b.date);
  if (!bws.length) return `${topBar('Body weight')}<div class="card pad">${bwLogRow(false)}</div><div class="empty">No entries yet.</div>`;
  const lbs = bws.map(b => b.lb);
  const desc = bws.slice().reverse();
  return `${topBar('Body weight')}
    <div class="card pad">${bwSummary(bws)}${bwLogRow(true)}</div>
    <div class="stats3">
      <div class="stat"><b>${fmtNum(Math.min(...lbs), 1)}</b><span>lowest</span></div>
      <div class="stat"><b>${fmtNum(Math.max(...lbs), 1)}</b><span>highest</span></div>
      <div class="stat"><b>${bws.length}</b><span>entries</span></div>
    </div>
    <div class="section-head"><h2>All entries</h2></div>
    <div class="card pad bw-list">${desc.map((b, i) => {
      const prev = desc[i + 1], d = prev ? b.lb - prev.lb : 0;
      return `<div class="bw-item"><span class="muted">${dateLabel(b.date)}</span>
        <span>${fmtNum(b.lb, 1)} lb${prev && d ? ` <small class="${d > 0 ? 'bw-up' : 'bw-down'}">${d > 0 ? '+' : '−'}${fmtNum(Math.abs(d), 1)}</small>` : ''}</span>
        <button class="icon-btn" data-act="del-bw" data-id="${b.id}" aria-label="Delete entry">${icon('x', 16)}</button></div>`;
    }).join('')}</div>`;
}

// Order of the Progress sections, saved in settings (synced). Unknown/new sections are appended.
const PROGRESS_SECTIONS = [['goals', 'Goals'], ['consistency', 'Consistency'], ['strength', 'Strength & records'],
  ['length', 'Workout length'], ['running', 'Running'], ['bodyweight', 'Body weight']];
// Nutrition sections: bars that end up next to each other share one card.
const FOOD_SECTIONS = [['kcal', 'Calories'], ['protein', 'Protein'], ['water', 'Water'], ['add', 'Add food button'], ['log', 'Food log'], ['week', 'Last 7 days']];
const SECTION_SETS = {
  progress: { list: PROGRESS_SECTIONS, order: 'progressOrder', hidden: 'progressHidden' },
  food: { list: FOOD_SECTIONS, order: 'foodOrder', hidden: 'foodHidden' },
};
function sectionOrder(set) {
  const c = SECTION_SETS[set], keys = c.list.map(x => x[0]);
  const order = [...new Set((S.settings()[c.order] || []).filter(k => keys.includes(k)))];
  // a section added later goes in front of the one it normally comes before
  keys.forEach((k, i) => {
    if (order.includes(k)) return;
    const after = keys.slice(i + 1).find(x => order.includes(x));
    order.splice(after ? order.indexOf(after) : order.length, 0, k);
  });
  return order;
}
const sectionHidden = set => S.settings()[SECTION_SETS[set].hidden] || [];
const progressOrder = () => sectionOrder('progress');
const progressHidden = () => sectionHidden('progress');
function openSectionOrder(set) {
  openSheet('', { kind: 'section-order', set, onClose: () => render() });
  renderSectionOrder();
}
function renderSectionOrder() {
  const panel = sheetEl.querySelector('.sheet-panel');
  if (!panel || !sheetState || sheetState.kind !== 'section-order') return;
  const set = sheetState.set, order = sectionOrder(set), names = Object.fromEntries(SECTION_SETS[set].list), hidden = sectionHidden(set);
  panel.innerHTML = sheetGrab() + `<div class="sheet-pad"><h3>Edit sections</h3><p class="muted small" style="margin:4px 0 0">Drag to reorder. Tap the eye to hide or show a section.</p>
    <div class="card list po-list" style="margin-top:12px">${order.map(k => {
      const off = hidden.includes(k);
      return `<div class="po-row ${off ? 'off' : ''}" data-k="${k}">
        <button class="icon-btn po-eye" data-act="po-hide" data-k="${k}" aria-label="${off ? 'Show' : 'Hide'} ${esc(names[k])}">${icon(off ? 'eyeOff' : 'eye', 20)}</button>
        <span class="po-name">${esc(names[k])}</span>${icon('grip', 20)}</div>`;
    }).join('')}</div>
    <div class="row gap" style="margin-top:16px"><button class="btn block" data-act="po-reset">Reset</button><button class="btn block primary" data-act="close-sheet">Done</button></div></div>`;
  bindReorderDrag(panel.querySelector('.po-list'));
}
/** Drag a row (mouse or finger) to a new spot; the others slide out of the way. Saves on release. */
function bindReorderDrag(listEl) {
  listEl.addEventListener('pointerdown', e => {
    const row = e.target.closest('.po-row');
    if (!row || e.target.closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    const rows = [...listEl.querySelectorAll('.po-row')];
    const from = rows.indexOf(row), h = row.getBoundingClientRect().height, startY = e.clientY;
    let to = from;
    row.classList.add('dragging');
    listEl.classList.add('is-dragging');
    const id = e.pointerId;
    const move = ev => {
      if (ev.pointerId !== id) return;
      const y = Math.max(-from * h, Math.min((rows.length - 1 - from) * h, ev.clientY - startY));
      row.style.transform = `translateY(${y}px)`;
      to = Math.max(0, Math.min(rows.length - 1, from + Math.round(y / h)));
      rows.forEach((r, i) => {
        if (r === row) return;
        const shift = from < to && i > from && i <= to ? -h : from > to && i < from && i >= to ? h : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    const end = ev => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (to !== from && sheetState && sheetState.kind === 'section-order') {
        const set = sheetState.set, order = sectionOrder(set);
        const [k] = order.splice(from, 1);
        order.splice(to, 0, k);
        S.setSettings({ [SECTION_SETS[set].order]: order });
      }
      renderSectionOrder();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
  listEl.addEventListener('dragstart', e => e.preventDefault()); // no native image/text drag on desktop
}

// ---------- views: food ----------
// Daily calories + protein. Saved foods ("My foods") add in one tap; quick add for one-offs.
// Targets come from height, age, sex, activity, goal and the latest logged body weight
// (Mifflin-St Jeor), and can be overridden. Profile lives in settings.food (synced).
const ACTIVITY = [
  [1.2, 'Sedentary', 'Desk job, little walking'],
  [1.375, 'Lightly active', 'Train 1–3 days a week'],
  [1.55, 'Moderately active', 'Train 3–5 days a week'],
  [1.725, 'Very active', 'Train 6–7 days a week'],
  [1.9, 'Extra active', 'Hard training plus a physical job'],
];
const PACES = { lose: [0.5, 1, 1.5, 2], gain: [0.25, 0.5, 1] }; // lb per week
const KCAL_PER_LB = 500; // per day, for 1 lb a week
const PROTEIN_PER_LB = 0.8;

let foodDay = null;    // start of the day being viewed (null = today, also after midnight)
const setFoodDay = t => { const d = startOfDay(t); foodDay = d >= startOfDay(Date.now()) ? null : d; };
let foodDraft = null;  // targets form
const foodDayT = () => foodDay ?? startOfDay(Date.now());
const dayWord = d => (d === startOfDay(Date.now()) ? 'today' : dateLabel(d).replace(/^Yesterday$/, 'yesterday'));
const latestBw = () => { const l = S.all('bodyweights').sort((a, b) => b.date - a.date)[0]; return l ? +l.lb : null; };
const mealKcal = m => (+m.qty || 1) * (+m.kcal1 || 0);
const mealProtein = m => (+m.qty || 1) * (+m.protein1 || 0);
const mealsOn = t => { const d = startOfDay(t); return S.all('meals').filter(m => startOfDay(m.at) === d).sort((a, b) => b.at - a.at); };
const fmtQty = q => fmtNum(q, 2);

function calcTargets(p, lb) {
  if (!p || !(lb > 0) || !(+p.age > 0) || !(+p.heightIn > 0)) return null;
  const kg = lb * 0.45359237, cm = p.heightIn * 2.54;
  const bmr = 10 * kg + 6.25 * cm - 5 * p.age + (p.sex === 'f' ? -161 : 5);
  const tdee = bmr * (+p.activity || 1.55);
  const adj = p.goal === 'lose' ? -(+p.pace || 1) * KCAL_PER_LB : p.goal === 'gain' ? (+p.pace || 0.5) * KCAL_PER_LB : 0;
  return { tdee: Math.round(tdee / 10) * 10, kcal: Math.round((tdee + adj) / 10) * 10, protein: Math.round(lb * PROTEIN_PER_LB / 5) * 5, lb };
}
/** Today's targets: overrides win, otherwise the calculation (using the newest logged weight). */
function foodTargets() {
  const p = S.settings().food;
  if (!p) return null;
  const c = calcTargets(p, latestBw() ?? +p.weight);
  const kcal = +p.kcal > 0 ? +p.kcal : c ? c.kcal : 0;
  const protein = +p.protein > 0 ? +p.protein : c ? c.protein : 0;
  return kcal ? { kcal, protein } : null;
}
/** A timestamp on the viewed day: now for today, else the same time of day on that day. */
function foodStamp() {
  const d = foodDayT(), now = new Date();
  return d === startOfDay(now) ? now.getTime() : new Date(d).setHours(now.getHours(), now.getMinutes(), now.getSeconds());
}

function macroBar(label, have, want, unit, kind = '') {
  const isProtein = !!kind; // protein and water: more is fine, so "Goal hit" instead of "over"
  const frac = want > 0 ? Math.min(1, have / want) : 0;
  const dp = kind === 'water' ? 1 : 0, shown = v => Number(v.toFixed(dp)); // compare what's shown, so it never says "0 over"
  const left = shown(shown(want) - shown(have));
  const over = left < 0;
  const note = !want ? '' : isProtein
    ? (left <= 0 ? 'Goal hit' : `${fmtNum(left, dp)} ${unit} to go`)
    : (over ? `${fmtNum(-left)} over` : `${fmtNum(left)} left`);
  return `<div class="fb ${over && !isProtein ? 'over' : ''} ${kind}">
    <div class="fb-top"><span>${label}</span><span><b>${fmtNum(have, dp)}</b>${want ? ` / ${fmtNum(want)}` : ''} ${unit}</span></div>
    <div class="goal-bar"><i style="width:${(frac * 100).toFixed(1)}%"></i></div>
    ${note ? `<div class="muted small">${note}</div>` : ''}</div>`;
}

function viewFood() {
  const day = foodDayT(), today = startOfDay(Date.now());
  const list = mealsOn(day);
  const kcal = list.reduce((n, m) => n + mealKcal(m), 0);
  const protein = list.reduce((n, m) => n + mealProtein(m), 0);
  const tg = foodTargets();
  return `<header class="top"><h1>Nutrition</h1><button class="btn ghost sm" data-act="open" data-screen="food-targets">Targets</button></header>
    <div class="day-nav">
      <button class="icon-btn" data-act="food-day" data-d="-1" aria-label="Previous day">${icon('back', 20)}</button>
      <button class="day-label" data-act="food-today">${dateLabel(day)}${day !== today ? ' <small>· back to today</small>' : ''}</button>
      <button class="icon-btn" data-act="food-day" data-d="1" aria-label="Next day" ${day >= today ? 'disabled' : ''}>${icon('chev', 20)}</button>
    </div>
    ${tg ? '' : `<button class="card tour-cta" data-act="open" data-screen="food-targets">${icon('flame', 26)}
      <span><b>Set your daily targets</b><small>Calories and protein, worked out from your height, age, weight and goal.</small></span>${icon('chev', 18)}</button>`}
    ${foodSections(day, list, kcal, protein, tg)}
    <button class="btn ghost block reorder-btn" data-act="section-order" data-set="food">Edit sections</button>`;
}
function foodSections(day, list, kcal, protein, tg) {
  const today = startOfDay(Date.now());
  const bars = {
    kcal: () => macroBar('Calories', kcal, tg ? tg.kcal : 0, 'kcal'),
    protein: () => macroBar('Protein', protein, tg ? tg.protein : 0, 'g', 'protein'),
    water: () => `<div>${macroBar('Water', waterTotal(day), waterGoal(), 'oz', 'water')}
        <div class="water-btns">${WATER_QUICK.map(oz => `<button class="chip" data-act="water-add" data-oz="${oz}">+${fmtNum(oz, 1)} oz</button>`).join('')}
          <button class="chip" data-act="water-sheet">More</button></div></div>`,
  };
  const other = { add: () => `<button class="btn primary big block food-add" data-act="food-add">${icon('plus', 20)} Add food</button>`, log: () => foodLogHTML(day, list, today), week: () => weekFoodHTML(tg) };
  const hidden = sectionHidden('food');
  let out = '', run = [];
  const flush = () => { if (run.length) out += `<div class="card pad food-sum">${run.join('')}</div>`; run = []; };
  for (const k of sectionOrder('food')) {
    if (hidden.includes(k)) continue;
    if (bars[k]) run.push(bars[k]());
    else { flush(); out += other[k](); }
  }
  flush();
  return out || `<div class="empty" style="margin-top:8px">${hidden.length < FOOD_SECTIONS.length ? 'Your last 7 days show here once you log food or water.' : 'All sections are hidden.'}</div>`;
}
/** A food's name with its amount. A long name is shortened; the amount always shows. */
const nameAmt = (name, amt) => `<span class="name-amt"><span class="clamp">${esc(name)}</span>${amt ? `<span class="amt muted">${esc(amt)}</span>` : ''}</span>`;
function foodLogHTML(day, list, today) {
  return `<div class="section-head"><h2>${day === today ? 'Today' : 'Eaten'}${list.length ? ` · ${list.length}` : ''}</h2>
      <button class="btn ghost sm" data-act="open" data-screen="foods">My foods</button></div>
    ${list.length ? `<div class="card list">${list.map(m => `
      <button class="row-item food-row" data-act="food-entry" data-id="${m.id}">
        <span style="min-width:0">${nameAmt(m.name, m.unit ? '· ' + fmtAmount(m.qty, m.unit) : (+m.qty || 1) !== 1 ? '× ' + fmtQty(m.qty) : '')}
          <small class="faint">${timeOfDay(m.at)}</small></span>
        <span class="meta"><b class="text">${fmtNum(mealKcal(m))}</b>&nbsp;kcal · ${fmtNum(mealProtein(m))} g</span></button>`).join('')}</div>`
      : `<div class="empty">Nothing logged ${day === today ? 'today' : 'this day'} yet. Tap <b>Add food</b>.</div>`}`;
}

/** The 7 days before today: a calorie bar per day (tap to open that day) and averages. */
function weekFoodHTML(tg) {
  const today = startOfDay(Date.now());
  const days = Array.from({ length: 7 }, (_, k) => startOfDay(shiftDays(today, k - 7)));
  const by = new Map(days.map(d => [d, { kcal: 0, protein: 0, water: 0, food: false, wet: false }]));
  for (const m of S.all('meals')) { const x = by.get(startOfDay(m.at)); if (x) { x.kcal += mealKcal(m); x.protein += mealProtein(m); x.food = true; } }
  for (const w of S.all('water')) { const x = by.get(startOfDay(w.at)); if (x) { x.water += +w.oz || 0; x.wet = true; } }
  const vals = days.map(d => by.get(d));
  const fed = vals.filter(v => v.food), wet = vals.filter(v => v.wet);
  if (!fed.length && !wet.length) return '';
  const avg = (arr, k) => (arr.length ? arr.reduce((n, v) => n + v[k], 0) / arr.length : null);
  const aK = avg(fed, 'kcal'), aP = avg(fed, 'protein'), aW = avg(wet, 'water');
  const top = Math.max(1, ...vals.map(v => v.kcal), tg ? tg.kcal * 1.15 : 0);
  const stat = (v, unit, label, goal) => `<div><b>${v == null ? '—' : fmtNum(v)}</b><span>${label}${goal ? ` <i>of ${fmtNum(goal)}</i>` : ''}</span></div>`;
  return `<div class="section-head"><h2>Last 7 days</h2></div>
    <div class="card pad week-food">
      <div class="wf-bars">
        ${tg ? `<i class="wf-goal" style="bottom:calc(18px + (100% - 18px) * ${(tg.kcal / top).toFixed(3)})"></i>` : ''}
        ${days.map((d, k) => { const v = vals[k];
          return `<button class="wf-day" data-act="food-goto" data-t="${d}" aria-label="${dateLabel(d)}: ${fmtNum(v.kcal)} kcal">
            <span class="wf-col"><i class="${tg && v.kcal > tg.kcal ? 'over' : ''}" style="height:${(v.kcal / top * 100).toFixed(1)}%"></i></span>
            <small>${new Date(d).toLocaleDateString(undefined, { weekday: 'narrow' })}</small></button>`; }).join('')}
      </div>
      <div class="wf-avg">
        ${stat(aK, 'kcal', 'avg kcal', tg && tg.kcal)}
        ${stat(aP, 'g', 'avg protein g', tg && tg.protein)}
        ${stat(aW, 'oz', 'avg water oz', waterGoal())}
      </div>
      <p class="faint small" style="margin:8px 0 0">Averages of the days you logged (${fed.length} of 7), not counting today. Tap a day to see it.</p>
    </div>`;
}

// --- water ---
const WATER_GOAL = 75; // oz, until the owner sets their own
const WATER_QUICK = [8, 16.9, 18, 26];
const waterGoal = () => +(S.settings().food || {}).water || WATER_GOAL;
const waterOn = t => { const d = startOfDay(t); return S.all('water').filter(w => startOfDay(w.at) === d).sort((a, b) => b.at - a.at); };
const waterTotal = t => waterOn(t).reduce((n, w) => n + (+w.oz || 0), 0);
function addWater(oz) {
  S.put('water', { at: foodStamp(), oz: Math.round(oz * 10) / 10 });
}
function openWaterSheet() {
  openSheet('', { kind: 'water', onClose: () => render() }, 'top');
  renderWaterSheet();
}
function renderWaterSheet() {
  const panel = sheetEl.querySelector('.sheet-panel');
  if (!panel || !sheetState || sheetState.kind !== 'water') return;
  const list = waterOn(foodDayT()), lb = latestBw();
  panel.innerHTML = sheetGrab() + `<div class="sheet-head"><div class="bar-title" style="flex:1">Water · ${dateLabel(foodDayT())}</div>
      <button class="btn ghost sm" data-act="close-sheet">Done</button></div>
    <div class="sheet-body sheet-pad">
      <div class="water-add-row">
        <input class="input" id="water-oz" inputmode="decimal" placeholder="oz" aria-label="Ounces of water">
        <button class="btn primary" data-act="water-custom">${icon('plus', 18)} Add</button>
      </div>
      <div class="chips" style="margin-top:10px">${[8, 12, 16.9, 20, 26, 32, 40].map(oz => `<button class="chip" data-act="water-add" data-oz="${oz}" data-stay="1">+${fmtNum(oz, 1)} oz</button>`).join('')}</div>
      <div class="section-head"><h2 class="water-total">${fmtNum(waterTotal(foodDayT()), 1)} of ${fmtNum(waterGoal())} oz</h2></div>
      ${list.length ? `<div class="card list">${list.map(w => `<div class="row-item"><span>${fmtNum(w.oz, 1)} oz <small class="faint">· ${timeOfDay(w.at)}</small></span>
        <button class="icon-btn" data-act="water-del" data-id="${w.id}" aria-label="Remove">${icon('x', 18)}</button></div>`).join('')}</div>`
        : '<div class="empty">No water logged yet.</div>'}
      <label class="field" style="margin-top:18px"><span>Daily goal (oz)</span><input class="input" inputmode="numeric" data-bind="water-goal" value="${waterGoal()}"></label>
      <p class="faint small" style="margin:0 2px;line-height:1.45">A common guide is about half your body weight in ounces${lb ? ` (about ${fmtNum(Math.round(lb / 2 / 5) * 5)} oz for you)` : ''}, plus 12–16 oz for each hour you train. Food and other drinks count toward it too.</p>
    </div>`;
}

// --- add food: my foods list + quick add ---
function openFoodAdd() {
  openSheet(`<div class="sheet-head"><input id="food-q" class="input" placeholder="Search foods (milk, eggs, rice…)" autocomplete="off" enterkeyhint="search">
    <button class="btn ghost sm" data-act="close-sheet">Cancel</button></div>
    <div class="food-add-btns"><button class="btn sm" data-act="scan-open">${icon('barcode', 16)} Scan</button><button class="btn sm" data-act="food-form" data-mode="quick">${icon('plus', 16)} Quick add</button>
      <button class="btn sm" data-act="food-form" data-mode="new">${icon('plus', 16)} New food</button></div>
    <div class="sheet-body" id="food-list"></div>`, { kind: 'food-add' }, 'top');
  renderFoodList('');
}
function renderFoodList(q) {
  const list = document.getElementById('food-list');
  if (!list) return;
  const qq = q.trim().toLowerCase();
  const saved = S.all('foods');
  let h = '';
  const savedRow = f => `<button class="pick-item" data-act="food-pick" data-id="${f.id}"><span class="clamp">${esc(f.name)}</span><small>${fmtNum(f.kcal)} kcal · ${fmtNum(f.protein)} g${perText(f)}</small></button>`;
  const dbRow = f => { const u = f.unitOrder[0], g = f.units[u];
    return `<button class="pick-item" data-act="food-db" data-id="${f.id}"><span class="clamp">${esc(f.name)}</span><small>${fmtNum(f.kcal * g / 100)} kcal · ${fmtNum(f.protein * g / 100, 1)} g / ${esc(fmtAmount(1, u))}</small></button>`; };
  if (!qq) {
    const recent = recentFoods();
    if (recent.length) h += '<div class="pick-group">Recent · one tap adds</div>' + recent.map(r => r.food ? savedRow(r.food)
      : `<button class="pick-item" data-act="food-recent" data-id="${r.meal.id}">${nameAmt(r.meal.name, '· ' + fmtAmount(r.meal.qty, r.meal.unit))}<small>${fmtNum(mealKcal(r.meal))} kcal · ${fmtNum(mealProtein(r.meal), 1)} g</small></button>`).join('');
    const shown = new Set(recent.filter(r => r.food).map(r => r.food.id));
    const rest = saved.filter(f => !shown.has(f.id)).sort((a, b) => a.name.localeCompare(b.name));
    if (rest.length) h += '<div class="pick-group">My foods</div>' + rest.map(savedRow).join('');
    h += `<p class="muted small" style="padding:14px 10px;line-height:1.5">Search ${FOOD_DB.length} everyday foods like milk, eggs, banana or rice, or anything you saved.</p>`;
  } else {
    const qw = queryWords(qq);
    // exact name, then the whole phrase as words in the name, then other matches, then typo matches;
    // the list's own order (common foods first) breaks ties (stable sort)
    const re = new RegExp('(^|[^a-z])' + qq.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z])');
    const tier = (name, sc) => { const n = name.toLowerCase(); return n === qq ? 0 : re.test(n) ? 1 : isTypoScore(sc) ? 3 : 2; };
    const match = (arr, text) => arr.map(f => ({ f, s: searchScore(qw, text(f)) })).filter(x => x.s < Infinity);
    const mine = match(saved, f => f.name).sort((a, b) => tier(a.f.name, a.s) - tier(b.f.name, b.s) || a.f.name.localeCompare(b.f.name)).map(x => x.f);
    const db = match(FOOD_DB, f => f.words).sort((a, b) => tier(a.f.name, a.s) - tier(b.f.name, b.s)).slice(0, 40).map(x => x.f);
    if (mine.length) h += '<div class="pick-group">My foods</div>' + mine.map(savedRow).join('');
    if (db.length) h += '<div class="pick-group">Everyday foods</div>' + db.map(dbRow).join('');
    if (!saved.some(f => f.name.toLowerCase() === qq)) {
      h += `<button class="pick-item create" data-act="food-form" data-mode="new" data-name="${esc(q.trim())}">${icon('plus', 18)}<span>Create “${esc(q.trim())}”</span></button>`;
    }
  }
  list.innerHTML = h;
  list.scrollTop = 0;
}
/** The latest distinct foods eaten (saved foods and everyday foods with their last amount). */
function recentFoods(n = 12) {
  const out = [], seen = new Set();
  for (const m of S.all('meals').sort((a, b) => b.at - a.at)) {
    const key = m.dbId ? 'db:' + m.dbId : m.foodId ? 'f:' + m.foodId : null;
    if (!key || seen.has(key)) continue;
    if (m.dbId && !unitFood(m.dbId)) continue;
    const food = m.foodId ? S.get('foods', m.foodId) : null;
    if (m.foodId && (!food || food.deleted)) continue;
    seen.add(key);
    out.push({ meal: m, food });
    if (out.length >= n) break;
  }
  return out;
}
function addMeal(name, kcal1, protein1, foodId = null) {
  S.put('meals', { at: foodStamp(), name, qty: 1, kcal1, protein1, foodId });
  if (foodId) { const f = S.get('foods', foodId); if (f) S.put('foods', { ...f, lastUsed: Date.now(), uses: (f.uses || 0) + 1 }); }
}

// --- everyday foods: amount + unit ---
const NO_PLURAL = new Set(['g', 'ml', 'oz', 'fl', 'tbsp', 'tsp', 'medium', 'small', 'large', 'half', 'shrimp']);
function plural(w) {
  if (NO_PLURAL.has(w)) return w;
  if (/[^aeiou]y$/.test(w)) return w.slice(0, -1) + 'ies';
  if (/(s|sh|ch|x)$/.test(w) || w === 'tomato' || w === 'potato') return w + 'es';
  return w + 's';
}
/** "2 cups", "1 medium", "3 eggs", "0.5 cup sliced", "100 g" */
function fmtAmount(q, unit) {
  q = +q || 0;
  const [first, ...rest] = String(unit).split(' ');
  return `${fmtQty(q)} ${q === 1 || q < 1 ? unit : [plural(first), ...rest].join(' ')}`;
}
const isMeasure = u => ['g', 'ml', 'oz', 'fl oz', 'tbsp', 'tsp'].includes(u) || u === 'cup' || u.startsWith('cup ');
/** A food measured in units: a built-in everyday food, or a scanned food saved in My foods. */
function unitFood(id) {
  if (FOOD_BY_ID[id]) return FOOD_BY_ID[id];
  const f = id && S.get('foods', id);
  return f && !f.deleted && f.per100 && f.units ? { id: f.id, name: f.name, kcal: f.per100.kcal, protein: f.per100.protein, units: f.units, unitOrder: f.unitOrder, scanned: true } : null;
}
// +/− step per unit: measures in fractions, countable things (eggs, slices…) one at a time. Typing allows any amount.
const unitStep = u => (u === 'g' || u === 'ml' ? 10 : u === 'oz' || u === 'fl oz' ? 1 : u === 'cup' || u.startsWith('cup ') ? 0.25
  : ['tbsp', 'tsp', 'medium', 'small', 'large', 'half', 'serving', 'package'].includes(u) ? 0.5 : 1);
const dbPer = (f, unit) => ({ kcal1: Math.round(f.kcal * f.units[unit] * 100) / 10000, protein1: Math.round(f.protein * f.units[unit] * 100) / 10000 });
/** The amount and unit last logged for an everyday food, else 1 of its first unit. */
function lastAmount(dbId) {
  const m = S.all('meals').filter(x => x.dbId === dbId).sort((a, b) => b.at - a.at)[0];
  const f = unitFood(dbId);
  return m && f.units[m.unit] ? { qty: +m.qty, unit: m.unit } : { qty: ['g', 'ml'].includes(f.unitOrder[0]) ? 100 : 1, unit: f.unitOrder[0] };
}
function addDbMeal(dbId, qty, unit) {
  const f = unitFood(dbId);
  S.put('meals', { at: foodStamp(), name: f.name, qty, unit, dbId, ...dbPer(f, unit) });
}
/** Panel to pick an amount: for a new everyday food (dbId) or an already logged one (mealId). */
function openAmountSheet({ dbId, mealId }) {
  const m = mealId ? S.get('meals', mealId) : null;
  const id = m ? m.dbId : dbId, f = unitFood(id);
  if (!f) return;
  const start = m ? { qty: +m.qty || 1, unit: f.units[m.unit] ? m.unit : f.unitOrder[0] } : lastAmount(id);
  let timeVal = '';
  if (m) { const d = new Date(m.at); timeVal = `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
  openSheet(`<div class="sheet-head"><div class="bar-title clamp" style="flex:1">${esc(f.name)}</div>
      <button class="btn ghost sm" data-act="close-sheet">Cancel</button></div>
    <div class="sheet-body sheet-pad">
      <div class="ss-row" style="margin-bottom:12px">
        <button class="ss-btn" data-act="amt-step" data-d="-1">−</button>
        <input class="input fe-qty" inputmode="decimal" data-bind="amt-qty" value="${boxNum(start.qty)}" aria-label="Amount">
        <button class="ss-btn" data-act="amt-step" data-d="1">+</button>
      </div>
      <div class="chips unit-chips">${f.unitOrder.map(u => `<button class="chip ${u === start.unit ? 'on' : ''}" data-act="amt-unit" data-u="${esc(u)}">${esc(u)}</button>`).join('')}</div>
      <p class="amt-total" id="amt-total"></p>
      ${m ? `<label class="field"><span>Time</span><input class="input" type="time" data-bind="amt-time" value="${timeVal}"></label>` : ''}
      <div class="stack">
        <button class="btn primary big block" data-act="amt-save">${m ? 'Save' : `${icon('plus', 18)} Add to ${dayWord(foodDayT())}`}</button>
        ${m ? '<button class="btn ghost danger-text block" data-act="fe-delete">Delete</button>' : ''}
      </div>
      <p class="faint small" style="margin:6px 2px 0">${f.scanned ? 'From the package label (Open Food Facts). Saved in My foods.' : 'Typical values; brands vary a little.'}</p>
    </div>`, { kind: 'amount', dbId: id, mealId: m ? m.id : null, id: m ? m.id : null, qty: start.qty, unit: start.unit, time: timeVal }, 'top');
  updateAmountTotal();
}
function updateAmountTotal() {
  const st = sheetState, el = document.getElementById('amt-total');
  if (!st || st.kind !== 'amount' || !el) return;
  const f = unitFood(st.dbId), q = +st.qty || 0, p = dbPer(f, st.unit);
  el.innerHTML = `<b>${fmtNum(q * p.kcal1)}</b> kcal · <b>${fmtNum(q * p.protein1, 1)}</b> g protein`;
}

// --- barcode scanning: camera → barcode → Open Food Facts → amount panel (saved to My foods) ---
let scan = null;   // { stream, timer, last, lastAt }
let lookup = null; // the barcode being looked up; closing the panel or a newer lookup drops it
function openScanSheet() {
  openSheet(`<div class="sheet-head"><div class="bar-title" style="flex:1">Scan a barcode</div>
      <button class="btn ghost sm" data-act="close-sheet">Cancel</button></div>
    <div class="sheet-body sheet-pad">
      <div class="scan-box"><video id="scan-video" playsinline muted autoplay></video><i class="scan-frame"></i></div>
      <p class="muted small scan-status" id="scan-status">Starting the camera…</p>
      <div class="water-add-row" style="margin-top:12px">
        <input class="input" id="scan-code" inputmode="numeric" placeholder="Or type the numbers under the bars" autocomplete="off">
        <button class="btn primary" data-act="scan-lookup">Look up</button>
      </div>
    </div>`, { kind: 'scan', onClose: stopScan }, 'top');
  lookup = null;
  startScan();
}
const scanStatus = html => { const el = document.getElementById('scan-status'); if (el) el.innerHTML = html; };
async function startScan() {
  stopScan();
  const video = document.getElementById('scan-video');
  if (!video) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { scanStatus('The camera isn’t available here. Type the barcode number instead.'); return; }
  const me = scan = { stream: null, timer: 0, last: '', lastAt: 0 };
  try {
    me.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  } catch {
    if (scan === me) scanStatus('Couldn’t open the camera. Allow camera access for Gym Log, or type the barcode number instead.');
    return;
  }
  if (scan !== me || !document.getElementById('scan-video')) { me.stream.getTracks().forEach(t => t.stop()); return; }
  video.srcObject = me.stream;
  try { await video.play(); } catch {}
  scanStatus('Hold the barcode inside the box, lines going up and down.');
  const det = await nativeDetector();
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  const tick = async () => {
    if (scan !== me) return;
    let code = null;
    if (video.readyState >= 2 && video.videoWidth) {
      try {
        if (det) { const r = await det.detect(video); code = r[0] && r[0].rawValue; }
        else {
          const vw = video.videoWidth, vh = video.videoHeight, sc = Math.min(1, 1280 / vw);
          canvas.width = Math.round(vw * sc); canvas.height = Math.round(vh * sc);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          code = scanCanvas(ctx, canvas.width, canvas.height);
        }
      } catch {}
    }
    if (scan !== me) return;
    if (code && !isBarcode(code)) code = null; // some other kind of code: keep looking
    // our own reader must see the same number twice in a row; the built-in one is trusted at once
    if (code && (det || (code === me.last && Date.now() - me.lastAt < 2000))) { stopScan(); lookupBarcode(code); return; }
    if (code) { me.last = code; me.lastAt = Date.now(); }
    me.timer = setTimeout(tick, det ? 150 : 90);
  };
  tick();
}
function stopScan() {
  if (!scan) return;
  clearTimeout(scan.timer);
  if (scan.stream) scan.stream.getTracks().forEach(t => t.stop());
  scan = null;
}
/** A barcode as typed or read: digits only; 12-digit UPC codes get the leading 0 of EAN-13. */
function cleanBarcode(v) {
  const d = String(v || '').replace(/\D/g, '');
  return d.length === 12 ? '0' + d : d;
}
const isBarcode = v => /^\d{8}$|^\d{13}$/.test(cleanBarcode(v));
async function lookupBarcode(raw) {
  const code = cleanBarcode(raw);
  if (lookup && lookup.code === code) return; // tapped twice
  const me = lookup = { code };
  const gone = () => lookup !== me || !sheetState || sheetState.kind !== 'scan'; // cancelled meanwhile
  const inp = document.getElementById('scan-code'); if (inp) inp.value = code; // so Look up can try it again
  const mine = S.all('foods').find(f => f.barcode === code && unitFood(f.id));
  if (mine) { lookup = null; openAmountSheet({ dbId: mine.id }); return; }
  scanStatus(`Looking up ${code}…`);
  let p = null;
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
    const fields = 'product_name,product_name_en,brands,nutriments,serving_size,serving_quantity,product_quantity,quantity';
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${fields}`, { signal: ctl.signal });
    clearTimeout(t);
    if (!res.ok && res.status !== 404) throw new Error('HTTP ' + res.status); // trouble on their side, not an unknown food
    const j = await res.json().catch(() => null);
    p = j && j.status === 1 ? j.product : null;
  } catch {
    if (gone()) return;
    lookup = null;
    scanStatus('Couldn’t reach the food database. Check your connection, then <button class="link-btn" data-act="scan-lookup">try again</button> or <button class="link-btn" data-act="scan-open">scan again</button>.');
    return;
  }
  if (gone()) return;
  lookup = null;
  const food = p && foodFromOFF(p, code);
  if (!food) {
    const msg = `${p ? 'Found it, but it has no calorie info' : `Barcode ${code} isn’t in the food database yet`}. <button class="link-btn" data-act="food-form" data-mode="new" data-name="${esc(p ? offName(p) : '')}">Enter it yourself</button> or <button class="link-btn" data-act="scan-open">scan again</button>.`;
    scanStatus(msg);
    return;
  }
  const saved = S.put('foods', { ...food, lastUsed: Date.now(), uses: 0 });
  openAmountSheet({ dbId: saved.id });
}
/** " / serving" or " / 100 g" for scanned foods (their numbers are per that unit). */
const perText = f => (f.per100 && f.unitOrder ? ` / ${['g', 'ml'].includes(f.unitOrder[0]) ? '100 ' + f.unitOrder[0] : f.unitOrder[0]}` : '');
/** "Brand Product", leaving the brand out when the name already has it or it's a long company name. */
const offName = p => {
  const name = String(p.product_name_en || p.product_name || '').trim();
  let brand = String(p.brands || '').split(',')[0].trim();
  if (brand === brand.toUpperCase()) brand = brand.toLowerCase().replace(/(^|[\s-])\w/g, c => c.toUpperCase());
  const low = name.toLowerCase();
  const has = brand.toLowerCase().split(/[^a-z0-9]+/).some(w => w.length >= 4 && low.includes(w));
  if (!name) return brand || 'Scanned food';
  return brand && !has && brand.length <= 24 ? `${brand} ${name}` : name;
};
/** Open Food Facts product → a saved food measured per 100 g (or ml), with serving/package units. */
function foodFromOFF(p, code) {
  const n = p.nutriments || {}, num = v => (v === '' || v == null ? NaN : Number(v));
  const sq = num(p.serving_quantity), pq = num(p.product_quantity);
  let kcal = num(n['energy-kcal_100g']), protein = num(n.proteins_100g);
  if (!(kcal >= 0)) { const kj = num(n['energy-kj_100g'] ?? n.energy_100g); if (kj >= 0) kcal = kj / 4.184; }
  if (!(kcal >= 0) && sq > 0 && num(n['energy-kcal_serving']) >= 0) kcal = num(n['energy-kcal_serving']) * 100 / sq;
  if (!(protein >= 0) && sq > 0 && num(n.proteins_serving) >= 0) protein = num(n.proteins_serving) * 100 / sq;
  if (!(kcal >= 0)) return null;
  const liquid = /\b(ml|cl|l|fl\.? ?oz)\b/i.test(`${p.serving_size || ''} ${p.quantity || ''}`);
  // serving first when the label has one, else grams; the whole package is an option, never the default
  const units = {}, unitOrder = [];
  if (sq > 0) { units.serving = sq; unitOrder.push('serving'); }
  if (liquid) { units['fl oz'] = 29.5735; units.ml = 1; unitOrder.push('fl oz', 'ml'); } else { units.g = 1; units.oz = 28.3495; unitOrder.push('g', 'oz'); }
  if (pq > 0 && (!(sq > 0) || pq > sq * 1.2)) { units.package = pq; unitOrder.push('package'); }
  const per100 = { kcal: Math.round(kcal * 10) / 10, protein: Math.round((protein >= 0 ? protein : 0) * 10) / 10 };
  const g0 = units[unitOrder[0]] * (unitOrder[0] === 'g' || unitOrder[0] === 'ml' ? 100 : 1);
  return { name: offName(p), barcode: code, per100, units, unitOrder,
    kcal: Math.round(per100.kcal * g0 / 100), protein: Math.round(per100.protein * g0 / 10) / 10 };
}

// --- food form: quick add / new food / create / edit a saved food ---
function openFoodForm(mode, opts = {}) {
  const f = opts.id ? S.get('foods', opts.id) : null;
  const draft = f ? { name: f.name, kcal: String(f.kcal), protein: String(f.protein) }
    : { name: opts.name || '', kcal: '', protein: '' };
  const save = mode === 'new' || mode === 'create' || mode === 'edit';
  const title = { quick: 'Quick add', new: 'New food', create: 'New food', edit: 'Edit food' }[mode];
  const adds = mode === 'quick' || mode === 'new';
  openSheet(`<div class="sheet-head"><div class="bar-title" style="flex:1">${title}</div>
      <button class="btn ghost sm" data-act="close-sheet">Cancel</button></div>
    <div class="sheet-body sheet-pad">
      <label class="field"><span>Name${mode === 'quick' ? ' (optional)' : ''}</span><input class="input" data-bind="ff-name" value="${esc(draft.name)}" placeholder="${mode === 'quick' ? 'Quick add' : 'e.g. Protein shake'}" autocomplete="off"></label>
      <div class="field-row">
        <label class="field"><span>Calories</span><input class="input" inputmode="numeric" data-bind="ff-kcal" value="${esc(draft.kcal)}" placeholder="0"></label>
        <label class="field"><span>Protein (g)</span><input class="input" inputmode="decimal" data-bind="ff-protein" value="${esc(draft.protein)}" placeholder="0"></label>
      </div>
      ${adds ? `<label class="row-item check-row"><span>Save to My foods<small class="faint block">Add it again later in one tap</small></span><input type="checkbox" class="switch" data-bind="ff-save" ${save ? 'checked' : ''}></label>` : ''}
      <div class="stack">
        <button class="btn primary big block" data-act="ff-submit">${adds ? `${icon('plus', 18)} Add to ${dayWord(foodDayT())}` : 'Save'}</button>
        ${mode === 'edit' ? '<button class="btn ghost danger-text block" data-act="ff-delete">Delete food</button>' : ''}
      </div>
    </div>`, { kind: 'food-form', mode, id: opts.id || null, draft: { ...draft, save } }, 'top');
  const first = sheetEl.querySelector(mode === 'quick' || draft.name ? '[data-bind="ff-kcal"]' : '[data-bind="ff-name"]');
  if (first) first.focus();
}
function submitFoodForm() {
  const st = sheetState;
  if (!st || st.kind !== 'food-form') return;
  const d = st.draft;
  const kcal = toNum(d.kcal), protein = toNum(d.protein) || 0;
  const name = d.name.trim();
  if (!(kcal >= 0) || (!(kcal > 0) && !(protein > 0))) { toast('Enter the calories'); return; }
  if (protein < 0) { toast('Protein can’t be negative'); return; }
  const k = Math.round(kcal), p = Math.round(protein * 10) / 10;
  if ((d.save || st.mode === 'edit') && !name) { toast('Give it a name to save it'); return; }
  let foodId = null;
  const withNumbers = f => {
    const u0 = f.per100 && f.units ? f.unitOrder[0] : null; // scanned: the numbers are per first unit (per 100 g for g/ml)
    const g0 = u0 ? f.units[u0] * (u0 === 'g' || u0 === 'ml' ? 100 : 1) : 0;
    return { ...f, name, kcal: k, protein: p, ...(g0 ? { per100: { kcal: Math.round(k * 1000 / g0) / 10, protein: Math.round(p * 1000 / g0) / 10 } } : {}) };
  };
  if (st.mode === 'edit') {
    const f = S.get('foods', st.id);
    if (f) S.put('foods', withNumbers(f));
  } else if (d.save) {
    const dup = S.all('foods').find(f => f.name.toLowerCase() === name.toLowerCase());
    foodId = S.put('foods', withNumbers(dup || {})).id;
  }
  const adds = st.mode === 'quick' || st.mode === 'new';
  if (adds) addMeal(name || 'Quick add', k, p, foodId);
  sheetState = null; closeSheet();
  render();
  toast(adds ? `Added ${name || 'quick add'}` : 'Food saved');
}

// --- edit a logged entry ---
function openMealSheet(id) {
  const m = S.get('meals', id);
  if (!m) return;
  const d = new Date(m.at);
  const draft = { qty: String(+m.qty || 1), kcal1: String(m.kcal1 ?? ''), protein1: String(m.protein1 ?? ''), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
  const unit = m.unit || ''; // an everyday or scanned food that's no longer in the lists: numbers are per unit
  const per = unit || m.foodId || (+m.qty || 1) !== 1, each = unit ? ` per ${esc(unit)}` : per ? ' each' : '';
  openSheet(`<div class="sheet-head"><div class="bar-title clamp" style="flex:1">${esc(m.name)}</div>
      <button class="btn ghost sm" data-act="close-sheet">Cancel</button></div>
    <div class="sheet-body sheet-pad">
      ${per ? `<div class="ss-label">${unit ? `Amount (${esc(unit)})` : 'Servings'}</div>
      <div class="ss-row" style="margin-bottom:14px">
        <button class="ss-btn" data-act="fe-step" data-d="-1">−${unit ? '' : '½'}</button>
        <input class="input fe-qty" inputmode="decimal" data-bind="fe-qty" value="${esc(draft.qty)}" aria-label="${unit ? 'Amount' : 'Servings'}">
        <button class="ss-btn" data-act="fe-step" data-d="1">+${unit ? '' : '½'}</button>
      </div>` : ''}
      <div class="field-row">
        <label class="field"><span>Calories${each}</span><input class="input" inputmode="${unit ? 'decimal' : 'numeric'}" data-bind="fe-kcal1" value="${esc(draft.kcal1)}"></label>
        <label class="field"><span>Protein (g)${each}</span><input class="input" inputmode="decimal" data-bind="fe-protein1" value="${esc(draft.protein1)}"></label>
      </div>
      <label class="field"><span>Time</span><input class="input" type="time" data-bind="fe-time" value="${draft.time}"></label>
      <p class="muted small" id="fe-total" style="margin:0 2px 4px"></p>
      <div class="stack">
        <button class="btn primary big block" data-act="fe-save">Save</button>
        <button class="btn ghost danger-text block" data-act="fe-delete">Delete</button>
      </div>
    </div>`, { kind: 'meal', id, unit, draft }, 'top');
  updateMealTotal();
}
function updateMealTotal() {
  const el = document.getElementById('fe-total');
  const st = sheetState;
  if (!el || !st || st.kind !== 'meal') return;
  const q = toNum(st.draft.qty) || 0;
  el.innerHTML = `Total <b class="text">${fmtNum(q * (toNum(st.draft.kcal1) || 0))} kcal</b> · ${fmtNum(q * (toNum(st.draft.protein1) || 0), 1)} g protein`;
}

// --- My foods screen ---
function viewFoods() {
  const foods = S.all('foods').sort((a, b) => a.name.localeCompare(b.name));
  return `${topBar('My foods', `<button class="btn ghost sm" data-act="food-form" data-mode="create">${icon('plus', 18)} New</button>`)}
    ${foods.length ? `<div class="card list">${foods.map(f => `
      <button class="row-item" data-act="food-form" data-mode="edit" data-id="${f.id}"><span class="clamp">${esc(f.name)}</span>
        <span class="meta">${fmtNum(f.kcal)} kcal · ${fmtNum(f.protein)} g${perText(f)} ${icon('chev', 18)}</span></button>`).join('')}</div>`
      : '<div class="empty">Save foods and meals you eat often, like “Protein shake” or “Chicken &amp; rice”. Then add them from the Nutrition tab in one tap.</div>'}`;
}

// --- targets ---
function viewFoodTargets() {
  const f = foodDraft;
  if (!f) return notFound();
  const c = calcTargets(draftProfile(), toNum(f.weight));
  const seg = (k, opts) => `<div class="seg seg-wide">${opts.map(([v, l]) => `<button class="${f[k] === v ? 'on' : ''}" data-act="fd-set" data-k="${k}" data-v="${v}">${l}</button>`).join('')}</div>`;
  return `${topBar('Daily targets', `<button class="btn primary sm" data-act="save-food-targets">Save</button>`)}
    <div class="field"><span class="flabel">Sex</span>${seg('sex', [['m', 'Male'], ['f', 'Female']])}</div>
    <div class="field-row three">
      <label class="field"><span>Age</span><input class="input" inputmode="numeric" data-bind="fd-age" value="${esc(f.age)}" placeholder="30"></label>
      <label class="field"><span>Height (ft)</span><input class="input" inputmode="numeric" data-bind="fd-ft" value="${esc(f.ft)}" placeholder="5"></label>
      <label class="field"><span>(in)</span><input class="input" inputmode="decimal" data-bind="fd-in" value="${esc(f.in)}" placeholder="10"></label>
    </div>
    <label class="field"><span>Body weight (lb)${latestBw() ? ' · from your last weigh-in' : ''}</span><input class="input" inputmode="decimal" data-bind="fd-weight" value="${esc(f.weight)}" placeholder="180"></label>
    <label class="field"><span>Activity</span><select class="input" data-bind="fd-activity">${ACTIVITY.map(([v, l, d]) => `<option value="${v}" ${+f.activity === v ? 'selected' : ''}>${l} · ${d}</option>`).join('')}</select></label>
    <div class="field"><span class="flabel">Goal</span>${seg('goal', [['lose', 'Lose fat'], ['maintain', 'Maintain'], ['gain', 'Build muscle']])}</div>
    ${f.goal !== 'maintain' ? `<label class="field"><span>Pace</span><select class="input" data-bind="fd-pace">${PACES[f.goal].map(p =>
      `<option value="${p}" ${+f.pace === p ? 'selected' : ''}>${fmtQty(p)} lb a week (${f.goal === 'lose' ? '−' : '+'}${fmtNum(p * KCAL_PER_LB)} kcal a day)</option>`).join('')}</select></label>` : ''}
    <div class="card pad food-result" id="fd-result">${foodResultHTML(c)}</div>
    <div class="section-head"><h2>Your own numbers (optional)</h2></div>
    <div class="field-row">
      <label class="field"><span>Calories</span><input class="input" inputmode="numeric" data-bind="fd-kcal" value="${esc(f.kcal)}" placeholder="${c ? fmtNum(c.kcal).replace(/,/g, '') : 'auto'}"></label>
      <label class="field"><span>Protein (g)</span><input class="input" inputmode="numeric" data-bind="fd-protein" value="${esc(f.protein)}" placeholder="${c ? c.protein : 'auto'}"></label>
    </div>
    <p class="faint small" style="margin:0 2px">Leave these empty to use the suggestion. It updates by itself as you log your body weight on the Progress tab.</p>`;
}
function draftProfile() {
  const f = foodDraft;
  return { sex: f.sex, age: toNum(f.age), heightIn: (toNum(f.ft) || 0) * 12 + (toNum(f.in) || 0), activity: +f.activity, goal: f.goal, pace: +f.pace };
}
function foodResultHTML(c) {
  if (!c) return '<span class="muted">Fill in your age, height and weight to see your targets.</span>';
  const low = c.kcal < (foodDraft.sex === 'f' ? 1200 : 1500);
  return `<div class="fr-row"><span class="muted">Maintenance</span><b>${fmtNum(c.tdee)} kcal</b></div>
    <div class="fr-row"><span>Daily target</span><b class="accent">${fmtNum(c.kcal)} kcal</b></div>
    <div class="fr-row"><span>Protein (${PROTEIN_PER_LB} g per lb)</span><b class="accent">${fmtNum(c.protein)} g</b></div>
    ${low ? '<p class="warn small">That’s very low. Try a slower pace, and check with a doctor before eating this little.</p>' : ''}`;
}
function updateFoodResult() {
  const el = document.getElementById('fd-result');
  if (el && foodDraft) el.innerHTML = foodResultHTML(calcTargets(draftProfile(), toNum(foodDraft.weight)));
}
function logBodyWeight(lb) {
  const today = startOfDay(Date.now());
  const existing = S.all('bodyweights').find(b => startOfDay(b.date) === today);
  S.put('bodyweights', existing ? { ...existing, lb } : { date: Date.now(), lb });
  return !!existing;
}

// ---------- views: settings ----------
function viewSettings() {
  const st = S.settings();
  const sw = (key, label, note = '') => `<label class="row-item"><span>${label}${note ? `<small class="faint block">${note}</small>` : ''}</span><input type="checkbox" class="switch" data-bind="set-${key}" ${st[key] ? 'checked' : ''}></label>`;
  return `${topBar('Settings')}
    ${updateBanner()}
    <button class="card tour-cta" data-act="start-tour">${icon('play', 26)}
      <span><b>Take the tour</b><small>The basics in about a minute, using sample workouts. Your own data isn’t touched.</small></span>${icon('chev', 18)}</button>
    ${lookHTML()}
    <div class="section-head"><h2>Rest timer</h2></div>
    <div class="card list">
      <label class="row-item"><span>Default rest for new exercises</span>
        <select class="select-sm" data-bind="set-defaultRest">${REST_OPTS.filter(Boolean).map(s => `<option value="${s}" ${st.defaultRest === s ? 'selected' : ''}>${fmtClock(s)}</option>`).join('')}</select></label>
      ${pushRowsHTML()}
      ${navigator.vibrate ? sw('vibrate', 'Vibrate when rest ends') : ''}
      ${sw('wakeLock', 'Keep screen on during workouts')}
    </div>
    <div class="section-head"><h2>Exercises</h2></div>
    <div class="card list"><button class="row-item" data-act="open" data-screen="exercises"><span>Manage exercises</span><span class="meta">${S.all('exercises').length} ${icon('chev', 18)}</span></button>
      ${sw('stallAlerts', 'Stall alerts', 'Flags a lift that hasn’t gone up in a few weeks. Legs get longer.')}</div>
    <div class="section-head"><h2>Cloud sync</h2></div>
    <div class="card pad" id="sync-card">${syncCardHTML()}</div>
    <div class="section-head"><h2>Backup</h2></div>
    <div class="card list">
      <button class="row-item" data-act="export"><span>Export backup file</span>${icon('chev', 18)}</button>
      <label class="row-item"><span>Import backup file</span>${icon('chev', 18)}<input type="file" accept="application/json,.json" data-bind="import" hidden></label>
    </div>
    <div class="section-head"><h2>App</h2></div>
    <div class="card list">
      <div class="row-item"><span>Version</span><span class="meta">${VERSION}</span></div>
      ${updateInfo
        ? `<button class="row-item accent-row" data-act="apply-update" ${updating ? 'disabled' : ''}><span>${updating ? 'Updating…' : `Update to v${esc(updateInfo.version)}`}</span>${icon('chev', 18)}</button>`
        : `<button class="row-item" data-act="check-update"><span>Check for updates<small class="faint block">Updates install by themselves when you’re not in the middle of something.</small></span>${icon('chev', 18)}</button>`}
      <button class="row-item" data-act="apply-update-force"><span>Reload latest version<small class="faint block">Re-downloads the app if something looks out of date. Your data isn’t touched.</small></span>${icon('chev', 18)}</button>
    </div>`;
}

// ---------- lock-screen alerts UI ----------
let pushBusy = false;
function pushRowsHTML() {
  const on = Push.enabled();
  let note, blocked = false;
  if (!Push.supported()) { blocked = true; note = Push.needsHomeScreen() ? 'Open Gym Log from your home screen to use this.' : 'Not available in this browser.'; }
  else if (!Sync.user()) { blocked = true; note = 'Sign in to cloud sync first (below).'; }
  else if (Push.permission() === 'denied') { blocked = true; note = 'Blocked. Turn on in iPhone Settings → Notifications → Gym Log.'; }
  else note = 'Buzzes your phone when rest ends, even when it’s locked or in silent mode. Needs a connection when you log the set.';
  return `<label class="row-item"><span>Lock screen alerts<small class="faint block">${note}</small></span>
      <input type="checkbox" class="switch" data-bind="push" ${on ? 'checked' : ''} ${(blocked && !on) || pushBusy ? 'disabled' : ''}></label>`;
}

// ---------- sync UI ----------
let signInError = '';
let signInEmail = ''; // what's typed, kept when the card redraws
let signingIn = false;
function agoText(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return dateLabel(t);
}
function syncCardHTML() {
  if (!Sync.configured()) {
    return `<div class="sync-title">${icon('cloud', 20)} Not connected yet</div>
      <p class="muted small" style="margin-top:4px">Everything is saved on this device and works offline. Cloud sync turns on once Supabase is set up (see SETUP.md).</p>`;
  }
  const u = Sync.user();
  const st = Sync.getStatus();
  if (!u) {
    const err = signInError || (st.state === 'signedout' ? st.msg : '');
    return `<div class="sync-title">${icon('cloud', 20)} Sign in to sync</div>
      <p class="muted small" style="margin:4px 0 12px">Use the account you created in Supabase. Anything already on this device is kept and uploaded.</p>
      <form id="signin" class="stack" style="margin:0">
        <input class="input" type="email" name="email" autocomplete="username" placeholder="Email" value="${esc(signInEmail)}" required>
        <input class="input" type="password" name="password" autocomplete="current-password" placeholder="Password" required>
        <button class="btn primary block" type="submit" ${signingIn ? 'disabled' : ''}>${signingIn ? 'Signing in…' : 'Sign in'}</button>
      </form>
      ${err ? `<p class="small danger-text" style="margin-top:10px">${esc(err)}</p>` : ''}`;
  }
  const pend = S.pendingCount();
  const last = S.getMeta('lastSync');
  const line = st.state === 'syncing' ? 'Syncing…'
    : st.state === 'offline' ? `Offline. ${pend ? `${pend} change${pend > 1 ? 's' : ''} will upload` : 'Will sync'} when you’re back online.`
      : st.state === 'error' ? `Couldn’t sync: ${esc(st.msg)}`
        : last ? `Last synced ${agoText(last)}${pend ? ` · ${pend} waiting` : ''}` : 'Not synced yet';
  return `<div class="sync-title"><i class="dot ${st.state}"></i>${esc(u.email)}</div>
    <p class="muted small" style="margin:4px 0 12px">${line}</p>
    <div class="row" style="gap:6px"><button class="btn sm" data-act="sync-now" ${st.state === 'syncing' ? 'disabled' : ''}>Sync now</button>
    <button class="btn sm ghost muted-btn" data-act="sign-out">Sign out</button></div>`;
}
function updateSyncCard() {
  const el = document.getElementById('sync-card');
  if (!el || el.contains(document.activeElement)) return;
  const pw = el.querySelector('#signin [name=password]');
  if (pw && pw.value && !Sync.user()) return; // half-filled sign-in form: leave it alone
  el.innerHTML = syncCardHTML();
}

// ---------- app updates ----------
// version.json is always fetched live (the offline layer never caches it). If it names a newer
// version than this code, the app downloads it and restarts into it by itself, but only at a quiet moment
// (see quiet()). The "Update available" banner is the fallback for when that keeps failing.
const APP_FILES = ['./', 'index.html', 'css/styles.css', 'js/app.js', 'js/store.js', 'js/seed.js', 'js/days.js', 'js/home.js', 'js/charts.js', 'js/sync.js', 'js/push.js', 'js/demo.js', 'js/tour.js', 'js/config.js', 'js/foods-db.js', 'js/barcode.js', 'manifest.webmanifest'];
let updateInfo = null;      // { version } when a newer version is published
let updating = false;       // you asked for it (banner or Settings)
let installing = null;      // the download on its way, shared by a tap and the automatic update
let staged = null;          // version already downloaded, waiting for a quiet moment to restart
let autoFails = 0, autoNext = 0;
let lastUpdateCheck = 0;
let lastTouch = 0;
for (const ev of ['pointerdown', 'pointerup', 'touchmove', 'wheel', 'keydown']) window.addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true, capture: true });

function isNewer(a, b) {
  const x = String(a).split('.').map(n => parseInt(n, 10) || 0), y = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

async function checkForUpdate(manual = false) {
  lastUpdateCheck = Date.now();
  try {
    const res = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const { version } = await res.json();
    // also nudge the browser to look for a new offline layer
    if (navigator.serviceWorker) navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {});
    const had = updateInfo && updateInfo.version;
    updateInfo = isNewer(version, VERSION) ? { version } : null;
    if (!manual) autoUpdate();
    if (manual && !updateInfo) toast(`You’re up to date (v${VERSION})`);
    if ((updateInfo && updateInfo.version) !== had) safeRender();
  } catch (err) {
    if (manual) toast('Couldn’t check for updates. Are you online?');
  }
}

function waitForNewWorker(reg, ms) {
  return new Promise(resolve => {
    const t = setTimeout(resolve, ms);
    const w = reg.installing || reg.waiting;
    if (!w) { clearTimeout(t); resolve(); return; }
    if (w.state === 'installed') w.postMessage('skipWaiting');
    w.addEventListener('statechange', () => {
      if (w.state === 'installed') w.postMessage('skipWaiting');
      if (w.state === 'activated' || w.state === 'redundant') { clearTimeout(t); resolve(); }
    });
  });
}

/** Every app file, fresh from the server. Throws if even one is missing, so an update is all or nothing. */
async function downloadApp(version) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 60000);
  try {
    const files = await Promise.all(APP_FILES.map(async u => {
      const res = await fetch(u, { cache: 'reload', signal: ctl.signal });
      if (!res.ok || res.headers.get('x-offline-copy')) throw new Error('missing ' + u); // sw.js marks files it had to take from the old copy
      return [u, new Response(await res.blob(), { status: 200, headers: { 'Content-Type': res.headers.get('Content-Type') || '' } })];
    }));
    const code = await files.find(([u]) => u === 'js/app.js')[1].clone().text();
    if (version && !code.includes(`VERSION = '${version}'`)) throw Object.assign(new Error('not published everywhere yet'), { early: true });
    return files;
  } finally { clearTimeout(t); }
}
function install(version) {
  return installing ||= (async () => {
    // 1) download everything first; the app you have stays as it is until all of it has arrived
    const files = await downloadApp(version);
    // 2) swap it into the offline copy
    if (window.caches) for (const k of (await caches.keys()).filter(k => k.startsWith('gym-log-'))) { // other apps on this site keep theirs
      const c = await caches.open(k);
      for (const [u, res] of files) await c.put(u, res.clone());
    }
    // 3) install the newest offline layer and let it take over
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) { await reg.update().catch(() => {}); await waitForNewWorker(reg, 8000); }
  })().finally(() => { installing = null; });
}

// Nothing a restart could interrupt or lose: a main tab, no workout, rest, run or tour going, nothing open or half typed, hands off.
const quiet = () => document.visibilityState === 'visible' && !nav.screen && !goingBack && !isEditing()
  && !activeWorkout() && !rest && !rcGet().startAt && !rcGet().acc && !(newRunDraft && (newRunDraft.dist || newRunDraft.time || newRunDraft.notes))
  && !bwInput && foodDay === null && !swipeOpen && S.allSaved() && !S.isDemo() && !Tour.running() && !toastEl.classList.contains('act')
  && !updating && Date.now() - lastTouch > 3000;

async function autoUpdate() {
  if (!updateInfo || updating || installing || navigator.onLine === false || !quiet()) return;
  const v = updateInfo.version;
  if (staged !== v) {
    if (Date.now() < autoNext) return;
    try {
      // already restarted for this version and still not on it: don't go round in circles
      const last = JSON.parse(localStorage.getItem('gym.autoUpdate') || 'null');
      if (last && last.v === v && Date.now() - last.at < 60 * 60 * 1000) throw new Error('restarted, but still on ' + VERSION);
      await install(v);
      staged = v;
    } catch (err) {
      console.warn('auto update', err);
      autoNext = Date.now() + 2 * 60 * 1000;
      if (!err.early && ++autoFails === 2) safeRender(); // now the banner shows
      return;
    }
    if (!quiet()) return; // you started something meanwhile: the timer below tries again
  }
  try {
    localStorage.setItem('gym.autoUpdate', JSON.stringify({ v, at: Date.now() }));
    sessionStorage.setItem('gym.resume', JSON.stringify({ tab: nav.tab, y: window.scrollY })); // come back to the same place
  } catch { autoFails = 2; safeRender(); return; }
  location.reload();
}

async function applyUpdate() {
  if (updating) return;
  if (navigator.onLine === false) { toast('Connect to the internet to update'); return; }
  updating = true;
  safeRender();
  try {
    await install(updateInfo && updateInfo.version);
  } catch (err) {
    console.warn('update', err);
    updating = false;
    toast(err.early ? 'The update is still being published. Try again in a few minutes.' : 'Couldn’t download the update. Check your connection and try again.');
    safeRender();
    return;
  }
  location.reload();
}

const updateBanner = () => updateInfo && (updating || autoFails > 1)
  ? `<button class="update-banner" data-act="apply-update" ${updating ? 'disabled' : ''}>${icon('up', 18)}<span>${updating ? 'Updating…' : `Update available (v${esc(updateInfo.version)}). <b>Tap to update</b>`}</span></button>`
  : '';

// Re-render after remote changes arrive, but never while you're typing or a sheet is open.
let renderPending = false;
const isEditing = () => {
  const a = document.activeElement;
  return (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) || !sheetEl.hidden;
};
function safeRender() { if (isEditing()) renderPending = true; else render(); }
setInterval(() => {
  if (renderPending && !isEditing()) { renderPending = false; render(); }
}, 500);
setInterval(updateSyncCard, 20000);

// ---------- screen registry ----------
const TABS = {
  workout: () => { const w = activeWorkout(); return w ? viewActive(w) : viewHome(); },
  history: viewHistory,
  progress: viewProgress,
  food: viewFood,
};
const SCREENS = {
  workout: viewWorkoutDetail,
  run: viewRun,
  routine: viewRoutine,
  day: viewDay,
  home: viewHomeWorkout,
  exercise: viewExercise,
  'exercise-edit': viewExerciseEdit,
  exercises: viewExerciseList,
  goal: viewGoal,
  'food-targets': viewFoodTargets,
  foods: viewFoods,
  bodyweight: viewBodyweight,
  settings: viewSettings,
};
/** Settings is a screen opened from the Workout page's gear. */
function openSettings() { if (nav.screen === 'settings') { render(true); return; } go('workout'); open('settings'); }
const ON_OPEN = {
  'food-targets': () => {
    const p = S.settings().food || {};
    const w = latestBw() ?? p.weight;
    const h = +p.heightIn || 0;
    foodDraft = {
      sex: p.sex || 'm', age: p.age ? String(p.age) : '', ft: h ? String(Math.floor(h / 12)) : '', in: h ? String(Math.round((h % 12) * 10) / 10) : '',
      weight: w ? String(w) : '', activity: +p.activity || 1.55, goal: p.goal || 'maintain', pace: +p.pace || 1,
      kcal: p.kcal ? String(p.kcal) : '', protein: p.protein ? String(p.protein) : '',
    };
  },
  run: id => {
    if (id && id !== 'new') {
      const r = S.get('runs', id);
      runForm = r ? { id: r.id, dist: String(r.distance), time: fmtClock(r.duration), date: isoDate(r.date), notes: r.notes || '' } : null;
    } else {
      newRunDraft = newRunDraft || { id: null, dist: '', time: '', date: isoDate(Date.now()), notes: '' };
      runForm = newRunDraft;
    }
  },
  routine: id => {
    const r = id && id !== 'new' ? S.get('routines', id) : null;
    routineDraft = r ? clone(r) : { id: null, name: '', items: [] };
  },
  'exercise-edit': id => {
    const e = id && id !== 'new' ? ex(id) : null;
    const base = e ? clone(e) : { id: null, name: '', type: 'weight', group: 'Other', rest: S.settings().defaultRest };
    exDraft = { ...base, ...progCfg(base) };
  },
  goal: id => {
    const g = id && id !== 'new' ? S.get('goals', id) : null;
    goalDraft = g
      ? { ...clone(g), targetText: g.kind === 'run_pace' ? fmtClock(g.target) : String(g.target), repsText: g.reps > 1 ? String(g.reps) : '' }
      : { id: null, kind: 'lift', exId: 'ex_bench_press_barbell', targetText: '' };
  },
};

// ---------- actions ----------
const ACTIONS = {
  tab: el => go(el.dataset.tab),
  open: el => open(el.dataset.screen, el.dataset.id || null),
  back: () => back(),
  'close-sheet': () => closeSheet(),
  'confirm-yes': () => { const s = sheetState; sheetState = null; closeSheet(); if (s && s.res) s.res(true); },

  // food
  'food-day': el => { setFoodDay(shiftDays(foodDayT(), Number(el.dataset.d))); render(); },
  'food-today': () => { foodDay = null; render(); },
  'food-goto': el => { setFoodDay(Number(el.dataset.t)); render(true); },
  'food-add': () => openFoodAdd(),
  'section-order': el => openSectionOrder(el.dataset.set),
  'po-reset': () => { const c = SECTION_SETS[sheetState.set]; S.setSettings({ [c.order]: null, [c.hidden]: null }); renderSectionOrder(); },
  'po-hide': el => {
    const c = SECTION_SETS[sheetState.set], k = el.dataset.k, h = sectionHidden(sheetState.set);
    S.setSettings({ [c.hidden]: h.includes(k) ? h.filter(x => x !== k) : [...h, k] });
    renderSectionOrder();
  },
  'water-add': el => {
    const oz = Number(el.dataset.oz);
    addWater(oz);
    if (el.dataset.stay) renderWaterSheet(); else render();
    toast(`Added ${fmtNum(oz, 1)} oz of water`);
  },
  'water-sheet': () => openWaterSheet(),
  'water-custom': () => {
    const inp = document.getElementById('water-oz');
    const oz = toNum(inp && inp.value);
    if (!(oz > 0 && oz <= 200)) { toast('Enter how many oz'); return; }
    addWater(oz);
    renderWaterSheet();
    toast(`Added ${fmtNum(oz, 1)} oz of water`);
  },
  'water-del': el => { S.remove('water', el.dataset.id); renderWaterSheet(); },
  'food-pick': el => {
    const f = S.get('foods', el.dataset.id);
    if (!f) return;
    if (unitFood(f.id)) { openAmountSheet({ dbId: f.id }); return; } // scanned foods: pick the amount
    addMeal(f.name, f.kcal, f.protein, f.id);
    closeSheet(); render();
    toast(`Added ${f.name}`);
  },
  'food-form': el => openFoodForm(el.dataset.mode, { name: el.dataset.name || '', id: el.dataset.id || null }),
  'ff-submit': () => submitFoodForm(),
  'ff-delete': async () => {
    const st = sheetState;
    if (!st || st.kind !== 'food-form' || !st.id) return;
    const id = st.id;
    sheetState = null; closeSheet();
    if (await confirmBox('Delete this food?', 'It’s removed from My foods. Days you already logged keep it.', 'Delete', true)) { S.remove('foods', id); render(); }
  },
  'food-entry': el => { const m = S.get('meals', el.dataset.id); if (m && m.dbId && unitFood(m.dbId)) openAmountSheet({ mealId: m.id }); else openMealSheet(el.dataset.id); },
  'food-db': el => openAmountSheet({ dbId: el.dataset.id }),
  'scan-open': () => openScanSheet(),
  'scan-lookup': () => {
    const v = document.getElementById('scan-code')?.value || '';
    if (!cleanBarcode(v)) { toast('Type the numbers under the barcode'); return; }
    if (!isBarcode(v)) { toast('That doesn’t look like a barcode number'); return; } // the camera keeps looking
    stopScan();
    lookupBarcode(v);
  },
  'food-recent': el => {
    const m = S.get('meals', el.dataset.id);
    if (!m || !unitFood(m.dbId)) return;
    addDbMeal(m.dbId, +m.qty, m.unit);
    closeSheet(); render();
    toast(`Added ${m.name} · ${fmtAmount(m.qty, m.unit)}`);
  },
  'amt-step': el => {
    const st = sheetState;
    if (!st || st.kind !== 'amount') return;
    st.qty = stepAmount(+st.qty || 0, unitStep(st.unit), Number(el.dataset.d));
    const inp = sheetEl.querySelector('[data-bind="amt-qty"]'); if (inp) inp.value = boxNum(st.qty);
    updateAmountTotal();
  },
  'amt-unit': el => {
    const st = sheetState;
    if (!st || st.kind !== 'amount' || st.unit === el.dataset.u) return;
    const u = el.dataset.u;
    st.unit = u; // the number stays as typed (owner's wish); only the unit changes
    for (const b of sheetEl.querySelectorAll('.unit-chips .chip')) b.classList.toggle('on', b.dataset.u === u);
    updateAmountTotal();
  },
  'amt-save': () => {
    const st = sheetState;
    if (!st || st.kind !== 'amount') return;
    const q = +st.qty;
    if (!(q > 0)) { toast('Enter an amount'); return; }
    const f = unitFood(st.dbId);
    if (st.mealId) {
      const m = S.get('meals', st.mealId);
      if (!m) return;
      const at = new Date(m.at), [hh, mm] = String(st.time || '').split(':').map(Number);
      if (hh >= 0 && mm >= 0) at.setHours(hh, mm, 0, 0);
      S.put('meals', { ...m, qty: q, unit: st.unit, ...dbPer(f, st.unit), at: at.getTime() });
      sheetState = null; closeSheet(); render();
    } else {
      addDbMeal(st.dbId, q, st.unit);
      sheetState = null; closeSheet(); render();
      toast(`Added ${f.name} · ${fmtAmount(q, st.unit)}`);
    }
  },
  'fe-step': el => {
    const st = sheetState;
    if (!st || st.kind !== 'meal') return;
    st.draft.qty = boxNum(stepAmount(toNum(st.draft.qty) || 0, st.unit ? unitStep(st.unit) : 0.5, Number(el.dataset.d)));
    const inp = sheetEl.querySelector('.fe-qty'); if (inp) inp.value = st.draft.qty;
    updateMealTotal();
  },
  'fe-save': () => {
    const st = sheetState;
    if (!st || st.kind !== 'meal') return;
    const m = S.get('meals', st.id);
    if (!m) return;
    const d = st.draft, qty = toNum(d.qty), k = toNum(d.kcal1), p = toNum(d.protein1) || 0;
    if (!(qty > 0)) { toast(st.unit ? 'Enter an amount' : 'Enter how many servings'); return; }
    if (!(k >= 0) || p < 0) { toast('Check the calories and protein'); return; }
    const [hh, mm] = String(d.time || '').split(':').map(Number);
    const at = new Date(m.at);
    if (hh >= 0 && mm >= 0) at.setHours(hh, mm, 0, 0);
    // one gram has 3.6 kcal, not 4: numbers per unit keep their decimals
    const to = (v, dp) => Number(v.toFixed(m.unit ? 4 : dp));
    S.put('meals', { ...m, qty, kcal1: to(k, 0), protein1: to(p, 1), at: at.getTime() });
    sheetState = null; closeSheet(); render();
  },
  'fe-delete': () => {
    const st = sheetState;
    if (!st || (st.kind !== 'meal' && st.kind !== 'amount') || !st.id) return;
    const id = st.id;
    S.remove('meals', id);
    sheetState = null; closeSheet(); render();
    toastUndo('Removed', () => { const m = S.get('meals', id); if (m) { S.put('meals', { ...m, deleted: false }); render(); } });
  },
  'fd-set': el => {
    foodDraft[el.dataset.k] = el.dataset.v;
    if (el.dataset.k === 'goal' && el.dataset.v !== 'maintain' && !PACES[el.dataset.v].includes(+foodDraft.pace)) foodDraft.pace = el.dataset.v === 'lose' ? 1 : 0.5;
    render();
  },
  'save-food-targets': () => {
    if (!foodDraft) return;
    const f = foodDraft, p = draftProfile(), lb = toNum(f.weight);
    if (!(p.age >= 13 && p.age <= 100)) { toast('Enter your age'); return; }
    if (!(p.heightIn >= 36 && p.heightIn <= 96)) { toast('Enter your height in feet and inches'); return; }
    if (!(lb > 50 && lb < 1000)) { toast('Enter your body weight in lb'); return; }
    const kcal = toNum(f.kcal), protein = toNum(f.protein);
    if (String(f.kcal).trim() && !(kcal >= 800 && kcal <= 10000)) { toast('Calories should be between 800 and 10,000'); return; }
    if (String(f.protein).trim() && !(protein > 0 && protein < 600)) { toast('Check your protein number'); return; }
    // on top of what's saved, so the water goal stays
    S.setSettings({ food: { ...(S.settings().food || {}), ...p, weight: lb, kcal: kcal > 0 ? Math.round(kcal) : null, protein: protein > 0 ? Math.round(protein) : null } });
    const weighed = latestBw() !== lb;
    if (weighed) logBodyWeight(lb);
    back();
    toast('Targets saved');
    if (weighed) checkGoals();
  },


  // workout
  'start-day': el => startDay(el.dataset.day),
  'start-home': el => startHome(Number(el.dataset.min)),
  'home-min': el => { nav.opts = { ...nav.opts, min: Number(el.dataset.min) }; render(); },
  start: el => startWorkout(el.dataset.routine ? S.get('routines', el.dataset.routine) : null),
  'pick-ex': el => openPicker(el.dataset.for),
  pick: el => addPicked(el.dataset.id),
  'pick-create': () => {
    const q = document.getElementById('pick-q');
    const name = q ? q.value.trim() : '';
    if (!name) return;
    const e = S.put('exercises', { name, type: 'weight', group: 'Other', rest: S.settings().defaultRest });
    toast(`Created “${name}”. Change its type under Settings → Exercises.`);
    addPicked(e.id);
  },
  'toggle-set': el => {
    const w = activeWorkout();
    if (!w) return;
    const { en, s, j } = findSet(w, el);
    if (!s) return;
    if (s.done) {
      s.done = false; recomputePRs(w, en.exId); S.put('workouts', w); checkGoals();
      if (rest && rest.setId === s.id && rest.endAt > Date.now()) clearRest(); // tapped ✓ by mistake: no rest, no buzz
      render(); return;
    }
    // Empty boxes take the suggested numbers. If there are none (first time doing this exercise),
    // the set is still checked and rest starts. The numbers can be filled in during rest.
    const t = exType(en.exId);
    const h = hintFor(en, j, targetsFor(en.exId, w.id), w.id);
    const guessed = (s.reps === '' || s.reps == null) && +h.reps > 0 && isLastWork(en, j) && !!(suggest(en.exId, w.id) || {}).allOut;
    if (isBurn(s)) { /* no numbers to fill in */ } else if (t === 'time' || t === 'cardio') {
      if (s.sec === '' || s.sec == null) s.sec = h.sec ?? '';
      if (t === 'cardio' && (s.lvl === '' || s.lvl == null)) s.lvl = h.lvl ?? '';
    } else {
      if (s.reps === '' || s.reps == null) s.reps = h.reps ?? '';
      if (s.lb === '' || s.lb == null) s.lb = h.lb ?? '';
    }
    if (w.pausedAt) { resumeWorkout(w); toast('Workout resumed'); }
    s.done = true;
    s.doneAt = Date.now();
    const fresh = recomputePRs(w, en.exId);
    S.put('workouts', w);
    const e = ex(en.exId);
    // Supersets: no rest until the last exercise of the group; then rest for the longest of them.
    const i = w.entries.indexOf(en), pos = ssPos(w.entries, i);
    let rested = false, nextUp = null;
    if (isWarm(s)) {
      if (e && e.rest > 0) { startRest(Math.min(60, e.rest), e.name, s.id); rested = true; } // warm-ups: a short breather
    } else if (pos && !pos.last) {
      nextUp = w.entries[i + 1];
    } else {
      const restFor = pos ? Math.max(...pos.members.map(m => (ex(m.exId) || {}).rest || 0)) : e && e.rest;
      if (restFor > 0) { startRest(restFor, pos ? 'Superset' : e.name, s.id); rested = true; }
    }
    if (nextUp) toast(`Superset: now ${exName(nextUp.exId)}`);
    else if (setMissing(t, s)) toast(rested ? 'Rest started. Tap the boxes to add your numbers.' : 'Tap the boxes to add your numbers.');
    else if (fresh) toast('New personal record!', 'gold');
    else if (guessed) toast(`Got more than ${s.reps}? Tap the reps to fix it.`);
    checkGoals();
    popSel = `[data-set="${s.id}"] .check`;
    render();
    if (nextUp) requestAnimationFrame(() => document.querySelector(`[data-entry="${nextUp.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  },
  'edit-set': el => {
    const w = activeWorkout();
    if (!w) return;
    const { en, s } = findSet(w, el);
    if (s) openSetSheet(en.id, s.id, el.dataset.f);
  },
  'ss-step': el => setSheetStep(el.dataset.f, Number(el.dataset.d)),
  'ss-log': () => {
    const st = sheetState;
    if (!st || st.kind !== 'set') return;
    closeSheet();
    const row = document.querySelector(`[data-entry="${st.entryId}"] [data-set="${st.setId}"] [data-act="toggle-set"]`);
    if (row) ACTIONS['toggle-set'](row);
  },
  'dismiss-tip': () => { S.setMeta('tipLogFlow', true); render(); },
  'start-tour': () => startTutorial(),
  'add-set': el => {
    const w = activeWorkout(); const { en } = findSet(w, el);
    if (!en) return;
    // new work sets go above any burn sets, which stay at the end
    let at = en.sets.length;
    while (at > 0 && isBurn(en.sets[at - 1])) at--;
    en.sets.splice(at, 0, newSet()); S.put('workouts', w); render();
  },
  'add-warmup': el => {
    const w = activeWorkout(); const { en } = findSet(w, el);
    if (!en) return;
    const e = ex(en.exId) || {};
    const W = workingWeight(en, w.id);
    const plan = W > 0 ? warmupPlan(e, W) : [];
    const sets = plan.length ? plan.map(p => ({ ...newSet('warm'), lb: p.lb, reps: p.reps })) : [newSet('warm')];
    en.sets.unshift(...sets);
    S.put('workouts', w); render();
    if (!plan.length) toast(W > 0 ? 'Light enough already. Added one warm-up set.' : 'Added a warm-up set. Tap the boxes to fill it in.');
  },
  'remove-warmup': el => {
    const w = activeWorkout(); const { en } = findSet(w, el);
    if (!en) return;
    en.sets = en.sets.filter(x => !isWarm(x) || x.done);
    if (!en.sets.length) en.sets.push(newSet());
    S.put('workouts', w); render();
  },
  'ss-toggle': el => {
    const w = activeWorkout();
    if (!w) return;
    toggleSS(w.entries, +el.dataset.i);
    S.put('workouts', w); render();
  },
  'r-ss': el => { toggleSS(routineDraft.items, +el.dataset.i); render(); },
  'add-burn': el => {
    const w = activeWorkout(); const { en } = findSet(w, el);
    if (!en) return;
    en.sets.push(newSet('burn')); S.put('workouts', w); render();
  },
  'remove-set': el => {
    const w = activeWorkout(); const { en } = findSet(w, el);
    if (!en || en.sets.length < 2) return;
    const last = en.sets[en.sets.length - 1];
    if (last.done) { deleteSet(en.id, last.id); return; } // a logged set can be brought back with Undo
    en.sets.pop(); S.put('workouts', w); render();
  },
  'swipe-del': el => deleteSet(el.closest('[data-entry]').dataset.entry, el.closest('.swipe').dataset.set),
  'remove-entry': async el => {
    const w = activeWorkout(); const { en } = findSet(w, el);
    if (!en) return;
    if (en.sets.some(s => s.done) && !(await confirmBox(`Remove ${exName(en.exId)}?`, 'Its logged sets will be removed from this workout.', 'Remove', true))) return;
    w.entries = normalizeSS(w.entries.filter(x => x !== en));
    if (w.home && (w.plan || []).includes(en.exId)) w.removed = [...(w.removed || []), en.exId]; // home workouts stop offering it after two times
    S.put('workouts', w);
    if (en.sets.some(s => s.done)) checkGoals();
    render();
  },
  'rest-sheet': el => openRestSheet(el.dataset.ex),
  'set-rest': el => {
    const e = ex(el.dataset.ex);
    if (e) { e.rest = Number(el.dataset.s); S.put('exercises', e); }
    closeSheet(); render();
  },
  'rest-adj': el => {
    if (!rest) return;
    const d = Number(el.dataset.d);
    rest.endAt += d * 1000; rest.total = Math.max(1, rest.total + d);
    S.setMeta('rest', rest);
    if (rest.endAt <= Date.now()) { Push.cancel(); clearRest(); } // the server still has the old end time
    else { renderRest(); Push.scheduleAt(rest.endAt, restAlertText(rest.label)); }
  },
  'rest-skip': () => clearRest(),
  'pause-workout': () => {
    const w = activeWorkout();
    if (!w) return;
    if (w.pausedAt) { resumeWorkout(w); toast('Workout resumed'); }
    else { w.pausedAt = Date.now(); clearRest(); toast('Workout paused. The clock is stopped'); }
    S.put('workouts', w);
    popSel = '.wk-pause';
    render();
  },
  finish: async () => {
    const w = activeWorkout();
    if (!w) return;
    const keep = (en, s) => s.done && !setMissing(exType(en.exId), s);
    const count = fn => w.entries.reduce((n, en) => n + en.sets.filter(s => fn(en, s)).length, 0);
    const good = count(keep);
    const blank = count((en, s) => s.done && !keep(en, s));
    const undone = count((en, s) => !s.done);
    if (!good) {
      const why = blank ? `Your ${blank} checked set${blank > 1 ? 's have' : ' has'} no numbers yet. Discard this workout?` : 'Discard this workout?';
      if (await confirmBox('No sets completed', why, 'Discard', true)) discardWorkout(w);
      return;
    }
    const notes = [];
    if (undone) notes.push(`${undone} unchecked set${undone > 1 ? 's' : ''}`);
    if (blank) notes.push(`${blank} checked set${blank > 1 ? 's' : ''} with no numbers (go back to fill ${blank > 1 ? 'them' : 'it'} in)`);
    const kept = w.entries.map(en => ({ ...en, sets: en.sets.filter(s => keep(en, s)) })).filter(en => en.sets.length);
    finishDay = w.home ? null : dayFor(w.name, kept);
    if (!(await confirmBox('Finish workout?', notes.length ? `${notes.join(' and ')} will be left out.` : '', 'Finish', false, 'Cancel',
      w.home ? '' : `<div class="ss-label" style="margin-top:14px">What kind of day?</div>${dayChips(finishDay, 'pick-day')}`))) return;
    w.entries = normalizeSS(kept);
    if (finishDay) w.name = finishDay;
    else if (!w.name.trim()) w.name = defaultWorkoutName(w.startedAt);
    // Forgot to tap Finish? If the last set was long ago, offer to end the workout there.
    // Finishing while paused ends the workout when it was paused.
    const stop = w.pausedAt || Date.now(), last = lastSetAt(w), idle = last ? stop - last : 0;
    w.endedAt = idle > 45 * 60000 && await confirmBox('Forgot to finish?', `Your last set was at ${timeOfDay(last)}, ${fmtDur(idle / 1000)} ago. End the workout then instead of now?`, 'End at last set', false, w.pausedAt ? 'End at pause' : 'End now')
      ? last : stop;
    w.pausedAt = null;
    S.put('workouts', w);
    S.setMeta('activeWorkoutId', null);
    clearRest();
    open('workout', w.id, { summary: true });
  },
  'pick-day': el => {
    finishDay = finishDay === el.dataset.day ? null : el.dataset.day;
    for (const b of sheetEl.querySelectorAll('.day-chips .chip')) b.classList.toggle('on', b.dataset.day === finishDay);
  },
  'edit-day': el => {
    const w = S.get('workouts', el.dataset.id);
    if (!w) return;
    openSheet(`<div class="sheet-pad"><h3>What kind of day?</h3>${dayChips(DAYS.includes(w.name) ? w.name : null, 'set-day', w.id)}
      <button class="btn block" style="margin-top:18px" data-act="close-sheet">Cancel</button></div>`, { kind: 'day' });
  },
  'set-day': el => {
    const w = S.get('workouts', el.dataset.id);
    if (!w) return;
    w.name = el.dataset.day; S.put('workouts', w);
    closeSheet(); render();
  },
  discard: async () => {
    const w = activeWorkout();
    if (w && await confirmBox('Discard workout?', 'Nothing from this session will be saved.', 'Discard', true)) discardWorkout(w);
  },
  'save-as-routine': el => {
    const w = S.get('workouts', el.dataset.id);
    if (!w) return;
    S.put('routines', { name: wName(w), items: normalizeSS(w.entries.map(en => ({ exId: en.exId, sets: Math.max(1, workSets(en.sets).length), ss: en.ss || null }))) });
    toast('Saved to your routines');
  },
  'edit-time': el => openTimeSheet(el.dataset.id),
  'time-last': el => {
    const w = S.get('workouts', el.dataset.id), last = w && lastSetAt(w);
    if (last) setWorkoutTime(w.id, w.startedAt, last);
  },
  'time-save': el => {
    const start = new Date(document.getElementById('wt-start').value).getTime();
    const h = Math.max(0, Math.floor(+document.getElementById('wt-h').value || 0));
    const m = Math.max(0, Math.round(+document.getElementById('wt-m').value || 0));
    const len = h * 60 + m;
    if (!start || isNaN(start)) return toast('Pick a start time');
    if (!len) return toast('Enter how long the workout took');
    if (start > Date.now()) return toast('That start time is in the future');
    const w = S.get('workouts', el.dataset.id);
    if (w) setWorkoutTime(w.id, start, endForLen({ ...w, startedAt: start }, len * 60000)); // typed length excludes pauses
  },
  'delete-workout': async el => {
    if (!(await confirmBox('Delete this workout?', 'This can’t be undone.', 'Delete', true))) return;
    S.remove('workouts', el.dataset.id);
    checkGoals();
    toast('Workout deleted');
    back();
  },

  // routines
  'r-sets': el => {
    const it = routineDraft.items[+el.closest('[data-i]').dataset.i];
    it.sets = Math.min(12, Math.max(1, it.sets + Number(el.dataset.d))); render();
  },
  'r-move': el => {
    const i = +el.closest('[data-i]').dataset.i, j = i + Number(el.dataset.d);
    const a = routineDraft.items;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]]; normalizeSS(a); render();
  },
  'r-remove': el => { routineDraft.items.splice(+el.closest('[data-i]').dataset.i, 1); normalizeSS(routineDraft.items); render(); },
  'save-routine': () => {
    const r = routineDraft;
    if (!r) return;
    r.name = r.name.trim();
    if (!r.name) { toast('Give the routine a name'); return; }
    if (!r.items.length) { toast('Add at least one exercise'); return; }
    const rec = { ...r }; if (!rec.id) delete rec.id;
    S.put('routines', rec);
    routineDraft = null;
    toast('Routine saved');
    back();
  },
  'delete-routine': async () => {
    if (!(await confirmBox(`Delete “${routineDraft.name}”?`, 'Past workouts are kept.', 'Delete', true))) return;
    S.remove('routines', routineDraft.id);
    routineDraft = null;
    back();
  },

  // runs
  'run-start': () => {
    const c = rcGet();
    if (runForm && !runForm.id && runForm.time === fmtClock(c.acc / 1000)) runForm.time = ''; // filled in by Pause, not typed
    c.startAt = Date.now(); S.setMeta('runClock', c); render();
  },
  'run-pause': () => {
    const c = rcGet();
    if (c.startAt) { c.acc += Date.now() - c.startAt; c.startAt = null; }
    S.setMeta('runClock', c);
    if (runForm) runForm.time = fmtClock(c.acc / 1000);
    render();
  },
  'run-reset': async () => {
    if (!(await confirmBox('Reset stopwatch?', '', 'Reset', true))) return;
    S.setMeta('runClock', null);
    if (runForm) runForm.time = '';
    render();
  },
  'save-run': () => {
    const f = runForm;
    if (!f) return;
    const dist = toNum(f.dist);
    const sec = runFormSeconds();
    if (!(dist > 0)) { toast('Enter the distance'); return; }
    if (!(sec > 0)) { toast('Enter the time, or use the stopwatch'); return; }
    const existing = f.id ? S.get('runs', f.id) : null;
    let date = fromIso(f.date) || (existing ? existing.date : Date.now());
    if (existing && isoDate(existing.date) === f.date) date = existing.date;
    else if (f.date === isoDate(Date.now())) date = Date.now();
    if (date > Date.now()) { toast('That date is in the future'); return; }
    S.put('runs', { ...(existing || {}), distance: dist, duration: sec, date, notes: f.notes.trim() });
    if (!existing) { newRunDraft = null; S.setMeta('runClock', null); }
    runForm = null;
    toast('Run saved');
    checkGoals();
    back();
  },
  'delete-run': async () => {
    if (!(await confirmBox('Delete this run?', 'This can’t be undone.', 'Delete', true)) || !runForm) return;
    S.remove('runs', runForm.id);
    runForm = null;
    checkGoals();
    back();
  },

  // exercises
  'stall-hide': el => { const h = { ...(S.settings().stallHide || {}) }; h[el.dataset.id] = Number(el.dataset.at); S.setSettings({ stallHide: h }); toast('Hidden until you set a new best'); render(); },
  'ex-metric': el => { nav.opts = { ...nav.opts, metric: el.dataset.m }; render(); },
  'save-exercise': () => {
    const e = exDraft;
    if (!e) return;
    e.name = e.name.trim();
    if (!e.name) { toast('Give the exercise a name'); return; }
    if (S.all('exercises').some(x => x.id !== e.id && x.name.toLowerCase() === e.name.toLowerCase())) { toast('An exercise with that name already exists'); return; }
    if (e.type !== 'time') {
      e.repMin = Math.round(toNum(e.repMin)); e.repMax = Math.round(toNum(e.repMax)); e.inc = toNum(e.inc);
      const cardio = e.type === 'cardio';
      if (!(e.repMin >= 1 && e.repMax >= e.repMin)) { toast(cardio ? 'Max minutes must be at least min minutes' : 'Max reps must be at least min reps'); return; }
      if (!(e.inc > 0)) { toast(cardio ? 'Enter how many levels to add' : 'Enter how much weight to add'); return; }
    }
    const rec = { ...e }; if (!rec.id) delete rec.id;
    if (e.type === 'weight') { // an untouched range keeps following the app's default
      const d = defaultRange(e);
      rec.rangeSet = e.repMin !== d.repMin || e.repMax !== d.repMax;
      if (!rec.rangeSet) rec.repMin = rec.repMax = null;
    }
    S.put('exercises', rec);
    exDraft = null;
    toast('Exercise saved');
    back();
  },
  'delete-exercise': async () => {
    if (!(await confirmBox(`Delete “${exDraft.name}”?`, 'It will be removed from the exercise list. Past workouts keep their history.', 'Delete', true))) return;
    const prev = stack[stack.length - 1];
    S.remove('exercises', exDraft.id);
    exDraft = null;
    back(prev && prev.screen === 'exercise' ? 2 : 1); // its own page is gone too
  },

  // goals
  'save-goal': () => {
    const g = goalDraft;
    if (!g) return;
    const typed = g.kind === 'run_pace' ? parseClock(g.targetText, 'min') : toNum(g.targetText);
    if (!(typed > 0)) { toast('Enter a target'); return; }
    if (g.kind === 'lift' && !g.exId) { toast('Add a weight exercise first'); return; }
    const target = g.kind === 'weekly' ? Math.max(1, Math.round(typed)) : typed;
    const existing = g.id ? S.get('goals', g.id) : null;
    const reps = g.kind === 'lift' ? Math.max(1, Math.min(100, parseInt(g.repsText, 10) || 1)) : 1;
    const rec = { ...(existing || { createdAt: Date.now() }), kind: g.kind, exId: g.kind === 'lift' ? g.exId : null, target, reps: reps > 1 ? reps : null };
    const moved = !existing || existing.kind !== rec.kind || (existing.exId || null) !== rec.exId || (existing.reps || 1) !== reps;
    const changed = moved || existing.target !== rec.target;
    // a reached weight goal with a new target starts from today's weight, so going the other way works
    if (moved || (changed && existing.achievedAt && rec.kind === 'bodyweight')) rec.start = goalCurrent(rec);
    if (changed) {
      rec.achievedAt = null;
      if (rec.id) { const seen = { ...(S.getMeta('goalsSeen') || {}) }; delete seen[rec.id]; S.setMeta('goalsSeen', seen); goalParty.delete(rec.id); } // celebrate again
    }
    S.put('goals', rec);
    goalDraft = null;
    toast('Goal saved');
    checkGoals();
    back();
  },
  'goals-fold': () => { goalsOpen = !goalsOpen; render(); },
  'goal-next': el => {
    const g = S.get('goals', el.dataset.id), n = g && nextGoals(g)[Number(el.dataset.i) || 0];
    if (!n) return;
    const rec = { id: S.uid(), createdAt: Date.now(), kind: g.kind, exId: g.exId || null, target: n.target, reps: n.reps > 1 ? n.reps : null, prevId: g.id };
    rec.start = goalCurrent(rec);
    S.put('goals', rec);
    S.put('goals', { ...g, nextId: rec.id });
    goalParty.delete(g.id);
    toast('New goal: ' + goalTitle(rec));
    checkGoals();
    render();
  },
  'delete-goal': async () => {
    if (!(await confirmBox('Delete this goal?', '', 'Delete', true)) || !goalDraft) return;
    S.remove('goals', goalDraft.id);
    goalDraft = null;
    back();
  },

  // progress
  'run-metric': el => { runMetric = el.dataset.m; render(); },
  'log-bw': () => {
    const lb = Math.round(toNum(bwInput) * 100) / 100;
    if (!(lb > 0 && lb < 1500)) { toast('Enter your weight in lb'); return; }
    const updated = logBodyWeight(lb);
    bwInput = '';
    toast(updated ? 'Updated today’s weight' : 'Weight logged');
    checkGoals();
    render();
  },
  'del-bw': async el => {
    if (!(await confirmBox('Delete this entry?', '', 'Delete', true))) return;
    S.remove('bodyweights', el.dataset.id); checkGoals(); render();
  },

  // updates
  'check-update': async () => {
    toast('Checking…');
    await checkForUpdate(true);
    if (updateInfo) { toast(`Updating to v${updateInfo.version}…`); applyUpdate(); } // found one: install it right away
  },
  'set-accent': el => { if (!ACCENTS[el.dataset.k]) return; S.setSettings({ accent: el.dataset.k }); popSel = `.swatch[data-k="${el.dataset.k}"]`; render(); },
  'set-bg': el => { if (!BGS[el.dataset.k]) return; S.setSettings({ bg: el.dataset.k }); render(); },
  'apply-update': () => applyUpdate(),
  'apply-update-force': async () => {
    if (await confirmBox('Reload the latest version?', 'Re-downloads the app files and restarts it. Your workouts and settings stay on this device.', 'Reload')) applyUpdate();
  },

  // sync
  'sync-now': () => { Sync.syncNow(); },
  'sign-out': async () => {
    if (!(await confirmBox('Sign out of sync?', 'Your data stays on this device. Sign in again any time to resume syncing.', 'Sign out', true))) return;
    Sync.signOut();
    render();
  },

  // settings
  export: () => {
    const blob = new Blob([JSON.stringify(S.exportAll(), null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `gym-log-backup-${isoDate(Date.now())}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000); // iPhone reads the file only once you've picked where to save it
  },
};

function addPicked(exId) {
  const target = sheetState && sheetState.target;
  closeSheet();
  if (target === 'workout') {
    const w = activeWorkout();
    if (!w) return;
    w.entries.push(makeEntry(exId));
    S.put('workouts', w);
    render();
    requestAnimationFrame(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }));
  } else if (target === 'routine' && routineDraft) {
    routineDraft.items.push({ exId, sets: exType(exId) === 'cardio' ? 1 : 3 });
    render();
  }
}

// ---------- input bindings ----------
const BINDS = {
  'w-name': el => { const w = activeWorkout(); if (w) { w.name = el.value; S.put('workouts', w); } },
  'r-name': el => { if (routineDraft) routineDraft.name = el.value; },
  'run-dist': el => { runForm.dist = el.value; updatePace(); },
  'run-time': el => { runForm.time = el.value; updatePace(); },
  'run-date': el => { runForm.date = el.value; runForm.dateSet = !!el.value; },
  'run-notes': el => { runForm.notes = el.value; },
  'x-name': el => { exDraft.name = el.value; },
  'water-goal': el => {
    const oz = toNum(el.value);
    if (!(oz >= 8 && oz <= 400)) return;
    S.setSettings({ food: { ...(S.settings().food || {}), water: Math.round(oz) } });
    const h = document.querySelector('.water-total');
    if (h) h.textContent = `${fmtNum(waterTotal(foodDayT()), 1)} of ${fmtNum(waterGoal())} oz`;
  },
  'x-type': el => { exDraft.type = el.value; Object.assign(exDraft, progCfg({ ...exDraft, repMin: 0, repMax: 0, inc: 0 })); render(); },
  'x-repMin': el => { exDraft.repMin = el.value; },
  'x-repMax': el => { exDraft.repMax = el.value; },
  'x-inc': el => { exDraft.inc = el.value; },
  'g-kind': el => { goalDraft.kind = el.value; goalDraft.targetText = ''; render(); },
  'g-ex': el => { goalDraft.exId = el.value; render(); },
  'g-target': el => { goalDraft.targetText = el.value; },
  'g-reps': el => {
    goalDraft.repsText = el.value;
    const n = document.querySelector('.goal-now');
    if (n) n.innerHTML = goalNowText(goalDraft);
  },
  'x-group': el => { exDraft.group = el.value; },
  'x-rest': el => {
    const was = defaultRange(exDraft), same = +exDraft.repMin === was.repMin && +exDraft.repMax === was.repMax;
    exDraft.rest = Number(el.value);
    if (same && exDraft.type === 'weight') { const { repMin, repMax } = defaultRange(exDraft); Object.assign(exDraft, { repMin, repMax }); render(); }
  },
  bw: el => { bwInput = el.value; },
  'ff-name': el => { if (sheetState && sheetState.draft) sheetState.draft.name = el.value; },
  'ff-kcal': el => { if (sheetState && sheetState.draft) sheetState.draft.kcal = el.value; },
  'ff-protein': el => { if (sheetState && sheetState.draft) sheetState.draft.protein = el.value; },
  'ff-save': el => { if (sheetState && sheetState.draft) sheetState.draft.save = el.checked; },
  'fe-qty': el => { if (sheetState && sheetState.kind === 'meal') { sheetState.draft.qty = el.value; updateMealTotal(); } },
  'fe-kcal1': el => { if (sheetState && sheetState.kind === 'meal') { sheetState.draft.kcal1 = el.value; updateMealTotal(); } },
  'fe-protein1': el => { if (sheetState && sheetState.kind === 'meal') { sheetState.draft.protein1 = el.value; updateMealTotal(); } },
  'amt-qty': el => { if (sheetState && sheetState.kind === 'amount') { sheetState.qty = toNum(el.value) || 0; updateAmountTotal(); } },
  'amt-time': el => { if (sheetState && sheetState.kind === 'amount') sheetState.time = el.value; },
  'fe-time': el => { if (sheetState && sheetState.kind === 'meal') sheetState.draft.time = el.value; },
  'fd-age': el => { foodDraft.age = el.value; updateFoodResult(); },
  'fd-ft': el => { foodDraft.ft = el.value; updateFoodResult(); },
  'fd-in': el => { foodDraft.in = el.value; updateFoodResult(); },
  'fd-weight': el => { foodDraft.weight = el.value; updateFoodResult(); },
  'fd-activity': el => { foodDraft.activity = Number(el.value); updateFoodResult(); },
  'fd-pace': el => { foodDraft.pace = Number(el.value); updateFoodResult(); },
  'fd-kcal': el => { foodDraft.kcal = el.value; },
  'fd-protein': el => { foodDraft.protein = el.value; },
  'set-defaultRest': el => S.setSettings({ defaultRest: Number(el.value) }),
  push: async el => {
    if (pushBusy) return;
    const want = el.checked;
    pushBusy = true;
    try {
      if (want) { await Push.enable(); toast('Lock screen alerts on'); }
      else { await Push.disable(); toast('Lock screen alerts off'); }
    } catch (err) {
      el.checked = !want;
      toast(err instanceof TypeError ? 'Can’t reach the server. Check your connection.' : (err.message || 'Couldn’t turn on alerts'));
    }
    pushBusy = false;
    render();
  },
  'set-vibrate': el => S.setSettings({ vibrate: el.checked }),
  'set-stallAlerts': el => S.setSettings({ stallAlerts: el.checked }),
  'set-wakeLock': el => { S.setSettings({ wakeLock: el.checked }); syncWakeLock(); },
};

// ---------- workout gestures ----------
// Hold an exercise's name to reorder (cards fold down to their names while you drag).
// Swipe a set left: a short swipe shows Delete, a long swipe deletes it straight away (with Undo).
const HOLD_MS = 400, SLOP = 8, DEL_W = 84;
let gesture = null;   // the pointer gesture in progress
let swipeOpen = null; // the set row currently showing its Delete button
let eatClick = false; // swallow the click that ends a drag or swipe
const eatNextClick = () => { eatClick = true; setTimeout(() => { eatClick = false; }, 400); };
document.addEventListener('click', e => { if (eatClick) { eatClick = false; e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener('touchmove', e => { if (gesture && gesture.lock) e.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', e => { if (e.target.closest('.entry-head') || (gesture && gesture.lock)) e.preventDefault(); });
window.addEventListener('scroll', () => { if (swipeOpen && !(gesture && gesture.lock)) closeSwipe(); }, { passive: true });

function swipeSet(wrap, x, anim) {
  wrap.classList.toggle('anim', !!anim);
  wrap.querySelector('.set').style.transform = x ? `translateX(${x}px)` : '';
  wrap.querySelector('.swipe-del').style.width = `${-x}px`;
}
function closeSwipe() {
  if (swipeOpen && swipeOpen.isConnected) { swipeSet(swipeOpen, 0, true); swipeOpen.classList.remove('full'); }
  swipeOpen = null;
}
function deleteSet(entryId, setId) {
  const w = activeWorkout(), en = w && w.entries.find(x => x.id === entryId);
  const j = en ? en.sets.findIndex(s => s.id === setId) : -1;
  if (j < 0) return;
  const [s] = en.sets.splice(j, 1);
  if (s.done) recomputePRs(w, en.exId);
  S.put('workouts', w); swipeOpen = null;
  if (s.done) checkGoals();
  render();
  toastUndo('Set deleted', () => {
    const w2 = activeWorkout(), en2 = w2 && w2.id === w.id && w2.entries.find(x => x.id === entryId);
    if (!en2) return;
    en2.sets.splice(Math.min(j, en2.sets.length), 0, s);
    if (s.done) recomputePRs(w2, en2.exId);
    S.put('workouts', w2);
    if (s.done) checkGoals(); // it may have been the set that reached a goal
    render();
  });
}

// Folding and unfolding are animated from each card's old box to its new one. The new layout is
// applied at once; heights animate with an opposite margin so nothing else on the page moves.
const GLIDE = 'cubic-bezier(.22, .8, .24, 1)', FOLD_MS = 320;
const calmMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** On-screen top and height of a card, ignoring its lift scale. */
function cardBox(c) {
  const r = c.getBoundingClientRect(), h = c.offsetHeight;
  return { top: r.top + (r.height - h) / 2, h };
}
function glideCard(c, from, to, held) {
  if (calmMotion()) return;
  const mb = parseFloat(getComputedStyle(c).marginBottom) || 0, opt = { duration: FOLD_MS, easing: GLIDE };
  c.animate([{ height: `${from.h}px`, marginBottom: `${mb + to.h - from.h}px`, overflow: 'hidden' },
    { height: `${to.h}px`, marginBottom: `${mb}px`, overflow: 'hidden' }], opt);
  // 'add' keeps following the finger while the fold is still playing
  c.animate([{ transform: `translateY(${from.top - to.top}px)` }, { transform: 'translateY(0)' }], { ...opt, composite: 'add' });
  if (held) c.animate([{ scale: '1.03', zIndex: 5, position: 'relative', boxShadow: '0 14px 34px rgba(0, 0, 0, .8)' },
    { scale: '1', zIndex: 5, position: 'relative', boxShadow: '0 0 0 rgba(0, 0, 0, 0)' }], opt);
}
const fadeIn = els => { if (!calmMotion()) for (const el of els) el.animate([{ opacity: 0 }, { opacity: 0, offset: .25 }, { opacity: 1 }], { duration: FOLD_MS, easing: 'ease-out' }); };

function startEntryDrag(g) {
  const cards = [...app.querySelectorAll('.entry[data-entry]')];
  const card = g.card, from = cards.indexOf(card);
  card.classList.remove('holding');
  if (from < 0 || cards.length < 2) { g.type = 'none'; return; }
  g.type = 'drag'; g.lock = true;
  closeSwipe();
  const old = cards.map(cardBox);
  document.body.classList.add('reordering');
  card.classList.add('dragging');
  for (const c of cards) c.style.height = `${c.querySelector('.entry-head').offsetHeight + 22}px`;
  // line the folded list up so the held card stays under the finger, with spare room if the page is too short
  const b = cardBox(card), want = window.scrollY + b.top + b.h / 2 - g.y;
  if (want < 0) cards[0].style.marginTop = `${-want}px`;
  const spare = want - (document.documentElement.scrollHeight - window.innerHeight);
  if (spare > 0) app.style.paddingBottom = `${parseFloat(getComputedStyle(app).paddingBottom) + spare + 1}px`;
  window.scrollTo(0, Math.max(0, want));
  const now = cards.map(cardBox);
  Object.assign(g, { cards, from, to: from, h: now[1].top - now[0].top, y0: g.y + window.scrollY, yHold: g.y });
  cards.forEach((c, i) => glideCard(c, old[i], now[i]));
  const step = () => { // scroll when the finger nears an edge and there are more cards that way
    if (gesture !== g) return;
    const first = now[0].top + g.scroll0 - window.scrollY, last = first + g.h * cards.length;
    const edge = Math.abs(g.y - g.yHold) < 12 ? 0 : g.y < 130 && first < 84 ? -1 : g.y > window.innerHeight - 150 && last > window.innerHeight - 90 ? 1 : 0;
    if (edge) { window.scrollBy(0, edge * 7); moveEntryDrag(g); }
    g.raf = requestAnimationFrame(step);
  };
  g.scroll0 = window.scrollY;
  g.raf = requestAnimationFrame(step);
}
function moveEntryDrag(g) {
  const { cards, from, h } = g;
  const raw = g.y + window.scrollY - g.y0, min = -from * h, max = (cards.length - 1 - from) * h;
  const dy = raw < min ? min + (raw - min) * .2 : raw > max ? max + (raw - max) * .2 : raw; // a little give past the ends
  g.card.style.transform = `translateY(${dy}px)`;
  g.to = Math.max(0, Math.min(cards.length - 1, from + Math.round(dy / h)));
  cards.forEach((c, i) => {
    if (c === g.card) return;
    const shift = from < g.to && i > from && i <= g.to ? -h : from > g.to && i < from && i >= g.to ? h : 0;
    c.style.transform = shift ? `translateY(${shift}px)` : '';
  });
}
function endEntryDrag(g) {
  cancelAnimationFrame(g.raf);
  const w = activeWorkout(), id = g.card.dataset.entry;
  const old = new Map(g.cards.map(c => [c.dataset.entry, cardBox(c)]));
  if (w && g.to !== g.from) {
    const list = w.entries, [en] = list.splice(g.from, 1);
    list.splice(g.to, 0, en);
    const prev = list[g.to - 1], next = list[g.to + 1];
    const stays = en.ss && [prev, next].some(x => x && x.ss === en.ss); // moved within its own superset
    if (!stays) en.ss = prev && next && prev.ss && prev.ss === next.ss ? prev.ss : null; // dropped inside a superset joins it
    w.entries = normalizeSS(list);
    S.put('workouts', w);
  }
  document.body.classList.remove('reordering');
  app.style.paddingBottom = '';
  render();
  const cards = [...app.querySelectorAll('.entry[data-entry]')], card = cards.find(c => c.dataset.entry === id);
  if (card) window.scrollBy(0, card.getBoundingClientRect().top - Math.max(84, g.y - 24));
  const now = cards.map(cardBox);
  cards.forEach((c, i) => { const o = old.get(c.dataset.entry); if (o) glideCard(c, o, now[i], c === card); });
  fadeIn(app.querySelectorAll('.entry > :not(.entry-head), .entry-head .chip, .entry-head .icon-btn, .ss-join-wrap, .entry ~ .stack'));
  eatNextClick();
}

document.addEventListener('pointerdown', e => {
  if ((e.pointerType === 'mouse' && e.button !== 0) || !e.isPrimary) return;
  eatClick = false; // a new touch: the last gesture's click, if any, has already come and gone
  if (gesture) dropStaleGesture(); // its release never reached us
  if (swipeOpen && !swipeOpen.isConnected) swipeOpen = null;
  const wrap = e.target.closest('.swipe');
  if (swipeOpen && !(wrap === swipeOpen && e.target.closest('.swipe-del'))) {
    closeSwipe(); eatNextClick(); // a tap anywhere else just closes the open row
    if (wrap !== swipeOpen) return;
  }
  const head = e.target.closest('.entry[data-entry] .entry-head');
  const g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, lock: false };
  if (head && !e.target.closest('.chip, .icon-btn')) {
    Object.assign(g, { type: 'hold', card: head.closest('.entry') });
    g.card.classList.add('holding');
    g.timer = setTimeout(() => { if (gesture === g) startEntryDrag(g); }, HOLD_MS);
  } else if (wrap && !e.target.closest('.swipe-del')) {
    Object.assign(g, { type: 'swipe?', wrap, base: 0 });
  } else return;
  gesture = g;
});
window.addEventListener('pointermove', e => {
  const g = gesture;
  if (!g || e.pointerId !== g.id) return;
  g.x = e.clientX; g.y = e.clientY;
  const dx = g.x - g.x0, dy = g.y - g.y0;
  if (g.type === 'hold') { if (Math.hypot(dx, dy) > SLOP) { clearTimeout(g.timer); g.card.classList.remove('holding'); gesture = null; } }
  else if (g.type === 'drag') moveEntryDrag(g);
  else if (g.type === 'swipe?') {
    if (Math.abs(dx) > SLOP && Math.abs(dx) > Math.abs(dy)) { g.type = 'swipe'; g.lock = true; g.width = g.wrap.offsetWidth; }
    else if (Math.abs(dy) > SLOP) gesture = null;
  }
  if (g.type === 'swipe') {
    const x = Math.min(0, g.base + dx);
    const full = -x > g.width * 0.55;
    if (full !== g.wrap.classList.contains('full')) { g.wrap.classList.toggle('full', full); swipeSet(g.wrap, x, true); }
    else swipeSet(g.wrap, x, false);
  }
});
const endGesture = e => {
  const g = gesture;
  if (!g || e.pointerId !== g.id) return;
  gesture = null;
  clearTimeout(g.timer);
  if (g.card) g.card.classList.remove('holding');
  if (g.type === 'drag') endEntryDrag(g);
  else if (g.type === 'swipe') {
    eatNextClick();
    const x = Math.min(0, g.base + (g.x - g.x0));
    if (g.wrap.classList.contains('full') && e.type === 'pointerup') {
      swipeSet(g.wrap, -g.width, true);
      const id = g.wrap.closest('[data-entry]').dataset.entry, sid = g.wrap.dataset.set;
      setTimeout(() => deleteSet(id, sid), 180);
    } else if (-x > 40 && e.type === 'pointerup') { g.wrap.classList.remove('full'); swipeSet(g.wrap, -DEL_W, true); swipeOpen = g.wrap; }
    else { g.wrap.classList.remove('full'); swipeSet(g.wrap, 0, true); }
  }
};
window.addEventListener('pointerup', endGesture);
window.addEventListener('pointercancel', endGesture);
function dropStaleGesture() { if (gesture) endGesture({ type: 'pointercancel', pointerId: gesture.id }); }
document.addEventListener('visibilitychange', () => { if (document.hidden) dropStaleGesture(); });
document.addEventListener('dragstart', e => { if (e.target.closest && e.target.closest('.entry')) e.preventDefault(); });

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el, e); }
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.id === 'pick-q') return renderPickList(el.value);
  if (el.id === 'food-q') return renderFoodList(el.value);
  if (el.classList.contains('ss-val')) return onSetSheetInput(el);
  if (el.name === 'email' && el.closest('#signin')) { signInEmail = el.value; return; }
  const b = el.dataset && el.dataset.bind;
  if (b && BINDS[b]) BINDS[b](el);
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset.bind !== 'import' || !el.files || !el.files[0]) return;
  try {
    const n = S.importAll(JSON.parse(await el.files[0].text()));
    toast(n ? `Imported ${fmtNum(n)} record${n === 1 ? '' : 's'}` : 'Nothing to import. This device is already up to date.');
    render();
  } catch (err) { toast(err instanceof SyntaxError ? 'That file is not a Gym Log backup.' : (err.message || 'Import failed')); }
  el.value = '';
});
// iOS Safari ignores user-scalable=no, so also cancel its pinch gestures directly.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, e => e.preventDefault(), { passive: false });

document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('ss-val')) e.target.blur();
  if (e.key === 'Enter' && e.target.dataset && e.target.dataset.bind === 'bw') ACTIONS['log-bw']();
  if (e.key === 'Escape' && !sheetEl.hidden) closeSheet();
});

document.addEventListener('submit', async e => {
  if (e.target.id !== 'signin') return;
  e.preventDefault();
  const fd = new FormData(e.target);
  signInEmail = String(fd.get('email')).trim();
  signingIn = true; signInError = ''; updateSyncCardForce();
  try {
    await Sync.signIn(signInEmail, String(fd.get('password')));
    signInEmail = '';
    toast('Signed in. Syncing…');
  } catch (err) {
    signInError = err instanceof TypeError ? 'Can’t reach the server. Check your connection.' : (err.message || 'Sign-in failed');
  }
  signingIn = false;
  updateSyncCardForce();
});
function updateSyncCardForce() { const el = document.getElementById('sync-card'); if (el) el.innerHTML = syncCardHTML(); }

// ---------- tutorial ----------
// Loads sample data (in memory only), then walks through every feature on the real screens.
function tourActive() {
  const w = activeWorkout();
  if (!w) startWorkout(S.all('routines').find(r => r.name === 'Push Day'));
  else go('workout');
  return activeWorkout();
}
function tourSetDone() {
  const w = tourActive(), en = w.entries[0], s = en.sets[0];
  if (!s.done) {
    const btn = document.querySelector(`[data-entry="${en.id}"] [data-set="${s.id}"] [data-act="toggle-set"]`);
    if (btn) ACTIONS['toggle-set'](btn);
  }
  return w;
}
function tourHome() {
  const w = activeWorkout();
  if (w) { S.remove('workouts', w.id); S.setMeta('activeWorkoutId', null); }
  clearRest();
  go('workout');
}
const firstSet = () => document.querySelector('.entry .set');

const TOUR_STEPS = [
  { title: 'Welcome to Gym Log', text: 'A quick look at the basics. It uses <b>sample workouts</b>, so nothing here is saved, and your own data comes back when the tour ends.', before: tourHome },
  { target: '.card.routine', title: 'Start a workout', text: 'Tap <b>Start</b> on a Push, Pull or Leg day. The app picks the exercises and weights from what you’ve been doing. You can also save your own <b>routines</b>.', before: tourHome },
  { target: '.entry .sug', title: 'It tells you what to lift', text: 'Based on last time, the app pushes you one step further: <b>add a rep</b> or <b>go heavier</b>. The + means as many as you can. (The tour started Push Day for you.)', before: tourActive },
  { target: firstSet, title: 'Tap ✓ after each set', text: 'Today’s targets are filled in. Tap <b>✓</b> to log the set. Did something different? Tap a number to change it.', before: tourActive },
  { target: '#rest', title: 'Rest timer starts by itself', text: 'Logging a set starts your rest. Turn on <b>lock-screen alerts</b> in Settings and your phone buzzes when it’s over.', before: tourSetDone },
  { target: '[data-act="finish"]', title: 'Finish', text: 'Tap <b>Finish</b> when you’re done to save the workout and see any new records.', before: tourActive },
  { target: '.food-sum', title: 'Nutrition', text: 'Track <b>calories, protein and water</b> each day. Tap <b>Add food</b> to search everyday foods or save your own.', before: () => { foodDay = null; go('food'); } },
  { target: '.card.goal', title: 'Progress', text: 'Goals, your weekly streak, strength records, runs and body weight. Tap <b>Edit sections</b> at the bottom to reorder or hide them.', before: () => { tourHome(); go('progress'); } },
  { target: '.card.hist', title: 'History', text: 'Every workout and run, newest first. Tap one to see every set.', before: () => { tourHome(); go('history'); } },
  { target: '#sync-card', title: 'Sync', text: 'Sign in to keep your phone and computer in sync. The app also works offline.', before: () => { if (nav.screen !== 'settings') openSettings(); } },
  { title: 'That’s it!', text: 'Tap <b>Done</b> to get back to your own data. You can replay this from <b>Settings</b>.', before: () => { if (nav.screen !== 'settings') openSettings(); } },
];

function startTutorial() {
  if (Tour.running()) return;
  if (!sheetEl.hidden) closeSheet();
  const { accent, bg } = S.settings(), { db } = buildDemo();
  Object.assign(db.settings.main, { accent, bg }); // Look shows your own colors
  S.enterDemo(db);
  S.setMeta('tipLogFlow', true);   // the tour explains it instead
  rest = null; restMode = null; renderRest();
  Tour.startTour(TOUR_STEPS, {
    closeSheets: () => { if (!sheetEl.hidden) closeSheet(); },
    onExit: () => {
      if (!sheetEl.hidden) closeSheet();
      S.exitDemo();
      rest = S.getMeta('rest') || null; restMode = null; renderRest();
      openSettings();
      Sync.syncNow(); // it stood down during the tour
      toast('Tour finished. Your own data is back.');
    },
  });
}

// ---------- go ----------
nameOldWorkouts();
let resume = null; // just restarted for an update: back to where you were
try { resume = JSON.parse(sessionStorage.getItem('gym.resume')); sessionStorage.removeItem('gym.resume'); } catch {}
if (resume && TABS[resume.tab]) nav.tab = resume.tab;
render();
if (resume && resume.y) window.scrollTo(0, resume.y);
Sync.init({ onRemote: () => { nameOldWorkouts(); safeRender(); }, onStatus: () => updateSyncCard() });

// Look for app updates shortly after launch and whenever the app comes back to the foreground.
setTimeout(() => checkForUpdate(), 1500);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') blurTextField();
  if (document.visibilityState === 'visible') { if (Date.now() - lastUpdateCheck > 60 * 1000) checkForUpdate(); else autoUpdate(); }
});
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  if (Date.now() - lastUpdateCheck > 30 * 60 * 1000) checkForUpdate(); else autoUpdate();
}, 3000);
window.addEventListener('pagehide', blurTextField);

// Close any open text box when the phone locks or the app goes to the background, so iOS has less
// reason to show "Undo Typing" when the phone is shaken coming out of a pocket.
function blurTextField() {
  const el = document.activeElement;
  if (el && el !== document.body && (el.matches('input, textarea, select') || el.isContentEditable)) el.blur();
}

if ('serviceWorker' in navigator) {
  const local = ['localhost', '127.0.0.1'].includes(location.hostname) && !location.search.includes('sw=1');
  if (!local) navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW registration failed', err));
}
