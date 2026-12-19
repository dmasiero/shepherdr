// fork: (Away trigger for schedules) the page in use: while it is visible and touched, scrolled, typed in or talked to, it says
// "still here" (app.seen, a timestamp only, kept in personal analytics on the person's own machines) at most every
// SEEN_EVERY. A hidden tab or a locked phone sends nothing. A schedule's "when I've been away 6 hours" reads it
// (mods/tasks/bin/shepherdr_task/away.py).
export const SEEN_EVERY = 5 * 60 * 1000

/** fork: (Shepherdr review, part two) how often a page that is only talked to looks whether it still is */
export const TALK_LOOK = 60 * 1000

/** A handler for the page's input events that calls send at most every SEEN_EVERY, and only while the page is visible. */
export function seenPing(send: () => void, now: () => number = Date.now,
  visible: () => boolean = () => typeof document !== 'undefined' && document.visibilityState === 'visible') {
  let last = -Infinity
  return () => {
    if (!visible()) return
    const t = now()
    if (t - last < SEEN_EVERY) return
    last = t
    send()
  }
}
