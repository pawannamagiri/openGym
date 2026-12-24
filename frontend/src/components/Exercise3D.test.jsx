// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { EXIDX } from '../lib/exercises.ts'
import { exerciseDetailSheet } from '../sheets.jsx'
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
  useUI.setState({ sheets: [] })
  useStore.setState({ S: { ...structuredClone(DEF), exFigure: 'male', routines: [{ ex: [{ id: '0025' }] }] }, user: null })
  fetch = vi.fn(async () => Response.json([sample, other]))
  vi.stubGlobal('fetch', fetch)
  engines.length = 0
})
afterEach(() => {
  act(() => roots.splice(0).forEach(root => root.unmount()))
  document.body.innerHTML = ''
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

  it('shows every motion in the library and only offers a matching openGym exercise to a plan', async () => {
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
