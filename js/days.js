// Push / Pull / Legs days that build themselves from the training log. Nothing here is saved: a day is
// worked out fresh from the finished workouts each time, so it always follows what was really done.
//   - the biggest 2-3 lifts are there every time, the smaller ones take turns (longest ago goes first)
//   - about as many exercises and sets as usual
//   - at most one extra exercise when a muscle has been skipped lately, never logged before if need be
// A workout started from a day keeps `plan` (the exercise ids it offered), so what gets skipped moves to
// the back of the line and drops out after two skips in a row.

export const SPLIT = ['Push', 'Pull', 'Legs'];
export const DAY_TITLE = { Push: 'Push Day', Pull: 'Pull Day', Legs: 'Leg Day' };
const DAY = 864e5;

const DAY_OF = {
  chest: 'Push', shoulders: 'Push', side: 'Push', front: 'Push', cuff: 'Push', triceps: 'Push',
  lats: 'Pull', upperback: 'Pull', lowback: 'Pull', traps: 'Pull', rear: 'Pull', biceps: 'Pull', forearms: 'Pull',
  quads: 'Legs', hams: 'Legs', glutes: 'Legs', calves: 'Legs', adductors: 'Legs', shins: 'Legs',
};
/** Muscles a day shouldn't go without, and what to try when one has never been trained. */
const NEEDS = { Push: ['chest', 'triceps', 'side'], Pull: ['lats', 'upperback', 'biceps', 'rear'], Legs: ['quads', 'hams', 'calves'] };
const TRY = {
  chest: ['Chest Press (Machine)', 'Bench Press (Dumbbell)', 'Push-up'], triceps: ['Triceps Pushdown', 'Overhead Triceps Extension'], side: ['Lateral Raise', 'Lateral Raise (Cable)'],
  lats: ['Lat Pulldown', 'Pull-up'], upperback: ['Seated Cable Row', 'Dumbbell Row'], biceps: ['Dumbbell Curl', 'Hammer Curl'], rear: ['Face Pull', 'Rear Delt Fly'],
  quads: ['Leg Press', 'Leg Extension'], hams: ['Leg Curl', 'Romanian Deadlift (Dumbbell)'], calves: ['Calf Raise', 'Seated Calf Raise'],
};

/** Main muscle of an exercise, and whether it's a big multi-joint lift. */
export function muscleOf(e) {
  const n = (e.name || '').toLowerCase(), is = re => re.test(n), r = (m, big = false) => ({ m, big });
  switch (e.type === 'cardio' ? 'Cardio' : e.group) {
    case 'Chest': return r('chest', !is(/fly|flye|deck|crossover|pullover|squeeze|svend/));
    case 'Shoulders':
      if (is(/rear|face pull|pull-apart|reverse fly/)) return r('rear');
      if (is(/lateral|side raise|y-raise|upright/)) return r('side');
      if (is(/front raise/)) return r('front');
      if (is(/rotation/)) return r('cuff');
      return r('shoulders', true);
    case 'Back':
      if (is(/face pull|rear delt|snow angel/)) return r('rear');
      if (is(/shrug/)) return r('traps');
      if (is(/extension|hyper|superman/)) return r('lowback');
      if (is(/deadlift|rack pull/)) return r('lowback', true);
      if (is(/straight-arm|pullover/)) return r('lats');
      if (is(/pull-?down|pull-?up|chin-?up|muscle-up/)) return r('lats', true);
      return r('upperback', true);
    case 'Legs':
      if (is(/calf|calves/)) return r('calves');
      if (is(/tibialis/)) return r('shins');
      if (is(/curl|glute-ham|pull-through|swing/)) return r('hams');
      if (is(/deadlift|good morning|\brdl\b/)) return r('hams', true);
      if (is(/adduct|copenhagen/)) return r('adductors');
      if (is(/hip thrust/)) return r('glutes', true);
      if (is(/glute|bridge|abduct/)) return r('glutes');
      if (is(/extension|sissy|wall sit/)) return r('quads');
      return r('quads', true);
    case 'Arms':
      if (is(/wrist|pinch|hang\b|grip strength|forearm/)) return r('forearms');
      if (is(/tricep|pushdown|skull|close-grip|jm press|\bdips?\b|kickback|push-?up|extension/)) return r('triceps');
      return r('biceps');
    case 'Core': return r('core');
    case 'Cardio': return r('cardio');
    default: return r('other');
  }
}

const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);

/**
 * Work out all three days.
 *   workouts: finished ones, newest first · ex(id): the exercise or null · all: every exercise
 *   guess(entries): 'Push' | 'Pull' | 'Legs' | 'Upper' | 'Full body' | … · isWork(set): counts as a work set
 * Returns { days: { Push: { items: [{ exId, sets, tag }], sessions, last } | null, … }, next: 'Legs' | null }
 */
export function buildDays({ workouts: every, ex, all, guess, isWork }) {
  const workouts = every.filter(w => !w.home); // a few weeks at home must not reshape the gym days
  const now = workouts.length ? workouts[0].startedAt : 0; // measured from the last workout, so a long break changes nothing
  const stats = new Map(), sessions = { Push: [], Pull: [], Legs: [] }, lastDay = { Push: 0, Pull: 0, Legs: 0 };
  const info = new Map(), muscle = id => { if (!info.has(id)) info.set(id, muscleOf(ex(id))); return info.get(id); };
  const stat = id => { if (!stats.has(id)) stats.set(id, { times: [], sets: [], pos: [], score: 0, days: {}, skips: 0, skipAt: 0 }); return stats.get(id); };

  for (const w of workouts) {
    const seen = new Map(), entries = [];
    for (const en of w.entries || []) {
      const n = (en.sets || []).filter(s => s.done && isWork(s)).length;
      if (!n || !ex(en.exId)) continue;
      entries.push(en);
      seen.set(en.exId, (seen.get(en.exId) || 0) + n);
    }
    if (!seen.size) continue;
    const kind = guess(entries), day = SPLIT.includes(kind) ? kind : null;
    const hit = day ? [day] : kind === 'Upper' ? ['Push', 'Pull'] : kind === 'Full body' ? SPLIT : [];
    for (const d of hit) lastDay[d] ||= w.startedAt;
    if (day) sessions[day].push([...seen.keys()]);
    let i = 0;
    for (const [id, n] of seen) {
      const s = stat(id);
      s.times.push(w.startedAt);
      if (s.sets.length < 3) s.sets.push(n);
      if (s.pos.length < 5) s.pos.push(seen.size > 1 ? i / (seen.size - 1) : 0);
      s.score += 0.5 ** ((now - w.startedAt) / (30 * DAY));
      if (day) s.days[day] = (s.days[day] || 0) + 1;
      i++;
    }
    for (const id of w.plan || []) {
      if (seen.has(id) || !ex(id)) continue;
      const s = stat(id);
      if (s.times.length) continue; // done since then
      s.skips++; s.skipAt ||= w.startedAt;
    }
  }

  const done = id => stats.has(id) && stats.get(id).times.length > 0;
  /** The day an exercise belongs to: where it's mostly done, else by its muscle. */
  const homeOf = id => {
    const c = Object.entries(stats.get(id).days).sort((a, b) => b[1] - a[1]), total = c.reduce((t, x) => t + x[1], 0);
    return total >= 2 && c[0][1] / total >= 0.7 ? c[0][0] : DAY_OF[muscle(id).m];
  };
  const trained = new Set(); // muscles worked in the last 60 days
  for (const [id, s] of stats) if (s.times.length && now - s.times[0] <= 60 * DAY) {
    trained.add(muscle(id).m);
    if (muscle(id).m === 'lowback' && muscle(id).big) trained.add('hams'); // deadlifts
  }

  const build = d => {
    const ses = sessions[d], extra = m => m === 'core' || m === 'cardio' || m === 'other';
    const mine = [...stats.keys()].filter(id => done(id) && !extra(muscle(id).m) && homeOf(id) === d && stats.get(id).skips < 2);
    if (!ses.length && mine.length < 2) return null; // full-body lifters get days too
    const usual = ses.length ? Math.min(8, Math.max(3, median(ses.slice(0, 6).map(x => x.length)))) : 5;
    const S = id => stats.get(id), last = id => S(id).times[0];

    // what's in play: done lately or often. Old one-offs only fill in when there isn't enough.
    const inPlay = id => now - last(id) <= 45 * DAY || S(id).times.filter(t => now - t <= 120 * DAY).length >= 2;
    let pool = mine.filter(inPlay);
    if (pool.length < usual) pool = pool.concat(mine.filter(id => !inPlay(id)).sort((a, b) => last(b) - last(a)).slice(0, usual - pool.length));

    // abs, cardio and other work, if it's part of most of these days
    const extras = [];
    for (const m of ['core', 'cardio', 'other']) {
      const recent = ses.slice(0, 6), counts = recent.map(x => x.filter(id => muscle(id).m === m).length);
      if (!recent.length || counts.filter(Boolean).length / recent.length < 0.5) continue;
      const own = [...new Set(recent.flat())].filter(id => muscle(id).m === m && S(id).skips < 2);
      own.sort((a, b) => Math.max(last(a), S(a).skipAt) - Math.max(last(b), S(b).skipAt) || S(b).score - S(a).score);
      extras.push(...own.slice(0, Math.min(2, Math.max(1, Math.round(mean(counts.filter(Boolean)))))));
    }
    const room = Math.max(2, usual - extras.length);

    // the biggest lifts: every time
    const big = pool.filter(id => muscle(id).big).sort((a, b) => S(b).score - S(a).score || (ex(b).rest || 0) - (ex(a).rest || 0));
    const mains = [], most = room >= 5 ? 3 : 2, top = big.length ? S(big[0]).score : 0;
    for (const id of big) if (mains.length < most && S(id).score >= top * 0.5 && !mains.some(x => muscle(x).m === muscle(id).m)) mains.push(id);
    for (const id of big) if (mains.length < most && S(id).score >= top * 0.6 && !mains.includes(id)) mains.push(id);

    // the rest take turns: longest ago first, leaning toward muscles this day doesn't have yet
    const picks = [...mains], left = pool.filter(id => !picks.includes(id));
    while (picks.length < room && left.length) {
      const due = id => {
        const same = picks.filter(x => muscle(x).m === muscle(id).m).length;
        return (now - Math.max(last(id), S(id).skipAt)) / DAY + (same ? -8 * same : NEEDS[d].includes(muscle(id).m) ? 12 : 0);
      };
      left.sort((a, b) => due(b) - due(a) || S(b).score - S(a).score);
      picks.push(left.shift());
    }

    // a muscle that hasn't been worked in two months: one exercise for it, on top
    let gap = null, isNew = false;
    if (ses.length >= 2) for (const m of NEEDS[d]) {
      if (trained.has(m)) continue;
      const old = [...stats.keys()].filter(id => done(id) && muscle(id).m === m && S(id).skips < 1).sort((a, b) => last(b) - last(a))[0];
      const fresh = old ? null : TRY[m].map(n => all.find(e => e.name === n)).find(e => e && !stats.has(e.id));
      const pick = old || (fresh && fresh.id);
      if (!pick) continue; // turned down already
      if (!picks.includes(pick)) { gap = pick; isNew = !old; }
      break;
    }

    if (!picks.length) return null;

    const pos = id => (done(id) ? mean(S(id).pos) : 1);
    const byPos = (a, b) => pos(a) - pos(b), item = (exId, tag = '') => ({ exId, sets: (done(exId) && median(S(exId).sets)) || (ex(exId).type === 'cardio' ? 1 : 3), tag });
    const small = picks.filter(id => !mains.includes(id)).sort((a, b) => muscle(b).big - muscle(a).big || byPos(a, b));
    const first = extras.filter(id => muscle(id).m === 'cardio' && pos(id) < 0.25), end = extras.filter(id => !first.includes(id));
    return {
      items: [...first.map(id => item(id)), ...mains.sort(byPos).map(id => item(id, 'main')), ...small.map(id => item(id)), ...(gap ? [item(gap, isNew ? 'new' : 'back')] : []), ...end.map(id => item(id))],
      sessions: ses.length, last: lastDay[d],
    };
  };
  const days = Object.fromEntries(SPLIT.map(d => [d, build(d)]));
  const ready = SPLIT.filter(d => days[d]);
  const next = ready.length ? ready.reduce((a, b) => (days[b].last < days[a].last ? b : a)) : null;
  return { days, next };
}
