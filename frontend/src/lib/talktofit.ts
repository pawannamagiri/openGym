// Routines keep their openGym IDs. A gallery-only demo can become a custom
// exercise on either client, with the same ID even after the user renames it.
import mapping from './talktofit-map.json' with { type: 'json' }
import customMetadata from './talktofit-custom.json' with { type: 'json' }
import { allExercises, canonicalExId, isCustomEx } from './exercises.ts'
import { copyName } from './exercise-copy.ts'
import { MUSCLE_MODEL } from './muscles.ts'
import { CUSTOM_NAME_MAX } from './log-workout.ts'
import type { CustomExercise } from './log-workout.ts'
import type { Exercise } from '../types/library.ts'
import type { State } from '../types/model.ts'
import type { ClipHeader } from '../../vendor/talktofit'

// Relative like openGym's own exercise media so a BASE_PATH deployment works.
export const MOTION_ROOT = './talktofit/v2'
export const WEB_MOTIONS = import.meta.env?.VITE_MOBILE !== '1' && import.meta.env?.VITE_DEMO !== '1'
export type Figure = 'male' | 'female'
export interface Motion {
  id: string
  name: string
  muscles: { name: string; share: number }[]
  mistakes: { id: string; region: string; label: string }[]
}

// Keep Three.js out of the demo and Capacitor builds, including their lazy chunks.
export async function loadPlayer() {
  if (!WEB_MOTIONS) throw new Error('Web player disabled')
  return import('../../vendor/talktofit')
}

const mapped = WEB_MOTIONS ? new Map(Object.entries(mapping)) : null
const extras = WEB_MOTIONS ? new Map(Object.entries(customMetadata)) : null
const PREFIX = 'custom_ttf_'

export type MotionProfile = Partial<State> & {
  customEx?: CustomExercise[]
  deleted?: { customEx?: Record<string, number> }
}

// The prefix by itself is never enough. In particular, an arbitrary custom
// exercise with the same name as a stock lift must keep its own media.
export function customMotion(id: unknown): string | undefined {
  if (!WEB_MOTIONS || typeof id !== 'string' || !id.startsWith(PREFIX)) return
  const slug = id.slice(PREFIX.length)
  if (extras?.has(slug)) return slug
}

export function motionOf(ex: Exercise | null | undefined): string | undefined {
  if (!ex || ex.missing) return
  return customMotion(ex.id) || (isCustomEx(ex) ? undefined : mapped?.get(canonicalExId(ex.id)))
}

// Use the live profile, never a display name or a stale copy held by a sheet.
// As in sync-merge, an edit newer than a removal can keep an exercise.
export function savedDemos(s: MotionProfile): Map<string, CustomExercise> {
  const saved = new Map<string, CustomExercise>()
  for (const ex of s.customEx || []) {
    const slug = customMotion(ex?.id)
    if (!slug || s.exMerged?.[ex.id]?.into) continue
    const removed = Number(s.deleted?.customEx?.[ex.id])
    if (removed > 0 && !(Number(ex._ts) > removed)) continue
    saved.set(slug, ex)
  }
  return saved
}

// This is a preview only. The user must choose create (or explicitly recreate)
// before a store update can stamp and register this exercise.
export function customDemo(s: MotionProfile, row: Motion): CustomExercise | undefined {
  const meta = extras?.get(row.id)
  if (!meta || !row.name.trim()) return
  const id = PREFIX + row.id
  if (s.exMerged?.[id]?.into || s.customEx?.some(ex => ex?.id === id)) return
  const taken = new Set(allExercises(s).map(e => String(e?.n || '').trim().toLowerCase()))
  const name = row.name.trim().slice(0, CUSTOM_NAME_MAX)
  const n = taken.has(name.toLowerCase()) ? copyName(name, taken) : name
  return {
    id, n, custom: true, eq: meta.eq, bp: meta.bp, tg: meta.tg, primaries: [meta.tg], mv: MUSCLE_MODEL,
    mode: meta.mode, ...(meta.mode === 'time' ? { hd: true } : meta.mode === 'distance' ? { ds: true } : {}),
  }
}

export function planMotions(s: MotionProfile, saved = savedDemos(s)): Set<string> {
  const ids = new Set<string>()
  const add = (entry: { id: string }) => {
    const slug = motionOf(entry)
    if (!slug || s.exMerged?.[entry.id]?.into) return
    if (!customMotion(entry.id) || saved.has(slug)) ids.add(slug)
  }
  for (const r of s.routines || []) r?.ex?.forEach(add)
  s.active?.entries?.forEach(add)
  return ids
}

const part = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]+$/.test(v)
const valid = (m: Motion): boolean => !!m && part(m.id) && typeof m.name === 'string' &&
  Array.isArray(m.muscles) && m.muscles.length > 0 && m.muscles.every(x => x && typeof x.name === 'string' &&
    Number.isFinite(x.share) && x.share >= 0 && x.share <= 1) &&
  Array.isArray(m.mistakes) && m.mistakes.length > 0 && m.mistakes.every(x => x && part(x.id) && part(x.region) && typeof x.label === 'string')

async function get(path: string, signal: AbortSignal): Promise<Response> {
  const r = await fetch(MOTION_ROOT + '/' + path, { signal, redirect: 'error' })
  if (!r.ok || /text\/html/i.test(r.headers.get('content-type') || '')) throw new Error('Motion asset unavailable')
  return r
}

export async function motionCatalog(signal: AbortSignal): Promise<Motion[]> {
  const rows = await (await get('catalog.json', signal)).json() as Motion[]
  if (!Array.isArray(rows) || !rows.length || !rows.every(valid) || new Set(rows.map(m => m.id)).size !== rows.length) {
    throw new Error('Invalid TalktoFit catalogue')
  }
  return rows
}

// Accept punctuation, case and different word order ("press bench", "pushup").
export function findMotions(
  rows: Motion[], search: string, translated?: (name: string) => string, saved?: Map<string, CustomExercise>,
): Motion[] {
  const words = search.toLowerCase().split(/[\s.,'’()/-]+/).filter(Boolean)
  if (!words.length) return rows
  return rows.filter(row => {
    const names = row.muscles.map(m => m.name)
    const haystack = [row.name, saved?.get(row.id)?.n, ...names, ...(translated ? names.map(translated) : [])]
      .join(' ').toLowerCase().replace(/[\s.,'’()/-]+/g, '')
    return words.every(word => haystack.includes(word))
  })
}

export function dependencies(header: ClipHeader, figure: Figure): string[] {
  const gear = new Set([header.prop, header.stationary, ...(header.pieces || []).map(p => p[0]), ...(header.rigid || [])])
  if (!part(header.rig)) throw new Error('Invalid rig')
  const roots = ['rigs/' + header.rig]
  for (const id of gear) {
    if (id === undefined) continue
    if (!part(id)) throw new Error('Invalid equipment')
    roots.push('equipment/' + id)
  }
  return ['skins/' + figure + '.jpg', ...roots.flatMap(path => [path + '.json', path + '.bin'])]
}

// Only on an explicit request in the 3D library. One clip at a time and each
// piece of shared equipment just once. The worker owns caching and eviction.
export async function savePlan(
  ids: Set<string>, figure: Figure, signal: AbortSignal, progress: (count: number) => void,
) {
  const { readClip } = await loadPlayer()
  const needed = new Set(['catalog.json'])
  const download = async (path: string) => (await get(path, signal)).arrayBuffer()
  await download('catalog.json')
  let count = 0
  for (const id of ids) {
    if (!part(id)) throw new Error('Invalid motion')
    const path = 'clips/' + id + '-' + figure + '.bin'
    const { header } = readClip(await download(path))
    needed.add(path)
    for (const file of dependencies(header, figure)) {
      if (needed.has(file)) continue
      await download(file)
      needed.add(file)
    }
    progress(++count)
  }
  // A full disk or a browser refusing Cache Storage shouldn't say "Saved".
  for (const file of needed) {
    if (signal.aborted || !await caches.match(MOTION_ROOT + '/' + file)) throw new Error('Not cached')
  }
}
