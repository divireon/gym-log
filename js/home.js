// Home workouts: full body, no equipment, no jumping (quiet), built fresh from the log.
//   - every movement is a ladder from easy to hard; reaching the top reps moves you up a step next time,
//     two rough sessions in a row move you back down
//   - push, legs and back are in every workout, the rest take turns (longest ago goes first)
//   - exercises come in pairs (supersets), so one rests while the other works and it fits the time picked
// A started one is saved with `home` (minutes) and `plan` on the workout; `removed` lists what was taken out.
// Gym days (days.js) ignore workouts with `home`.

export const HOME_MINUTES = [10, 20, 30];
const DAY = 864e5;

// kind: which muscles tire together (never paired) · start: the step for someone who already lifts
const SLOTS = {
  push: { kind: 'push', ladders: [{ steps: ['Incline Push-up', 'Push-up', 'Decline Push-up', 'Archer Push-up'], start: 1 }] },
  legs: { kind: 'legs', turns: true, ladders: [
    { steps: ['Bodyweight Squat', 'Bulgarian Split Squat (Bodyweight)', 'Single-Leg Chair Squat', 'Pistol Squat'], start: 1 },
    { steps: ['Reverse Lunge (Bodyweight)'], start: 0 }] },
  back: { kind: 'pull', ladders: [{ steps: ['Backpack Row'], start: 0 }, { steps: ['Reverse Snow Angel'], start: 0 }] },
  hinge: { kind: 'legs', ladders: [{ steps: ['Glute Bridge', 'Single-Leg Hip Thrust', 'Sliding Leg Curl'], start: 1 }] },
  core: { kind: 'core', turns: true, ladders: [
    { steps: ['Dead Bug', 'Lying Leg Raise', 'V-Up'], start: 1 }, { steps: ['Plank', 'Hollow Hold'], start: 0 }] },
  shoulders: { kind: 'push', ladders: [{ steps: ['Pike Push-up', 'Elevated Pike Push-up'], start: 0 }] },
  biceps: { kind: 'pull', ladders: [{ steps: ['Backpack Curl'], start: 0 }] },
  triceps: { kind: 'push', ladders: [{ steps: ['Bench Dip', 'Diamond Push-up'], start: 1 }] },
  rear: { kind: 'pull', ladders: [{ steps: ['Reverse Snow Angel'], start: 0 }] },
  calves: { kind: 'legs', ladders: [{ steps: ['Single-Leg Calf Raise (Bodyweight)'], start: 0 }] },
};
const TURNS = ['core', 'shoulders', 'biceps', 'triceps', 'rear', 'calves'];

/** One line on how to do each one. */
export const HOW = {
  'Incline Push-up': 'Hands on a counter or a sturdy chair, body straight.',
  'Push-up': 'Body straight, chest close to the floor.',
  'Decline Push-up': 'Feet on a chair, hands on the floor.',
  'Archer Push-up': 'Hands wide. Lower toward one hand while the other arm stays straight. Count each side.',
  'Bodyweight Squat': 'Sit down as low as you can, then stand up.',
  'Bulgarian Split Squat (Bodyweight)': 'Back foot on a chair, bend the front knee. Count reps for one leg, then switch.',
  'Single-Leg Chair Squat': 'Sit down to a chair and stand up on one leg. Count reps for one leg, then switch.',
  'Pistol Squat': 'All the way down on one leg, other leg out front. Count reps for one leg, then switch.',
  'Reverse Lunge (Bodyweight)': 'Step back until the knee almost touches the floor. Count reps for one leg, then switch.',
  'Backpack Row': 'Fill a backpack with books or water bottles. Bend over, back flat, and pull it to your stomach.',
  'Reverse Snow Angel': 'Lie face down, lift your chest and sweep your arms from your hips to overhead.',
  'Glute Bridge': 'On your back, knees bent. Push your hips up and squeeze.',
  'Single-Leg Hip Thrust': 'Upper back on the couch, one foot on the floor, push your hips up. Count reps for one leg, then switch.',
  'Sliding Leg Curl': 'On your back in socks on a smooth floor, hips up. Slide your heels out and pull them back in.',
  'Dead Bug': 'On your back, lower the opposite arm and leg slowly. Keep your lower back on the floor.',
  'Lying Leg Raise': 'On your back, lower straight legs slowly without touching the floor.',
  'V-Up': 'On your back, lift your legs and chest together and reach for your feet.',
  Plank: 'On your forearms, body straight, stomach tight.',
  'Hollow Hold': 'On your back, lower back pressed down, arms and legs off the floor.',
  'Pike Push-up': 'Hips high like an upside-down V. Lower your head toward the floor.',
  'Elevated Pike Push-up': 'Same as a pike push-up, with your feet on a chair.',
  'Backpack Curl': 'Hold a loaded backpack by its top handle or sides and curl it up.',
  'Bench Dip': 'Hands on a sturdy chair against a wall, legs out front. Lower until your elbows are at 90°.',
  'Diamond Push-up': 'Hands together under your chest, elbows close to your body.',
  'Single-Leg Calf Raise (Bodyweight)': 'On the edge of a step, one foot. Go low, then all the way up. Count reps for one leg, then switch.',
};
const oneSide = n => /switch|each side/.test(HOW[n] || '');

/**
 *   workouts: finished ones, newest first · all: every exercise · isWork(set) · topOf(e): reps (or seconds) that finish a step
 * Returns { items: [{ exId, sets, ss, tag }], minutes, last }
 */
export function buildHome({ workouts, all, isWork, topOf, minutes = 20 }) {
  const byName = new Map(all.map(e => [e.name, e])), byId = new Map(all.map(e => [e.id, e]));
  const hist = new Map(), drops = new Map(); // exercise → [{ at, best, home }] newest first; times taken out since last done
  let lifted = 0, last = 0;
  for (const w of workouts) {
    let any = false;
    for (const en of w.entries || []) {
      const e = byId.get(en.exId), sets = (en.sets || []).filter(s => s.done && isWork(s));
      if (!e || !sets.length) continue;
      any = true;
      const best = Math.max(...sets.map(s => +(e.type === 'time' ? s.sec : s.reps) || 0));
      if (!hist.has(e.id)) hist.set(e.id, []);
      hist.get(e.id).push({ at: w.startedAt, best, home: !!w.home });
    }
    if (any) { lifted++; if (w.home) last ||= w.startedAt; }
    for (const id of w.removed || []) if (!hist.has(id)) drops.set(id, (drops.get(id) || 0) + 1);
  }
  const H = e => hist.get(e.id) || [];

  /** The step of a ladder to do now, or null when every step was turned down. */
  const stepOf = ladder => {
    const steps = ladder.steps.map(n => byName.get(n)).filter(e => e && (drops.get(e.id) || 0) < 2);
    if (!steps.length) return null;
    let cur = -1;
    steps.forEach((e, i) => { if (H(e).length && (cur < 0 || H(e)[0].at >= H(steps[cur])[0].at)) cur = i; });
    if (cur < 0) return { e: steps[Math.min(lifted >= 8 ? ladder.start : 0, steps.length - 1)], tag: '' };
    const e = steps[cur], h = H(e), low = e.type === 'time' ? 15 : 5;
    if (h[0].best >= topOf(e) && steps[cur + 1]) return { e: steps[cur + 1], tag: 'up' };
    if (cur > 0 && h.length > 1 && h[0].best < low && h[1].best < low) return { e: steps[cur - 1], tag: '' };
    return { e, tag: '' };
  };
  const lastHome = ladder => Math.max(0, ...ladder.steps.map(n => byName.get(n)).filter(Boolean).map(e => (H(e).find(x => x.home) || { at: 0 }).at));
  const used = new Set();
  const pick = key => {
    const slot = SLOTS[key], order = slot.turns ? [...slot.ladders].sort((a, b) => lastHome(a) - lastHome(b)) : slot.ladders;
    for (const l of order) { const s = stepOf(l); if (s && !used.has(s.e.id)) { used.add(s.e.id); return { ...s, kind: slot.kind }; } }
    return null;
  };

  const n = minutes <= 10 ? 4 : minutes <= 20 ? 6 : 8, fixed = n === 4 ? ['push', 'legs', 'back'] : ['push', 'legs', 'back', 'hinge'];
  const slotLast = key => Math.max(...SLOTS[key].ladders.map(lastHome));
  const rest = (n === 4 ? ['hinge', ...TURNS] : TURNS).map((k, i) => ({ k, i, at: slotLast(k) })).sort((a, b) => a.at - b.at || a.i - b.i);
  const picks = [];
  for (const k of [...fixed, ...rest.map(x => x.k)]) { if (picks.length >= n) break; const p = pick(k); if (p) picks.push(p); }

  // pair them up so the two never tire the same muscles, keeping the order as far as possible
  const pairUp = list => {
    if (list.length < 2) return [list];
    for (let i = 1; i < list.length; i++) {
      if (list[i].kind === list[0].kind) continue;
      const left = list.filter((_, x) => x && x !== i), more = left.length ? pairUp(left) : [];
      if (more) return [[list[0], list[i]], ...more];
    }
    return null;
  };
  const pairs = (pairUp(picks) || picks.reduce((a, p, i) => { if (i % 2) a[a.length - 1].push(p); else a.push([p]); return a; }, [])).filter(p => p.length)
    .map(p => ({ p, sets: n === 4 ? 2 : 3 }));

  // about how long it takes: work, then the pair's rest (none after the very last set)
  const work = e => (e.type === 'time' ? 45 : oneSide(e.name) ? 65 : 35), restOf = p => Math.max(...p.map(x => x.e.rest || 0));
  const secs = () => pairs.reduce((t, { p, sets }) => t + sets * (p.reduce((a, x) => a + work(x.e) + 5, 0) + restOf(p)), 0) - (pairs.length ? restOf(pairs[pairs.length - 1].p) : 0);
  for (let i = pairs.length - 1; i >= 0 && secs() > minutes * 66; i--) if (pairs[i].sets > 2) pairs[i].sets--;

  return {
    items: pairs.flatMap(({ p, sets }, i) => p.map(x => ({ exId: x.e.id, sets, ss: p.length > 1 ? `h${i}` : null, tag: x.tag }))),
    minutes: Math.max(1, Math.round(secs() / 60)), last,
  };
}
