// #829: a review asked for "more core work" could only pick from the same four ab exercises,
// the first four of the waist lane in catalogue order, and a plan that pinned most of the
// review's 60 candidates left nothing new to swap in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData, sampleState } from './helpers.mjs';

tempData();
const payload = await import('../coach/core/payload.js');
const { focusOf } = await import('../coach/core/library.js');

const waist = lib => lib.filter(e => e.bp === 'waist');
const H = 'h'.repeat(16);

test('demo preference preserves the candidate mix and exercises the user names or already trains', async () => {
  const { LIBRARY, LIB_BY_ID } = await import('../coach/core/library.js');
  const demoIds = ['0001', '0006', '0025', '1459', '10168', '3593'];
  const familiar = LIBRARY.find(e => e.n === 'dumbbell stiff leg deadlift');
  const shape = ({ id }) => {
    const e = LIB_BY_ID.get(id);
    return [e.eq, e.bp, e.tg, e.c];
  };
  const equipment = ['dumbbell'];
  const original = payload.librarySlice({}, equipment);
  const guided = payload.librarySlice({}, equipment, { demoIds });
  assert.deepEqual(guided.map(shape), original.map(shape));
  assert.equal(new Set(guided.map(e => e.id)).size, guided.length);
  assert.ok(guided.filter(e => e.demo).length > original.filter(e => demoIds.includes(e.id)).length);
  assert.ok(guided.every(e => !!e.demo === demoIds.includes(e.id)));
  assert.ok(!guided.some(e => e.id === '0025'), 'demo availability cannot unlock a barbell exercise');
  assert.ok(original.some(e => e.id === familiar.id));
  assert.ok(guided.some(e => e.id === '1459' && e.demo));
  for (const protect of [{ keep: [familiar.id] }, { focus: 'Please keep my dumbbell stiff-leg deadlift.' }]) {
    const list = payload.librarySlice({}, equipment, { ...protect, demoIds });
    assert.ok(list.some(e => e.id === familiar.id && !e.demo));
  }
  const base = sampleState({ routines: [], workouts: [] });
  const previous = { routines: [{ id: 'prior', ex: [{ id: familiar.id }] }] };
  const revised = payload.build(base, { handle: H, kind: 'create', demoIds, refine: 'Keep it short', previous });
  assert.ok(revised.library.some(e => e.id === familiar.id));
  const review = payload.build(base, { handle: H, kind: 'review', demoIds });
  assert.ok(review.library.some(e => e.demo));
  const plain = payload.build(base, { handle: H, kind: 'review' });
  assert.ok(!plain.library.some(e => e.demo));
  const ask = payload.build(base, { handle: H, kind: 'ask', demoIds, note: 'Which day?' });
  assert.ok(!ask.library.some(e => e.demo));
});

test('the body parts and muscles a note names, in a few languages, whole words only', () => {
  const f = focusOf('I want more core work and bigger biceps');
  assert.ok(f.parts.has('waist') && f.parts.has('upper arms'));
  assert.ok(f.muscles.has('biceps'));
  assert.ok(focusOf('Mehr Bauch und Rücken bitte').parts.has('back'));
  assert.ok(focusOf('más abdominales').parts.has('waist'));
  assert.equal(focusOf('ab Montag, abnormal, coreless').parts.size, 0);
  assert.equal(focusOf(undefined, null, 42).parts.size, 0);
});

test('a review note asking for core work gets a real choice of core exercises', () => {
  const S = sampleState();
  const plain = payload.build(S, { handle: H, kind: 'review' }).library;
  const core = payload.build(S, { handle: H, kind: 'review', note: 'Add more core work please' }).library;
  assert.ok(waist(core).length >= 10, `only ${waist(core).length} core exercises`);
  assert.ok(waist(core).length > waist(plain).length * 2, `${waist(core).length} vs ${waist(plain).length}`);
  assert.ok(core.length <= 60 + payload.REVIEW_FRESH, 'the size budget holds');
  // Deterministic: the same note gives the same slice.
  assert.deepEqual(core.map(e => e.id), payload.build(S, { handle: H, kind: 'review', note: 'Add more core work please' }).library.map(e => e.id));
});

test('the profile goal counts as a focus too', () => {
  const S = sampleState();
  S.coach = { ...(S.coach || {}), profile: { goal: 'abs', equipment: [] } };
  const lib = payload.build(S, { handle: H, kind: 'review' }).library;
  assert.ok(waist(lib).length >= 10);
});

test('a lane is spread over its exercises, not its first few', () => {
  const ids = waist(payload.librarySlice({}, [], { max: 60, focus: 'core' })).map(e => e.id);
  const prefix = payload.LIBRARY.filter(e => e.bp === 'waist').slice(0, ids.length).map(e => e.id);
  assert.notDeepEqual(ids, prefix);
  // ...and still from the well-known exercises first, not yoga or mobility
  assert.ok(ids.every(id => /^\d{4}$/.test(id)), ids.join(' '));
});

test('a plan that pins the whole budget still leaves room for alternatives', () => {
  const S = sampleState();
  const lifts = payload.LIBRARY.filter(e => e.bp === 'chest').slice(0, 70).map(e => ({ id: e.id }));
  S.routines = [{ id: 'big', name: 'Everything', ex: lifts }];
  const lib = payload.build(S, { handle: H, kind: 'review', note: 'more core' }).library;
  const pinned = new Set(lifts.map(e => e.id));
  const fresh = lib.filter(e => !pinned.has(e.id));
  assert.ok(lifts.every(e => lib.some(x => x.id === e.id)), 'the plan is all there');
  assert.ok(fresh.length >= payload.REVIEW_FRESH, `${fresh.length} alternatives`);
  assert.ok(waist(fresh).length >= 6, `${waist(fresh).length} core alternatives`);
});

// #1737: asked for a yoga or a pilates session, the Coach answered that the library has no yoga
// or pilates moves. It has 109 and 62, but the catalogue it reasons over carried no exercise type,
// "yoga" was no focus word, and those exercises come last in every lane, past any budget.
const kinded = (lib, c) => lib.filter(e => e.c === c);

test('the exercise types a note names, in a few languages, whole words only', () => {
  assert.ok(focusOf('Can you build me a yoga session?').kinds.has('yoga'));
  assert.ok(focusOf('Pilates am Morgen').kinds.has('pilates'));
  assert.ok(focusOf('more mobility work').kinds.has('mobility'));
  assert.ok(focusOf('étirements après la séance').kinds.has('stretching'));
  assert.equal(focusOf('yogurt and pilatesque').kinds.size, 0);
  assert.equal(focusOf('more core work').kinds.size, 0);
});

test('a question about yoga or pilates gets yoga and pilates exercises to pick from', () => {
  const S = sampleState();
  for (const [word, c] of [['yoga', 'yoga'], ['pilates', 'pilates']]) {
    const lib = payload.build(S, { handle: H, kind: 'ask', note: `Prepare a ${word} session for me` }).library;
    assert.ok(kinded(lib, c).length >= 20, `only ${kinded(lib, c).length} ${c} exercises`);
    assert.ok(lib.length <= payload.ASK_LIBRARY, 'the size budget holds');
  }
  // Without the word they stay out of the way, as before.
  const plain = payload.build(S, { handle: H, kind: 'ask', note: 'What should I train today?' }).library;
  assert.equal(kinded(plain, 'yoga').length, 0);
  assert.ok(plain.every(e => !('c' in e)), 'no type rides along when none was asked for');
});

test('a named exercise type still leaves room for the rest of the plan', () => {
  const lib = payload.librarySlice({}, [], { max: 90, focus: 'yoga and some chest work' });
  assert.ok(kinded(lib, 'yoga').length >= 20);
  assert.ok(lib.filter(e => e.bp === 'chest' && !e.c).length >= 10, 'chest lifts are still there');
  assert.deepEqual(lib.map(e => e.id), payload.librarySlice({}, [], { max: 90, focus: 'yoga and some chest work' }).map(e => e.id));
});
