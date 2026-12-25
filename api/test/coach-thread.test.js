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
