// One sheet owns one WebGL context. Workout lists, plan cards and search
// results never create renderers or fetch clips while the user scrolls.
import { useEffect, useRef, useState } from 'react'
import { t, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { nameIn } from '../lib/a11y-name.js'
import { CATALOGUE, figureOf } from '../lib/exercises.ts'
import { reducedMotion } from '../lib/seasonal.js'
import { guestAllowed } from '../lib/guest.js'
import { useUI } from '../store/useUI.js'
import { useStore } from '../store/useStore.js'
import {
  customDemo, findMotions, loadPlayer, motionCatalog, motionOf, planMotions,
  savedDemos, savePlan, MOTION_ROOT, WEB_MOTIONS,
} from '../lib/talktofit.ts'
import type { Figure, Motion, MotionProfile } from '../lib/talktofit.ts'
import type { Exercise } from '../types/library.ts'
import type { ExercisePlayer } from '../../vendor/talktofit'
import Icon from './Icon.jsx'
import Media from './Media.jsx'
import { SearchField as Field } from './ui.jsx'

// The existing forwardRef component is still JavaScript.
const SearchField = Field as React.ComponentType<React.InputHTMLAttributes<HTMLInputElement> & { onClear: () => void }>

type Close = () => void
type Add = (exercise: Exercise) => void
type Viewer = { row: Motion; figure: Figure; ex?: Exercise; add?: Add }

export function Exercise3D({ ex, compact = false, sayAs }: { ex: Exercise; compact?: boolean; sayAs?: string }) {
  if (!WEB_MOTIONS || !motionOf(ex)) return null
  const label = t('View in 3D')
  return <button type="button" className={compact ? 'motion-quick' : 'btn motion-open'}
    aria-haspopup="dialog" title={label} aria-label={nameIn(sayAs || exerciseNameFor(ex), label)}
    onClick={() => useUI.getState().openSheet((close: Close) => <MotionSheet close={close} ex={ex} />)}>
    {compact ? '3D' : <><Icon name="cube" />{label}</>}
  </button>
}

export function openMotionLibrary(add: Add) {
  if (!WEB_MOTIONS) return
  useUI.getState().openSheet((close: Close) => <MotionSheet close={close} add={add} />)
}

function Heading({ close, children }: { close: Close; children: React.ReactNode }) {
  return <div className="motion-heading">
    <h3>{children}</h3>
    <button type="button" className="iconbtn" aria-label={t('Close')} onClick={close}><Icon name="xmark" /></button>
  </div>
}

function Unavailable({ retry, ex }: { retry: () => void; ex?: Exercise }) {
  return <>
    <div className="motion-failure" role="status">
      <span>{t('3D preview unavailable')}</span>
      <button type="button" onClick={retry}>{t('Retry')}</button>
    </div>
    {ex && <Media ex={ex} />}
  </>
}

function MotionSheet({ close, ex, add }: { close: Close; ex?: Exercise; add?: Add }) {
  const [catalog, setCatalog] = useState<Motion[] | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [figure, setFigure] = useState(() => figureOf(useStore.getState().S))
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 15000)
    let closed = false
    const done = (rows: Motion[]) => { if (!closed) setCatalog(rows) }
    motionCatalog(controller.signal).then(done, () => done([])).finally(() => clearTimeout(timer))
    return () => { closed = true; controller.abort(); clearTimeout(timer) }
  }, [attempt])

  const id = motionOf(ex)
  const match = id && catalog?.find(row => row.id === id)
  if (match) return <PlayerSheet close={close} row={match} figure={figure} ex={ex} />
  return <>
    <Heading close={close}>{ex ? exerciseNameFor(ex) : t('3D exercises')}</Heading>
    {!catalog ? <p className="muted" role="status">{t('Loading…')}</p>
      : ex || !catalog.length ? <Unavailable ex={ex} retry={() => { setCatalog(null); setAttempt(s => s + 1) }} />
      : <Browser catalog={catalog} add={add} figure={figure} change={setFigure} />}
  </>
}

// Use the app's existing labels for muscles with a translated name. Movement
// titles and specific coaching mistakes are the original TalktoFit data.
const muscleName = (name: string) => name === 'Abductors' ? t('abductors') : name === 'Tibialis' ? t('Shins') : t(name.slice(0, 1) + name.slice(1).toLowerCase())

function FigureChoice({ value, change }: { value: Figure; change: (f: Figure) => void }) {
  return <div className="motion-segment">
    {(['male', 'female'] as const).map(f => <button key={f} type="button" aria-pressed={value === f} onClick={() => change(f)}>
      {f === 'male' ? t('Male') : t('Female')}
    </button>)}
  </div>
}

function Browser({ catalog, add, figure, change }: {
  catalog: Motion[]; add?: Add; figure: Figure; change: (f: Figure) => void
}) {
  const profile = useStore((s: { S: MotionProfile }) => s.S)
  const saved = savedDemos(profile)
  const plan = planMotions(profile, saved)
  const [planOnly, setPlanOnly] = useState(false)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(40)
  const matches = findMotions(planOnly ? catalog.filter(row => plan.has(row.id)) : catalog, query, muscleName, saved)
  const show = (row: Motion) => {
    const ex = CATALOGUE.find(e => motionOf(e) === row.id && !profile.exMerged?.[e.id]?.into)
    useUI.getState().openSheet((close: Close) => <PlayerSheet close={close} row={row} figure={figure} ex={ex} add={add} />)
  }
  const search = (q: string) => { setQuery(q); setLimit(40) }

  return <div className="motion-browser">
    <div className="picker-search">
      <SearchField value={query} onChange={(e: React.ChangeEvent<HTMLInputElement>) => search(e.target.value)}
        onClear={() => search('')} placeholder={t('Search')} aria-label={t('Search')} />
      <div className="motion-options">
        {plan.size > 0 && <button type="button" className="motion-pill" aria-pressed={planOnly}
          onClick={() => { setPlanOnly(!planOnly); setLimit(40) }}>{t('Your plan')} · {plan.size}</button>}
        <FigureChoice value={figure} change={change} />
      </div>
      {planOnly && navigator.serviceWorker?.controller && <PlanDownload key={figure + [...plan].join(',')} ids={plan} figure={figure} />}
    </div>
    <p className="motion-caption" aria-live="polite">TalktoFit · {matches.length} / {catalog.length}</p>
    <div className="motion-list">
      {matches.slice(0, limit).map(row => <button key={row.id} type="button" onClick={() => show(row)} aria-haspopup="dialog">
        <span><DemoTitle row={row} name={saved.get(row.id)?.n} />
          <small>{row.muscles.map(m => muscleName(m.name)).join(' · ')}</small>
        </span>
        <Icon name="chevronRight" />
      </button>)}
    </div>
    {!matches.length && <div className="empty">{t('No match')}</div>}
    {limit < matches.length && <button type="button" className="btn" onClick={() => setLimit(n => n + 40)}>{t('Show more')}</button>}
  </div>
}

function PlanDownload({ ids, figure }: { ids: Set<string>; figure: Figure }) {
  const [status, setStatus] = useState<'idle' | 'saving' | 'done' | 'failed'>('idle')
  const [saved, setSaved] = useState(0)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const run = async () => {
    if (active.current) { active.current.abort(); active.current = null; setStatus('idle'); return }
    const controller = new AbortController()
    active.current = controller
    setStatus('saving')
    setSaved(0)
    try {
      await savePlan(ids, figure, controller.signal, setSaved)
      if (!controller.signal.aborted) setStatus('done')
    } catch {
      if (!controller.signal.aborted) setStatus('failed')
    } finally {
      if (active.current === controller) active.current = null
    }
  }
  return <button type="button" className="btn motion-open" disabled={status === 'done'} onClick={run} aria-live="polite">
    <Icon name={status === 'done' ? 'check' : 'download'} />
    {status === 'done' ? t('Saved') : status === 'saving' ? t('Cancel') + ' · ' + saved + ' / ' + ids.size
      : status === 'failed' ? t('Something went wrong.') + ' ' + t('Retry') : t('Save 3D demos offline')}
  </button>
}

function DemoTitle({ row, name }: { row: Motion; name?: string }) {
  return name && name !== row.name
    ? <><bdi>{name}</bdi><small lang="en" className="motion-caption"><bdi>{row.name}</bdi></small></>
    : <bdi lang="en">{row.name}</bdi>
}

type Session = {
  user?: { id?: string } | null
  config?: { allow_guest?: boolean } | null
  isGuest: () => boolean
  tourSandbox?: boolean
}

// Normal openGym profiles and local guests can edit their own library. Never
// carry a pending create over to a different profile or into the practice tour.
function editor(s: Session) {
  if (s.tourSandbox) return null
  return s.user?.id || (guestAllowed(s.config) && s.isGuest() ? '' : null)
}

function PlanAction({ row, ex, add, close, profile }: {
  row: Motion; ex?: Exercise; add: Add; close: Close; profile: MotionProfile
}) {
  const owner = useStore(editor)
  const [openedBy] = useState(owner)
  if (owner === null || owner !== openedBy || (ex && profile.exMerged?.[ex.id]?.into)) return null
  const draft = ex ? undefined : customDemo(profile, row)
  const deleted = draft && profile.deleted?.customEx?.[draft.id]
  const choose = () => {
    const store = useStore.getState()
    if (editor(store) !== owner || store.S !== profile) return
    if (draft) {
      // update owns conflict stamps, add-backs after deletion and registration
      // in the exercise index. Never replace a linked exercise with defaults.
      store.update((s: MotionProfile) => {
        if (!s.customEx?.some(e => e.id === draft.id)) (s.customEx ??= []).push(draft)
      })
    }
    const live = useStore.getState()
    if (editor(live) !== owner) return
    const chosen = draft ? savedDemos(live.S).get(row.id) : ex
    if (!chosen) { useUI.getState().toast(t('Something went wrong.')); return }
    if (draft) useUI.getState().toast(t('“{0}” created', chosen.n))
    close()
    add(chosen)
  }

  if (ex) return <button type="button" className="btn motion-open" onClick={choose} aria-haspopup="dialog">
    {t('Add to my plan')} · <span className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</span>
  </button>
  if (!draft) return null
  return <div className="motion-create">
    <button type="button" className="btn motion-open" onClick={choose} aria-haspopup="dialog">
      <Icon name="plus" />{Number(deleted) > 0 ? t('Recreate custom exercise') : t('Create custom exercise')}
    </button>
    <small className="motion-caption"><bdi>{draft.n}</bdi> · {t('Add to my plan')}</small>
  </div>
}

function PlayerSheet({ row, close, figure, ex, add }: Viewer & { close: Close }) {
  const [failed, setFailed] = useState(false)
  const [sex, setSex] = useState(figure)
  const profile = useStore((s: { S: MotionProfile }) => s.S)
  const custom = savedDemos(profile).get(row.id)
  return <>
    <Heading close={close}><DemoTitle row={row} name={custom?.n} /></Heading>
    {failed ? <Unavailable ex={custom || ex} retry={() => setFailed(false)} />
      : <Player row={row} figure={sex} onFailure={setFailed} />}
    <div className="motion-footer">
      <FigureChoice value={sex} change={f => { setSex(f); setFailed(false) }} />
      <a className="motion-caption" href="./licenses/talktofit.txt" target="_blank" rel="noopener">TalktoFit · MIT</a>
    </div>
    {add && <PlanAction row={row} ex={custom || ex} close={close} profile={profile} add={add} />}
  </>
}

function Player({ row, figure, onFailure }: Viewer & { onFailure: (value: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const slider = useRef<HTMLInputElement>(null)
  const player = useRef<ExercisePlayer | null>(null)
  const [playing, setPlaying] = useState(() => !reducedMotion())
  const [slow, setSlow] = useState(false)
  const [selected, setSelected] = useState(0)
  const [mistake, setMistake] = useState(-1)
  const [wrong, setWrong] = useState(false)
  const [loaded, setLoaded] = useState<Figure | null>(null)
  const ready = loaded === figure
  const cue = row.mistakes[mistake]

  useEffect(() => {
    setLoaded(null)
    const element = canvas.current!
    let disposed = false
    const failed = () => { if (!disposed) onFailure(true) }
    const timeout = window.setTimeout(failed, 20000)
    const load = async () => {
      const { ExercisePlayer } = await loadPlayer()
      if (disposed) return
      const engine = new ExercisePlayer(element, {
        data: MOTION_ROOT,
        accent: getComputedStyle(element).getPropertyValue('--acc').trim() || '#a3e635',
        onMuscle(index) { setSelected(index); setMistake(-1) },
        onFrame(frame) { if (slider.current) slider.current.value = String(frame) },
      })
      player.current = engine
      engine.pause()
      if (await engine.load(row.id, figure, row.muscles.map(m => m.share)) && !disposed) {
        if (slider.current) slider.current.max = String(engine.frames - 1)
        setLoaded(figure)
      }
    }
    element.addEventListener('webglcontextlost', failed)
    void load().catch(failed).finally(() => clearTimeout(timeout))
    return () => {
      disposed = true
      clearTimeout(timeout)
      element.removeEventListener('webglcontextlost', failed)
      player.current?.dispose()
      player.current = null
    }
  }, [row, figure, onFailure])

  useEffect(() => {
    const engine = player.current
    if (!ready || !engine) return
    engine.speed = slow ? 0.5 : 1
    engine.select(selected)
    engine.compare(cue || null, wrong)
    if (playing) engine.play()
    else engine.pause()
  }, [ready, loaded, selected, cue, wrong, playing, slow])

  return <div className="motion-player">
    <div className="motion-stage" data-nodrag>
      <canvas key={figure} ref={canvas} tabIndex={0} aria-label={nameIn(row.name, t('Drag to rotate'))}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            player.current?.turn(e.key === 'ArrowLeft' ? -15 : 15)
          }
        }} />
      <span className="motion-hint">{ready ? t('Drag to rotate') : t('Loading…')}</span>
    </div>
    <fieldset className="motion-controls" disabled={!ready}>
      <div className="motion-playback">
        <button type="button" onClick={() => setPlaying(v => !v)} aria-label={playing ? t('Pause') : t('Play')}>
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <input type="range" min={0} defaultValue={0} ref={slider} aria-label={t('Animation')} dir="ltr"
          onChange={e => { setPlaying(false); player.current?.seek(e.target.valueAsNumber) }} />
        <button type="button" aria-pressed={slow} aria-label={t('Slow')} onClick={() => setSlow(v => !v)}>0.5×</button>
      </div>
      <div className="motion-segment">
        <button type="button" aria-pressed={!cue} onClick={() => setMistake(-1)}>{t('Muscles')}</button>
        <button type="button" aria-pressed={!!cue} onClick={() => { setMistake(0); setWrong(false) }}>{t('Common mistakes')}</button>
      </div>
      {cue ? <>
        <div className="motion-choices">
          {row.mistakes.map((item, i) => <button key={item.id} type="button" className="motion-pill" lang="en"
            aria-pressed={i === mistake} onClick={() => setMistake(i)}>{item.label}</button>)}
        </div>
        <div className="motion-segment motion-form">
          <button type="button" aria-pressed={!wrong} onClick={() => setWrong(false)}><Icon name="check" />{t('Correct form')}</button>
          <button type="button" aria-pressed={wrong} onClick={() => setWrong(true)}><Icon name="xmark" />{t('Mistake')}</button>
        </div>
      </> : <div className="motion-choices">
        {[t('All'), ...row.muscles.map(m => muscleName(m.name))].map((label, i) => <button key={i} type="button"
          className="motion-pill" aria-pressed={i === selected} onClick={() => setSelected(i)}>{label}</button>)}
      </div>}
    </fieldset>
  </div>
}
