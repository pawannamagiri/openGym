// The portion of the pinned player's public API used by this app. The upstream
// TypeScript uses constructor parameter properties and its own compiler flags.
export interface Cue { id: string; region: string }
export interface Options {
  data: string
  accent?: string
  onFrame?: (frame: number) => void
  onMuscle?: (index: number) => void
}
export class ExercisePlayer {
  constructor(canvas: HTMLCanvasElement, options: Options)
  load(id: string, sex: 'female' | 'male', opacity: number[]): Promise<boolean>
  readonly frames: number
  speed: number
  seek(frame: number): void
  select(index: number): void
  compare(mistake: Cue | null, wrong?: boolean): void
  turn(degrees: number): void
  play(): void
  pause(): void
  dispose(): void
}
export interface ClipHeader {
  rig: string
  prop?: string
  stationary?: string
  pieces?: [string, ...number[]][]
  rigid?: string[]
}
export function readClip(bytes: ArrayBuffer): { header: ClipHeader }
