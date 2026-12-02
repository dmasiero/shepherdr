// Update <agent>: a chat whose agent (Claude Code, Codex) has a newer version shows a small update button beside its
// agent line, and the row in its menu (a space's header menu, a task's ⋯). Either asks first, then the server runs
// the CLI's own update on the chat's machine and reopens the chat on the same conversation
// (service/agent-update.ts). An agent that can't update this way never shows either.
import { act, dismissNotice, getState, notice, type MenuRow } from '@client/kernel.ts'
import { confirm } from '@client/overlay.tsx'
import { IB } from '@client/ui.tsx'
import type { Chat } from '@shared/types.ts'

const NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex' }

/** what a chat's agent can update to, and its name; null when there is nothing to update. fork: `restart` when that
 *  version is installed already (a Nix install, which can't run the CLI's own update): only a restart is offered
 *  (FORK.md "Update button on Nix installs") */
export function updateOf(chat: Chat | undefined): { name: string; to: string; restart: boolean } | null {
  const a = chat?.agent
  if (!a?.update || !NAMES[a.kind] || chat?.finished) return null
  return { name: NAMES[a.kind], to: a.update, restart: !!a.updateRestart }
}

const going = new Set<string>()

/** asks, then updates: a spinner while it runs (a minute or so), then what happened */
export function askUpdate(key: string) {
  const u = updateOf(getState().chats[key])
  if (!u || going.has(key)) return
  // fork: a restart alone when the newer version is installed already (Nix)
  confirm(u.restart ? {
    title: `Restart to use ${u.to}?`,
    body: `${u.name} ${u.to} is installed on this machine. ${u.name} closes and opens again on this same conversation, on ${u.to}.`,
    ok: 'Restart',
    run: () => go(key, u),
  } : {
    title: `Update ${u.name}?`,
    body: `${u.name} ${u.to} is out. ${u.name} closes, updates and opens again on this same conversation. If the update fails, it keeps running as it is.`,
    ok: 'Update',
    run: () => go(key, u),
  })
}

async function go(key: string, u: { name: string; to: string; restart: boolean }) {
  going.add(key)
  const spin = notice(u.restart ? `Restarting ${u.name}…` : `Updating ${u.name}…`, { busy: true })
  try {
    const r = await act<{ ok?: boolean; error?: string; words?: string; version?: string; behind?: string[] }>({ type: 'agent-update', chat: key })
    dismissNotice(spin)
    if (r.ok === false) notice(r.error || 'The update did not work.', { tone: 'error' })
    // fork: the other chats still on an older version, by name, and Restart all for them (FORK.md "Restart all chats
    // onto a new Claude Code")
    else if (r.behind?.length) notice(r.words || `${u.name} is updated.`, { tone: 'ok', ms: 30_000, act: { label: 'Restart all', run: () => askRestartAll(key) } })
    else notice(r.words || `${u.name} is updated.`, { tone: 'ok' })
  } catch (e) {
    dismissNotice(spin)
    notice(e instanceof Error && e.message ? e.message : 'The update did not work.', { tone: 'error' })
  } finally {
    going.delete(key)
  }
}

/** the chat's menu row: "Update Claude Code", the new version at its right (fork: "Restart to use 2.1.334" on Nix;
 *  "Restart all onto 2.1.334" while other chats on its machine run an older version than the one installed there) */
export function updateRows(key: string): MenuRow[] {
  const c = getState().chats[key], u = updateOf(c), all = c?.finished ? null : c?.agent?.restartAll
  const rows: MenuRow[] = [
    ...(u ? [{ icon: 'reload' as const, label: u.restart ? `Restart to use ${u.to}` : `Update ${u.name}`, ...(u.restart ? {} : { value: u.to }), run: () => askUpdate(key) }] : []),
    // fork: FORK.md "Restart all chats onto a new Claude Code"
    ...(all ? [{ icon: 'reload' as const, label: `Restart all onto ${all.to}`, value: String(all.n), run: () => askRestartAll(key) }] : []),
  ]
  return rows
}

// fork: Restart all onto a new version (FORK.md "Restart all chats onto a new Claude Code"). Every chat of this agent
// on the chat's machine that runs an older version than the one installed there closes and opens again on its own
// conversation (service/agent-update.ts restartAll). Asked once, naming them; one that works or asks is never
// interrupted, only left as it is, and said.
type Plan = { ok?: boolean; error?: string; name?: string; version?: string; go?: string[]; skip?: { name: string; why: string }[]; done?: string[]; failed?: string[]; words?: string }
let restarting = false

/** names one per line */
const Names = ({ list }: { list: string[] }) => <>{list.map((n, i) => <span key={i}><br />{n}</span>)}</>

/** asks which chats first (a dry run), then, once the person says yes, restarts them */
export async function askRestartAll(key: string) {
  if (restarting) return
  let p: Plan
  const spin = notice('Finding the chats on an older version…', { busy: true })
  try {
    p = await act<Plan>({ type: 'agent-restart-all', chat: key, dry: true })
  } catch (e) {
    dismissNotice(spin)
    return void notice(e instanceof Error && e.message ? e.message : 'Restart all did not work.', { tone: 'error' })
  }
  dismissNotice(spin)
  if (p.ok === false) return void notice(p.error || 'Restart all did not work.', { tone: 'error' })
  const go = p.go ?? [], skip = p.skip ?? [], v = p.version ?? ''
  if (!go.length && !skip.length) return void notice(`Every chat here already runs ${p.name ?? ''} ${v}.`.replace('  ', ' '), { tone: 'ok' })
  if (!go.length) return void notice(`Nothing to restart now: ${skip.map((s) => `${s.name} (${s.why})`).join(', ')}. Restart all again once they're done.`, { tone: 'ok', ms: 15_000 })
  confirm({
    title: go.length === 1 ? `Restart 1 chat onto ${v}?` : `Restart ${go.length} chats onto ${v}?`,
    body: (
      <>
        {go.length === 1 ? 'This chat closes' : 'These chats close'} and {go.length === 1 ? 'opens' : 'open'} again on {go.length === 1 ? 'its' : 'their'} own conversation{go.length === 1 ? '' : 's'}, on {p.name} {v}:
        <Names list={go} />
        {skip.length > 0 && (
          <>
            <br />
            <br />
            Left as {skip.length === 1 ? 'it is' : 'they are'}, so nothing is cut off:
            <Names list={skip.map((s) => `${s.name} (${s.why})`)} />
          </>
        )}
      </>
    ),
    ok: 'Restart all',
    run: () => restartAll(key, go.length),
  })
}

async function restartAll(key: string, n: number) {
  restarting = true
  const spin = notice(n === 1 ? 'Restarting 1 chat…' : `Restarting ${n} chats…`, { busy: true })
  try {
    const r = await act<Plan>({ type: 'agent-restart-all', chat: key })
    dismissNotice(spin)
    if (r.ok === false) notice(r.error || 'Restart all did not work.', { tone: 'error' })
    else notice(r.words || 'Restarted.', { tone: r.failed?.length ? 'error' : 'ok', ...(r.skip?.length || r.failed?.length ? { sticky: true } : {}) })
  } catch (e) {
    dismissNotice(spin)
    notice(e instanceof Error && e.message ? e.message : 'Restart all did not work.', { tone: 'error' })
  } finally {
    restarting = false
  }
}

/** the quiet hint beside the agent line: a small update button, only while a newer version is out */
export function UpdateHint({ chat }: { chat: Chat | undefined }) {
  const u = updateOf(chat)
  if (!u || !chat) return null
  return <IB icon="reload" className="agent-upd" label={u.restart ? `Restart to use ${u.name} ${u.to}` : `Update ${u.name} to ${u.to}`} onClick={() => askUpdate(chat.key)} />
}
