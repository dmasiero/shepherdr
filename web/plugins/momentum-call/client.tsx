// The Alignment Call (Momentum's direction): its screens. On a desktop it takes Everything's chat's place, the tasks still
// beside it; on a phone the whole screen. What happens is flow.ts; the recording is sound.ts.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { definePlugin, getState, has, registry, setUI, useDraft, useSnap, useUI } from '@client/kernel.ts'
import { available } from '@client/commands.ts'
import { confirm } from '@client/overlay.tsx'
import { callSample } from '../voice/call.ts'
import { Btn, cx, Hd, I, IB, useGrow, useScrolled } from '@client/ui.tsx'
import { Wave } from '@client/wave.tsx'
import { useReorder, useStill } from '@client/reorder.tsx'
import type { IconName } from '@client/icons.ts'
import { keyOf, titleOf } from '@shared/momentum.ts'
import { isEverything, isMomentum } from '@shared/view.ts'
import { addNote, again, done, end, going, hold, leave, micSample, more, move, open, pause, record, reply, setMode, talk, throwAway, useFlow, useSecs, watch, wrapUp, type Flow } from './flow.ts'
import { mmss, saying, type Change, type Entry } from './steps.ts'
import './call.css'

/** out loud, where this app has a voice at all */
const spoken = (f: Flow) => f.mode === 'spoken' && has('voice')

/** the box: words, Enter on a keyboard or the round button on a phone; its words stay through a reload */
function Box({ hint, send, children, disabled }: { hint: string; send: (t: string) => unknown; children?: ReactNode; disabled?: boolean }) {
  const [text, setText] = useDraft('momentum-call')
  const phone = useUI((u) => u.phone)
  const ref = useRef<HTMLTextAreaElement>(null)
  useGrow(ref, text)
  const go = () => { if (!disabled && text.trim() && send(text) !== false) setText('') }
  return (
    <div className="cbox">
      <div className="crow">
        <textarea ref={ref} className="cin" rows={1} placeholder={hint} aria-label={hint} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !phone && !e.nativeEvent.isComposing) { e.preventDefault(); go() } }} />
      </div>
      {(children || text.trim()) && (
        <div className="mcrec">
          {children}
          {text.trim() && <button type="button" className="send" aria-label="Send" disabled={disabled} onClick={go}><I n="send" c="s16" /></button>}
        </div>
      )}
    </div>
  )
}

const Say = ({ title, children }: { title: string; children?: ReactNode }) => <div className="mcstart"><h2>{title}</h2>{children}</div>
const Dots = () => <I n="working" c="s22" />
const Problem = ({ text }: { text: string }) => <p className="mcbad" role="alert"><I n="warn" c="s16 c-red" /><span>{text}</span></p>

function Before() {
  return (
    <Say title="Talk for as long as you like">
      <p>What matters, what’s bugging you, what can wait. Nothing interrupts you, and you can pause any time.</p>
      <button type="button" className="mcrecb" aria-label="Start recording" onClick={record}><I n="mic" /></button>
      <b>Start recording</b>
    </Say>
  )
}

function Time() {
  return <span className="mcbig">{mmss(useSecs())}</span>
}
function Present({ f }: { f: Flow }) {
  const on = f.mic === 'on'
  const any = !!f.kept?.pieces || on
  return (
    <>
      <div className="mcstart mcpres">
        {any || f.mic === 'asking' ? (
          <>
            <Time />
            <Wave className="mcwave" on={on} sample={micSample} />
            <b><span className={cx('mcdot', !on && 'off')} />{on ? 'Recording' : f.mic === 'asking' ? 'Waiting for the microphone' : 'Paused'}</b>
            <p>{on ? 'Saved as you talk. Take your time.' : f.mic === 'asking' ? 'Allow it if your browser asks.' : 'Everything so far is saved.'}</p>
          </>
        ) : (
          <><h2>Type for as long as you like</h2><p>Saved as you go. You can record too, any time.</p></>
        )}
        {f.trouble && <Problem text={f.trouble} />}
      </div>
      {!!f.kept?.notes.length && <div className="mcnotes">{f.kept.notes.map((n, i) => <div className="mcnote" key={i}>{any && <time>{mmss(n.s)} · typed</time>}{n.text}</div>)}</div>}
    </>
  )
}

const MODES = [['spoken', 'Spoken'], ['written', 'Written']] as const
function Reading({ f }: { f: Flow }) {
  if (f.error) return <Say title="That didn’t work"><Problem text={f.error} /></Say>
  const secs = f.kept?.secs ?? f.draft?.secs ?? 0
  return (
    <div className="mcstart">
      <Dots />
      <h2>{secs < 90 ? 'Reading what you said' : `Reading your ${Math.round(secs / 60)} minutes`}</h2>
      {has('voice') && (
        <>
          <p>How do you want the recap?</p>
          <div className="seg" role="group" aria-label="The recap">{MODES.map(([m, t]) => <button type="button" key={m} aria-pressed={f.mode === m} onClick={() => setMode(m)}>{t}</button>)}</div>
        </>
      )}
    </div>
  )
}

function Spoken({ id, recap }: { id: string; recap: string[] }) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [s, setS] = useState({ ready: false, on: false, at: 0, of: 0, bad: null as string | null })
  useEffect(() => {
    let gone = false, url = ''
    const el = (audio.current = new Audio())
    const now = () => !gone && setS((x) => ({ ...x, on: !el.paused && !el.ended, at: el.currentTime, of: Number.isFinite(el.duration) ? el.duration : 0 }))
    for (const e of ['play', 'pause', 'timeupdate', 'ended', 'loadedmetadata']) el.addEventListener(e, now)
    void (async () => {
      try {
        const r = await fetch(`api/momentum/call/${id}/recap.wav`)
        if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error || 'The voice could not read it.')
        url = URL.createObjectURL(await r.blob())
        if (gone) return URL.revokeObjectURL(url)
        el.src = url
        setS((x) => ({ ...x, ready: true }))
        // a phone may want its own tap first: then Play waits
        await el.play().catch(() => undefined)
      } catch (e) { if (!gone) setS((x) => ({ ...x, bad: (e as Error).message })) }
    })()
    return () => { gone = true; el.pause(); if (url) URL.revokeObjectURL(url) }
  }, [id])
  const part = s.of ? s.at / s.of : 0
  const at = s.ready && (s.on || s.at > 0) ? saying(recap, part) : -1
  return (
    <>
      {s.bad ? <Problem text={s.bad} /> : (
        <div className="mcplayer">
          <button type="button" className="send" disabled={!s.ready} aria-label={s.on ? 'Pause' : 'Play'} onClick={() => { const el = audio.current; if (el) s.on ? el.pause() : void el.play().catch(() => undefined) }}><I n={!s.ready ? 'working' : s.on ? 'pause' : 'play'} c="s16" /></button>
          <span className="mctrack"><i style={{ width: `${part * 100}%` }} /></span>
          <span className="mctm">{s.ready ? mmss(s.at) : 'Getting the voice'}</span>
        </div>
      )}
      <div className="mcsay">{recap.map((p, i) => <p key={i} className={at < 0 ? 'was' : i === at ? 'now' : i < at ? 'was' : ''}>{p}</p>)}</div>
    </>
  )
}
function Written({ f: live }: { f: Flow }) {
  const [f, still] = useStill(live)
  const d = f.draft!
  return (
    <div className="msgs mcmsgs">
      <div className="b">
        <div className="md">
          {d.recap.map((p, i) => <p key={i}>{p}</p>)}
        </div>
      </div>
      {!!d.focuses.length && <Order list={d.focuses} still={still} />}
    </div>
  )
}

const Words = ({ x }: { x: { space: string | null; text: string } }) => <span className="n">{titleOf(x.text)} {x.space && <span className="sp2">{x.space}</span>}</span>
/** the list as it was saved: to read */
function Rank({ list }: { list: { space: string | null; text: string }[] }) {
  return (
    <>
      {list.map((x, i) => (
        <div className="mcfo" key={`${i} ${x.text}`}>
          <span className="mcrk">{i + 1}</span>
          <Words x={x} />
        </div>
      ))}
    </>
  )
}
/** the live list, to put in order by hand. still: what is around it waits while a row is under a finger */
function Order({ list, still }: { list: Entry[]; still: (on: boolean) => void }) {
  const ids = list.map(keyOf)
  const r = useReorder({ ids, move, whole: true, hold: (on) => { hold(on); still(on) } })
  return (
    <div className="card mcnow" role="group" aria-label="Your focuses, most important first">
      <span className="t">Right now{list.length > 1 && <span className="mchint">Drag to reorder</span>}</span>
      {list.length ? (
        <div className="mcord" ref={r.box}>
          {list.map((x, i) => (
            <div className="mcfo" key={ids[i]} {...r.row(ids[i]!)}>
              <span className="mcrk">{r.at(i) + 1}</span>
              <Words x={x} />
              {r.grip(ids[i]!, titleOf(x.text))}
            </div>
          ))}
        </div>
      ) : <span className="s">No focuses yet. Say what should be on the list.</span>}
      {r.live}
    </div>
  )
}
/** what was said, then the one live list under the newest words: new words come in above it, so it is always in sight */
function Wrap({ f: live }: { f: Flow }) {
  const [f, still] = useStill(live)
  const d = f.draft!
  const box = useRef<HTMLDivElement>(null)
  const lines = d.wrapup.filter((w) => !w.hand)
  // down to the list's end, but never past the newest words
  useEffect(() => {
    const sc = box.current?.closest('.scroll'), said = [...(box.current?.querySelectorAll(':scope > .b') ?? [])].at(-1)
    if (sc) sc.scrollTop = Math.min(sc.scrollHeight, said ? said.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 8 : Infinity)
  }, [lines.length, d.focuses.length, f.busy, f.error])
  if (f.busy === 'saving') return <div className="mcstart"><Dots /><h2>Saving what you settled</h2></div>
  return (
    <div className="msgs mcmsgs" ref={box}>
      {lines.map((w, i) => <div key={i} className={cx('b', w.who === 'you' && 'mine', i > 0 && 'gap')}>{w.text}</div>)}
      {(f.busy === 'reply' || d.busy === 'reply') && <div className="b gap" aria-label="Thinking"><I n="working" c="s16" /></div>}
      {f.error && <Problem text={f.error} />}
      <Order list={d.focuses} still={still} />
    </div>
  )
}

const KIND: Record<Change['kind'], { icon: IconName; c?: string }> = { new: { icon: 'plus', c: 'c-ready' }, moved: { icon: 'swap' }, off: { icon: 'right' }, later: { icon: 'clock' }, big: { icon: 'pen' } }
function Saved({ f }: { f: Flow }) {
  const s = f.saved!
  return (
    <>
      <div className="mcstart mcsaved">
        <I n="ready" c="c-ready s22" />
        <h2>Saved to Momentum’s memory</h2>
        <p>The next run steers by this list. Your older calls still count, this one updates them.</p>
      </div>
      <div className="mccard"><span className="t">Right now</span>{s.focuses.length ? <Rank list={s.focuses} /> : <span className="s">No focuses.</span>}</div>
      {!!s.changes.length && (
        <div className="mccard">
          <span className="t">What changed</span>
          {s.changes.map((c, i) => <div className="mcfo" key={i}><I n={KIND[c.kind].icon} c={cx('s16', KIND[c.kind].c)} /><span className="n">{c.text} {c.kind === 'off' && <span className="sp2">taken off</span>}</span></div>)}
        </div>
      )}
    </>
  )
}

function Foot({ f }: { f: Flow }) {
  const talking = useUI((u) => u.call)
  const [text, setText] = useDraft('momentum-call')
  if (f.step === 'before') return <Box hint="Or type instead" send={addNote} />
  if (f.step === 'present') {
    const on = f.mic === 'on'
    const any = on || !!f.kept?.pieces
    return (
      <Box hint="Type a note, any time" send={addNote}>
        <Btn kind="str" disabled={f.mic === 'asking'} onClick={on ? pause : record}><I n={on ? 'pause' : 'mic'} c="s16" />{on ? 'Pause' : any ? 'Resume' : 'Record'}</Btn>
        <Btn kind="pri" disabled={f.mic === 'asking'} onClick={() => { if (text.trim()) { addNote(text); setText('') } void done() }}>I’m done</Btn>
      </Box>
    )
  }
  if (f.step === 'reading') {
    if (!f.error) return null
    return <div className="acts">{f.kept && <Btn onClick={more}>Say more</Btn>}<Btn kind="pri" onClick={again}>Try again</Btn></div>
  }
  if (f.step === 'recap') return (
    <div className="acts mcsides">
      {has('voice') ? <Btn onClick={() => setMode(f.mode === 'spoken' ? 'written' : 'spoken')}>{spoken(f) ? 'Read it instead' : 'Hear it instead'}</Btn> : <span />}
      <Btn kind="pri" onClick={() => wrapUp(spoken(f))}>Answer and wrap up</Btn>
    </div>
  )
  if (f.step === 'wrap') {
    if (f.busy === 'saving') return null
    const d = f.draft!
    return (
      <>
        {f.error && <div className="acts mcretry">{d.ending && <Btn onClick={() => void end(true)}>Save it as it is</Btn>}<Btn kind="str" onClick={again}>Try again</Btn></div>}
        {!f.busy && !talking && !!d.suggest.length && <div className="mcsugs">{d.suggest.map((x) => <button type="button" className="sug" key={x} onClick={() => reply(x)}>{x}</button>)}</div>}
        <Box hint={talking ? 'Talk, or type here' : 'Type your answer'} send={reply} disabled={!!f.busy}>
          {talking ? <><I n="mic" c="s16" /><Wave className="mcline" on sample={callSample} /></> : has('voice') ? <Btn disabled={!!f.busy} onClick={talk}><I n="mic" c="s16" />Talk</Btn> : null}
          <span className="sp" />
          <Btn className="mcred" disabled={f.busy === 'reply'} onClick={() => void end()}><I n="end" c="s16" />End call</Btn>
        </Box>
      </>
    )
  }
  const memory = registry.commands.find((c) => c.id === 'momentum.memory.open' && available(c))
  return <div className="acts">{memory && <Btn kind="str" onClick={() => { leave(); memory.run() }}>Open the memory</Btn>}<Btn kind="pri" onClick={leave}>Done</Btn></div>
}

const STEPS = ['Present', 'Recap', 'Wrap-up']
const AT = { before: 0, present: 0, reading: 1, recap: 1, wrap: 2, saved: 3 } as const
/** what filling the window put away, to bring back */
let put: { sideOff: boolean; pane: string | null; task: string | null; art: string | null } | null = null

function CallView() {
  const f = useFlow()
  const phone = useUI((u) => u.phone)
  const wide = useUI((u) => u.sideOff && !u.pane)
  const scroll = useRef<HTMLDivElement>(null)
  const scrolled = useScrolled(scroll)
  const n = f.kept?.notes.length ?? 0
  useEffect(() => { const el = scroll.current; if (el && f.step === 'present' && n) el.scrollTop = el.scrollHeight }, [n, f.step])
  useEffect(() => () => { if (put) { const p = put; put = null; setUI({ sideOff: p.sideOff }) } }, [])
  const fill = () => {
    if (wide) { const p = put; put = null; setUI(p ?? { sideOff: false }) }
    else { const { ui } = getState(); put = { sideOff: ui.sideOff, pane: ui.pane, task: ui.task, art: ui.art }; setUI({ sideOff: true, pane: null, task: null, art: null }) }
  }
  return (
    <div className="mc" role="region" aria-label="Alignment Call">
      <Hd back={{ label: 'Leave the call, it is kept', run: leave }} title="Alignment Call" scrolled={scrolled}>
        {going() && <IB icon="bin" label="Throw this call away" disabled={f.busy === 'saving'} onClick={() => confirm({ title: 'Throw this call away?', body: 'What you said and typed in it is deleted. Momentum’s memory stays as it was.', ok: 'Throw away', danger: true, run: throwAway })} />}
        {!phone && <IB icon={wide ? 'shrink' : 'expand'} label={wide ? 'Back to the chat column' : 'Fill the window'} onClick={fill} />}
      </Hd>
      <div className="mcsteps">{STEPS.map((t, i) => <span key={t} className={i === AT[f.step] ? 'on' : i < AT[f.step] ? 'was' : ''} aria-current={i === AT[f.step] ? 'step' : undefined}>{t}</span>)}</div>
      <div className="scroll" ref={scroll}>
        <div className="mccw">
          {f.step === 'before' ? <Before /> : f.step === 'present' ? <Present f={f} /> : f.step === 'reading' ? <Reading f={f} />
            : f.step === 'recap' ? (spoken(f) ? <Spoken id={f.draft!.id} recap={f.draft!.recap} /> : <Written f={f} />)
            : f.step === 'wrap' ? <Wrap f={f} /> : <Saved f={f} />}
        </div>
      </div>
      <div className="mcfoot"><Foot f={f} /></div>
    </div>
  )
}

/** a phone's whole screen, under the app's own dialogs and toasts */
function Full() {
  const on = useUI((u) => u.mcall && u.phone)
  const snap = useSnap()
  return on && snap ? <div className="mcfull"><CallView /></div> : null
}

export default definePlugin({
  name: 'momentum-call',
  setup(reg) {
    reg.middle.push({ when: (ui) => ui.mcall && !ui.phone, View: CallView })
    reg.overlays.push(Full)
    reg.commands.push({ id: 'momentum.call.start', get title() { return going() ? 'Continue your Alignment Call' : 'Start an Alignment Call' }, area: 'Voice', icon: 'mic', words: 'momentum alignment call focus direction talk record', run: open })
    // from Everything's own menu too: the round button beside its box stays the one-tap voice call
    reg.spaceMenu.push({ order: 5, rows: (place, head) => { const s = getState().snap; return s && ((head && isEverything(s, place.id)) || isMomentum(s, place.id)) ? [{ icon: 'mic', label: going() ? 'Continue your Alignment Call' : 'Alignment Call', run: open }] : [] } })
    if (typeof window !== 'undefined') watch()
  },
})
