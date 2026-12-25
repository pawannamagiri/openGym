/* The paired app's native conversation. The server reads the authoritative proposal,
 * applies the same pure edits as the web client, and commits through the normal
 * profile writer. No proposed exercises, changes or trusted message text come back
 * from the app as editable objects. Only choices, comments and IDs cross that line. */
import { isDeepStrictEqual } from 'node:util';
import * as jobs from './jobs.js';
import * as config from './config.js';
import { DATA_CATEGORIES, shareOf } from './core/categories.js';
import { MAX_DEMO_IDS, validDemoIds } from './core/library.js';
import { cadenceTarget } from './cadence.js';
import { baseUrlFor } from './core/providers.js';

const record = x => x && typeof x === 'object' && !Array.isArray(x);
const list = a => Array.isArray(a) ? a : [];
const short = (v, limit) => typeof v === 'string' && v.length <= limit;
const integer = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const choices = new Set(['read', 'keep', 'apply', 'import', 'dismiss']);
const prompts = new Set(['ask', 'plan', 'refine', 'review', 'debrief']);

class Refusal extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}
function check(ok, code = 'invalid', status = 400) {
  if (!ok) throw new Refusal(code, status);
}
const unchanged = ok => check(ok, 'changed', 409);

export function disclosure(cfg = config.load()) {
  let host = null;
  try { host = new URL(baseUrlFor(cfg.provider, cfg)).host || null; } catch { /* no endpoint */ }
  return { provider: cfg.provider, providerLabel: config.providerMeta(cfg).label, host, categories: DATA_CATEGORIES, version: 1 };
}

function updateSettings(s, form, cfg, lib) {
  const c = s.coach ??= lib.emptyCoach();
  check(record(form));
  if (form.withdraw === true) {
    c.consent = null;
    c.cadence = 'off';
    c.web = false;
    delete c.cadenceFor;
    return;
  }
  const { profile: p, share, web, cadence } = form;
  check(form.agree === true || lib.hasConsent(s), 'consent', 403);
  check(record(p) && ['strength', 'muscle', 'general', 'fatloss', 'endurance'].includes(p.goal));
  check(['new', 'regular', 'returning'].includes(p.experience));
  check(integer(p.daysPerWeek, 1, 7) && integer(p.sessionMin, 10, 235));
  check(Array.isArray(p.preferredDays) && p.preferredDays.length <= 7 && p.preferredDays.every(d => integer(d, 0, 6)));
  check(Array.isArray(p.equipment) && p.equipment.length <= 64 && p.equipment.every(e => short(e, 80)));
  for (const [key, limit] of Object.entries({ limitations: 600, likes: 300, dislikes: 300, notes: 600 })) {
    check(short(p[key] ?? '', limit));
  }
  check(record(share) && ['records', 'measurements', 'health'].every(k => typeof share[k] === 'boolean'));
  check(typeof web === 'boolean' && (!web || (cfg.web && config.providerMeta(cfg).web)));
  if (cadence === 'off') {
    c.cadence = 'off';
    delete c.cadenceFor;
  } else {
    unchanged(form.cadenceFor === cadenceTarget(cfg));
    if (cadence?.weekly) {
      const { day, time } = cadence.weekly;
      check(integer(day, 0, 6) && short(time, 5) && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time));
      c.cadence = { weekly: { day, time } };
    } else {
      check([3, 4, 5, 6, 8, 10].includes(cadence?.everyWorkouts));
      c.cadence = { everyWorkouts: cadence.everyWorkouts };
    }
    c.cadenceFor = form.cadenceFor;
  }
  c.profile = { ...c.profile, goal: p.goal, experience: p.experience, daysPerWeek: p.daysPerWeek,
    preferredDays: [...new Set(p.preferredDays)].sort(), equipment: [...new Set(p.equipment)], sessionMin: p.sessionMin,
    limitations: p.limitations ?? '', notes: p.notes ?? '', likes: p.likes ?? '', dislikes: p.dislikes ?? '' };
  c.share = { ...c.share, records: share.records, measurements: share.measurements, health: share.health };
  c.web = web;
  if (form.agree === true) c.consent = { agreedAt: new Date().toISOString(), version: lib.CONSENT_VERSION };
  if (!list(c.chat).some(m => m?.kind === 'intake')) lib.appendChat(s, { role: 'user', kind: 'intake' });
}

function promptFor(s, pending, body, max) {
  const { action, text, workoutId } = body;
  const msg = typeof text === 'string' ? text.trim() : '';
  check(msg.length <= max, 'length');
  if (action === 'ask') {
    check(msg.length > 0);
    return { kind: 'ask', note: msg, readOnly: !!pending, proposalId: pending?.id || null };
  }
  if (action === 'refine') {
    check(msg.length > 0);
    unchanged(pending?.kind === 'create');
    return { kind: 'create', refine: msg, proposalId: pending.id, intake: s.coach.profile };
  }
  unchanged(!pending);
  if (action === 'plan') return { kind: 'create', intake: s.coach.profile };
  if (action === 'review') return { kind: 'review', note: msg || null };
  check(action === 'debrief' && short(workoutId, 128) && workoutId);
  const matching = list(s.workouts).filter(w => w?.id === workoutId);
  check(matching.length === 1 && matching[0].d);
  return { kind: 'debrief', workoutId };
}

function displayText(body) {
  return body.text?.trim() || ({
    plan: 'Build a plan from my answers.',
    review: 'Review my training and suggest changes.',
    debrief: 'Review my last workout.'
  })[body.action];
}

function view(uid, s, cfg, lib) {
  const c = s.coach || lib.emptyCoach();
  const status = jobs.status(uid);
  const p = status.pending;
  const pending = p && {
    ...lib.presentProposal(s, p), unit: s.unit || 'kg', speedUnit: lib.speedUnitOf(s)
  };
  // The nested plan stays in the server queue until the answer is saved.
  if (pending) delete pending.prev;
  const { profile, chat, log, cadence, share, web, cadenceFor } = c;
  return {
    version: 1, userID: uid, revision: s._rev || 0, writeID: s._wid || null,
    disclosure: disclosure(cfg), maxMessageLen: cfg.maxMessageLen, exactWorkoutDebrief: true, maxDemoIds: MAX_DEMO_IDS,
    consent: lib.hasConsent(s), canUndo: lib.canRevert(s),
    webAvailable: !!(cfg.web && config.providerMeta(cfg).web), community: !!cfg.community,
    coach: {
      profile, chat, log: list(log).map(entry => lib.presentProposal(s, entry)), cadence,
      share: lib.hasConsent(s) ? shareOf(s) : share, web, cadenceFor, reviewTimeZone: s.reminder?.tz || 'UTC'
    },
    ...status, pending
  };
}

// The optional shared library lives beside api/ in a full checkout or Compose build.
// A standalone API image remains usable for older clients and web-only deployments.
let library;
async function helpers() {
  library ??= import('../../frontend/src/lib/coach-decisions.js').catch(e => {
    if (e.code === 'ERR_MODULE_NOT_FOUND') return null;
    throw e;
  });
  return library;
}

function apply(uid, original, body, cfg, lib, write) {
  check(record(body) && typeof body.action === 'string');
  unchanged(body.revision === (original._rev || 0) && (body.writeID ?? null) === (original._wid || null));
  const { pending, job, last } = jobs.status(uid);
  const action = body.action;
  const withdrawing = action === 'settings' && body.settings?.withdraw === true;
  if (!withdrawing) {
    check(!job, 'busy', 409);
    check(isDeepStrictEqual(body.disclosure, disclosure(cfg)), 'provider-changed', 409);
  }
  unchanged((body.pendingId ?? null) === (pending?.id ?? null));
  if (action !== 'settings') check(lib.hasConsent(original) && original.coach?.profile, 'consent', 403);
  const s = structuredClone(original);
  let resolve = null, opts = null;
  if (action === 'settings') {
    updateSettings(s, body.settings, cfg, lib);
  } else if (choices.has(action)) {
    unchanged(pending && pending.id === body.pendingId);
    const existing = list(s.coach.log).find(e => e?.kind !== 'revert' && e?.proposalId === pending.id);
    if (existing) {
      // If the profile commit succeeded but the queue write did not, replay only
      // the already recorded decision. Never import its routines a second time.
      jobs.resolvePending(uid, lib.decisionBody(existing));
      return;
    }
    try {
      resolve = lib.decideProposal(s, pending, {
        decision: action, schedule: body.schedule, accepted: body.accepted
      });
    } catch { throw new Refusal('invalid-decision', 409); }
    unchanged(resolve?.id === pending.id);
  } else if (action === 'undo') {
    unchanged(!pending && lib.canRevert(s));
    lib.undoCoach(s);
  } else if (action === 'remember') {
    const msg = list(s.coach.chat).find(m => m?.role === 'coach' && m.id === body.messageId);
    const item = list(msg?.actions)[body.index];
    check(integer(body.index, 0, 7) && item?.type === 'note' && !item.saved && short(item.text, 300));
    const current = String(s.coach.profile.notes || '').trim();
    const notes = [current, item.text].filter(Boolean).join('\n');
    check(notes.length <= 600, 'notes-full', 409);
    s.coach.profile.notes = notes;
    item.saved = true;
  } else if (action === 'outcome') {
    unchanged(last && last.id === body.jobId && ['failed', 'nochange'].includes(last.outcome));
    if (list(s.coach.chat).some(m => m?.pid === last.id)) return;
    const failed = last.outcome === 'failed';
    const fallback = last.errorClass === 'changed'
      ? 'The workout, proposal or sharing settings changed. Review them before trying again.'
      : 'Coach could not finish that request. Please try again.';
    lib.appendChat(s, { role: 'coach', pid: last.id, kind: failed ? 'error' : 'nochange',
      text: failed ? last.message || fallback
        : last.reading || 'I would keep your plan as it is for now.' });
  } else {
    check(prompts.has(action) && (body.text == null || typeof body.text === 'string'));
    opts = { ...promptFor(s, pending, body, cfg.maxMessageLen), lang: 'en' };
    if (body.demoIds !== undefined) {
      check(['plan', 'refine', 'review'].includes(action) && validDemoIds(body.demoIds));
      opts.demoIds = body.demoIds;
    }
    lib.appendChat(s, { role: 'user', kind: 'text', text: displayText(body) });
  }

  s._ts = lib.stampChange(original, s);
  // Leave room for ancestry and edit stamps. Check before charging a provider request.
  check(Buffer.byteLength(JSON.stringify(s)) < 5 * 1024 * 1024 - 16384, 'too-large', 413);
  if (opts) {
    jobs.enqueue(uid, opts, id => {
      // A relaunched phone can identify a failure or a no-change answer even
      // if the request finished while the app was closed.
      s.coach.chat.at(-1).requestId = id;
      write(uid, original, s);
    });
    return;
  }
  write(uid, original, s);
  // Resolve only after the profile and its history have been durably saved.
  if (resolve) jobs.resolvePending(uid, resolve);
  if (withdrawing) jobs.clearUser(uid);
}

export async function threadRequest(uid, body, state, respond) {
  const lib = await helpers();
  if (!lib || !state) return respond(501, { code: 'unsupported' });
  try {
    const cfg = config.load();
    check(config.isEnabled() && config.isConnected(), 'off', 503);
    const read = () => state.read(uid) || { routines: [], workouts: [], week: {} };
    if (body !== undefined) apply(uid, read(), body, cfg, lib, state.write);
    return respond(200, view(uid, read(), cfg, lib));
  } catch (e) {
    if (e instanceof Refusal) return respond(e.status, { code: e.code });
    throw e;
  }
}
