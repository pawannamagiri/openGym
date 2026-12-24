// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { CATALOGUE, EXIDX, canonicalExId, registerCustom } from './exercises.ts'
import { MUSCLE_NAME } from './muscles.ts'
import { defaultConfig } from './history/new-exercise.ts'
import { modeOf } from './history/modes.ts'
import extras from './talktofit-custom.json'
import mapping from './talktofit-map.json'
import { customDemo, customMotion, dependencies, findMotions, motionCatalog, motionOf, planMotions, savedDemos, savePlan } from './talktofit.ts'
import { Library, readClip, Skin } from '../../vendor/talktofit'
import { Asset } from '../../vendor/talktofit/asset.ts'

const row = {
  id: 'barbell-bench-press', name: 'Barbell Bench Press',
  muscles: [{ name: 'Chest', share: 1 }],
  mistakes: [{ id: 'elbows', region: 'elbow', label: 'Elbows flare' }],
}
const signal = () => new AbortController().signal
afterEach(() => vi.unstubAllGlobals())

describe('3D exercise links', () => {
  it('maps only real, canonical openGym ids to safe filenames', () => {
    expect(Object.keys(mapping).length).toBeGreaterThan(400)
    for (const [id, slug] of Object.entries(mapping)) {
      expect(EXIDX[id]?.id).toBe(id)
      expect(canonicalExId(id)).toBe(id)
      expect(slug).toMatch(/^[a-z0-9-]+$/)
      expect(motionOf(EXIDX[id])).toBe(slug)
    }
  })

  it('resolves drawing aliases and never guesses from names, custom entries or missing exercises', () => {
    expect(motionOf({ id: '1066' })).toBe(mapping['3359'])
    expect(motionOf({ id: '0860' })).toBe('cable-tricep-kickback')
    expect(motionOf({ id: '0025', custom: true })).toBeUndefined()
    expect(motionOf({ id: '0025', missing: true })).toBeUndefined()
    expect(motionOf({ id: '1323' })).toBeUndefined()
    expect(motionOf({ id: 'constructor', n: 'Barbell Bench Press' })).toBeUndefined()
    expect(motionOf(null)).toBeUndefined()
  })

  it('gathers each mapped routine and active exercise once without changing entries', () => {
    const state = {
      routines: [{ ex: [{ id: '0025' }, { id: '1323' }, { id: '1066' }] }, { ex: [{ id: '3359' }] }],
      active: { entries: [{ id: '0025' }, { id: '0043' }] },
    }
    const before = structuredClone(state)
    expect([...planMotions(state)]).toEqual([row.id, mapping['3359'], 'barbell-squat'])
    expect(state).toEqual(before)
    expect(planMotions({}).size).toBe(0)
  })
})

describe('the shared custom gallery', () => {
  const motion = { ...row, id: 'rkc-plank', name: 'RKC Plank' }
  const id = 'custom_ttf_rkc-plank'

  it('uses openGym metadata and the same mode in a fresh routine for every extra clip', () => {
    const equipment = new Set(CATALOGUE.map(e => e.eq))
    const areas = new Set(CATALOGUE.map(e => e.bp))
    const linked = new Set(Object.values(mapping))
    expect(Object.keys(extras)).toHaveLength(251)
    const own = Object.entries(extras).map(([slug, meta]) => {
      expect(linked.has(slug)).toBe(false)
      expect(equipment.has(meta.eq)).toBe(true)
      expect(areas.has(meta.bp)).toBe(true)
      expect(Object.hasOwn(MUSCLE_NAME, meta.tg)).toBe(true)
      const made = customDemo({}, { id: slug, name: slug })
      expect(made).toMatchObject({ ...meta, id: 'custom_ttf_' + slug, custom: true, mv: 2, primaries: [meta.tg] })
      expect(motionOf(made)).toBe(slug)
      expect(customMotion(made.id)).toBe(slug)
      return made
    })
    registerCustom(own)
    try {
      for (const ex of own) expect(modeOf({ ...defaultConfig(ex.id), id: ex.id }), ex.id).toBe(ex.mode)
    } finally { registerCustom([]) }
    expect(extras['kettlebell-suitcase-carry'].mode).toBe('distance')
    expect(extras['rkc-plank'].mode).toBe('time')
    expect(extras['side-plank-lateral-raise'].mode).toBe('reps')
    expect(extras['freestyle-swim'].mode).toBe('cardio')
    expect(extras['long-run'].mode).toBe('cardio')
  })

  it('rejects unlisted, mapped and missing custom IDs regardless of their name', () => {
    for (const key of ['c123', 'custom_ttf_', 'custom_ttf_constructor', 'custom_ttf_barbell-bench-press', 'custom_ttf_../rkc-plank']) {
      expect(motionOf({ id: key, custom: true, n: 'RKC Plank' })).toBeUndefined()
    }
    expect(customDemo({}, row)).toBeUndefined()
    expect(customDemo({}, { ...row, id: '../not-listed' })).toBeUndefined()
    expect(motionOf({ id, custom: true, missing: true })).toBeUndefined()
  })

  it('includes saved studio items in plan downloads, preserves renamed entries and skips removals', () => {
    const edited = { id, custom: true, n: 'My hard hold', eq: 'weighted', _ts: 20 }
    const state = { customEx: [edited], routines: [{ ex: [{ id }] }], active: { entries: [{ id }] } }
    expect([...planMotions(state)]).toEqual(['rkc-plank'])
    expect([...planMotions({ ...state, routines: [] })]).toEqual(['rkc-plank'])
    expect(findMotions([motion], 'hard hold', undefined, savedDemos(state))).toEqual([motion])
    expect(customDemo(state, motion)).toBeUndefined()
    expect(savedDemos(state).get(motion.id)).toBe(edited)
    expect(planMotions({ ...state, customEx: [] }).size).toBe(0)
    expect(planMotions({ ...state, deleted: { customEx: { [id]: 21 } } }).size).toBe(0)
    expect(planMotions({ ...state, deleted: { customEx: { [id]: 19 } } }).size).toBe(1)
    const merged = { ...state, customEx: [], exMerged: { [id]: { into: '0025' } } }
    expect(customDemo(merged, motion)).toBeUndefined()
    expect(planMotions(merged).size).toBe(0)
  })

  it('uses the same stable ID with a unique name on a collision, without editing an unrelated custom', () => {
    const prior = { id: 'c1', custom: true, n: 'rkc plank' }
    const state = { customEx: [prior] }
    expect(customDemo(state, motion)).toMatchObject({ id, n: 'RKC Plank 2' })
    expect(state.customEx).toEqual([{ id: 'c1', custom: true, n: 'rkc plank' }])
  })
})

describe('3D library', () => {
  it('accepts the catalogue including unmapped demos, searchable by name or muscle', async () => {
    const rows = [row, { ...row, id: 'another-motion', name: 'One-arm Push-up' }]
    const get = vi.fn(async () => Response.json(rows))
    vi.stubGlobal('fetch', get)
    const abort = signal()
    const parsed = await motionCatalog(abort)
    expect(get).toHaveBeenCalledWith('./talktofit/v2/catalog.json', { signal: abort, redirect: 'error' })
    expect(findMotions(parsed, 'CHest')).toEqual(rows)
    expect(findMotions(parsed, 'press bench')).toEqual([row])
    expect(findMotions(parsed, 'pushup')).toEqual([rows[1]])
    expect(findMotions(parsed, 'One arm (push-up)')).toEqual([rows[1]])
    expect(findMotions(parsed, 'Brust', () => 'Brust')).toEqual(rows)
  })

  it.each([
    ['duplicate', [row, row]], ['invalid filename', [{ ...row, id: '../../api' }]],
    ['invalid share', [{ ...row, muscles: [{ name: 'Chest', share: 2 }] }]],
    ['missing mistakes', [{ ...row, mistakes: null }]], ['empty', []], ['wrong type', {}],
  ])('rejects a damaged catalogue (%s)', async (_, rows) => {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json(rows)))
    await expect(motionCatalog(signal())).rejects.toThrow('Invalid TalktoFit')
  })

  it('keeps rig and machine names from a clip inside their own asset directories', () => {
    const get = vi.fn()
    vi.stubGlobal('fetch', get)
    const library = new Library('./talktofit/v2')
    expect(() => library.rig('../../../api')).toThrow()
    expect(() => library.equipment('https://example.invalid')).toThrow()
    expect(get).not.toHaveBeenCalled()
  })

  it('rejects an absent mount and proxy fallback pages', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response('<html>', { headers: { 'content-type': 'text/html' } })))
    await expect(motionCatalog(signal())).rejects.toThrow('unavailable')
    await expect(motionCatalog(signal())).rejects.toThrow('unavailable')
  })
})

// A tiny TTF1 header, no external assets required. Real data is checked below.
function clip() {
  const bytes = new Uint8Array(80)
  bytes.fill(32)
  bytes.set([0x54, 0x54, 0x46, 0x31, 64, 0, 0, 0])
  bytes.set(new TextEncoder().encode('{"rig":"body","prop":"bar","stationary":"bench"}'), 8)
  return bytes
}

describe('offline 3D downloads', () => {
  it('includes the skin, complete rig and equipment for a machine, once per part', () => {
    expect(dependencies({ rig: 'human', stationary: 'base', pieces: [['base'], ['seat']], rigid: ['arm', 'arm'] }, 'male')).toEqual([
      'skins/male.jpg', 'rigs/human.json', 'rigs/human.bin', 'equipment/base.json', 'equipment/base.bin',
      'equipment/seat.json', 'equipment/seat.bin', 'equipment/arm.json', 'equipment/arm.bin',
    ])
    expect(() => dependencies({ rig: '../secret' }, 'male')).toThrow()
    expect(() => dependencies({ rig: 'body', rigid: ['../secret'] }, 'male')).toThrow()
  })

  it('deduplicates dependencies across a plan, verifies cache writes and reports progress', async () => {
    const fetch = vi.fn(async () => new Response(clip()))
    const match = vi.fn(async () => new Response('cached'))
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('caches', { match })
    const progress = vi.fn()
    const abort = signal()
    await savePlan(new Set(['x', 'y']), 'female', abort, progress)
    const files = fetch.mock.calls.map(call => call[0])
    expect(files).toEqual([
      'catalog.json', 'clips/x-female.bin', 'skins/female.jpg', 'rigs/body.json', 'rigs/body.bin',
      'equipment/bar.json', 'equipment/bar.bin', 'equipment/bench.json', 'equipment/bench.bin', 'clips/y-female.bin',
    ].map(file => './talktofit/v2/' + file))
    expect(match.mock.calls.flat()).toEqual(files)
    expect(fetch.mock.calls.every(([, options]) => options.signal === abort)).toBe(true)
    expect(progress.mock.calls).toEqual([[1], [2]])
  })

  it('refuses to say saved after a cache failure or abort', async () => {
    vi.stubGlobal('fetch', async () => new Response(clip()))
    vi.stubGlobal('caches', { match: async () => undefined })
    await expect(savePlan(new Set(['x']), 'female', signal(), vi.fn())).rejects.toThrow('Not cached')
    vi.stubGlobal('caches', { match: async () => new Response('cached') })
    const controller = new AbortController()
    await expect(savePlan(new Set(['x']), 'male', controller.signal, () => controller.abort())).rejects.toThrow('Not cached')
  })
})

// Set TALKTOFIT_DATA to the mounted v2 directory to include the complete
// integration check. An ordinary checkout doesn't need to download the data.
if (process.env.TALKTOFIT_DATA) {
  it('resolves every mapped slug and poses every v2 clip with its real rig and equipment', async () => {
    const root = process.env.TALKTOFIT_DATA
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(readFileSync(join(root, 'catalog.json')))))
    const rows = await motionCatalog(signal())
    const ids = new Set(rows.map(m => m.id))
    expect(ids.size).toBe(680)
    expect(new Set([...Object.values(mapping), ...Object.keys(extras)])).toEqual(ids)
    const customs = rows.map(row => customDemo({}, row)).filter(Boolean)
    expect(customs).toHaveLength(251)
    expect(customs.every(ex => rows.some(row => row.id === motionOf(ex) && row.name === ex.n))).toBe(true)
    const bytes = path => Uint8Array.from(readFileSync(join(root, path))).buffer
    const rigs = new Map()
    for (const row of rows) {
      for (const figure of ['male', 'female']) {
        const clip = readClip(bytes('clips/' + row.id + '-' + figure + '.bin'))
        for (const path of dependencies(clip.header, figure)) {
          if (!statSync(join(root, path)).size) throw new Error('Empty file: ' + path)
        }
        const rig = 'rigs/' + clip.header.rig
        if (!rigs.has(rig)) rigs.set(rig, new Asset(JSON.parse(readFileSync(join(root, rig + '.json'), 'utf8')), bytes(rig + '.bin')))
        const skin = new Skin(clip, rigs.get(rig))
        expect(skin.frames).toBe(row.frames)
        skin.pose(Math.floor(skin.frames / 2))
        if (!skin.points.length || !skin.points.every(Number.isFinite)) throw new Error('Invalid pose: ' + row.id)
      }
    }
  }, 90_000)
}
