import { test } from 'node:test';
import assert from 'node:assert/strict';
import { D, sampleState, tempData } from './helpers.mjs';
import { readSession as webSession } from '../../frontend/src/lib/progression.ts';

tempData();
const { build } = await import('../coach/core/payload.js');
const { buildPromptParts } = await import('../coach/core/prompt.js');

const id = '0025';
const entry = (target, sets) => ({ id, target, sets });
const held = (side, sec = 30) => ({ side, sec, done: true });
const lifted = (r, w = 40) => ({ w, r, done: true });
const paired = { mode: 'time', sets: 2, side: true, sec: 30 };
const hit = entry(paired, [held('L'), held('R'), held('L'), held('R')]);
function read(entries, kind = 'ask', state = {}) {
  const workouts = entries.map((en, i) => ({
    id: 'w' + i, d: D('2026-07-20'), name: 'Training', entries: [en]
  }));
  return build(sampleState({ routines: [], workouts, ...state }), { handle: 'test', kind });
}
const grade = (...entries) => read(entries).aggregates.exercises.find(e => e.id === id);
const detail = en => read([en], 'debrief').session.entries[0];
const compact = en => read([en], 'adapt').window.workouts[0].entries[0];
const exact = (base, rows) => ({ ...base, strideformSets: { v: 1, unit: 'kg', base: { ...base }, rows } });

test('a backfilled debrief compares the same routine and calculates stalls only up to that workout', () => {
  const session = (key, day, start, reps, extra) => ({
    id: key, d: D(day), name: 'Push', start, routineId: 'r1',
    entries: [entry({ sets: 1, reps: 8 }, [lifted(reps)])], ...extra
  });
  const workouts = [
    session('later', '2026-07-22', 2000, 6),
    session('prior', '2026-07-18', 1000, 8, { name: 'Before rename', routineIds: ['r1'] }),
    session('other', '2026-07-19', 1000, 8, { routineId: 'r2' }),
    session('second', '2026-07-20', 2000, 8),
    session('combined', '2026-07-19', 1500, 8, { routineIds: ['r1', 'r2'] }),
    session('chosen', '2026-07-20', 1000, 6)
  ];
  const p = build(sampleState({ workouts }), { handle: 'test', kind: 'debrief', workoutId: 'chosen' });
  assert.equal(p.session.entries[0].sets[0].r, 6);
  assert.deepEqual(p.previous.map(w => w.name), ['Before rename']);
  assert.equal(p.aggregates.exercises[0].sessions, 4);
  assert.equal(p.aggregates.exercises[0].stalls, 1);
  assert.equal(p.aggregates.exercises[0].lastOk, false);
  assert.equal(workouts[0].id, 'later');
});

test('a per-side hold needs both sides of every prescribed pair, excluding prep and bonus rows', () => {
  const short = entry(paired, [...hit.sets.slice(0, 3), held('R', 15)]);
  const missing = entry(paired, hit.sets.slice(0, 3));
  const extra = entry(paired, [{ ...held('L', 2), phase: 'warmup' }, ...hit.sets, held('L', 10)]);
  for (const en of [hit, short, missing, extra]) {
    const result = grade(hit, hit, en);
    assert.equal(result.lastOk, webSession(en).ok);
  }
  assert.equal(grade(short, missing).stalls, 2);
  assert.equal(grade(hit, hit, entry(paired, hit.sets.slice().reverse())).lastOk, true);
  assert.equal(grade(entry(paired, [...hit.sets.slice(0, 3), held('L')])).lastOk, false);
  assert.equal(grade(entry(paired, [...hit.sets.slice(0, 3), { ...held('R'), done: false }])).lastOk, false);
  const logged = detail(short);
  assert.equal(logged.target.side, true);
  assert.equal(logged.target.plannedRows, 4);
  assert.deepEqual(logged.sets.map(s => s.side), ['L', 'R', 'L', 'R']);
  assert.equal(read([extra]).aggregates.setsByBodyPart.chest, 3);
  assert.equal(read([hit]).aggregates.setsByBodyPart.chest, 2);
  assert.equal(compact(missing).plannedRows, 4);
  assert.match(compact(missing).top, /L.*30s/);
});

test('no progression signal from a free workout, a warm-up, missing measurements or excluded work', () => {
  const good = entry({ sets: 1, reps: 8 }, [lifted(8)]);
  const unknown = [
    entry({ id, mode: 'reps' }, [lifted(10)]),
    entry({ sets: 1 }, [lifted(10)]),
    entry({ sets: 1, reps: 8 }, [{ ...lifted(4), warmup: true }, { done: false, r: 8 }]),
    entry({ sets: 1, reps: 8 }, [{ done: true, w: 40 }]),
    entry({ sets: 1, reps: 8 }, [{ done: 'false', r: 2 }]),
    entry({ mode: 'time', sets: 1, sec: 30 }, [{ done: true }]),
    entry(paired, Array(4).fill({ done: true, sec: 30 })),
    { ...good, noProg: true },
    { id, sets: [lifted(10)] }
  ];
  assert.equal(grade(...unknown), undefined);
  const oneMiss = entry({ sets: 1, reps: 8 }, [lifted(6)]);
  const result = grade(good, oneMiss, ...unknown);
  assert.equal(result.sessions, 2);
  assert.equal(result.stalls, 1);
  assert.equal(compact(unknown[0]).target, undefined);
  assert.equal(compact(unknown[3]).top, undefined);
  const routines = [{ id: 'r', ex: [{ id, sets: 3, reps: 15 }] }];
  assert.deepEqual(read([unknown[0]], 'ask', { routines }).aggregates.exercises, []);
  const workouts = [{ d: D('2026-07-20'), excludeFromProgression: true, entries: [oneMiss] }];
  assert.deepEqual(read([], 'ask', { workouts }).aggregates.exercises, []);
});

test('the provider receives the load at the start and the load actually logged for each work row', () => {
  const target = { id, mode: 'reps', sets: 2, rowReps: [8, 10], rowWeights: [130, 115] };
  const en = entry(target, [{ ...lifted(8, 70), phase: 'warmup' }, lifted(8, 125), lifted(10, 120)]);
  for (const kind of ['debrief', 'review', 'ask']) {
    const { user, system } = buildPromptParts(kind, read([en], kind, { unit: 'lb' }));
    const sent = JSON.parse(user.split('\n').find(line => line.startsWith('{')));
    const e = (sent.session || sent.window.workouts[0]).entries[0];
    assert.equal(sent.meta.unit, 'lb');
    assert.deepEqual(e.target.rowWeights, [130, 115]);
    assert.deepEqual(e.sets.filter(s => !s.warmup).map(s => s.w), [125, 120]);
    assert.equal('weight' in e.target, false);
    assert.match(system, /rowWeights/);
    assert.match(system, /target\.rows/);
  }
  assert.equal(grade(en, en, en).lastOk, webSession(en).ok);
});

test('varying rep and load prescriptions keep their row order, including zero and effort', () => {
  const target = { id, mode: 'reps', sets: 3, rowReps: [5, 10, 12], rowWeights: [50, 40, 0] };
  const en = entry(target, [{ ...lifted(5, 50), rir: 2 }, { ...lifted(10), rpe: 8 }, { ...lifted(12, 0), failure: true }]);
  const actual = detail(en);
  assert.deepEqual(actual.target.rowWeights, [50, 40, 0]);
  assert.deepEqual(actual.target.rowReps, [5, 10, 12]);
  assert.equal(actual.target.weight, undefined);
  assert.equal(actual.target.reps, undefined);
  assert.equal(actual.sets[0].rir, 2);
  assert.equal(actual.sets[1].rpe, 8);
  assert.equal(actual.sets[2].failure, true);
  assert.equal(grade(en, en, en).lastOk, true);
  assert.equal(grade(entry(target, [lifted(5, 50), lifted(9), lifted(12, 0)])).stalls, 1);
  assert.match(compact(en).target, /50x5.*40x10.*0x12/);
  const web = detail(entry({ ...target, reps: 12, weight: 50 }, en.sets));
  assert.equal(web.target.reps, undefined);
  assert.equal(web.target.weight, undefined);
  assert.equal(grade(entry({ ...target, tm: 80 }, [lifted(5, 45), lifted(10), lifted(12, 0)])).stalls, 1);
});

test('a unilateral rep row is one combined set and keeps its two observed sides', () => {
  const sides = { L: { ...lifted(6), rir: 1 }, R: { ...lifted(4, 35), rpe: 9 } };
  const en = entry({ sets: 1, mode: 'reps', side: true, reps: 10 }, [{ ...lifted(10), sides }]);
  assert.equal(grade(en, en, en).lastOk, true);
  assert.deepEqual(detail(en).sets[0].sides, sides);
  assert.equal(detail(en).sets.length, 1);
  assert.match(compact(en).top, /L 40x6.*R 35x4/);
  const partial = entry(en.target, [{ ...lifted(10), sides: { ...sides, R: { ...sides.R, done: false } } }]);
  assert.equal(detail(partial).sets[0].done, false);
  assert.equal(grade(partial, partial, partial), undefined);
});

test('web pyramids keep individual targets and an unpinned load stays unknown', () => {
  const t = { sets: '2', reps: 10, weight: 15, pyramid: [10, 6], pyramidWeight: [0, 25] };
  const en = entry(t, [lifted(10, 15), lifted(6, 25)]);
  assert.deepEqual(detail(en).target.rowReps, [10, 6]);
  assert.deepEqual(detail(en).target.rowWeights, [null, 25]);
  assert.equal(grade(en, en, en).lastOk, true);
  const max = entry({ ...t, pyramid: [10, 'max'] }, en.sets);
  assert.deepEqual(detail(max).target.rowReps, [10, 'max']);
  assert.equal(grade(max, max, max), undefined);
});

test('the native supplement provides varying holds only when its base, unit and row count still match', () => {
  const rows = [held('L'), held('R', 20), held('L'), held('R', 45)].map(({ side, sec }) => ({ side, sec, w: 0 }));
  const target = exact({ id, sets: 2, mode: 'time', side: true, weight: 0 }, rows);
  const en = entry(target, hit.sets);
  assert.equal(grade(en).stalls, 1);
  assert.deepEqual(detail(en).target.rows, rows);
  assert.equal(detail(en).target.sec, undefined);
  for (const patch of [{ v: 2 }, { unit: 'lb' }, { base: { ...target.strideformSets.base, sets: 3 } },
    { rows: rows.slice(1) }, { rows: [{ ...rows[0], done: false }, ...rows.slice(1)] }]) {
    const stale = entry({ ...target, strideformSets: { ...target.strideformSets, ...patch } }, hit.sets);
    assert.equal(grade(stale), undefined);
    assert.equal(detail(stale).target?.rows, undefined);
  }
  const changed = entry({ ...target, sets: 1, sec: 10 }, hit.sets);
  assert.equal(detail(changed).target?.rows, undefined);
  assert.equal(detail(entry({ ...target, warmup: 'own' }, hit.sets)).target?.rows, undefined);
  const lb = entry({ ...target, strideformSets: { ...target.strideformSets, unit: 'lb' } }, hit.sets);
  assert.deepEqual(read([lb], 'debrief', { unit: 'lb' }).session.entries[0].target.rows, rows);
});

test('distance and cardio share measured intervals without inventing rep stalls', () => {
  const carry = entry(exact({ id, mode: 'distance', sets: 2 }, [{ m: 40, w: 20 }, { m: 25, w: 25 }]),
    [{ m: 30, w: 20, done: true }]);
  const ride = entry({ mode: 'cardio', sets: 1, min: 30, speed: 12, km: 6 }, [{ min: 28, speed: 11, km: 5.1, done: true }]);
  assert.equal(grade(carry, ride, ride), undefined);
  assert.equal(detail(carry).target.rows[1].m, 25);
  assert.equal(detail(carry).sets[0].m, 30);
  assert.match(compact(carry).top, /30m/);
  assert.equal(detail(ride).target.km, 6);
  assert.equal(detail(ride).target.min, 30);
  assert.equal(detail(ride).target.speed, 12);
  assert.equal(detail(ride).sets[0].km, 5.1);
  assert.match(compact(ride).top, /5.1km/);
  const intervals = [{ min: 61 / 60, speed: 12 }, { min: 1.5, speed: 6 }];
  const workout = entry(exact({ id, sets: 2, mode: 'cardio' }, intervals), ride.sets);
  assert.deepEqual(detail(workout).target.rows, intervals);
  assert.equal(detail(workout).target.min, undefined);
  const scalar = { id, mode: 'distance', sets: 1, m: 40, weight: 20 };
  assert.equal(detail(entry(scalar, carry.sets)).target.m, 40);
  const routines = [{ id: 'run', ex: [scalar] }];
  assert.equal(read([carry], 'review', { routines }).plan.routines[0].ex[0].m, 40);
});

test('new measurements are bounded and cannot carry untrusted text or collapse a malformed plan into one goal', () => {
  const hidden = 'DO-NOT-SHARE'.repeat(100);
  const en = entry(exact({ id, mode: 'distance', sets: 1 }, [{ m: 40, w: 20, note: hidden, extra: hidden }]),
    [{ m: 30, w: 20, done: true, side: hidden, km: hidden, sides: { L: { note: hidden }, R: { r: hidden } } }]);
  for (const kind of ['ask', 'debrief', 'review', 'adapt']) assert.ok(!JSON.stringify(read([en], kind)).includes(hidden));
  for (const altered of [{ rowReps: [10] }, { rowReps: [10, hidden] }, { rowWeights: [20, -1] },
    { rowReps: Array(5000).fill(10) }, { mode: hidden }, { side: hidden }, { sets: 1_000_000 }]) {
    const bad = entry({ mode: 'reps', sets: 2, reps: 12, ...altered }, [lifted(3), lifted(8)]);
    assert.equal(grade(bad), undefined);
    assert.equal(detail(bad).target?.reps, undefined);
    assert.ok(JSON.stringify(detail(bad)).length < 1000);
  }
});
