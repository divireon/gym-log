import * as S from './store.js';
import { SEED_EXERCISES } from './seed.js';
import { FOOD_DB, FOOD_BY_ID } from './foods-db.js';
import { lineChart, sparkline } from './charts.js';
import * as Sync from './sync.js';
import * as Push from './push.js';
import { buildDemo } from './demo.js';
import * as Tour from './tour.js';

const VERSION = '1.21.0'; // keep in step with version.json when publishing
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

// ---------- icons ----------
const P = {
  dumbbell: '<path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/>',
  history: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  chart: '<path d="M4 19.5h16M7 16v-4.5M12 16V7.5M17 16v-8"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  chev: '<path d="M9.5 6l6 6-6 6"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeOff: '<path d="M4 4l16 16M9.9 5.8A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.9 3.7M6.3 7.6C3.9 9.3 2.5 12 2.5 12s3.5 6.5 9.5 6.5c1.5 0 2.8-.4 4-1M10 10.1a2.8 2.8 0 0 0 3.9 3.9"/>',
  grip: '<path d="M5 8.5h14M5 12h14M5 15.5h14"/>',
  up: '<path d="M12 18.5V5.5M6.5 11L12 5.5l5.5 5.5"/>',
  down: '<path d="M12 5.5v13M6.5 13l5.5 5.5 5.5-5.5"/>',
  timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 10v3.5l2 1.5M9.5 2.5h5"/>',
  run: '<circle cx="15" cy="4.5" r="1.8"/><path d="M7 21l3.2-6.2L13.5 17v4M5.5 11.5l3-3.5 4.5 1 2 3.5 3.5 1M10.2 14.8l1.3-5.3"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4zM8 6H5v1.5A3 3 0 0 0 8 10.5M16 6h3v1.5a3 3 0 0 1-3 3M12 13v4M8.5 20h7M10 17h4"/>',
  cloud: '<path d="M7 18h10.5a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 7.3 9.6 4.2 4.2 0 0 0 7 18z"/>',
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
const newSet = (burn = false) => ({ id: S.uid(), lb: '', reps: '', sec: '', lvl: '', done: false, ...(burn ? { burn: true } : {}) });
// Burn sets (drop sets) are just a marker: no numbers, only that one was done. They count toward
// the set total, but not toward suggestions, PRs or charts. (Older burn sets may still hold numbers.)
const isBurn = s => !!(s && s.burn);
const workSets = sets => sets.filter(s => !isBurn(s));
/** Position of set j among sets of its own kind (work sets and burn sets are numbered apart). */
function kindIndex(en, j) {
  const b = isBurn(en.sets[j]);
  let n = 0;
  for (let k = 0; k < j; k++) if (isBurn(en.sets[k]) === b) n++;
  return n;
}
const setLabel = (en, j) => isBurn(en.sets[j]) ? (en.sets.filter(isBurn).length > 1 ? `B${kindIndex(en, j) + 1}` : 'B') : String(kindIndex(en, j) + 1);

function activeWorkout() {
  const id = S.getMeta('activeWorkoutId');
  const w = id && S.get('workouts', id);
  return w && !w.deleted && !w.endedAt ? w : null;
}

/** Work sets (or, with burn=true, burn sets) from the most recent finished workout that had them. */
function lastSession(exId, excludeWid, burn = false) {
  for (const w of finished()) {
    if (w.id === excludeWid) continue;
    for (const en of w.entries) {
      if (en.exId !== exId) continue;
      const sets = en.sets.filter(s => s.done && isBurn(s) === burn);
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
        if (!s.done || isBurn(s) || s.id === skipSetId) continue;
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
  sets.filter(s => s.done && !isBurn(s) && !setMissing(t, s))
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
    if (!s.done) continue;
    sets++;
    if (exType(en.exId) === 'weight') vol += (+s.lb || 0) * (+s.reps || 0);
    if (s.pr) prs++;
  }
  return { sets, vol, prs, dur: ((w.endedAt || Date.now()) - w.startedAt) / 1000 };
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

// ---------- progression (double progression) ----------
// Work inside a rep range. Add reps at the same weight until every working set hits the top,
// then add weight and drop back to the bottom of the range.
const LOWER_BODY = new Set(['ex_squat_barbell', 'ex_front_squat', 'ex_deadlift', 'ex_romanian_deadlift', 'ex_leg_press', 'ex_hip_thrust']);

function progCfg(e) {
  let repMin = 8, repMax = 12, inc = 5;
  if (e.type === 'bodyweight') {
    const hard = /pull-up|chin-up|dip/i.test(e.name || '');
    repMin = hard ? 5 : 8; repMax = hard ? 10 : 15;
  } else if (e.type === 'weight') {
    if ((e.rest || 0) >= 150) { repMin = 5; repMax = 8; }
    if (LOWER_BODY.has(e.id)) inc = 10;
  } else if (e.type === 'cardio') {
    repMin = 5; repMax = 10; inc = 1; // minutes, minutes, levels
  }
  return { repMin: +e.repMin || repMin, repMax: +e.repMax || repMax, inc: +e.inc || inc };
}

/** What to aim for next session, based on the last one. Returns {mode, text (HTML), targets[]} */
function suggest(exId, wid) {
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
          : `First time: pick a weight you can lift for ${c.repMin}–${c.repMax} reps.`,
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
  const work = last.filter(isWork);
  const fmtT = (lb, reps) => bw ? (lb > 0 ? `+${fmtNum(lb, 1)} lb × ${reps}` : `${reps} reps`) : `${fmtNum(lb, 1)} lb × ${reps}`;

  if (work.every(s => (+s.reps || 0) >= c.repMax)) {
    if (bw && !W) {
      return { mode: 'weight', targets: last.map(s => ({ lb: '', reps: s.reps })), text: `You hit ${c.repMax}+ reps on every set. Time to add weight (+${c.inc} lb with a belt or vest), or move to a harder variation.` };
    }
    const nw = W + c.inc;
    return {
      mode: 'weight',
      targets: last.map(s => isWork(s) ? { lb: nw, reps: c.repMin } : { lb: s.lb, reps: s.reps }),
      text: `You hit ${c.repMax} reps on every set. Add weight: <b>${fmtT(nw, c.repMin)}</b>.`,
    };
  }
  const targets = last.map(s => isWork(s) ? { lb: s.lb, reps: Math.min(c.repMax, (+s.reps || 0) + 1) } : { lb: s.lb, reps: s.reps });
  const reps = targets.filter((_, i) => isWork(last[i])).map(t => t.reps).join(' / ');
  if (work.some(s => (+s.reps || 0) < c.repMin)) {
    return { mode: 'hold', targets, text: `Same weight, build back up: <b>${fmtT(W, reps)}</b>. Aim for ${c.repMin}+ reps.` };
  }
  return { mode: 'reps', targets, text: `Add a rep: <b>${fmtT(W, reps)}</b>. Add weight once every set hits ${c.repMax}.` };
}

/** Values the set inputs suggest (and use when you tap ✓ with empty boxes). */
function targetsFor(exId, wid) {
  const s = suggest(exId, wid);
  return s && s.targets.length ? s.targets : (lastSession(exId, wid) || []);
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
      if (!s.done || isBurn(s)) continue;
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
    case 'run_pace': return `Run a ${fmtClock(g.target)} /mi pace`;
    case 'weekly': return `${g.target} workouts a week`;
  }
  return 'Goal';
}
function checkGoals() {
  for (const g of S.all('goals')) {
    if (g.kind === 'weekly' || g.achievedAt) continue;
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
let ignorePop = false;
history.replaceState({ d: 0 }, '');

function go(tab) {
  const n = stack.length;
  stack.length = 0;
  nav = { tab, screen: null, id: null, opts: {} };
  render(true);
  if (n) { ignorePop = true; history.go(-n); }
}
function open(screen, id = null, opts = {}) {
  if (ON_OPEN[screen]) ON_OPEN[screen](id);
  stack.push(nav);
  nav = { tab: nav.tab, screen, id, opts };
  history.pushState({ d: stack.length }, '');
  render(true);
}
function back() {
  if (stack.length) history.back();
  else { nav = { ...nav, screen: null }; render(true); }
}
window.addEventListener('popstate', e => {
  if (!sheetEl.hidden) closeSheet();
  if (ignorePop) { ignorePop = false; return; }
  const d = (e.state && e.state.d) || 0;
  let changed = false;
  while (stack.length > d) { nav = stack.pop(); changed = true; }
  if (changed) render(true);
});

// ---------- render ----------
function render(top = false) {
  let html;
  try {
    html = nav.screen ? SCREENS[nav.screen](nav.id, nav.opts) : TABS[nav.tab]();
  } catch (err) {
    console.error(err);
    html = `${topBar('Something went wrong')}<div class="empty">${esc(err.message)}</div>`;
  }
  app.innerHTML = html;
  renderTabbar();
  tick();
  syncWakeLock();
  if (top) window.scrollTo(0, 0);
}

function renderTabbar() {
  const tabs = [['workout', 'Workout', 'dumbbell'], ['history', 'History', 'history'], ['progress', 'Progress', 'chart'], ['food', 'Nutrition', 'food'], ['settings', 'Settings', 'sliders']];
  const live = !!activeWorkout();
  tabbar.innerHTML = tabs.map(([k, label, ic]) =>
    `<button class="tab ${nav.tab === k ? 'on' : ''}" data-act="tab" data-tab="${k}">${icon(ic)}<span>${label}</span>${k === 'workout' && live ? '<i class="live"></i>' : ''}</button>`
  ).join('');
}

const topBar = (title, right = '') =>
  `<header class="top bar"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back')}</button><div class="bar-title">${title}</div><div class="bar-right">${right}</div></header>`;
const notFound = () => `${topBar('')}<div class="empty">This item no longer exists.</div>`;

// ---------- clocks & rest timer ----------
let rest = S.getMeta('rest') || null;
let restMode = null;

function tick() {
  const now = Date.now();
  const w = activeWorkout();
  document.querySelectorAll('[data-clock="workout"]').forEach(el => { el.textContent = w ? fmtClock((now - w.startedAt) / 1000) : ''; });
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
function startRest(sec, label) {
  rest = { endAt: Date.now() + sec * 1000, total: sec, label, alerted: false };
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
  restEl.hidden = false;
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
  const want = !!activeWorkout() && S.settings().wakeLock && document.visibilityState === 'visible';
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

let sheetState = null;
/** layout: '' = bottom panel sized to its content, 'top' = fixed-height panel pinned to the top */
function openSheet(html, state, layout = '') {
  sheetState = state;
  sheetEl.className = 'sheet' + (layout ? ' ' + layout : '');
  sheetEl.innerHTML = `<div class="sheet-backdrop" data-act="close-sheet"></div><div class="sheet-panel">${html}</div>`;
  sheetEl.hidden = false;
  document.body.classList.add('no-scroll');
}
function closeSheet() {
  const s = sheetState;
  sheetState = null;
  sheetEl.hidden = true;
  sheetEl.innerHTML = '';
  document.body.classList.remove('no-scroll');
  if (s && s.kind === 'confirm') s.res(false);
  if (s && s.onClose) s.onClose();
}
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
  const p = (lastSession(en.exId, c.w.id, burn) || [])[kindIndex(en, j)];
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
  panel.innerHTML = `<div class="sheet-pad set-sheet">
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
    const n = parseFloat(v.replace(',', '.'));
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
function defaultWorkoutName() {
  const h = new Date().getHours();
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
const dayFor = (name, entries) => DAYS.includes(name) ? name : TIME_NAME.test(name || '') ? guessDay(entries) : null;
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
function startWorkout(routine) {
  if (activeWorkout()) { toast('Finish your current workout first'); go('workout'); return; }
  const w = { id: S.uid(), name: routine ? routine.name : defaultWorkoutName(), routineId: routine ? routine.id : null, startedAt: Date.now(), endedAt: null, entries: [] };
  if (routine) for (const it of routine.items) if (ex(it.exId)) w.entries.push(makeEntry(it.exId, it.sets));
  S.put('workouts', w);
  S.setMeta('activeWorkoutId', w.id);
  go('workout');
}
function discardWorkout(w) {
  S.remove('workouts', w.id);
  S.setMeta('activeWorkoutId', null);
  clearRest();
  render(true);
}
/**
 * Value to suggest for set j: same set last session, else last set last session, else the set above.
 * Burn sets have no numbers, so no suggestion.
 */
function hintFor(en, j, prev, wid) {
  const k = kindIndex(en, j);
  if (isBurn(en.sets[j])) return {};
  const p = prev[k] || prev[prev.length - 1];
  if (p) return p;
  for (let i = j - 1; i >= 0; i--) {
    const s = en.sets[i];
    if (!isBurn(s) && [s.lb, s.reps, s.sec, s.lvl].some(v => v !== '' && v != null)) return s;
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
  const fins = finished();
  return `<header class="top"><h1>Workout</h1></header>
    ${updateBanner()}
    <div class="stats3">
      <div class="stat"><b>${wk}</b><span>this week</span></div>
      <div class="stat"><b>${weekStreak()}</b><span>week streak</span></div>
      <div class="stat"><b>${fins.length + S.all('runs').length}</b><span>all time</span></div>
    </div>
    <div class="stack">
      <button class="btn primary big block" data-act="start">${icon('plus')} Start empty workout</button>
      <button class="btn big block" data-act="open" data-screen="run" data-id="new">${icon('run')} Log a run</button>
    </div>
    <div class="section-head"><h2>Routines</h2><button class="btn ghost sm" data-act="open" data-screen="routine" data-id="new">${icon('plus', 18)} New</button></div>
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
        <div class="muted small row" style="gap:5px">${icon('timer', 15)}<span data-clock="workout"></span></div></div>
      <button class="btn primary sm" data-act="finish">Finish</button>
    </header>
    ${S.getMeta('tipLogFlow') ? '' : `<div class="tip">${icon('check', 16)}<span>Tap <b>✓</b> the moment you finish a set. That starts your rest right away. Change the numbers afterwards by tapping them.</span><button class="icon-btn" data-act="dismiss-tip" aria-label="Dismiss tip">${icon('x', 16)}</button></div>`}
    ${w.entries.map(en => entryCard(w, en)).join('') || `<div class="empty">Add your first exercise to get going.</div>`}
    <div class="stack">
      <button class="btn block" data-act="pick-ex" data-for="workout">${icon('plus')} Add exercise</button>
      <button class="btn ghost danger-text block" data-act="discard">Discard workout</button>
    </div>`;
}

function entryCard(w, en) {
  const e = ex(en.exId) || { name: 'Unknown exercise', type: 'weight', rest: 0 };
  const t = e.type;
  const prev = lastSession(en.exId, w.id) || [];
  const sug = suggest(en.exId, w.id);
  const targets = sug && sug.targets.length ? sug.targets : prev;
  const cols = t === 'weight' ? ['lb', 'Reps'] : t === 'bodyweight' ? ['+lb', 'Reps'] : t === 'cardio' ? ['Time', 'Level'] : ['Time'];
  const sugIcon = { weight: 'up', reps: 'plus', hold: 'back', new: 'chev' };
  return `<section class="card entry" data-entry="${en.id}">
    <div class="entry-head">
      <button class="entry-name" data-act="open" data-screen="exercise" data-id="${en.exId}">${esc(e.name)}</button>
      <button class="chip" data-act="rest-sheet" data-ex="${en.exId}" aria-label="Rest timer">${icon('timer', 14)}${e.rest ? fmtClock(e.rest) : 'Off'}</button>
      <button class="icon-btn" data-act="remove-entry" aria-label="Remove exercise">${icon('x', 18)}</button>
    </div>
    ${sug ? `<div class="sug sug-${sug.mode}">${icon(sugIcon[sug.mode] || 'chev', 15)}<span>${sug.text}</span></div>` : ''}
    <div class="set-grid set-head t-${t}"><span>Set</span><span>Last time</span>${cols.map(c => `<span>${c}</span>`).join('')}<span></span></div>
    ${en.sets.map((s, j) => setRow(t, en, s, j, prev, targets, w.id)).join('')}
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

function setRow(t, en, s, j, prev, targets, wid) {
  const h = hintFor(en, j, targets, wid);
  const burn = isBurn(s);
  const p = (burn ? (lastSession(en.exId, wid, true) || []) : prev)[kindIndex(en, j)];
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
      + setCell('reps', num(s.reps), num(h.reps), missing && !(+s.reps > 0), 'Reps');
  }
  return `<div class="set-grid set t-${t} ${s.done ? 'done' : ''} ${s.pr ? 'pr' : ''} ${burn ? 'burn' : ''}" data-set="${s.id}">
    <span class="set-no"${burn ? ' aria-label="Burn set"' : ''}>${setLabel(en, j)}</span>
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
    <div class="detail-title"><button class="title-edit" data-act="edit-day" data-id="${w.id}" aria-label="Change workout type"><h2>${esc(w.name)}</h2>${icon('pencil', 16)}</button><div class="muted">${dateLabel(w.startedAt)} · ${timeOfDay(w.startedAt)}</div></div>
    <div class="stats3">
      <button class="stat stat-edit" data-act="edit-time" data-id="${w.id}" aria-label="Edit workout time"><b>${fmtDur(st.dur)}</b><span>duration ${icon('pencil', 11)}</span></button>
      <div class="stat"><b>${st.sets}</b><span>sets</span></div>
      <div class="stat"><b>${fmtNum(st.vol)}</b><span>lb volume</span></div>
    </div>
    ${w.entries.map(en => {
      const t = exType(en.exId);
      return `<div class="card d-entry"><button class="d-entry-name" data-act="open" data-screen="exercise" data-id="${en.exId}">${esc(exName(en.exId))}</button>
        ${(() => { const d = { ...en, sets: en.sets.filter(s => s.done) };
          return d.sets.map((s, i) => `<div class="d-set"><span class="n${isBurn(s) ? ' burn-text' : ''}">${setLabel(d, i)}</span><span>${fmtSetLong(t, s)}</span>${s.pr ? '<span class="badge">PR</span>' : ''}</div>`).join(''); })()}</div>`;
    }).join('')}
    <div class="stack">
      <button class="btn block" data-act="save-as-routine" data-id="${w.id}">Save as routine</button>
      <button class="btn ghost danger-text block" data-act="delete-workout" data-id="${w.id}">Delete workout</button>
    </div>`;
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
  const len = Math.max(0, Math.round((w.endedAt - w.startedAt) / 60000)); // minutes
  openSheet(`<div class="sheet-pad">
    <h3>Workout time</h3>
    <p class="muted">Forgot to tap Finish? Fix when it started and how long it took.</p>
    ${lastOk ? `<button class="btn block" data-act="time-last" data-id="${id}" style="margin:0 0 14px">${icon('check', 18)} End at last set: ${timeOfDay(last)} (${fmtDur((last - w.startedAt) / 1000)})</button>` : ''}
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
  toast(`Workout time set to ${fmtDur((end - start) / 1000)}`);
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
  const mi = parseFloat(String(runForm.dist).replace(',', '.'));
  const sec = runFormSeconds();
  return mi > 0 && sec > 0 ? `Pace <b>${fmtPace(sec, mi)}</b> /mi` : 'Enter distance and time to see your pace';
}
function updatePace() { const el = document.getElementById('run-pace'); if (el) { const h = paceHTML(); if (el.innerHTML !== h) el.innerHTML = h; } }

function viewRun() {
  const f = runForm;
  if (!f) return notFound();
  const editing = !!f.id;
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
    ${r.items.length ? `<div class="card list">${r.items.map((it, i) => `<div class="r-item" data-i="${i}">
        <div class="r-top"><div class="r-name">${esc(exName(it.exId))}</div>
          <button class="icon-btn" data-act="r-remove" aria-label="Remove">${icon('x', 18)}</button></div>
        <div class="r-ctrl">
          <div class="stepper"><button class="icon-btn" data-act="r-sets" data-d="-1" aria-label="Fewer sets">${icon('minus', 18)}</button><span>${it.sets} set${it.sets > 1 ? 's' : ''}</span><button class="icon-btn" data-act="r-sets" data-d="1" aria-label="More sets">${icon('plus', 18)}</button></div>
          <div class="row" style="gap:2px"><button class="icon-btn" data-act="r-move" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${icon('up', 18)}</button><button class="icon-btn" data-act="r-move" data-d="1" ${i === r.items.length - 1 ? 'disabled' : ''} aria-label="Move down">${icon('down', 18)}</button></div>
        </div></div>`).join('')}</div>` : `<div class="empty">No exercises yet.</div>`}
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
      const sug = suggest(id, null), c = progCfg(e);
      return sug ? `<div class="card pad next-card"><div class="card-head"><span class="card-title">Next session</span>
        ${t !== 'time' ? `<button class="faint small" data-act="open" data-screen="exercise-edit" data-id="${id}">${c.repMin}–${c.repMax} ${t === 'cardio' ? 'min' : 'reps'}${t === 'weight' ? ` · +${c.inc} lb` : ''}</button>` : ''}</div>
        <p>${sug.text}</p>${sug.targets.length ? `<p class="faint small" style="margin-top:6px">Last time: ${(lastSession(id) || []).map(z => fmtSetShort(t, z)).join(' · ')}</p>` : ''}</div>` : '';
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
        <div class="clamp">${s.all.map(z => isBurn(z) ? '<span class="burn-text">Burn</span>' : fmtSetShort(t, z) + (z.pr ? ' ★' : '')).join(' · ')}</div></div>${icon('chev', 18)}</button>`).join('')}</div>` : ''}`;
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
      <p class="muted small" style="margin:-2px 2px 12px">Add reps at the same weight until every set reaches the top of the range, then add weight and drop back to the bottom.</p>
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
        <div class="hist-top"><b>${esc(w.name)}</b><span class="muted small">${dateLabel(w.startedAt)}</span></div>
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
  h += goals.length ? goals.map(g => {
    const p = goalProgress(g);
    const weekly = g.kind === 'weekly';
    const badge = p.done ? `<span class="badge">${weekly ? 'Done this week' : 'Reached'}</span>` : `<span class="muted small">${Math.round(p.frac * 100)}%</span>`;
    const sub = p.cur == null
      ? (g.kind === 'bodyweight' ? 'Log your weight below to track this.' : g.kind === 'lift' ? 'Log this lift to start tracking.' : 'Log a run to start tracking.')
      : `Now ${goalFmt(g, p.cur)}${repsTag(g)}${weekly ? ' this week' : ''} · Goal ${goalFmt(g, g.target)}${repsTag(g)}`;
    return `<button class="card goal ${p.done ? 'reached' : ''}" data-act="open" data-screen="goal" data-id="${g.id}">
      <div class="goal-top"><b class="clamp">${esc(goalTitle(g))}</b>${badge}</div>
      <div class="goal-bar"><i style="width:${(p.frac * 100).toFixed(1)}%"></i></div>
      <div class="muted small">${sub}</div></button>`;
  }).join('') : `<div class="empty">Set a goal like “Bench 225 lb”, “Run 5 miles” or “Reach 180 lb” and track it here.</div>`;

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
  const timed = finished().filter(w => w.endedAt - w.startedAt < 5 * 3600 * 1000);
  h += `<div class="section-head"><h2>Workout length</h2></div>`;
  if (timed.length) {
    const mins = w => (w.endedAt - w.startedAt) / 60000;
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
  // summary + log box here; tap the weight/chart for the Body weight screen with every entry
  const bws = S.all('bodyweights').sort((a, b) => a.date - b.date);
  return `<div class="section-head"><h2>Body weight</h2></div>
    <div class="card pad">${bws.length ? `<button class="bw-open" data-act="open" data-screen="bodyweight" aria-label="Body weight details">${bwSummary(bws)}</button>` : ''}${bwLogRow(bws.length)}</div>`;
  };

  const hidden = progressHidden();
  const body = progressOrder().filter(k => !hidden.includes(k)).map(k => sec[k]()).join('').replace('class="section-head"', 'class="section-head first"');
  return `<header class="top"><h1>Progress</h1></header>${body || '<div class="empty" style="margin-top:8px">All sections are hidden.</div>'}
    <button class="btn ghost block reorder-btn" data-act="progress-order">Edit sections</button>`;
}

// ---------- body weight ----------
function bwSummary(bws) {
  const latest = bws[bws.length - 1];
  const ref = [...bws].reverse().find(b => b.date <= Date.now() - 30 * DAY) || bws[0];
  const diff = latest.lb - ref.lb;
  let h = `<div class="bw-now"><b>${fmtNum(latest.lb, 1)}</b> lb <span class="muted small">${dateLabel(latest.date).toLowerCase()}</span>
    ${ref !== latest ? `<span class="delta ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff > 0 ? '+' : diff < 0 ? '−' : '±'}${fmtNum(Math.abs(diff), 1)} lb since ${dateLabel(ref.date)}</span>` : ''}</div>`;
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
function progressOrder() {
  const keys = PROGRESS_SECTIONS.map(x => x[0]);
  const saved = (S.settings().progressOrder || []).filter(k => keys.includes(k));
  return [...new Set([...saved, ...keys])];
}
const progressHidden = () => S.settings().progressHidden || [];
function openProgressOrder() {
  openSheet('', { kind: 'progress-order', onClose: () => render() });
  renderProgressOrder();
}
function renderProgressOrder() {
  const panel = sheetEl.querySelector('.sheet-panel');
  if (!panel || !sheetState || sheetState.kind !== 'progress-order') return;
  const order = progressOrder(), names = Object.fromEntries(PROGRESS_SECTIONS), hidden = progressHidden();
  panel.innerHTML = `<div class="sheet-pad"><h3>Edit sections</h3><p class="muted small" style="margin:4px 0 0">Drag to reorder. Tap the eye to hide or show a section.</p>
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
      if (to !== from) {
        const order = progressOrder();
        const [k] = order.splice(from, 1);
        order.splice(to, 0, k);
        S.setSettings({ progressOrder: order });
      }
      renderProgressOrder();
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

let foodDay = null;    // start of the day being viewed (null = today)
let foodDraft = null;  // targets form
const foodDayT = () => foodDay ?? startOfDay(Date.now());
const latestBw = () => { const l = S.all('bodyweights').sort((a, b) => b.date - a.date)[0]; return l ? +l.lb : null; };
const mealKcal = m => (+m.qty || 1) * (+m.kcal1 || 0);
const mealProtein = m => (+m.qty || 1) * (+m.protein1 || 0);
const mealsOn = t => { const d = startOfDay(t); return S.all('meals').filter(m => startOfDay(m.at) === d).sort((a, b) => b.at - a.at); };
const fmtQty = q => fmtNum(q, 2);
const toNum = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : NaN; };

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
  const d = foodDayT(), now = Date.now();
  return d === startOfDay(now) ? now : d + (now - startOfDay(now));
}

function macroBar(label, have, want, unit, kind = '') {
  const isProtein = !!kind; // protein and water: more is fine, so "Goal hit" instead of "over"
  const frac = want > 0 ? Math.min(1, have / want) : 0;
  const left = want - have;
  const over = left < 0;
  const note = !want ? '' : isProtein
    ? (over || left === 0 ? 'Goal hit' : `${fmtNum(left)} ${unit} to go`)
    : (over ? `${fmtNum(-left)} over` : `${fmtNum(left)} left`);
  return `<div class="fb ${over && !isProtein ? 'over' : ''} ${kind}">
    <div class="fb-top"><span>${label}</span><span><b>${fmtNum(have, kind === 'water' ? 1 : 0)}</b>${want ? ` / ${fmtNum(want)}` : ''} ${unit}</span></div>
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
    <div class="card pad food-sum">
      ${macroBar('Calories', kcal, tg ? tg.kcal : 0, 'kcal')}
      ${macroBar('Protein', protein, tg ? tg.protein : 0, 'g', 'protein')}
      <div>${macroBar('Water', waterTotal(day), waterGoal(), 'oz', 'water')}
        <div class="water-btns">${WATER_QUICK.map(oz => `<button class="chip" data-act="water-add" data-oz="${oz}">+${fmtNum(oz, 1)} oz</button>`).join('')}
          <button class="chip" data-act="water-sheet">More</button></div></div>
    </div>
    <button class="btn primary big block food-add" data-act="food-add">${icon('plus', 20)} Add food</button>
    <div class="section-head"><h2>${day === today ? 'Today' : 'Eaten'}${list.length ? ` · ${list.length}` : ''}</h2>
      <button class="btn ghost sm" data-act="open" data-screen="foods">My foods</button></div>
    ${list.length ? `<div class="card list">${list.map(m => `
      <button class="row-item food-row" data-act="food-entry" data-id="${m.id}">
        <span style="min-width:0"><span class="clamp block">${esc(m.name)}${m.unit ? ` <span class="muted">· ${esc(fmtAmount(m.qty, m.unit))}</span>` : (+m.qty || 1) !== 1 ? ` <span class="muted">× ${fmtQty(m.qty)}</span>` : ''}</span>
          <small class="faint">${timeOfDay(m.at)}</small></span>
        <span class="meta"><b class="text">${fmtNum(mealKcal(m))}</b>&nbsp;kcal · ${fmtNum(mealProtein(m))} g</span></button>`).join('')}</div>`
      : `<div class="empty">Nothing logged ${day === today ? 'today' : 'this day'} yet. Tap <b>Add food</b>.</div>`}`;
}

// --- water ---
const WATER_GOAL = 75; // oz, until the owner sets their own
const WATER_QUICK = [8, 16.9, 26];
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
  panel.innerHTML = `<div class="sheet-head"><div class="bar-title" style="flex:1">Water · ${dateLabel(foodDayT())}</div>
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
    <div class="food-add-btns"><button class="btn sm" data-act="food-form" data-mode="quick">${icon('plus', 16)} Quick add</button>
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
  const savedRow = f => `<button class="pick-item" data-act="food-pick" data-id="${f.id}"><span class="clamp">${esc(f.name)}</span><small>${fmtNum(f.kcal)} kcal · ${fmtNum(f.protein)} g</small></button>`;
  const dbRow = f => { const u = f.unitOrder[0], g = f.units[u];
    return `<button class="pick-item" data-act="food-db" data-id="${f.id}"><span class="clamp">${esc(f.name)}</span><small>${fmtNum(f.kcal * g / 100)} kcal · ${fmtNum(f.protein * g / 100, 1)} g / ${esc(fmtAmount(1, u))}</small></button>`; };
  if (!qq) {
    const recent = recentFoods();
    if (recent.length) h += '<div class="pick-group">Recent · one tap adds</div>' + recent.map(r => r.food ? savedRow(r.food)
      : `<button class="pick-item" data-act="food-recent" data-id="${r.meal.id}"><span class="clamp">${esc(r.meal.name)} <span class="muted">· ${esc(fmtAmount(r.meal.qty, r.meal.unit))}</span></span><small>${fmtNum(mealKcal(r.meal))} kcal · ${fmtNum(mealProtein(r.meal), 1)} g</small></button>`).join('');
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
    if (m.dbId && !FOOD_BY_ID[m.dbId]) continue;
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
const NO_PLURAL = new Set(['g', 'oz', 'fl', 'tbsp', 'tsp', 'medium', 'small', 'large', 'half', 'shrimp']);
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
const isMeasure = u => ['g', 'oz', 'fl oz', 'tbsp', 'tsp'].includes(u) || u === 'cup' || u.startsWith('cup ');
// +/− step per unit: measures in fractions, countable things (eggs, slices…) one at a time. Typing allows any amount.
const unitStep = u => (u === 'g' ? 10 : u === 'oz' || u === 'fl oz' ? 1 : u === 'cup' || u.startsWith('cup ') ? 0.25
  : ['tbsp', 'tsp', 'medium', 'small', 'large', 'half'].includes(u) ? 0.5 : 1);
const dbPer = (f, unit) => ({ kcal1: Math.round(f.kcal * f.units[unit] * 100) / 10000, protein1: Math.round(f.protein * f.units[unit] * 100) / 10000 });
/** The amount and unit last logged for an everyday food, else 1 of its first unit. */
function lastAmount(dbId) {
  const m = S.all('meals').filter(x => x.dbId === dbId).sort((a, b) => b.at - a.at)[0];
  const f = FOOD_BY_ID[dbId];
  return m && f.units[m.unit] ? { qty: +m.qty, unit: m.unit } : { qty: f.unitOrder[0] === 'g' ? 100 : 1, unit: f.unitOrder[0] };
}
function addDbMeal(dbId, qty, unit) {
  const f = FOOD_BY_ID[dbId];
  S.put('meals', { at: foodStamp(), name: f.name, qty, unit, dbId, ...dbPer(f, unit) });
}
/** Panel to pick an amount: for a new everyday food (dbId) or an already logged one (mealId). */
function openAmountSheet({ dbId, mealId }) {
  const m = mealId ? S.get('meals', mealId) : null;
  const id = m ? m.dbId : dbId, f = FOOD_BY_ID[id];
  if (!f) return;
  const start = m ? { qty: +m.qty || 1, unit: f.units[m.unit] ? m.unit : f.unitOrder[0] } : lastAmount(id);
  let timeVal = '';
  if (m) { const d = new Date(m.at); timeVal = `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
  openSheet(`<div class="sheet-head"><div class="bar-title clamp" style="flex:1">${esc(f.name)}</div>
      <button class="btn ghost sm" data-act="close-sheet">Cancel</button></div>
    <div class="sheet-body sheet-pad">
      <div class="ss-row" style="margin-bottom:12px">
        <button class="ss-btn" data-act="amt-step" data-d="-1">−</button>
        <input class="input fe-qty" inputmode="decimal" data-bind="amt-qty" value="${fmtQty(start.qty)}" aria-label="Amount">
        <button class="ss-btn" data-act="amt-step" data-d="1">+</button>
      </div>
      <div class="chips unit-chips">${f.unitOrder.map(u => `<button class="chip ${u === start.unit ? 'on' : ''}" data-act="amt-unit" data-u="${esc(u)}">${esc(u)}</button>`).join('')}</div>
      <p class="amt-total" id="amt-total"></p>
      ${m ? `<label class="field"><span>Time</span><input class="input" type="time" data-bind="amt-time" value="${timeVal}"></label>` : ''}
      <div class="stack">
        <button class="btn primary big block" data-act="amt-save">${m ? 'Save' : `${icon('plus', 18)} Add to ${foodDayT() === startOfDay(Date.now()) ? 'today' : dateLabel(foodDayT())}`}</button>
        ${m ? '<button class="btn ghost danger-text block" data-act="fe-delete">Delete</button>' : ''}
      </div>
      <p class="faint small" style="margin:6px 2px 0">Typical values; brands vary a little.</p>
    </div>`, { kind: 'amount', dbId: id, mealId: m ? m.id : null, id: m ? m.id : null, qty: start.qty, unit: start.unit, time: timeVal }, 'top');
  updateAmountTotal();
}
function updateAmountTotal() {
  const st = sheetState, el = document.getElementById('amt-total');
  if (!st || st.kind !== 'amount' || !el) return;
  const f = FOOD_BY_ID[st.dbId], q = +st.qty || 0, p = dbPer(f, st.unit);
  el.innerHTML = `<b>${fmtNum(q * p.kcal1)}</b> kcal · <b>${fmtNum(q * p.protein1, 1)}</b> g protein`;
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
        <button class="btn primary big block" data-act="ff-submit">${adds ? `${icon('plus', 18)} Add to ${foodDayT() === startOfDay(Date.now()) ? 'today' : dateLabel(foodDayT())}` : 'Save'}</button>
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
  if (st.mode === 'edit') {
    const f = S.get('foods', st.id);
    if (f) S.put('foods', { ...f, name, kcal: k, protein: p });
  } else if (d.save) {
    const dup = S.all('foods').find(f => f.name.toLowerCase() === name.toLowerCase());
    foodId = S.put('foods', { ...(dup || {}), name, kcal: k, protein: p }).id;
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
  const per = m.foodId || (+m.qty || 1) !== 1;
  openSheet(`<div class="sheet-head"><div class="bar-title clamp" style="flex:1">${esc(m.name)}</div>
      <button class="btn ghost sm" data-act="close-sheet">Cancel</button></div>
    <div class="sheet-body sheet-pad">
      ${per ? `<div class="ss-label">Servings</div>
      <div class="ss-row" style="margin-bottom:14px">
        <button class="ss-btn" data-act="fe-step" data-d="-0.5">−½</button>
        <input class="input fe-qty" inputmode="decimal" data-bind="fe-qty" value="${esc(draft.qty)}" aria-label="Servings">
        <button class="ss-btn" data-act="fe-step" data-d="0.5">+½</button>
      </div>` : ''}
      <div class="field-row">
        <label class="field"><span>Calories${per ? ' each' : ''}</span><input class="input" inputmode="numeric" data-bind="fe-kcal1" value="${esc(draft.kcal1)}"></label>
        <label class="field"><span>Protein (g)${per ? ' each' : ''}</span><input class="input" inputmode="decimal" data-bind="fe-protein1" value="${esc(draft.protein1)}"></label>
      </div>
      <label class="field"><span>Time</span><input class="input" type="time" data-bind="fe-time" value="${draft.time}"></label>
      <p class="muted small" id="fe-total" style="margin:0 2px 4px"></p>
      <div class="stack">
        <button class="btn primary big block" data-act="fe-save">Save</button>
        <button class="btn ghost danger-text block" data-act="fe-delete">Delete</button>
      </div>
    </div>`, { kind: 'meal', id, draft }, 'top');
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
        <span class="meta">${fmtNum(f.kcal)} kcal · ${fmtNum(f.protein)} g ${icon('chev', 18)}</span></button>`).join('')}</div>`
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
}

// ---------- views: settings ----------
function viewSettings() {
  const st = S.settings();
  const sw = (key, label, note = '') => `<label class="row-item"><span>${label}${note ? `<small class="faint block">${note}</small>` : ''}</span><input type="checkbox" class="switch" data-bind="set-${key}" ${st[key] ? 'checked' : ''}></label>`;
  return `<header class="top"><h1>Settings</h1></header>
    ${updateBanner()}
    <button class="card tour-cta" data-act="start-tour">${icon('play', 26)}
      <span><b>Take the tour</b><small>Every feature in about 2 minutes, using sample workouts. Your own data isn’t touched.</small></span>${icon('chev', 18)}</button>
    <div class="section-head"><h2>Rest timer</h2></div>
    <div class="card list">
      <label class="row-item"><span>Default rest for new exercises</span>
        <select class="select-sm" data-bind="set-defaultRest">${REST_OPTS.filter(Boolean).map(s => `<option value="${s}" ${st.defaultRest === s ? 'selected' : ''}>${fmtClock(s)}</option>`).join('')}</select></label>
      ${pushRowsHTML()}
      ${navigator.vibrate ? sw('vibrate', 'Vibrate when rest ends') : ''}
      ${sw('wakeLock', 'Keep screen on during workouts')}
    </div>
    <div class="section-head"><h2>Exercises</h2></div>
    <div class="card list"><button class="row-item" data-act="open" data-screen="exercises"><span>Manage exercises</span><span class="meta">${S.all('exercises').length} ${icon('chev', 18)}</span></button></div>
    <div class="section-head"><h2>Cloud sync</h2></div>
    <div class="card pad" id="sync-card">${syncCardHTML()}</div>
    <div class="section-head"><h2>Backup</h2></div>
    <div class="card list">
      <button class="row-item" data-act="export"><span>Export backup file</span>${icon('chev', 18)}</button>
      <label class="row-item"><span>Import backup file</span>${icon('chev', 18)}<input type="file" accept="application/json,.json" data-bind="import" hidden></label>
    </div>
    <div class="section-head"><h2>Install on your phone</h2></div>
    <div class="card pad muted small">
      <b class="text">iPhone:</b> open this page in Safari, tap Share, then <i>Add to Home Screen</i>.<br>
      <b class="text">Android:</b> open in Chrome, tap ⋮, then <i>Install app</i>.<br>
      Once installed it opens full screen and works without signal.
    </div>
    <div class="section-head"><h2>App</h2></div>
    <div class="card list">
      <div class="row-item"><span>Version</span><span class="meta">${VERSION}</span></div>
      ${updateInfo
        ? `<button class="row-item accent-row" data-act="apply-update" ${updating ? 'disabled' : ''}><span>${updating ? 'Updating…' : `Update to v${esc(updateInfo.version)}`}</span>${icon('chev', 18)}</button>`
        : `<button class="row-item" data-act="check-update"><span>Check for updates</span>${icon('chev', 18)}</button>`}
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
      <input type="checkbox" class="switch" data-bind="push" ${on ? 'checked' : ''} ${(blocked && !on) || pushBusy ? 'disabled' : ''}></label>
    ${on ? `<button class="row-item" data-act="test-push"><span>Send a test alert<small class="faint block">Arrives in about 5 seconds. Lock your phone to see it.</small></span>${icon('chev', 18)}</button>` : ''}`;
}

// ---------- sync UI ----------
let signInError = '';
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
        <input class="input" type="email" name="email" autocomplete="username" placeholder="Email" required>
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
  if (el && !el.contains(document.activeElement)) el.innerHTML = syncCardHTML();
}

// ---------- app updates ----------
// version.json is always fetched live (the offline layer never caches it). If it names a newer
// version than this code, show an "Update available" banner; tapping it downloads fresh files and reloads.
const APP_FILES = ['./', 'index.html', 'css/styles.css', 'js/app.js', 'js/store.js', 'js/seed.js', 'js/charts.js', 'js/sync.js', 'js/push.js', 'js/demo.js', 'js/tour.js', 'js/config.js', 'js/foods-db.js', 'manifest.webmanifest'];
let updateInfo = null;      // { version } when a newer version is published
let updating = false;
let lastUpdateCheck = 0;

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

async function applyUpdate() {
  if (updating) return;
  if (navigator.onLine === false) { toast('Connect to the internet to update'); return; }
  updating = true;
  safeRender();
  try {
    // 1) throw away the old offline copy
    if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
    // 2) download every file fresh from the server (bypassing all caches)
    await Promise.all(APP_FILES.map(u => fetch(u, { cache: 'reload' }).catch(() => null)));
    // 3) install the newest offline layer and let it take over
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) { await reg.update().catch(() => {}); await waitForNewWorker(reg, 8000); }
  } catch (err) { console.warn('update', err); }
  location.reload();
}

const updateBanner = () => updateInfo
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
  settings: viewSettings,
};
const SCREENS = {
  workout: viewWorkoutDetail,
  run: viewRun,
  routine: viewRoutine,
  exercise: viewExercise,
  'exercise-edit': viewExerciseEdit,
  exercises: viewExerciseList,
  goal: viewGoal,
  'food-targets': viewFoodTargets,
  foods: viewFoods,
  bodyweight: viewBodyweight,
};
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
  'food-day': el => { foodDay = Math.min(startOfDay(Date.now()), startOfDay(shiftDays(foodDayT(), Number(el.dataset.d)))); render(); },
  'food-today': () => { foodDay = null; render(); },
  'food-add': () => openFoodAdd(),
  'progress-order': () => openProgressOrder(),
  'po-reset': () => { S.setSettings({ progressOrder: null, progressHidden: null }); renderProgressOrder(); },
  'po-hide': el => {
    const k = el.dataset.k, h = progressHidden();
    S.setSettings({ progressHidden: h.includes(k) ? h.filter(x => x !== k) : [...h, k] });
    renderProgressOrder();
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
  'food-entry': el => { const m = S.get('meals', el.dataset.id); if (m && m.dbId && FOOD_BY_ID[m.dbId]) openAmountSheet({ mealId: m.id }); else openMealSheet(el.dataset.id); },
  'food-db': el => openAmountSheet({ dbId: el.dataset.id }),
  'food-recent': el => {
    const m = S.get('meals', el.dataset.id);
    if (!m || !FOOD_BY_ID[m.dbId]) return;
    addDbMeal(m.dbId, +m.qty, m.unit);
    closeSheet(); render();
    toast(`Added ${m.name} · ${fmtAmount(m.qty, m.unit)}`);
  },
  'amt-step': el => {
    const st = sheetState;
    if (!st || st.kind !== 'amount') return;
    const step = unitStep(st.unit);
    const q = Math.max(step, Math.round(((+st.qty || 0) + Number(el.dataset.d) * step) / step) * step);
    st.qty = Math.round(q * 100) / 100;
    const inp = sheetEl.querySelector('[data-bind="amt-qty"]'); if (inp) inp.value = fmtQty(st.qty);
    updateAmountTotal();
  },
  'amt-unit': el => {
    const st = sheetState;
    if (!st || st.kind !== 'amount' || st.unit === el.dataset.u) return;
    const f = FOOD_BY_ID[st.dbId], u = el.dataset.u, step = unitStep(u);
    // Switching between sizes or pieces (2 medium -> 2 large bananas) keeps the count.
    // Switching to or from a measure (cup, tbsp, g...) keeps about the same amount of food.
    if (isMeasure(st.unit) || isMeasure(u)) {
      const grams = (+st.qty || 0) * f.units[st.unit];
      st.qty = Math.max(step, Math.round(grams / f.units[u] / step) * step);
      st.qty = Math.round(st.qty * 100) / 100;
    }
    st.unit = u;
    for (const b of sheetEl.querySelectorAll('.unit-chips .chip')) b.classList.toggle('on', b.dataset.u === u);
    const inp = sheetEl.querySelector('[data-bind="amt-qty"]'); if (inp) inp.value = fmtQty(st.qty);
    updateAmountTotal();
  },
  'amt-save': () => {
    const st = sheetState;
    if (!st || st.kind !== 'amount') return;
    const q = +st.qty;
    if (!(q > 0)) { toast('Enter an amount'); return; }
    const f = FOOD_BY_ID[st.dbId];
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
    const q = Math.max(0.5, Math.round(((toNum(st.draft.qty) || 0) + Number(el.dataset.d)) * 2) / 2);
    st.draft.qty = String(q);
    const inp = sheetEl.querySelector('.fe-qty'); if (inp) inp.value = fmtQty(q);
    updateMealTotal();
  },
  'fe-save': () => {
    const st = sheetState;
    if (!st || st.kind !== 'meal') return;
    const m = S.get('meals', st.id);
    if (!m) return;
    const d = st.draft, qty = toNum(d.qty), k = toNum(d.kcal1), p = toNum(d.protein1) || 0;
    if (!(qty > 0)) { toast('Enter how many servings'); return; }
    if (!(k >= 0) || p < 0) { toast('Check the calories and protein'); return; }
    const [hh, mm] = String(d.time || '').split(':').map(Number);
    const at = new Date(m.at);
    if (hh >= 0 && mm >= 0) at.setHours(hh, mm, 0, 0);
    S.put('meals', { ...m, qty, kcal1: Math.round(k), protein1: Math.round(p * 10) / 10, at: at.getTime() });
    sheetState = null; closeSheet(); render();
  },
  'fe-delete': () => {
    const st = sheetState;
    if (!st || (st.kind !== 'meal' && st.kind !== 'amount') || !st.id) return;
    S.remove('meals', st.id);
    sheetState = null; closeSheet(); render();
    toast('Removed');
  },
  'fd-set': el => {
    foodDraft[el.dataset.k] = el.dataset.v;
    if (el.dataset.k === 'goal' && el.dataset.v !== 'maintain' && !PACES[el.dataset.v].includes(+foodDraft.pace)) foodDraft.pace = el.dataset.v === 'lose' ? 1 : 0.5;
    render();
  },
  'save-food-targets': () => {
    const f = foodDraft, p = draftProfile(), lb = toNum(f.weight);
    if (!(p.age >= 13 && p.age <= 100)) { toast('Enter your age'); return; }
    if (!(p.heightIn >= 36 && p.heightIn <= 96)) { toast('Enter your height in feet and inches'); return; }
    if (!(lb > 50 && lb < 1000)) { toast('Enter your body weight in lb'); return; }
    const kcal = toNum(f.kcal), protein = toNum(f.protein);
    if (String(f.kcal).trim() && !(kcal >= 800 && kcal <= 10000)) { toast('Calories should be between 800 and 10,000'); return; }
    if (String(f.protein).trim() && !(protein > 0 && protein < 600)) { toast('Check your protein number'); return; }
    S.setSettings({ food: { ...p, weight: lb, kcal: kcal > 0 ? Math.round(kcal) : null, protein: protein > 0 ? Math.round(protein) : null } });
    if (latestBw() !== lb) logBodyWeight(lb);
    back();
    toast('Targets saved');
  },


  // workout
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
    if (s.done) { s.done = false; recomputePRs(w, en.exId); S.put('workouts', w); render(); return; }
    // Empty boxes take the suggested numbers. If there are none (first time doing this exercise),
    // the set is still checked and rest starts. The numbers can be filled in during rest.
    const t = exType(en.exId);
    const h = hintFor(en, j, targetsFor(en.exId, w.id), w.id);
    if (isBurn(s)) { /* no numbers to fill in */ } else if (t === 'time' || t === 'cardio') {
      if (s.sec === '' || s.sec == null) s.sec = h.sec ?? '';
      if (t === 'cardio' && (s.lvl === '' || s.lvl == null)) s.lvl = h.lvl ?? '';
    } else {
      if (s.reps === '' || s.reps == null) s.reps = h.reps ?? '';
      if (s.lb === '' || s.lb == null) s.lb = h.lb ?? '';
    }
    s.done = true;
    s.doneAt = Date.now();
    const fresh = recomputePRs(w, en.exId);
    S.put('workouts', w);
    const e = ex(en.exId);
    if (e && e.rest > 0) startRest(e.rest, e.name);
    if (setMissing(t, s)) toast('Rest started. Tap the boxes to add your numbers.');
    else if (fresh) toast('New personal record!', 'gold');
    checkGoals();
    render();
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
  'add-burn': el => {
    const w = activeWorkout(); const { en } = findSet(w, el);
    if (!en) return;
    en.sets.push(newSet(true)); S.put('workouts', w); render();
  },
  'remove-set': el => {
    const w = activeWorkout(); const { en } = findSet(w, el);
    if (!en || en.sets.length < 2) return;
    en.sets.pop(); S.put('workouts', w); render();
  },
  'remove-entry': async el => {
    const w = activeWorkout(); const { en } = findSet(w, el);
    if (!en) return;
    if (en.sets.some(s => s.done) && !(await confirmBox(`Remove ${exName(en.exId)}?`, 'Its logged sets will be removed from this workout.', 'Remove', true))) return;
    w.entries = w.entries.filter(x => x !== en); S.put('workouts', w); render();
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
    if (rest.endAt <= Date.now()) clearRest();
    else { renderRest(); Push.scheduleAt(rest.endAt, restAlertText(rest.label)); }
  },
  'rest-skip': () => clearRest(),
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
    finishDay = dayFor(w.name, kept);
    if (!(await confirmBox('Finish workout?', notes.length ? `${notes.join(' and ')} will be left out.` : '', 'Finish', false, 'Cancel',
      `<div class="ss-label" style="margin-top:14px">What kind of day?</div>${dayChips(finishDay, 'pick-day')}`))) return;
    w.entries = kept;
    if (finishDay) w.name = finishDay;
    // Forgot to tap Finish? If the last set was long ago, offer to end the workout there.
    const last = lastSetAt(w), idle = last ? Date.now() - last : 0;
    w.endedAt = idle > 45 * 60000 && await confirmBox('Forgot to finish?', `Your last set was at ${timeOfDay(last)}, ${fmtDur(idle / 1000)} ago. End the workout then instead of now?`, 'End at last set', false, 'End now')
      ? last : Date.now();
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
    S.put('routines', { name: w.name, items: w.entries.map(en => ({ exId: en.exId, sets: Math.max(1, workSets(en.sets).length) })) });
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
    setWorkoutTime(el.dataset.id, start, start + len * 60000);
  },
  'delete-workout': async el => {
    if (!(await confirmBox('Delete this workout?', 'This can’t be undone.', 'Delete', true))) return;
    S.remove('workouts', el.dataset.id);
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
    [a[i], a[j]] = [a[j], a[i]]; render();
  },
  'r-remove': el => { routineDraft.items.splice(+el.closest('[data-i]').dataset.i, 1); render(); },
  'save-routine': () => {
    const r = routineDraft;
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
  'run-start': () => { const c = rcGet(); c.startAt = Date.now(); S.setMeta('runClock', c); render(); },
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
    const dist = parseFloat(String(f.dist).replace(',', '.'));
    const sec = runFormSeconds();
    if (!(dist > 0)) { toast('Enter the distance'); return; }
    if (!(sec > 0)) { toast('Enter the time, or use the stopwatch'); return; }
    const existing = f.id ? S.get('runs', f.id) : null;
    let date = fromIso(f.date) || Date.now();
    if (existing && isoDate(existing.date) === f.date) date = existing.date;
    else if (!existing && f.date === isoDate(Date.now())) date = Date.now();
    S.put('runs', { ...(existing || {}), distance: dist, duration: sec, date, notes: f.notes.trim() });
    if (!existing) { newRunDraft = null; S.setMeta('runClock', null); }
    runForm = null;
    toast('Run saved');
    checkGoals();
    back();
  },
  'delete-run': async () => {
    if (!(await confirmBox('Delete this run?', 'This can’t be undone.', 'Delete', true))) return;
    S.remove('runs', runForm.id);
    runForm = null;
    back();
  },

  // exercises
  'ex-metric': el => { nav.opts = { ...nav.opts, metric: el.dataset.m }; render(); },
  'save-exercise': () => {
    const e = exDraft;
    e.name = e.name.trim();
    if (!e.name) { toast('Give the exercise a name'); return; }
    if (S.all('exercises').some(x => x.id !== e.id && x.name.toLowerCase() === e.name.toLowerCase())) { toast('An exercise with that name already exists'); return; }
    if (e.type !== 'time') {
      e.repMin = Math.round(+e.repMin); e.repMax = Math.round(+e.repMax); e.inc = +e.inc;
      const cardio = e.type === 'cardio';
      if (!(e.repMin >= 1 && e.repMax >= e.repMin)) { toast(cardio ? 'Max minutes must be at least min minutes' : 'Max reps must be at least min reps'); return; }
      if (!(e.inc > 0)) { toast(cardio ? 'Enter how many levels to add' : 'Enter how much weight to add'); return; }
    }
    const rec = { ...e }; if (!rec.id) delete rec.id;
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
    if (prev && prev.screen === 'exercise' && stack.length >= 2) history.go(-2); else back();
  },

  // goals
  'save-goal': () => {
    const g = goalDraft;
    const target = g.kind === 'run_pace' ? parseClock(g.targetText, 'min') : parseFloat(String(g.targetText).replace(',', '.'));
    if (!(target > 0)) { toast('Enter a target'); return; }
    const existing = g.id ? S.get('goals', g.id) : null;
    const reps = g.kind === 'lift' ? Math.max(1, Math.min(100, parseInt(g.repsText, 10) || 1)) : 1;
    const rec = { ...(existing || { createdAt: Date.now() }), kind: g.kind, exId: g.kind === 'lift' ? g.exId : null, target: g.kind === 'weekly' ? Math.round(target) : target, reps: reps > 1 ? reps : null };
    if (!existing || existing.kind !== rec.kind || existing.exId !== rec.exId || (existing.reps || 1) !== reps) rec.start = goalCurrent(rec);
    if (!existing || existing.target !== rec.target || (existing.reps || 1) !== reps) rec.achievedAt = null;
    S.put('goals', rec);
    goalDraft = null;
    toast('Goal saved');
    checkGoals();
    back();
  },
  'delete-goal': async () => {
    if (!(await confirmBox('Delete this goal?', '', 'Delete', true))) return;
    S.remove('goals', goalDraft.id);
    goalDraft = null;
    back();
  },

  // progress
  'run-metric': el => { runMetric = el.dataset.m; render(); },
  'log-bw': () => {
    const lb = parseFloat(String(bwInput).replace(',', '.'));
    if (!(lb > 0 && lb < 1500)) { toast('Enter your weight in lb'); return; }
    const today = startOfDay(Date.now());
    const existing = S.all('bodyweights').find(b => startOfDay(b.date) === today);
    S.put('bodyweights', existing ? { ...existing, lb } : { date: Date.now(), lb });
    bwInput = '';
    toast(existing ? 'Updated today’s weight' : 'Weight logged');
    checkGoals();
    render();
  },
  'del-bw': async el => {
    if (!(await confirmBox('Delete this entry?', '', 'Delete', true))) return;
    S.remove('bodyweights', el.dataset.id); render();
  },

  // updates
  'check-update': () => { toast('Checking…'); checkForUpdate(true); },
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
  'test-push': () => {
    Push.scheduleAt(Date.now() + 5000, 'Test alert. This is what “rest over” looks like.');
    toast('Test alert in 5 seconds. Lock your phone now.');
  },
  export: () => {
    const blob = new Blob([JSON.stringify(S.exportAll(), null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `gym-log-backup-${isoDate(Date.now())}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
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
    routineDraft.items.push({ exId, sets: 3 });
    render();
  }
}

// ---------- input bindings ----------
const BINDS = {
  'w-name': el => { const w = activeWorkout(); if (w) { w.name = el.value; S.put('workouts', w); } },
  'r-name': el => { if (routineDraft) routineDraft.name = el.value; },
  'run-dist': el => { runForm.dist = el.value; updatePace(); },
  'run-time': el => { runForm.time = el.value; updatePace(); },
  'run-date': el => { runForm.date = el.value; },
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
  'x-rest': el => { exDraft.rest = Number(el.value); },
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
  'set-wakeLock': el => { S.setSettings({ wakeLock: el.checked }); syncWakeLock(); },
};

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
  const b = el.dataset && el.dataset.bind;
  if (b && BINDS[b]) BINDS[b](el);
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset.bind !== 'import' || !el.files || !el.files[0]) return;
  try {
    const n = S.importAll(JSON.parse(await el.files[0].text()));
    toast(`Imported ${n} record${n === 1 ? '' : 's'}`);
    render();
  } catch (err) { toast(err.message || 'Import failed'); }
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
  signingIn = true; signInError = ''; updateSyncCardForce();
  try {
    await Sync.signIn(String(fd.get('email')).trim(), String(fd.get('password')));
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
const sectionCard = title => {
  const h = [...document.querySelectorAll('.section-head h2')].find(x => x.textContent.trim() === title);
  let n = h && h.parentElement.nextElementSibling;
  while (n && !n.classList.contains('card')) n = n.nextElementSibling;
  return n;
};
const firstSet = () => document.querySelector('.entry .set');

const TOUR_STEPS = [
  { title: 'Welcome to Gym Log', text: 'This quick tour shows everything the app can do. It uses <b>sample workouts</b>, so nothing you see here is saved, and your real data comes back when the tour ends.', before: tourHome },
  { target: '.stats3', title: 'Your week at a glance', text: 'How many times you trained this week, how many weeks in a row you’ve kept it up, and your total sessions.', before: tourHome },
  { target: '[data-act="start"]:not([data-routine])', title: 'Start a workout', text: 'Start from scratch and add exercises as you go. Over 300 exercises are built in, and you can add your own.', before: tourHome },
  { target: '[data-act="open"][data-screen="run"]', title: 'Log a run', text: 'Use the stopwatch or type in your time and distance. The app works out your pace.', before: tourHome },
  { target: '.card.routine', title: 'Routines', text: 'Save your usual workouts, like <b>Push Day</b>. Tap <b>Start</b> and every exercise is ready to go, with your weights from last time.', before: tourHome },
  { target: '.entry .sug', title: 'It tells you what to lift', text: 'Based on last time, the app suggests your next step: <b>add a rep</b>, or once you hit the top of your rep range, <b>add weight</b>. (The tour just started Push Day for you.)', before: tourActive },
  { target: firstSet, title: 'Each row is a set', text: '<b>Last time</b> shows what you did before. The grey numbers are today’s targets, filled in for you.', before: tourActive },
  { target: '.entry .set .check', title: 'Tap ✓ when you finish a set', text: 'One tap logs the set with those numbers. No typing needed if you hit the target.', before: tourActive },
  { target: '#rest', title: 'Rest timer starts by itself', text: 'Tapping ✓ starts your rest countdown. Use <b>−15 / +15</b> to adjust, or <b>Skip</b>. With lock-screen alerts on, your phone <b>buzzes when rest is over</b>, even locked in your pocket.', before: tourSetDone },
  { target: '.sheet-panel', keepSheet: true, title: 'Did something different?', text: 'Tap any number to fix it with big <b>+ / −</b> buttons. You can do this during your rest, and the timer keeps running.', before: () => { const w = tourSetDone(); openSetSheet(w.entries[0].id, w.entries[0].sets[0].id, 'lb'); } },
  { target: '.entry .burn-btn', title: 'Burn sets', text: 'Finish an exercise with a <b>drop set</b>: tap <b>Burn set</b>, strip some weight, go to failure, then tap ✓. No numbers needed: it just marks that you did one, and stays out of suggestions and records.', before: tourActive },
  { target: '.entry .chip', title: 'Rest time per exercise', text: 'Each exercise remembers its own rest time, like 3 minutes for bench and 1 minute for curls. Tap to change it.', before: tourActive },
  { target: '[data-act="finish"]', title: 'Finish', text: 'When you’re done, tap <b>Finish</b> for a summary of your sets, total weight lifted, and any new personal records.', before: tourActive },
  { target: '.card.hist', title: 'History', text: 'Every workout and run is saved here, newest first. Tap one to see every set.', before: () => { tourHome(); go('history'); } },
  { target: '.next-card', title: 'Cardio finishers', text: 'Machines like the <b>StairMaster</b> log <b>time and level</b>. Each session the app nudges you a minute longer, then up a level once you hit your top time.', before: () => { tourHome(); go('progress'); open('exercise', 'ex_stairmaster'); } },
  { target: '.stat-edit', title: 'Forgot to tap Finish?', text: 'Tap the <b>duration</b> of any past workout to fix its start time and length, or end it at your last set in one tap.', before: () => { tourHome(); go('history'); open('workout', finished()[0].id); } },
  { target: '.title-edit', title: 'Push, pull or legs?', text: 'When you finish, the app names the workout from what you did: <b>Push</b>, <b>Pull</b>, <b>Legs</b>, <b>Upper</b> or <b>Full body</b>. Tap a chip to change it, or tap the name of any past workout.', before: () => { tourHome(); go('history'); open('workout', finished()[0].id); } },
  { target: '.card.goal', title: 'Goals', text: 'Set targets like <b>Bench 185 lb</b>, a body weight, a run distance or workouts per week, and watch the bar fill up.', before: () => { tourHome(); go('progress'); } },
  { target: () => document.querySelector('.heatmap')?.closest('.card'), title: 'Consistency', text: 'Each square is a day and each column is a week, Sunday at the top down to Saturday at the bottom. Green means you trained.', before: () => go('progress') },
  { target: '.pr-row', title: 'Strength & records', text: 'Your best set and estimated one-rep max for every exercise, with a mini trend line. Tap one for the full chart.', before: () => go('progress') },
  { target: '.next-card', title: 'Exercise details', text: 'Each exercise shows what to aim for next session, your records, a strength chart over time, and every past session.', before: () => { go('progress'); open('exercise', 'ex_bench_press_barbell'); } },
  { target: () => sectionCard('Workout length'), title: 'Workout length', text: 'How long your sessions take: average, longest, and your total time this month.', before: () => go('progress') },
  { target: () => sectionCard('Running'), title: 'Running', text: 'Miles this month, best pace, longest run, and a chart of your pace or distance over time.', before: () => go('progress') },
  { target: () => { const c = sectionCard('Body weight'); return (c && c.querySelector('.chart')) || c; }, title: 'Body weight', text: 'Log your weight whenever you like and see the trend, plus how much it changed this month.', before: () => go('progress') },
  { target: '.reorder-btn', title: 'Your layout', text: 'Tap <b>Edit sections</b> at the bottom of Progress to drag sections into the order you like, or hide the ones you don’t use.', before: () => go('progress') },
  { target: '.food-sum', title: 'Nutrition', text: 'Track <b>calories and protein</b> each day. Tap <b>Targets</b> once and the app works out your numbers from your height, age, weight and goal.', before: () => { foodDay = null; go('food'); } },
  { target: '.water-btns', title: 'Water', text: 'Tap <b>+8</b>, <b>+16.9</b> or <b>+26 oz</b> each time you drink. <b>More</b> takes any amount, lets you undo an entry and change your daily goal.', before: () => { foodDay = null; go('food'); } },
  { target: '.food-add', title: 'Add food in one tap', text: 'Search about 200 <b>everyday foods</b> (milk, eggs, banana, rice…) and pick the amount, like <b>2 cups</b> or <b>3 eggs</b>. Foods you had recently come back with the same amount in one tap. Save your own meals under <b>My foods</b>, or use <b>Quick add</b>.', before: () => { foodDay = null; go('food'); } },
  { target: () => document.querySelector('[data-bind="push"]')?.closest('.row-item'), title: 'Lock-screen alerts', text: 'Turn this on and your phone buzzes when rest is over, even when it’s locked or on silent.', before: () => go('settings') },
  { target: '#sync-card', title: 'Cloud sync', text: 'Sign in and your workouts sync between your phone and computer. Everything works offline too and catches up when you’re back online.', before: () => go('settings') },
  { title: 'That’s it!', text: 'Tap <b>Done</b> to leave the tour and get back to your own data. You can replay it any time from <b>Settings</b>.', before: () => go('settings') },
];

function startTutorial() {
  if (Tour.running()) return;
  if (!sheetEl.hidden) closeSheet();
  S.enterDemo(buildDemo().db);
  S.setMeta('tipLogFlow', true);   // the tour explains it instead
  rest = null; restMode = null; renderRest();
  Tour.startTour(TOUR_STEPS, {
    closeSheets: () => { if (!sheetEl.hidden) closeSheet(); },
    onExit: () => {
      if (!sheetEl.hidden) closeSheet();
      S.exitDemo();
      rest = S.getMeta('rest') || null; restMode = null; renderRest();
      go('settings');
      toast('Tour finished. Your own data is back.');
    },
  });
}

// ---------- go ----------
nameOldWorkouts();
render();
Sync.init({ onRemote: () => { nameOldWorkouts(); safeRender(); }, onStatus: () => updateSyncCard() });

// Look for app updates shortly after launch and whenever the app comes back to the foreground.
setTimeout(() => checkForUpdate(), 1500);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') blurTextField();
  if (document.visibilityState === 'visible' && Date.now() - lastUpdateCheck > 5 * 60 * 1000) checkForUpdate();
});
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
