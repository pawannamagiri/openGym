// Run the paired API, the real queue, sync stamps and the same plan edits the web
// client uses. The sole provider is the offline fixture in a temporary profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData, writeState, sampleState } from './helpers.mjs';
import { stampPut } from '../sync-stamps.js';

const root = tempData();
const cfg = await import('../coach/config.js');
const jobs = await import('../coach/jobs.js');
const { coachRoutes } = await import('../coach/routes.js');
const { forcePrivilegeVerdict } = await import('../coach/adapters/spawn.js');
forcePrivilegeVerdict({ ok: true, dropped: false, why: 'synthetic profile' });
cfg.save({ enabled: true, provider: 'fixture', caps: { perProfileDaily: 50, instanceDaily: 0 } });

function client(id) {
  const routes = coachRoutes({
    readSession: () => id ? { id } : null,
    json: (res, code, value) => Object.assign(res, { code, value }),
    readBody: async req => req,
    state: {
      read: jobs.readState,
      write: (uid, cur, next) => {
        stampPut(cur, next, { overRead: true, stamped: true });
        next._rev = (cur._rev || 0) + 1;
        next._wid = 'write-' + next._rev;
        writeState(root, uid, next);
      }
    }
  });
  const request = async (body, code = 200) => {
    const res = {};
    await routes[body ? 'POST /api/coach/thread' : 'GET /api/coach/thread'](body, res);
    assert.equal(res.code, code, JSON.stringify(res.value).slice(0, 200));
    return res.value;
  };
  const send = (s, action, extra, code) => request({ action, revision: s.revision, writeID: s.writeID,
    disclosure: s.disclosure, pendingId: s.pending?.id, ...extra }, code);
  const settle = async () => {
    const until = Date.now() + 15000;
    while (Date.now() < until) {
      const s = await request();
      if (!s.job) return s;
      await new Promise(r => setTimeout(r, 20));
    }
    assert.fail('Coach job did not settle');
  };
  return { request, send, settle };
}

const settings = {
  profile: { goal: 'strength', experience: 'regular', daysPerWeek: 3, preferredDays: [1, 3, 5],
    sessionMin: 45, equipment: ['dumbbell'], notes: 'Sample' },
  share: { records: true, measurements: false, health: false }, cadence: 'off', web: false, agree: true
};

test('the paired conversation keeps the plan and owns its history from setup through undo', async () => {
  const uid = 'mobile-owner';
  const { request, send, settle } = client(uid);
  await client(null).request(null, 401);
  writeState(root, uid, sampleState({ coach: null }));
  const first = await request();
  assert.equal(first.consent, false);
  await send(first, 'ask', { text: 'Too early' }, 403);
  await send(first, 'settings', { settings: { ...settings, agree: false } }, 403);
  await send(first, 'settings', { settings, disclosure: { ...first.disclosure, provider: 'other' } }, 409);
  const ready = await send(first, 'settings', { settings });
  assert.equal(ready.consent, true);
  assert.equal(ready.coach.chat[0].kind, 'intake');
  assert.equal(ready.coach.share.health, false);
  await send(first, 'plan', {}, 409);
  const creating = await send(ready, 'plan');
  assert.equal(creating.job.kind, 'create');
  assert.equal(creating.coach.chat.at(-1).requestId, creating.job.id);
  const plan = await settle();
  assert.equal(plan.pending.kind, 'create');
  assert.equal(plan.pending.canSchedule, true);
  await send(plan, 'import', { pendingId: 'unrelated', schedule: false }, 409);
  await send(plan, 'import', { schedule: 'yes' }, 409);
  assert.equal(jobs.readState(uid).routines.length, 1);

  const text = 'Explain the week';
  await send(plan, 'ask', { text });
  const answer = await settle();
  assert.equal(answer.pending.kind, 'ask');
  assert.equal(answer.pending.prev, undefined);
  assert.equal(answer.coach.chat.at(-1).text, text);
  const restored = await send(answer, 'read');
  assert.equal(restored.pending.id, plan.pending.id);
  assert.equal(restored.coach.chat.at(-1).text, answer.pending.answer);
  await send(answer, 'read', {}, 409);
  await send(restored, 'refine', { text: 'Change the exercises' });
  const revision = await settle();
  assert.equal(revision.pending.iteration, 2);
  assert.notEqual(revision.pending.id, restored.pending.id);
  const imported = await send(revision, 'import', { schedule: false });
  assert.equal(imported.pending, null);
  assert.equal(imported.canUndo, true);
  assert.equal(imported.coach.log.at(-1).kind, 'create');
  assert.ok(jobs.readState(uid).routines.length > 1);
  assert.deepEqual(jobs.readState(uid).week, sampleState().week);
  await send(revision, 'import', { schedule: false }, 409);
  const undone = await send(imported, 'undo');
  assert.equal(jobs.readState(uid).routines.length, 1);
  assert.equal(undone.coach.chat.at(-1).kind, 'reverted');
  assert.equal(undone.canUndo, false);
  await send(undone, 'review');
  const review = await settle();
  assert.equal(review.pending.kind, 'review');
  assert.ok(review.pending.changes[0].title);
  await send(review, 'apply', { accepted: ['fabricated'] }, 409);
  const applied = await send(review, 'apply', { accepted: [review.pending.changes[0].id] });
  assert.equal(applied.pending, null);
  assert.equal(applied.coach.log.at(-1).kind, 'review');
  await send(applied, 'debrief', { workoutId: 'w1' });
  const debrief = await settle();
  assert.equal(debrief.pending.kind, 'debrief');
  const kept = await send(debrief, 'keep');
  assert.equal(kept.coach.log.at(-1).kind, 'debrief');
  assert.equal(kept.pending, null);
  assert.equal(jobs.readState(uid).workouts.length, 1);
  assert.equal((await client('other-profile').request()).consent, false);
  assert.equal((await client('other-profile').request()).coach.chat.length, 0);
});

test('demo preference applies only to this request, with no catalogue stored or forwarded', async () => {
  const { adapterFor } = await import('../coach/adapters/index.js');
  const fixture = adapterFor('fixture');
  const original = fixture.invoke;
  const received = [];
  fixture.invoke = async options => {
    received.push(JSON.parse(options.prompt.split('## Payload\n\n```json\n').at(-1).split('\n')[0]));
    return original.call(fixture, options);
  };
  try {
    const uid = 'mobile-demos';
    const { request, send, settle } = client(uid);
    writeState(root, uid, sampleState({ coach: null }));
    const ready = await send(await request(), 'settings', { settings });
    assert.equal(ready.maxDemoIds, 1024);
    for (const demoIds of [null, [], ['custom_a'], ['0025', '0025'], [1], ['2'], Array(1025).fill('0025')]) {
      await send(ready, 'plan', { demoIds }, 400);
    }
    await send(ready, 'ask', { text: 'A question', demoIds: ['0001'] }, 400);
    assert.equal(received.length, 0);
    await send(ready, 'plan', { demoIds: ['0001', '1459', '99999'] });
    const plan = await settle();
    assert.equal(plan.pending.kind, 'create');
    assert.ok(received[0].library.some(e => e.id === '0001' && e.demo));
    assert.ok(!JSON.stringify(received[0]).includes('99999'));
    assert.equal(received[0].demoIds, undefined);
    assert.ok(!JSON.stringify(jobs.readState(uid)).includes('demoIds'));
    const dismissed = await send(plan, 'dismiss');
    await send(dismissed, 'plan');
    await settle();
    assert.equal(received.length, 2);
    assert.ok(!received[1].library.some(e => e.demo));
  } finally { fixture.invoke = original; }
});

test('a debrief keeps the exact selected session, including IDs with the same long prefix', async () => {
  const uid = 'mobile-debrief';
  const { request, send, settle } = client(uid);
  const s = sampleState({ coach: null });
  const id = 'a'.repeat(127) + '1';
  const older = { ...s.workouts[0], id, name: 'Earlier workout' };
  s.workouts.push({ ...older, id: id.slice(0, 127) + '2', name: 'Newest workout' });
  s.workouts[0] = older;
  writeState(root, uid, s);
  const ready = await send(await request(), 'settings', { settings });
  assert.equal(ready.exactWorkoutDebrief, true);
  await send(ready, 'debrief', { workoutId: id.slice(0, 40) }, 400);
  await send(ready, 'debrief', { workoutId: id + 'x' }, 400);
  await send(ready, 'debrief', { workoutId: id, text: 'Review earlier workout.' });
  const selected = await settle();
  assert.equal(selected.pending.kind, 'debrief');
  assert.equal(selected.pending.workout.name, 'Earlier workout');
  assert.equal(selected.pending.workout.id, id);
  const kept = await send(selected, 'keep');
  const changed = jobs.readState(uid);
  changed.workouts.push(older);
  writeState(root, uid, changed);
  await send(kept, 'debrief', { workoutId: id }, 400);
  changed.workouts.pop();
  delete changed.workouts[0].d;
  writeState(root, uid, changed);
  await send(kept, 'debrief', { workoutId: id }, 400);
});

test('edited or removed workouts never fall back to a different session while queued', async () => {
  const { adapterFor } = await import('../coach/adapters/index.js');
  const adapter = adapterFor('fixture');
  const original = adapter.invoke;
  let release;
  const held = new Promise(r => { release = r; });
  const ids = ['debrief-running', 'debrief-control', 'debrief-edited', 'debrief-removed'];
  let calls = 0;
  adapter.invoke = async (...args) => {
    calls++;
    await held;
    return original.apply(adapter, args);
  };
  try {
    for (const uid of ids) {
      const c = client(uid);
      const s = sampleState({ coach: null });
      s.workouts.push({ ...s.workouts[0], id: 'w2', name: 'Wrong workout' });
      writeState(root, uid, s);
      const ready = await c.send(await c.request(), 'settings', { settings });
      await c.send(ready, 'debrief', { workoutId: 'w1' });
    }
    assert.equal(jobs.status(ids[2]).job.state, 'queued');
    for (const uid of ids) {
      const s = jobs.readState(uid);
      if (uid === ids[3]) s.workouts.shift();
      else s.workouts[uid === ids[1] ? 1 : 0].name = 'Edited elsewhere';
      writeState(root, uid, s);
    }
    release();
    const results = await Promise.all(ids.map(uid => client(uid).settle()));
    assert.equal(results[1].pending.workout.name, 'Full body A');
    for (const ix of [0, 2, 3]) {
      assert.equal(results[ix].last.errorClass, 'changed');
      assert.equal(results[ix].pending, null);
    }
    assert.equal(calls, 2);
  } finally {
    release();
    adapter.invoke = original;
  }
});

test('a draft dismissed by another device stays dismissed even if its revision finishes later', async () => {
  const uid = 'mobile-revise-late';
  const { request, send, settle } = client(uid);
  writeState(root, uid, sampleState({ coach: null }));
  const ready = await send(await request(), 'settings', { settings });
  await send(ready, 'plan');
  const draft = await settle();
  const revising = await send(draft, 'refine', { text: 'One less workout' });
  assert.ok(revising.job);
  jobs.resolvePending(uid, { id: draft.pending.id, dismissed: true });
  const finished = await settle();
  assert.equal(finished.pending, null);
  assert.equal(finished.last.errorClass, 'changed');
  assert.equal(finished.last.id, finished.coach.chat.at(-1).requestId);
  const recovered = await send(finished, 'outcome', { jobId: finished.last.id });
  const again = await send(recovered, 'outcome', { jobId: finished.last.id });
  assert.equal(again.coach.chat.filter(m => m.pid === finished.last.id).length, 1);
  assert.equal(again.coach.chat.at(-1).kind, 'error');
});

test('a failed profile write cannot charge a request or leave a job running', async () => {
  const uid = 'mobile-write-rejected';
  writeState(root, uid, sampleState());
  assert.throws(() => jobs.enqueue(uid, { kind: 'ask', note: 'Example' }, () => {
    throw new Error('write rejected');
  }), /write rejected/);
  const status = jobs.status(uid);
  assert.equal(status.job, null);
  assert.equal(status.last, null);
  assert.equal(status.cap.used, 0);
});

test('a queued native message cannot go to an endpoint the user did not approve', async () => {
  const { adapterFor } = await import('../coach/adapters/index.js');
  const adapter = adapterFor('fixture');
  const original = adapter.invoke;
  let release;
  const held = new Promise(r => { release = r; });
  let calls = 0;
  adapter.invoke = async () => {
    calls++;
    await held;
    return { code: 0, text: '{"coach_contract":1,"nochange":true,"reading":"No changes."}', stderr: '' };
  };
  const ids = ['mobile-held-a', 'mobile-held-b', 'mobile-waiting'];
  try {
    for (const uid of ids) {
      const c = client(uid);
      writeState(root, uid, sampleState({ coach: null }));
      const ready = await c.send(await c.request(), 'settings', { settings });
      await c.send(ready, 'review');
    }
    assert.equal(jobs.status(ids[2]).job.state, 'queued');
    cfg.save({ providerOptions: { fixture: { baseUrl: 'https://new.example' } } });
    release();
    const [a, b, waiting] = await Promise.all(ids.map(uid => client(uid).settle()));
    assert.equal(a.last.outcome, 'nochange');
    assert.equal(b.last.outcome, 'nochange');
    assert.equal(waiting.last.errorClass, 'changed');
    assert.equal(waiting.last.id, waiting.coach.chat.at(-1).requestId);
    assert.equal(calls, 2);
  } finally {
    release();
    cfg.save({ providerOptions: {} });
    adapter.invoke = original;
  }
});

test('cadence is tied to this provider, edits preserve opt-ins, withdrawal clears pending state', async () => {
  const uid = 'settings-owner';
  writeState(root, uid, sampleState());
  const { request, send, settle } = client(uid);
  const first = await request();
  const scheduled = { ...settings, cadence: { weekly: { day: 1, time: '09:00' } }, cadenceFor: 'fixture|' };
  await send(first, 'settings', { settings: { ...scheduled, cadenceFor: 'someone-else|' } }, 409);
  const saved = await send(first, 'settings', { settings: scheduled });
  assert.deepEqual(saved.coach.cadence, scheduled.cadence);
  const again = await send(saved, 'settings', { settings: { ...scheduled, agree: false } });
  assert.equal(again.coach.chat.length, 1);
  await send(again, 'plan');
  const proposed = await settle();
  const dismissed = await send(proposed, 'dismiss');
  assert.equal(dismissed.coach.log.at(-1).dismissed, true);
  await send(dismissed, 'plan');
  const withdrawn = await send(await settle(), 'settings', { settings: { withdraw: true } });
  assert.equal(withdrawn.coach.cadence, 'off');
  assert.equal(withdrawn.consent, false);
  assert.equal(withdrawn.pending, null);
  await send(withdrawn, 'ask', { text: 'No consent' }, 403);
});
