import { describe, expect, it } from 'vitest'
import {
  canRevert, decideProposal, decisionBody, emptyCoach, planHash, presentProposal, stampChange, undoCoach
} from './coach-decisions.js'
import { EXIDX, registerCustom } from './exercises.ts'

const profile = () => ({
  coach: emptyCoach(), unit: 'kg', dayPlan: { '2999-01-01': 'r' }, week: { 1: ['r'] },
  workouts: [{ id: 'logged' }], customEx: [],
  routines: [{ id: 'r', name: 'Original', ex: [{ id: '0001', mode: 'reps', sets: 3, reps: 8 }] }]
})
const plan = () => ({
  kind: 'create', id: 'proposal', summary: 'New week',
  bundle: { name: 'Strength', week: { 2: 'new' }, routines: [
    { id: 'new', name: 'New routine', ex: [{ id: '0002', sets: 2, mode: 'reps', reps: 10 }] }
  ] }
})
const review = s => ({
  kind: 'review', id: 'review', planHash: planHash(s),
  changes: [
    { id: 'a', type: 'sets', target: { routineId: 'r', exId: '0001' }, before: 3, after: 4, why: 'Volume' },
    { id: 'b', type: 'reps', target: { routineId: 'r', exId: '0001' }, before: 8, after: 6, why: 'Strength' }
  ]
})

describe('paired Coach decisions', () => {
  it('imports only once, writes the same receipt as the web app and undoes the week without touching logged sessions', () => {
    const s = profile(), original = structuredClone(s), p = plan()
    expect(presentProposal(s, p)).toMatchObject({ rotation: false, canSchedule: true })
    const choice = { decision: 'import', schedule: true }
    const receipt = decideProposal(s, p, choice)
    expect(receipt).toEqual({ id: p.id, accepted: ['plan'] })
    expect(receipt).toEqual(decisionBody(s.coach.log[0]))
    expect(s.coach.chat[0]).toMatchObject({ role: 'coach', kind: 'applied', ref: s.coach.log[0].id })
    expect(s.week).toEqual({ 2: [s.routines[1].id] })
    expect(s.dayPlan).toEqual({})
    expect(() => decideProposal(s, p, choice)).toThrow()
    expect(s.routines).toHaveLength(2)
    const applied = structuredClone(s)
    const at = stampChange(original, applied)
    expect(applied.routines[1]._ts).toBe(at)
    expect(canRevert(s)).toBe(true)
    s.workouts.push({ id: 'later' })
    expect(undoCoach(s)).toBe(true)
    expect(s.coach.chat.at(-1).kind).toBe('reverted')
    expect(s.routines).toEqual(original.routines)
    expect(s.week).toEqual(original.week)
    expect(s.dayPlan).toEqual(original.dayPlan)
    expect(s.workouts).toEqual([...original.workouts, { id: 'later' }])
    expect(() => undoCoach(s)).toThrow()
  })

  it('requires an explicit scheduling choice and protects the week for routines with no assigned days', () => {
    const s = profile(), p = plan()
    p.bundle.week = {}
    expect(presentProposal(s, p).canSchedule).toBe(false)
    for (const schedule of [undefined, 'false', true]) {
      expect(() => decideProposal(s, p, { decision: 'import', schedule })).toThrow()
      expect(s).toEqual(profile())
    }
    decideProposal(s, p, { decision: 'import', schedule: false })
    expect(s.week).toEqual(profile().week)
    expect(s.dayPlan).toEqual(profile().dayPlan)
  })

  it('replaces a rotation on request, but never offers to replace a planner-owned queue', () => {
    const s = profile(), p = plan()
    s.scheduleMode = 'rotation'
    s.rotation = { id: 'rot', sequence: ['r'], at: 0 }
    s.queue = { rotationId: 'rot', ids: ['r'], since: 1 }
    expect(presentProposal(s, p)).toMatchObject({ rotation: true, canSchedule: true })
    decideProposal(s, p, { decision: 'import', schedule: true })
    expect(s.rotation.sequence).toEqual([s.routines[1].id])
    expect(s.queue.ids).toEqual(s.rotation.sequence)
    const history = s.coach.log.at(-1)
    expect(presentProposal(profile(), history)).toEqual(history)
    expect(history).toMatchObject({ rotation: true, scheduled: true })
    undoCoach(s)
    expect(s.rotation.sequence).toEqual(['r'])
    expect(s.queue.ids).toEqual(['r'])
    delete s.queue.rotationId
    const next = { ...p, id: 'later' }
    expect(presentProposal(s, next).canSchedule).toBe(false)
    expect(() => decideProposal(s, next, { decision: 'import', schedule: true })).toThrow()
  })

  it('displays and rechecks each change, refusing a partly stale selection without partial edits', () => {
    const s = profile(), p = review(s), original = structuredClone(p)
    const a = presentProposal(s, p).changes[0]
    expect(a).toMatchObject({ beforeText: '3', afterText: '4', status: 'proposed', meaning: '' })
    expect(a.title).toContain('sets')
    // Another device made an edit between preview and confirmation.
    s.routines[0].ex[0].reps = 12
    const view = presentProposal(s, p)
    expect(view.planMoved).toBe(true)
    expect(view.changes[1].status).toBe('stale')
    const current = structuredClone(s)
    for (const accepted of [[], ['a', 'b'], ['a', 'a'], ['missing'], null]) {
      expect(() => decideProposal(s, p, { decision: 'apply', accepted })).toThrow()
      expect(s).toEqual(current)
    }
    expect(decideProposal(s, p, { decision: 'apply', accepted: ['a'] })).toEqual({
      id: p.id, accepted: ['a'], rejected: ['b']
    })
    expect(p).toEqual(original)
    expect(s.routines[0].ex[0]).toMatchObject({ sets: 4, reps: 12 })
    const history = presentProposal(s, s.coach.log.at(-1))
    expect(history.decisions.map(c => c.status)).toEqual(['accepted', 'stale'])
    expect(history.decisions[0].title).toBe(a.title)
    undoCoach(s)
    expect(s.routines).toEqual(current.routines)
  })

  it('scopes exercise names to the profile, including when a review fails', () => {
    const s = profile(), p = review(s)
    p.changes[0].target.exId = 'own'
    registerCustom([{ id: 'outer', n: 'Other session', custom: true }])
    try {
      for (const name of ['Arch', 'Lift']) {
        s.customEx = [{ id: 'own', n: name, custom: true }, { id: '__proto__', n: 'ignored' }]
        expect(presentProposal(s, p).changes[0].title).toContain(name)
        expect(() => presentProposal(s, { kind: 'review', changes: [null] })).toThrow()
        expect(EXIDX.own).toBeUndefined()
        expect(EXIDX.outer.n).toBe('Other session')
        expect(Object.getPrototypeOf(EXIDX)).toBe(Object.prototype)
      }
    } finally { registerCustom([]) }
  })

  it('keeps an answer, its actions and sources exactly once without resolving its previous plan', () => {
    const s = profile()
    const p = { kind: 'ask', id: 'answer', answer: 'An explanation.', prev: plan(),
      actions: [{ type: 'note', text: 'Optional' }], sources: [{ url: 'https://example.org' }] }
    for (let i = 0; i < 2; i++) {
      expect(decideProposal(s, p, { decision: 'read' })).toEqual({ id: p.id, accepted: ['ask'] })
    }
    expect(s.coach.chat).toHaveLength(1)
    expect(s.coach.chat[0]).toMatchObject({ pid: p.id, text: p.answer, actions: p.actions, sources: p.sources })
    expect(s.coach.log).toEqual([])
    expect(s.routines).toEqual(profile().routines)
    expect(() => decideProposal(s, p.prev, { decision: 'read' })).toThrow()
  })

  it('logs dismissals and debriefs without changing the plan', () => {
    const s = profile()
    const adapt = { id: 'adapt', kind: 'adapt', changes: [] }
    for (const p of [plan(), review(s), adapt]) {
      expect(decideProposal(s, p, { decision: 'dismiss' })).toEqual({ id: p.id, dismissed: true })
      expect(s.coach.log.at(-1)).toMatchObject({ kind: p.kind, dismissed: true })
      expect(s.coach.chat.at(-1).ref).toBe(s.coach.log.at(-1).id)
    }
    const p = { id: 'last', kind: 'debrief', summary: 'Finished.', score: 7 }
    expect(decideProposal(s, p, { decision: 'keep' })).toEqual({ id: p.id, accepted: ['debrief'] })
    expect(s.coach.log.at(-1)).toMatchObject({ summary: p.summary, score: 7 })
    expect(s.routines).toEqual(profile().routines)
    expect(canRevert(s)).toBe(false)
  })

  it('refuses absent, expired and mismatched decisions', () => {
    const s = profile()
    for (const p of [null, { ...plan(), id: '' }, { ...plan(), expiresAt: 1 }, review(s)]) {
      expect(() => decideProposal(s, p, { decision: 'import', schedule: false })).toThrow()
    }
    expect(s).toEqual(profile())
  })
})
