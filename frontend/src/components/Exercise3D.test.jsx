// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { EXIDX, registerCustom } from '../lib/exercises.ts'
import { addToRoutineSheet, exerciseDetailSheet } from '../sheets.jsx'
import { Exercise3D, openMotionLibrary } from './Exercise3D.tsx'

const engines = vi.hoisted(() => [])
vi.mock('../../vendor/talktofit', () => ({
  ExercisePlayer: class {
    constructor(canvas, options) {
      this.canvas = canvas
      this.options = options
      engines.push(this)
    }
    frames = 100
    load = vi.fn(async () => true)
    dispose = vi.fn()
    compare = vi.fn()
    seek = vi.fn()
    select = vi.fn()
    play = vi.fn()
    pause = vi.fn()
    turn = vi.fn()
  },
}))
vi.mock('./Media.jsx', () => ({ default: ({ ex }) => <div data-original={ex.id} /> }))

const sample = {
  id: 'barbell-bench-press', name: 'Barbell Bench Press',
  muscles: [{ name: 'Chest', share: 1 }, { name: 'Triceps', share: 0.6 }],
  mistakes: [{ id: 'elbows', region: 'elbow', label: 'Elbows flare' }],
}
const other = { ...sample, id: 'other', name: 'Unmapped demo' }
const roots = []
let fetch
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.setItem('gym_guest', '1')
  useUI.setState({ sheets: [], toastMsg: '' })
  useStore.setState({ S: { ...structuredClone(DEF), exFigure: 'male', routines: [{ id: 'r', name: 'Push', ex: [{ id: '0025' }] }] }, user: null, tourSandbox: false, config: null })
  fetch = vi.fn(async () => Response.json([sample, other]))
  vi.stubGlobal('fetch', fetch)
  engines.length = 0
})
afterEach(() => {
  act(() => roots.splice(0).forEach(root => root.unmount()))
  document.body.innerHTML = ''
  useUI.getState().dismissToast()
  localStorage.removeItem('gym_guest')
  registerCustom([])
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
async function render(element) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => root.render(element))
  return host
}
async function top() {
  const sheet = useUI.getState().sheets.at(-1)
  return render(sheet.render(() => useUI.getState().closeSheet(sheet.id)))
}
async function click(el) {
  await act(async () => el.click())
}
const button = (host, text) => [...host.querySelectorAll('button')].find(el => el.textContent === text)

describe('3D exercise sheets', () => {
  it('leaves the original media in place and loads only when requested', async () => {
    exerciseDetailSheet(EXIDX['0025'])
    const detail = await top()
    expect(detail.querySelector('[data-original="0025"]')).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
    expect(engines).toHaveLength(0)
    await click(detail.querySelector('.motion-open'))
    const host = await top()
    expect(engines).toHaveLength(1)
    const player = engines[0]
    expect(player.load).toHaveBeenCalledWith(sample.id, 'male', [1, 0.6])
    expect(host.querySelector('canvas').parentElement.hasAttribute('data-nodrag')).toBe(true)
    expect(host.querySelector('input[type=range]').max).toBe('99')
    expect(player.play).toHaveBeenCalled()
    await click(host.querySelector('[aria-label="Pause"]'))
    expect(host.querySelector('[aria-label="Play"]')).toBeTruthy()
    await click(button(host, '0.5×'))
    expect(player.speed).toBe(0.5)
    await click(button(host, 'Triceps'))
    expect(player.select).toHaveBeenLastCalledWith(2)
    await click(button(host, 'Common mistakes'))
    expect(player.compare).toHaveBeenLastCalledWith(sample.mistakes[0], false)
    await click(button(host, 'Mistake'))
    expect(player.compare).toHaveBeenLastCalledWith(sample.mistakes[0], true)
    act(() => player.options.onMuscle(1))
    expect(player.select).toHaveBeenLastCalledWith(1)
    expect(button(host, 'Chest').getAttribute('aria-pressed')).toBe('true')
    host.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    expect(player.turn).toHaveBeenCalledWith(-15)
    await click(button(host, 'Female'))
    expect(player.dispose).toHaveBeenCalledOnce()
    expect(engines[1].load).toHaveBeenCalledWith(sample.id, 'female', [1, 0.6])
    expect(useStore.getState().S.exFigure).toBe('male')
    act(() => roots.pop().unmount())
    expect(engines[1].dispose).toHaveBeenCalledOnce()
  })

  it('starts paused for reduced motion and recovers from a lost WebGL context', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true })
    const launch = await render(<Exercise3D ex={EXIDX['0025']} compact />)
    await click(launch.querySelector('button'))
    const host = await top()
    expect(engines[0].play).not.toHaveBeenCalled()
    expect(host.querySelector('[aria-label="Play"]')).toBeTruthy()
    act(() => host.querySelector('canvas').dispatchEvent(new Event('webglcontextlost')))
    expect(engines[0].dispose).toHaveBeenCalledOnce()
    expect(host.querySelector('[data-original="0025"]')).toBeTruthy()
    await click(button(host, 'Retry'))
    expect(engines).toHaveLength(2)
  })

  it('declines unmatched links and falls back to stock media when offline or omitted from the server', async () => {
    expect((await render(<Exercise3D ex={EXIDX['1323']} />)).querySelector('button')).toBeNull()
    const launch = await render(<Exercise3D ex={EXIDX['0025']} />)
    fetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json([other]))
    await click(launch.querySelector('button'))
    const host = await top()
    expect(host.querySelector('[data-original="0025"]')).toBeTruthy()
    await click(button(host, 'Retry'))
    expect(host.textContent).toContain('3D preview unavailable')
    expect(engines).toHaveLength(0)
    await click(button(host, 'Retry'))
    expect(engines).toHaveLength(1)
  })

  it('offers a mapped exercise to a plan and keeps unexpected catalogue entries view-only', async () => {
    const add = vi.fn()
    openMotionLibrary(add)
    const library = await top()
    const list = () => library.querySelectorAll('.motion-list button')
    expect(list()).toHaveLength(2)
    expect(engines).toHaveLength(0)
    await click(list()[1])
    const offMap = await top()
    expect(engines[0].load.mock.calls[0][0]).toBe('other')
    expect(offMap.querySelector('.motion-open')).toBeNull()
    await click(library.querySelector('.motion-options .motion-pill'))
    expect(list()).toHaveLength(1)
    await click(list()[0])
    const matched = await top()
    await click(matched.querySelector('.motion-open'))
    expect(add.mock.calls[0][0].id).toBe('0025')
  })
})

describe('adding a studio movement to an openGym profile', () => {
  const extra = { ...sample, id: 'rkc-plank', name: 'RKC Plank' }
  const id = 'custom_ttf_rkc-plank'
  const state = () => useStore.getState().S
  const setProfile = patch => {
    act(() => useStore.setState({ S: { ...state(), ...patch } }))
    registerCustom(state().customEx)
  }
  async function gallery(add = vi.fn()) {
    fetch.mockResolvedValueOnce(Response.json([extra]))
    openMotionLibrary(add)
    const library = await top()
    await click(library.querySelector('.motion-list button'))
    return { library, viewer: await top() }
  }

  it('creates only on a deliberate tap, then opens the routine picker and stores an actual timed slot', async () => {
    const original = structuredClone(state())
    const { viewer, library } = await gallery(addToRoutineSheet)
    expect(state()).toEqual(original)
    await click(button(viewer, 'Create custom exercise'))
    const own = state().customEx
    expect(own).toHaveLength(1)
    expect(own[0]).toMatchObject({ id, n: 'RKC Plank', tg: 'abs', mv: 2, hd: true, mode: 'time', custom: true })
    expect(own[0]._ts).toBeGreaterThan(0)
    expect(EXIDX[id]).toBe(own[0])
    expect(state().routines).toEqual(original.routines)
    const picker = await top()
    await click(picker.querySelector('[role="checkbox"]'))
    await click(button(picker, 'Next'))
    const config = await top()
    await click(button(config, 'Add to routine'))
    expect(state().routines[0].ex[0]).toEqual({ id: '0025' })
    expect(state().routines[0].ex[1]).toMatchObject({ id, mode: 'time', sec: 45 })
    expect(library.querySelector('.motion-options .motion-pill').textContent).toContain('2')
    expect(state().customEx).toHaveLength(1)
  })

  it('plays a synced custom in its detail sheet and uses the current name in the gallery and add flow', async () => {
    const synced = { id, custom: true, n: 'My isometric hold', eq: 'weighted', tg: 'abs', mode: 'time', _ts: 28, note: 'keep' }
    setProfile({ customEx: [synced] })
    exerciseDetailSheet(EXIDX[id])
    const detail = await top()
    fetch.mockResolvedValueOnce(Response.json([extra]))
    await click(detail.querySelector('.motion-open'))
    await top()
    expect(engines[0].load.mock.calls[0][0]).toBe('rkc-plank')
    const add = vi.fn()
    const { viewer, library } = await gallery(add)
    expect(library.querySelector('.motion-list').textContent).toContain(synced.n)
    expect(viewer.querySelector('h3').textContent).toContain(synced.n)
    expect(viewer.querySelector('.motion-create')).toBeNull()
    const renamed = { ...synced, n: 'Renamed during sync', _ts: 30 }
    setProfile({ customEx: [renamed] })
    expect(viewer.querySelector('.motion-open').textContent).toContain(renamed.n)
    await click(viewer.querySelector('.motion-open'))
    expect(add).toHaveBeenCalledWith(renamed)
    expect(state().customEx).toEqual([renamed])
  })

  it('requires an explicit recreate after deletion and lets the store stamp the add-back', async () => {
    setProfile({ deleted: { customEx: { [id]: 1234 } } })
    const { viewer } = await gallery()
    expect(state().customEx).toHaveLength(0)
    expect(state().deleted.customEx[id]).toBe(1234)
    expect(button(viewer, 'Create custom exercise')).toBeUndefined()
    await click(button(viewer, 'Recreate custom exercise'))
    expect(state().customEx.map(x => x.id)).toEqual([id])
    expect(state().deleted.customEx[id]).toBeLessThan(0)
  })

  it('does not add an orphan if the synced exercise disappears while configuring the routine', async () => {
    setProfile({ customEx: [{ id, n: 'My hold', custom: true, mode: 'time' }] })
    const { viewer } = await gallery(addToRoutineSheet)
    await click(viewer.querySelector('.motion-open'))
    const picker = await top()
    await click(picker.querySelector('[role="checkbox"]'))
    await click(button(picker, 'Next'))
    const config = await top()
    setProfile({ customEx: [], deleted: { customEx: { [id]: 5 } } })
    await click(button(config, 'Add to routine'))
    expect(state().routines[0].ex).toEqual([{ id: '0025' }])
    expect(useUI.getState().toastMsg).toBe('Exercise deleted')
  })

  it('keeps a merged-away exercise view-only', async () => {
    setProfile({ exMerged: { [id]: { into: '0025' } } })
    const { viewer } = await gallery()
    expect(viewer.querySelector('.motion-open')).toBeNull()
  })

  it('honours disabled guest writes, sandbox and a change of account', async () => {
    useStore.setState({ config: { allow_guest: false } })
    const first = await gallery()
    expect(first.viewer.querySelector('.motion-open')).toBeNull()
    act(() => useStore.setState({ user: { id: 'one' }, tourSandbox: true }))
    const practice = await gallery()
    expect(practice.viewer.querySelector('.motion-open')).toBeNull()
    act(() => useStore.setState({ tourSandbox: false }))
    const signedIn = await gallery()
    expect(signedIn.viewer.querySelector('.motion-create')).toBeTruthy()
    act(() => useStore.setState({ user: { id: 'two' } }))
    expect(signedIn.viewer.querySelector('.motion-open')).toBeNull()
    expect(state().customEx).toEqual([])
  })
})
