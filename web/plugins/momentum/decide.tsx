// fork: (Decide in Momentum's chat) what needs the person, one card at a time at the end of Momentum's chat, each answer
// kept there as a short line; and Ongoing, a quiet list of what Momentum carries on with. Behind Settings › Momentum's
// "Decide in its chat", off by default; with a service that doesn't know it, nothing of this shows. An answer is only
// ever the person's tap here: shepherdr-task does the rest (service/momentum/ongoing.ts).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { DictateButton, dictatedInto } from '@client/dictate.tsx'
import { getState, go, openArtifact, setDraft, useDraft, useSnap, useUI, type Thread } from '@client/kernel.ts'
import { openForm } from '@client/overlay.tsx'
import { useDark } from '@client/prefs.ts'
import { send } from '@client/send.ts'
import { Btn, I, IB } from '@client/ui.tsx'
import { pageUrl, Preview } from '@plugins/artifacts/client.tsx'
import { DoneRow } from '@plugins/chat/cards.tsx'
import { taskFor } from '@plugins/momentum-memory/words.ts'
import { open as openTaskRow } from '@plugins/tasks/client.tsx'
import type { Artifact, Chat, Snapshot } from '@shared/types.ts'
import { agoShort, isMomentum, momentumSpace, onBranch, tstate } from '@shared/view.ts'
import { about, adviceOf, askKey, didWords, doesWords, doingWords, inOrder, lastStep, meanwhile, pickAsk, picsOf, proofOf, waitingOf, type Answered, type OngoingItem, type Pic, type Waiting } from '@shared/momentum-ongoing.ts'
import { answer, current, isThrough, useAnswering, useMomentum } from './store.ts'

/** what it carries, while the setting is on and the service knows it */
export const carriedNow = () => { const { now } = current(); return now?.decide && now.ongoing ? now.ongoing : null }
/** the ask on screen, so nothing else slides under a finger; Ongoing can pick another */
let shown: string | null = null
/** a card just answered here: the next one takes the keyboard's place */
let mine = false

const taskOfAsk = (snap: Snapshot | null, w: Waiting) => (w.ask.task ? taskFor(snap, w.ask.task) : undefined)
/** its task was settled elsewhere meanwhile (its own card, GitHub, another device): nothing to ask any more */
function settled(snap: Snapshot | null, w: Waiting) {
  const t = taskOfAsk(snap, w)
  return !!t && (['done', 'archived'].includes(tstate(t)) || t.status === 'merging' || !!t.accepting)
}

/* ---------- the card ---------- */
const pages = new Map<string, Promise<Pic[]>>()
function picturesOf(a: Artifact) {
  const k = `${a.machine ?? ''}|${a.id}|${a.v}`
  let p = pages.get(k)
  if (!p) {
    p = fetch(pageUrl(a, a.v)).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`${r.status}`)))).then(picsOf)
    p.catch(() => pages.delete(k))
    pages.set(k, p)
  }
  return p
}
/** the proof's before and after, or its best picture, else the small picture of the page; a tap opens the proof */
function Proof({ id }: { id: string }) {
  const snap = useSnap(), dark = useDark()
  const a = snap?.artifacts.find((x) => x.id === id)
  const [pics, setPics] = useState<Pic[] | null>(null)
  const [bad, setBad] = useState(false)
  const key = a && `${a.id}@${a.v}`
  useEffect(() => {
    if (!a) return
    let live = true
    setBad(false)
    picturesOf(a).then((p) => live && setPics(p), () => live && setPics([]))
    return () => { live = false }
  }, [key])
  if (!a) return null
  const two = pics?.length === 2
  const src = (p: Pic) => (p.src.startsWith('data:') ? p.src : pageUrl(a, a.v).replace('/page/?', () => `/page/${p.src}?`))
  return (
    <button type="button" className="mdproof" aria-label={`Open the proof: ${a.title}`} onClick={() => openArtifact(a.id)}>
      {pics?.length && !bad ? <span className={two ? 'mdpics two' : 'mdpics'}>{pics.map((p, i) => <span key={p.src}><img src={src(p)} alt={p.alt} onError={() => setBad(true)} />{two && <em>{i ? 'After' : 'Before'}</em>}</span>)}</span>
        : <Preview a={a} dark={dark} />}
      <span className="mdmore">See the proof<I n="right" c="s16" /></span>
    </button>
  )
}

/** a box for words, typed or dictated */
function Words({ id, label, hint, cta, back, onSend, off, focus }: { id: string; label: string; hint: string; cta: string; back?: () => void; onSend: (words: string) => void; off?: boolean; focus?: boolean }) {
  const [text, setText] = useDraft(id)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (focus) box.current?.focus({ preventScroll: true }) }, [])
  return (
    <>
      <div className="cbox">
        <textarea ref={box} className="cin fb" rows={3} aria-label={label} placeholder={hint} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="cbar"><span className="sp" /><DictateButton setText={setText} scope={id} /></div>
      </div>
      <div className="acts">
        {back && <Btn onClick={back}>Back</Btn>}
        <Btn kind="pri" disabled={off || !text.trim()} onClick={() => onSend(text.trim())}>{cta}</Btn>
      </div>
    </>
  )
}

/** a tap this soon after a card came up was meant for the one before it */
const SETTLE = 450
function AskCard({ w, of }: { w: Waiting; of: number }) {
  const snap = useSnap()
  const offline = useUI((u) => !!u.offline)
  const { failed } = useAnswering()
  const { item, ask } = w
  const draft = `mask:${w.key}`
  const [words] = useDraft(draft)
  const [change, setChange] = useState(!!words)
  const asked = useRef(false) // its box takes the keyboard from a tap on Change, never from a draft found again
  const since = useRef(Date.now())
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!mine) return
    mine = false
    el.current?.focus({ preventScroll: true })
  }, [])
  const t = taskOfAsk(snap, w)
  const give = (option: string, text?: string) => {
    if (Date.now() - since.current < SETTLE) return
    mine = true
    shown = null
    void answer(w.key, { ask: ask.id, at: ask.at, option, ...(text ? { words: text } : {}) }, item.title).then((ok) => { if (ok) { setDraft(draft, ''); dictatedInto.delete(draft) } })
  }
  const tap = (option: string) => {
    if (Date.now() - since.current < SETTLE) return
    if (option === 'change') { asked.current = true; setChange(true) }
    else give(option)
  }
  const proof = proofOf(item)
  const advice = adviceOf(ask)
  const why = failed[w.key] || t?.mergeFailed
  const does = doesWords(ask, t ? onBranch(t) : null)
  return (
    <div ref={el} tabIndex={-1} className="card mdask" role="group" aria-label={`Momentum asks: ${item.title}`} data-ask={ask.id} data-card={`mask:${ask.id}`}>
      <span className="s mdtop"><span>{item.spaceName}</span>{of > 1 && <span>{of} waiting</span>}</span>
      <span className="t">{item.title}</span>
      <span className="mdq">{ask.question}</span>
      {proof && <Proof id={proof} />}
      {(advice || ask.why) && <span className="mdwhy"><I n="momentum" c="s16" /><span><b>{advice}</b> {ask.why}</span></span>}
      {change ? <Words id={draft} focus={asked.current} label={`What to change in ${item.title}`} hint="Say what to change" cta="Send the change" off={offline} back={() => setChange(false)} onSend={(x) => give('change', x)} /> : (
        <>
          <div className={ask.options.length > 3 || ask.options.some((o) => o.label.length > 14) ? 'acts mdacts tall' : 'acts mdacts'}>
            {ask.options.map((o) => <Btn key={o.id} kind={o.id === ask.recommended ? 'pri' : 'str'} disabled={offline} onClick={() => tap(o.id)}>{o.label}</Btn>)}
          </div>
          {does && <span className="s">{does}</span>}
        </>
      )}
      {why && <span className="s c-red" role="alert">{why}</span>}
      {offline && <span className="s" role="status">No connection. You can answer once it is back.</span>}
    </div>
  )
}

/* ---------- in the chat ---------- */
const Line = ({ a }: { a: Answered }) => <DoneRow><span className="mdline">{didWords(a)} · {a.title}{a.words && <> · “{a.words}”</>}</span></DoneRow>
const lastAt = (chat: Chat | undefined) => Math.max(0, ...(chat?.messages ?? []).map((m) => m.at ?? 0))

/** the answers from before the chat's newest message, each at its time (the newer ones: AtEnd, which redraws itself) */
export function answeredCards(snap: Snapshot, thread: Thread) {
  if (thread.task || !isMomentum(snap, thread.place) || !carriedNow()) return []
  const end = lastAt(getState().chats[thread.chat])
  return (current().now?.answers ?? []).filter((a) => a.at <= end).map((a) => ({ key: `mans:${a.ask}:${a.at}`, at: a.at, past: true, node: <Line a={a} /> as ReactNode }))
}

/** the end of Momentum's chat: the newest answers, the ones on their way, then the one card, or that nothing waits */
export function AtEnd({ chat, thread }: { chat: Chat | undefined; thread: Thread }) {
  const snap = useSnap()
  const { now } = useMomentum()
  const { going, failed } = useAnswering()
  const [, redraw] = useState(0)
  // the card waits for the chat's messages, as every card here does
  if (!snap || thread.task || !isMomentum(snap, thread.place) || !now?.decide || !now.ongoing || !chat || (chat.notice === 'opening' && !chat.messages.length)) return null
  const end = lastAt(chat)
  const all = waitingOf(now.ongoing, (w) => isThrough(w.key) || !!going[w.key] || settled(snap, w))
  const w = pickAsk(all, shown)
  shown = w?.key ?? null
  const carried = now.ongoing.filter((x) => x.state !== 'done').length
  return (
    <>
      {(now.answers ?? []).filter((a) => a.at > end).map((a) => <Line key={`${a.ask}:${a.at}`} a={a} />)}
      {Object.entries(going).map(([k, g]) => <div key={k} className="ref" role="status"><I n="working" c="s16" /><span className="mdline">{doingWords(g.option, g.title)}</span></div>)}
      {/* one that didn't go through while another is on screen: said here, and a tap brings it up */}
      {all.filter((x) => x !== w && failed[x.key]).map((x) => <button key={x.key} type="button" className="ref c-red" onClick={() => { shown = x.key; redraw((i) => i + 1) }}><I n="warn" c="s16" /><span className="mdline">{x.item.title}: your answer didn’t go through. Look again</span></button>)}
      {w && <AskCard key={w.key} w={w} of={all.length} />}
      <button type="button" className="mdgo" onClick={openOngoing}>
        <I n="momentum" c="s16" />
        <span className="n">{!w && <><b>Nothing needs you.</b> {meanwhile(now.ongoing)} </>}<span className="mdall">Ongoing{carried ? ` · ${carried}` : ''}</span></span>
        <I n="right" c="s16" />
      </button>
    </>
  )
}

/* ---------- Ongoing ---------- */
const STATE = { asks: 'Waits for you', working: 'Working', resting: 'Resting', done: 'Done' } as const

function Item({ x, open, toggle, close }: { x: OngoingItem; open: boolean; toggle: () => void; close: () => void }) {
  const snap = useSnap()
  const last = lastStep(x)
  const gone = x.ask && settled(snap, { key: askKey(x.ask), item: x, ask: x.ask })
  const asks = !!x.ask && !gone && !isThrough(askKey(x.ask))
  const t = last?.task ? taskFor(snap, last.task) : undefined
  const box = `mabout:${x.id}`
  const say = (words: string) => {
    const place = snap && momentumSpace(snap)
    if (!place) return
    close()
    go(place.id)
    send(place.chat, place.chat, about(x.title, words), false, true, dictatedInto.delete(box) ? 'dictated' : 'typed')
    setDraft(box, '')
  }
  return (
    <div className={open ? 'mdit on' : 'mdit'}>
      <button type="button" className="mdrow" aria-expanded={open} onClick={toggle}>
        <span className="mdh"><b>{x.title}</b><em className={asks ? 'c-ask' : undefined}>{asks ? STATE.asks : STATE[x.state === 'asks' ? 'resting' : x.state]}</em></span>
        {x.goal && <span>{x.goal}</span>}
        {last && <span className="s">Last: {last.note || last.title}{last.at ? ` · ${agoShort(last.at)}` : ''}</span>}
        {x.next && <span className="s">Next: {x.next}</span>}
      </button>
      {open && (
        <div className="mdin">
          {asks && <Btn kind="str" onClick={() => { shown = askKey(x.ask!); close(); const p = snap && momentumSpace(snap); if (p) go(p.id) }}>Answer it: {x.ask!.question}</Btn>}
          {t && <button type="button" className="fold" onClick={() => { close(); openTaskRow(t) }}><I n="right" c="s16" />Open its last task</button>}
          <Words id={box} label={`Say something about ${x.title}`} hint="Say something about this" cta="Send to Momentum" onSend={say} />
        </div>
      )}
    </div>
  )
}
export function openOngoing() {
  openForm(function Ongoing({ close }) {
    const { now } = useMomentum()
    const [open, setOpen] = useState<string | null>(null)
    const [done, setDone] = useState(false)
    const all = inOrder(now?.ongoing ?? []), live = all.filter((x) => x.state !== 'done'), over = all.filter((x) => x.state === 'done')
    const row = (x: OngoingItem) => <Item key={x.id} x={x} open={open === x.id} toggle={() => setOpen(open === x.id ? null : x.id)} close={close} />
    return (
      <>
        <div className="mdhd"><h2>Ongoing</h2><IB icon="x" label="Close" onClick={close} /></div>
        <p className="mdp">{live.length ? 'What Momentum carries on with. Tap one to say something about it.' : 'Momentum carries nothing on yet. Tell it in its chat what matters next.'}</p>
        <div className="mdlist">
          {live.map(row)}
          {!!over.length && <button type="button" className="fold" aria-expanded={done} onClick={() => setDone(!done)}><I n={done ? 'down' : 'right'} c="s16" />Done · {over.length}</button>}
          {done && over.map(row)}
        </div>
      </>
    )
  }, { label: 'Ongoing' })
}
