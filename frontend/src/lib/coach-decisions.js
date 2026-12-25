// Paired clients send a choice and the ID of the item they saw. The caller supplies
// the server's copy of that item and commits the draft only if this edit succeeds.
import {
  appendChat, appendLog, applyChangeSet, applyCreatedPlan, canRevert, changeMeaning,
  changeTitle, changeValues, decisionBody, logEntry, markStale, recordDebrief,
  recordDismissal, revertLast, validateProposal
} from './coach.js'
import { adaptLogEntry } from './coach-adapt.js'
import { withCustomExercises } from './exercises.ts'
import { queueOf } from './queue.ts'
import { scheduleModeOf } from './rotation.js'

export { appendChat, canRevert, CONSENT_VERSION, decisionBody, emptyCoach, hasConsent, planHash } from './coach.js'
export { stampChange } from './sync-merge.ts'
export { speedUnitOf } from './speed.js'

function scheduleOptions(s, bundle) {
  const rotation = scheduleModeOf(s) === 'rotation'
  const queue = queueOf(s)
  // A queue owned by an external planner must never be offered as a writable loop.
  const canSchedule = rotation
    ? !queue || !!s.rotation && queue.rotationId === s.rotation.id
    : Object.keys(bundle?.week || {}).length > 0
  return { rotation, canSchedule }
}

function describeChange(s, c) {
  const values = changeValues(c, s)
  return {
    ...c, title: changeTitle(c, s), beforeText: values?.before ?? '',
    afterText: values?.after ?? '', meaning: changeMeaning(c) || ''
  }
}

/** Use exactly the label, current values and stale checks the web review uses. */
export function presentProposal(s, p) {
  if (!p) return null
  if (p.kind === 'create' && !p.proposalId) return { ...p, ...scheduleOptions(s, p.bundle) }
  if (p.kind !== 'review') return { ...p }
  return withCustomExercises(s.customEx, () => {
    // History shows the decision as made. It isn't a new review of today's plan.
    if (Array.isArray(p.decisions)) return { ...p, decisions: p.decisions.map(c => describeChange(s, c)) }
    const marked = markStale(p, s)
    return { ...marked, changes: marked.changes.map(c => describeChange(s, c)) }
  })
}

function check(condition) {
  if (!condition) throw new Error('This Coach item needs to be reviewed again.')
}

function readAnswer(s, p) {
  check(typeof p.answer === 'string' && p.answer.trim())
  if (!(s.coach?.chat || []).some(m => m.role === 'coach' && m.pid === p.id)) {
    appendChat(s, {
      role: 'coach', kind: 'text', text: p.answer, pid: p.id,
      ...(Array.isArray(p.actions) && p.actions.length ? { actions: p.actions.slice(0, 6) } : {}),
      ...(Array.isArray(p.sources) && p.sources.length ? { sources: p.sources.slice(0, 8) } : {})
    })
  }
  return { id: p.id, accepted: ['ask'] }
}

/** Resolve only after the caller has persisted the log and its linked chat line. */
export function decideProposal(s, p, { decision, accepted, schedule } = {}) {
  check(typeof p?.id === 'string' && p.id.trim() && (!p.expiresAt || p.expiresAt > Date.now()))
  if (decision === 'read' && p.kind === 'ask') return readAnswer(s, p)
  check(!(s.coach?.log || []).some(entry => entry.proposalId === p.id))

  let ref, text, kind = 'applied'
  if (decision === 'import' && p.kind === 'create') {
    check(p.bundle && typeof schedule === 'boolean' && (!schedule || scheduleOptions(s, p.bundle).canSchedule))
    validateProposal(p)
    s.routines ??= []
    s.week ??= {}
    const result = applyCreatedPlan(s, p, { schedule })
    ref = result.logId
    text = result.rotation ? 'Plan imported. Your new rotation starts with the first routine.'
      : schedule ? 'Plan imported and your week updated.' : 'Routines imported. Your schedule is unchanged.'
  } else if (decision === 'apply' && p.kind === 'review') {
    // Recheck now, including the target of each individual edit. Reject a mixed
    // selection as a whole rather than applying a subset the person didn't approve.
    check(!p.bundle && Array.isArray(p.changes) && Array.isArray(accepted) && accepted.length)
    const marked = withCustomExercises(s.customEx, () => markStale(p, s))
    const usable = new Set(marked.changes.filter(c => c.status !== 'stale').map(c => c.id))
    check(new Set(marked.changes.map(c => c.id)).size === marked.changes.length)
    check(new Set(accepted).size === accepted.length && accepted.every(id => typeof id === 'string' && id && usable.has(id)))
    const result = withCustomExercises(s.customEx, () => applyChangeSet(s, marked, accepted))
    ref = result.logId
    text = result.applied === 1 ? 'Applied one change to your plan.' : `Applied ${result.applied} changes to your plan.`
  } else if (decision === 'dismiss' && ['create', 'review', 'adapt'].includes(p.kind)) {
    ref = p.kind === 'adapt' ? appendLog(s, adaptLogEntry(p, [], { dismissed: true })) : recordDismissal(s, p)
    text = p.kind === 'create' ? 'Plan discarded.' : 'Suggestions declined.'
    kind = 'dismissed'
  } else if (decision === 'keep' && p.kind === 'debrief') {
    ref = recordDebrief(s, p)
    kind = 'debrief'
    text = p.summary || 'Workout debrief saved.'
  } else {
    throw new Error('That choice does not apply to this Coach item.')
  }
  appendChat(s, { role: 'coach', kind, ref, text })
  return decisionBody(logEntry(s, ref))
}

export function undoCoach(s) {
  check(canRevert(s) && revertLast(s))
  appendChat(s, { role: 'coach', kind: 'reverted', text: 'Restored your plan to before the last Coach changes.' })
  return true
}
