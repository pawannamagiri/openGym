import { describe, it, expect } from 'vitest'
import { convertWeight, convertStateUnit } from './units.js'
import { storedTarget, viewTarget } from './ex-unit.js'
import { workoutVolume } from './history.ts'
import { inventoryFor, withPlatePairs } from './plates.ts'

describe('convertWeight', () => {
  it('rounds lb to a half and kg to a quarter', () => {
    expect(convertWeight(60, 'kg', 'lb')).toBe(132.5)
    expect(convertWeight(135, 'lb', 'kg')).toBe(61.25)
    expect(convertWeight(2.5, 'kg', 'lb')).toBe(5.5)
  })
  it('leaves the value alone for the same unit, nothing, or garbage', () => {
    expect(convertWeight(60, 'kg', 'kg')).toBe(60)
    expect(convertWeight(null, 'kg', 'lb')).toBe(null)
    expect(convertWeight('', 'kg', 'lb')).toBe('')
    expect(convertWeight('abc', 'kg', 'lb')).toBe('abc')
  })
  it('round-trips plate-loadable numbers', () => {
    for (const kg of [20, 42.5, 60, 100, 142.5]) {
      expect(convertWeight(convertWeight(kg, 'kg', 'lb'), 'lb', 'kg')).toBe(kg)
    }
  })
})

describe('convertStateUnit', () => {
  const S = {
    unit: 'kg', targetW: 80, bodyweight: [{ d: '2026-01-01', w: 82.4, t: 1 }],
    exWeights: { '0025': { w: 80, d: '2026-01-01' }, legacy: 100 }, barWeights: { '0025': 15 },
    routines: [{ id: 'r', ex: [{ id: '0025', sets: 3, reps: 5, weight: 80, inc: 2.5, warmup: [{ weight: 40, reps: 8 }] }, { id: 'plank', mode: 'time', sec: 30, inc: 5 }] }],
    workouts: [{ id: 'w', entries: [{ id: '0025', topW: 80, target: { weight: 80 }, planned: { sets: 3, reps: 5, weight: 80 }, sets: [{ w: 80, r: 5, done: true, drops: [{ w: 60, r: 5 }] }] }] }],
    active: { id: 'a', entries: [{ id: '0025', sets: [{ w: 82.5, r: 5, done: false }] }] },
    workoutView: 'list',
  }
  it('converts every stored weight and keeps everything else', () => {
    const out = convertStateUnit(S, 'lb')
    expect(out.unit).toBe('lb')
    expect(out.targetW).toBe(176.4)                 // body weight keeps its 0.1, see below
    expect(out.bodyweight[0]).toEqual({ d: '2026-01-01', w: 181.7, t: 1 })
    expect(out.exWeights['0025'].w).toBe(176.5)
    expect(out.exWeights.legacy).toBe(220.5)
    expect(out.barWeights['0025']).toBe(33)     // a custom 15 kg bar is the 33 lb bar
    expect(out.routines[0].ex[0]).toMatchObject({ weight: 176.5, inc: 5, warmup: [{ weight: 88, reps: 8 }] })
    expect(out.routines[0].ex[1]).toEqual({ id: 'plank', mode: 'time', sec: 30, inc: 5 })   // seconds stay seconds
    expect(out.workouts[0].entries[0]).toMatchObject({ topW: 176.5, target: { weight: 176.5 }, planned: { sets: 3, reps: 5, weight: 176.5 } })
    expect(out.workouts[0].entries[0].sets[0]).toMatchObject({ w: 176.5, done: true, drops: [{ w: 132.5, r: 5 }] })
    expect(out.active.entries[0].sets[0].w).toBe(182)
    expect(out.workoutView).toBe('list')
    expect(S.unit).toBe('kg')                       // the input is not mutated
    expect(S.workouts[0].entries[0].sets[0].w).toBe(80)
  })
  it('is a no-op for the unit already in use', () => {
    expect(convertStateUnit(S, 'kg')).toBe(S)
  })
  it('converts a pyramid’s weight per set, leaving a set at 0 at 0 (#445)', () => {
    const state = { ...S, routines: [{ id: 'r', ex: [{ id: '0025', sets: 3, reps: 12, weight: 0, pyramid: [12, 10, 8], pyramidWeight: [60, 0, 80] }] }] }
    expect(convertStateUnit(state, 'lb').routines[0].ex[0].pyramidWeight).toEqual([132.5, 0, 176.5])
  })
  // History rows, the detail header, the month calendar and the heatmap tooltips read the
  // cached `vol` and `bw` off the saved workout rather than summing sets, so a conversion that
  // skips them shows kg totals under an lb label (QA C11).
  it('converts each workout\'s cached volume and session body weight, and the active session\'s (QA C11)', () => {
    const drop = { id: '0025', sets: [{ w: 80, r: 5, done: true, type: 'dropset', drops: [{ w: 60, r: 5 }] }, { w: 40, r: 8, done: true, phase: 'warmup' }] }
    const state = { ...S,
      workouts: [{ id: 'w', vol: 700, bw: 82.4, entries: [drop] }, { id: 'x', entries: [] }],
      active: { ...S.active, bw: 82.4 } }
    const out = convertStateUnit(state, 'lb')
    // 176.5 × 5 plus the 132.5 × 5 drop, warm-up left out — what the converted set list adds up to.
    expect(out.workouts[0].vol).toBe(1545)
    expect(workoutVolume(out.workouts[0])).toBe(1545)
    expect(out.workouts[0].bw).toBe(181.7)
    expect(out.active.bw).toBe(181.7)
    // A workout that never had a cached volume does not grow one.
    expect(out.workouts[1]).not.toHaveProperty('vol')
    expect(state.workouts[0].vol).toBe(700)          // the input is not mutated
  })
  // Body weight is weighed in and edited at 0.1, not loaded on a bar: rounding it to plate steps
  // moved 22 of 24 weigh-ins on a kg → lb → kg round trip (QA C15). The goal weight is one too.
  it('keeps body weight at 0.1 resolution and brings a kg → lb → kg round trip home (QA C15)', () => {
    const state = { unit: 'kg', targetW: 77, bodyweight: [78.6, 82.1, 82.2, 81.8, 81.4].map((w, i) => ({ d: `2026-01-0${i + 1}`, w, t: i })),
      workouts: [{ id: 'w', bw: 78.6, entries: [] }], active: { id: 'a', bw: 78.6, entries: [] } }
    const lb = convertStateUnit(state, 'lb')
    expect(lb.bodyweight.map(b => b.w)).toEqual([173.3, 181, 181.2, 180.3, 179.5])
    expect(lb.targetW).toBe(169.8)
    const back = convertStateUnit(lb, 'kg')
    expect(back.bodyweight.map(b => b.w)).toEqual([78.6, 82.1, 82.2, 81.8, 81.4])
    expect(back.targetW).toBe(77)
    expect(back.workouts[0].bw).toBe(78.6)
    expect(back.active.bw).toBe(78.6)
  })
})

describe('convertStateUnit: Strideform routine sets', () => {
  const slot = (base, rows) => ({
    ...structuredClone(base), note: 'Keep me', rest: 55,
    strideformSets: { v: 1, unit: 'kg', base: structuredClone(base), rows, extra: { value: 42 } },
  })
  const holds = () => slot({ id: 'hold', mode: 'time', sets: 3, sec: 30, weight: 0, side: true },
    [30, 45, 90].map(sec => ({ sec, w: 0 })))
  const convert = (cfg, to = 'lb', exUnit) => convertStateUnit({
    unit: to === 'lb' ? 'kg' : 'lb', routines: [{ ex: [cfg] }], exUnit,
  }, to).routines[0].ex[0]

  it('keeps variable per-side holds valid through kg → lb → kg, even with no load', () => {
    const cfg = holds()
    const lb = convert(cfg)
    expect(lb).toEqual({ ...cfg, strideformSets: { ...cfg.strideformSets, unit: 'lb' } })
    expect(lb.strideformSets.rows.map(row => row.sec)).toEqual([30, 45, 90])
    expect(convert(lb, 'kg')).toEqual(holds())
    expect(cfg).toEqual(holds())
  })

  it('moves the base, pyramid and exact warm-up loads once, preserving row details and independent snapshots', () => {
    const cfg = slot({
      id: '0025', mode: 'reps', sets: 2, reps: 8, weight: 60, pyramid: [8, 'max'], pyramidWeight: [60, 80],
      warmup: 'own', warmupSets: 1, warmupRows: [{ wp: 67, r: 5 }],
    }, [{ w: 40, r: 5, phase: 'warmup' }, { w: 60, r: 8, rir: 2 }, { w: 80, r: 6, failure: true, rpe: 9, extra: 'keep' }])
    cfg.strideformSets.base.warmupRows = [{ r: 5, wp: 67 }] // different object key order after sync
    cfg.side = true // only affects timed holds
    const before = structuredClone(cfg)
    const lb = convert(cfg)
    expect(lb.strideformSets).toEqual({
      ...before.strideformSets, unit: 'lb',
      base: { ...before.strideformSets.base, weight: 132.5, pyramidWeight: [132.5, 176.5] },
      rows: [{ w: 88, r: 5, phase: 'warmup' }, { w: 132.5, r: 8, rir: 2 }, { w: 176.5, r: 6, failure: true, rpe: 9, extra: 'keep' }],
    })
    expect(convert(lb, 'kg')).toEqual(before)
    expect(cfg).toEqual(before)
    expect(lb.strideformSets.base.pyramidWeight).not.toBe(lb.pyramidWeight)
    expect(lb.strideformSets.base.warmupRows[0]).not.toBe(lb.warmupRows[0])
  })

  it('keeps cardio rows unweighted and converts carried loads without changing distance', () => {
    const run = slot({ id: 'run', mode: 'cardio', sets: 2, min: 3, speed: 10, km: 0.5 },
      [{ min: 3, speed: 10, km: 0.5 }, { min: 5, speed: 12, km: 1 }])
    expect(convert(run).strideformSets).toEqual({ ...run.strideformSets, unit: 'lb' })
    const carry = slot({ id: 'carry', mode: 'distance', sets: 2, m: 20, weight: 10 }, [{ m: 20, w: 10 }, { m: 30, w: 20 }])
    expect(convert(carry).strideformSets.rows).toEqual([{ m: 20, w: 22 }, { m: 30, w: 44 }])
  })

  it('uses the exercise pin for storage precision, leaving display and editing copies alone', () => {
    const cfg = slot({ id: 'hold', mode: 'time', sets: 2, sec: 30, weight: 20.4117 },
      [{ sec: 30, w: 20.4117 }, { sec: 60, w: 22.6796 }])
    cfg.side = false
    const S = { unit: 'kg', exUnit: { hold: { unit: 'lb' } } }
    const shown = viewTarget(S, 'hold', cfg)
    expect(shown.weight).toBe(45)
    expect(shown.strideformSets).toBe(cfg.strideformSets)
    expect(storedTarget(S, 'hold', shown, cfg)).toEqual(cfg)
    const lb = convert(cfg, 'lb', S.exUnit)
    expect(lb.strideformSets.base).toEqual({ ...cfg.strideformSets.base, weight: 45 })
    expect(lb.strideformSets.rows).toEqual([{ sec: 30, w: 45 }, { sec: 60, w: 50 }])
    expect(convert(lb, 'kg', S.exUnit)).toEqual(cfg)
    const kgPin = slot({ id: 'lift', mode: 'reps', sets: 1, weight: 35, reps: 5 }, [{ r: 5, w: 35 }])
    const exact = convert(kgPin, 'lb', { lift: 'kg' })
    expect(exact.strideformSets.base.weight).toBe(77.1618)
    expect(exact.strideformSets.rows[0].w).toBe(77.1618)
    expect(convert(exact, 'kg', { lift: 'kg' })).toEqual(kgPin)
  })

  it('never refreshes an edited prescription, including side changes and nested warm-up edits', () => {
    const cfg = holds()
    for (const edit of [{ sec: 40 }, { sets: 2 }, { side: false }, { weight: 20 }, { id: 'other' }, { warmupRows: [] }]) {
      expect(convert({ ...cfg, ...edit }).strideformSets).toBe(cfg.strideformSets)
    }
    delete cfg.strideformSets.base.side
    expect(convert(cfg).strideformSets).toBe(cfg.strideformSets)
    cfg.side = false
    cfg.warmupRows = [{ r: 4, wp: 40 }]
    cfg.strideformSets.base.warmupRows = [{ r: 5, wp: 40 }]
    expect(convert(cfg).strideformSets).toBe(cfg.strideformSets)
  })

  it('prevents an old destination-unit snapshot regaining validity, including after rounding', () => {
    const cfg = holds()
    cfg.strideformSets.unit = 'lb'
    expect(convert(cfg).strideformSets).toEqual({ ...cfg.strideformSets, base: null })
    expect(cfg.strideformSets.base.sec).toBe(30)
    const edited = holds()
    edited.weight = 10.03
    edited.strideformSets.base.weight = 10
    const back = convert(convert(edited), 'kg')
    expect(back.weight).toBe(10)
    expect(back.strideformSets.base).toBeNull()
    expect(edited.strideformSets.base.weight).toBe(10)
  })

  it('leaves unknown versions and malformed supplements untouched while converting the ordinary slot', () => {
    const cfg = slot({ id: 'lift', mode: 'reps', sets: 1, weight: 60, reps: 5 }, [{ r: 5, w: 60 }])
    const badRows = [null, [], [null], [[]], [{ done: false }], [{ w: 'oops' }], Array(201).fill({ r: 8 })]
    for (const patch of [{ v: 2 }, { unit: 'lb' }, { base: null }, ...badRows.map(rows => ({ rows }))]) {
      const saved = { ...cfg.strideformSets, ...patch }
      const lb = convert({ ...cfg, strideformSets: saved })
      expect(lb.weight).toBe(132.5)
      expect(lb.strideformSets).toBe(saved)
    }
  })
})

describe('convertStateUnit: bar weights', () => {
  // 0025 barbell bench press (barbell), 1344 an EZ-bar exercise, 1383 a sled (not a bar).
  const conv = (barWeights, from, to) => convertStateUnit({ unit: from, barWeights }, to).barWeights

  it('an override equal to the old default drops out, so the new default applies (45 lb IS the 20 kg bar)', () => {
    expect(conv({ '0025': 45 }, 'lb', 'kg')).toEqual({})
    expect(conv({ '0025': 20 }, 'kg', 'lb')).toEqual({})
    expect(conv({ 1344: 25 }, 'lb', 'kg')).toEqual({})        // EZ bar 25 lb ↔ 10 kg
    expect(conv({ 1344: 10 }, 'kg', 'lb')).toEqual({})
  })

  it('an explicit 0 ("no bar") stays 0', () => {
    expect(conv({ '0025': 0 }, 'lb', 'kg')).toEqual({ '0025': 0 })
    expect(conv({ '0025': 0 }, 'kg', 'lb')).toEqual({ '0025': 0 })
  })

  it('a custom bar converts like any weight, and drops out when it lands on the new default', () => {
    expect(conv({ '0025': 33 }, 'lb', 'kg')).toEqual({ '0025': 15 })      // women's bar
    expect(conv({ '0025': 15 }, 'kg', 'lb')).toEqual({ '0025': 33 })
    expect(conv({ '0025': 44 }, 'lb', 'kg')).toEqual({})                  // 44 lb → 20 kg = the kg default
    expect(conv({ 1383: 100 }, 'lb', 'kg')).toEqual({ 1383: 45.25 })      // a sled's own weight is not a bar
    expect(conv({ 'no-such-id': 45 }, 'lb', 'kg')).toEqual({ 'no-such-id': 20.5 })
  })

  it('junk in the map is dropped', () => {
    expect(conv({ '0025': '45', 1344: -1, 1383: null }, 'lb', 'kg')).toEqual({})
  })
})

describe('convertStateUnit: plate inventories', () => {
  // Plates are kept per unit (lib/plates.js): the switch hands the rows the new unit's list and
  // leaves the old one for the way back, rather than turning 45 lb plates into 20.5 kg ones.
  const home = { 45: 1, 35: 1, 25: 1, 10: 2, _ts: 50 }
  const S = { unit: 'lb', plates: { lb: home }, loadKind: { '0025': { kind: 'none', _ts: 40 } }, barWeights: { 1383: 100 } }

  it('each unit keeps its own list; the kg side starts from the standard kg set', () => {
    const kg = convertStateUnit(S, 'kg')
    expect(kg.plates).toEqual({ lb: home })
    expect(kg.loadKind).toEqual(S.loadKind)
    expect(inventoryFor(kg)).toEqual(inventoryFor({ unit: 'kg' }))
    expect(kg.barWeights).toEqual({ 1383: 45.25 })   // a sled's own weight is a weight and converts
    const back = convertStateUnit(kg, 'lb')
    expect(back.plates).toEqual({ lb: home })
    expect(inventoryFor(back)).toEqual([{ w: 45, n: 1 }, { w: 35, n: 1 }, { w: 25, n: 1 }, { w: 10, n: 2 }])
  })

  it('a kg list counted after the switch is the one the kg rows use, and the lb list survives it', () => {
    const kg = convertStateUnit(S, 'kg')
    kg.plates = withPlatePairs(kg, 20, 1, 60)
    expect(inventoryFor(kg).find(p => p.w === 20).n).toBe(1)
    const back = convertStateUnit(kg, 'lb')
    expect(back.plates.lb).toEqual(home)
    expect(back.plates.kg).toMatchObject({ 20: 1, _ts: 60 })
  })
})

// A training max (lib/training-max.ts) is a load like any other, and its step a step.
describe('convertStateUnit and a training max', () => {
  const S = (unit, slot, target) => ({
    unit, routines: [{ id: 'r', ex: [{ id: '0025', prog: 'wendler', ...slot }] }],
    workouts: [{ d: '2026-03-01', entries: [{ id: '0025', target: { id: '0025', prog: 'wendler', ...target }, planned: { sets: 3, tm: slot.tm, ...(slot.tmU ? { tmU: slot.tmU } : {}) }, sets: [{ w: 65, r: 5, done: true }] }] }],
  })
  it('converts the TM, its step and the row weights, and moves the TM’s unit along', () => {
    const out = convertStateUnit(S('kg', { tm: 100, tmU: 'kg', tmInc: 2.5 }, { tm: 102.5, tmU: 'kg', wk: 1, rowWeights: [70, 80, 90] }), 'lb')
    expect(out.routines[0].ex[0]).toMatchObject({ tm: 220.5, tmU: 'lb', tmInc: 5 })
    const e = out.workouts[0].entries[0]
    expect(e.target).toMatchObject({ tm: 226, tmU: 'lb', wk: 1, rowWeights: [154.5, 176.5, 198.5] })
    expect(e.planned).toMatchObject({ tm: 220.5, tmU: 'lb' })
  })
  it('a TM without a unit stays without one', () => {
    const out = convertStateUnit(S('kg', { tm: 100 }, { tm: 100, wk: 0 }), 'lb')
    expect(out.routines[0].ex[0].tm).toBe(220.5)
    expect(out.routines[0].ex[0].tmU).toBeUndefined()
  })
  it('puts right a TM an older app left in the old unit before converting it', () => {
    // An older app switched kg → lb and left tm: 100 and tmU: 'kg'. Switching back to kg finds it.
    const out = convertStateUnit(S('lb', { tm: 100, tmU: 'kg', tmInc: 2.5 }, { tm: 100, tmU: 'kg', wk: 0 }), 'kg')
    expect(out.routines[0].ex[0]).toMatchObject({ tm: 100, tmU: 'kg', tmInc: 2.5 })
    expect(out.workouts[0].entries[0].target).toMatchObject({ tm: 100, tmU: 'kg' })
  })
  it('leaves every config without a TM exactly as before', () => {
    const plain = { unit: 'kg', routines: [{ id: 'r', ex: [{ id: '0025', sets: 3, reps: 5, weight: 60 }] }], workouts: [] }
    expect(convertStateUnit(plain, 'lb').routines[0].ex[0]).toEqual({ id: '0025', sets: 3, reps: 5, weight: 132.5 })
  })
})
