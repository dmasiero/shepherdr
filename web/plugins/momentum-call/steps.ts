// The Alignment Call's shapes and plain rules, on their own: no page, no microphone, no service.
export interface Entry { id: string; space: string; text: string }
export interface Change { kind: 'new' | 'moved' | 'off' | 'later' | 'big'; text: string }
export interface Draft {
  id: string; at: number; secs: number; recap: string[]; suggest: string[]; focuses: Entry[]; changes: Change[]
  /** hand: no words, but a focus moved on the screen (service/momentum/call.ts) */
  wrapup: { who: 'you' | 'momentum'; text: string; hand?: string }[];  busy: 'words' | 'recap' | 'reply' | 'saving' | null; error: string | null; ending?: boolean
}
export type Step = 'before' | 'present' | 'reading' | 'recap' | 'wrap' | 'saved'

/** the step a draft is at */
export function stepOf(d: Draft): Step {
  if (!d.recap.length) return 'reading'
  return d.ending || d.wrapup.some((w) => w.who === 'you' && !w.hand) ? 'wrap' : 'recap'
}

/** a recording's time */
export const mmss = (s: number) => `${s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** which paragraph is being said: by how far the sound is, the words spread evenly over it */
export function saying(recap: string[], part: number): number {
  const all = recap.reduce((n, p) => n + p.length, 0)
  let seen = 0
  for (let i = 0; i < recap.length; i++) { seen += recap[i]!.length; if (part * all < seen) return i }
  return recap.length - 1
}
