// Update an agent's CLI (Claude Code, Codex) its own official way, then reopen the chat on the same conversation.
// Shepherdr only notices a newer version and runs the CLI's own update command: each CLI knows how it was installed
// (its own installer, npm, Homebrew) and updates itself that way. An agent not listed here shows no Update.

/** each CLI that can update itself: its package on npm (where its newest version is read) and its own update command */
export const UPDATERS = {
  claude: { name: "Claude Code", pkg: "@anthropic-ai/claude-code", update: ["claude", "update"] },
  codex: { name: "Codex", pkg: "@openai/codex", update: ["codex", "update"] },
};

/** the version a CLI's --version prints ("2.1.332 (Claude Code)", "codex-cli 0.163.0"), else null */
export function versionOf(text) {
  return /(\d+\.\d+\.\d+(?:-[\w.]+)?)/.exec(String(text ?? ""))?.[1] ?? null;
}

/** a > b, by their numbers (a pre-release counts as older than its release) */
export function newer(a, b) {
  if (!a || !b) return false;
  const parts = (v) => { const [main, pre] = String(v).split("-"); return { n: main.split(".").map((x) => Number(x) || 0), pre: pre ?? null }; };
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] ?? 0) !== (y.n[i] ?? 0)) return (x.n[i] ?? 0) > (y.n[i] ?? 0);
  if (x.pre === y.pre) return false;
  return x.pre === null ? true : y.pre === null ? false : x.pre > y.pre;
}

/** the npm tag a CLI updates from: Claude Code's own setting autoUpdatesChannel ("stable" lags "latest") */
export function channelOf(kind, settingsText) {
  if (kind !== "claude") return "latest";
  try { return JSON.parse(settingsText || "{}")?.autoUpdatesChannel === "stable" ? "stable" : "latest"; } catch { return "latest"; }
}

/** What a chat's agent runs: the version its own log says this process wrote (meta.version, written after it
 *  started), else what is installed on its machine (a process just started runs that). */
export function runningVersion(meta, startedMs, installed) {
  if (meta?.version && (!startedMs || (meta.versionAt ?? 0) >= startedMs)) return meta.version;
  return installed ?? null;
}

/** the version a chat can update to, or null: the newest is newer than what it runs now */
export function updateTo(running, latest) {
  return running && latest && newer(latest, running) ? latest : null;
}

/** The toast after an update: the new version, and what the other chats of that agent on that machine do. */
export function doneWords(name, version, others) {
  const first = `${name} is now ${version}.`;
  // fork: the chats still behind, by name (FORK.md "Restart all chats onto a new Claude Code")
  if (Array.isArray(others)) return others.length ? `${first} ${behindWords(others)}` : first;
  if (!others) return first;
  return `${first} ${others === 1 ? "1 other chat" : `${others} other chats`} on this machine get${others === 1 ? "s" : ""} it when ${others === 1 ? "it restarts" : "they restart"}.`;
}

// fork: managed installs (FORK.md "Update button on Nix installs"). A CLI that a package manager it can't update put
// there (Nix) must never run its own updater: Claude Code's `claude update` doesn't know Nix installed it, so it
// downloads its generic Linux build into ~/.local/bin, which NixOS can't run, and every agent started after finds that.
// There the app only restarts a chat onto the newer version the person's Nix config already installed, else offers
// nothing. Homebrew and npm stay with the CLI's own update, which knows them.
const NIX_PATHS = ["/nix/store/", "/nix/var/nix/profiles/", "/etc/profiles/per-user/", "/run/current-system/", "/.nix-profile/", "/.local/state/nix/profiles/"];

/** the package manager that installed a CLI found at `path` (its link resolved to `resolved`), when the CLI can't
 *  update itself there, else null */
export function managedBy(path, resolved) {
  return [path, resolved].some((p) => typeof p === "string" && NIX_PATHS.some((n) => p.includes(n))) ? "Nix" : null;
}

/** What a chat can be offered: `to` the version it gets; `restart` when only a restart is needed (a managed install
 *  already has it). A managed install never gets the CLI's own update; a CLI that won't run is offered nothing. */
export function offerOf(running, inst, latest) {
  if (!inst || inst.broken) return null;
  if (inst.managed) return running && inst.version && newer(inst.version, running) ? { to: inst.version, restart: true } : null;
  const to = updateTo(running, latest);
  return to ? { to } : null;
}

/** reads what `$1` resolves to on PATH and what it prints for --version: its path, the path its links lead to, the
 *  exit code of --version (127: not found) and its first line, then Claude Code's settings (its update channel) */
export const INSTALLED_SH = `p=$(command -v "$1" 2>/dev/null); r=; c=127; v=;
if [ -n "$p" ]; then r=$( { readlink -f "$p" || realpath "$p"; } 2>/dev/null ); v=$("$p" --version 2>/dev/null </dev/null); c=$?; fi
printf '%s\\n%s\\n%s\\n' "$p" "$r" "$c"; printf '%s\\n' "$v" | head -n 1; cat "$HOME/.claude/settings.json" 2>/dev/null`;

/** INSTALLED_SH's output: the version only when --version ran (a binary that won't run is never "installed") */
export function parseInstalled(kind, text) {
  const [path = "", resolved = "", code = "", first = "", ...rest] = String(text ?? "").split("\n");
  const ran = path !== "" && code.trim() === "0";
  return {
    version: ran ? versionOf(first) : null,
    channel: channelOf(kind, rest.join("\n")),
    path: path || null,
    managed: path ? managedBy(path, resolved) : null,
    // found but won't run (NixOS and a generic Linux build: "Could not start dynamically linked executable")
    broken: path !== "" && !ran,
  };
}

// fork: Restart all onto a new version (FORK.md "Restart all chats onto a new Claude Code"). After one chat updates,
// the others of that agent on that machine that still run an older version than the one installed there: named as
// the app names them, counted, and restarted together on their own conversations, never one mid-turn or asking.

/** The chats that run an older version than `installed` (the same runningVersion() rule as the update button). Each
 *  chat: { addr, name, meta, startedMs, state }; -> those behind, each with the version it runs. A chat whose version
 *  can't be told counts as running what is installed (a process just started runs that), so it is never counted. */
export function behindOf(chats, installed) {
  if (!installed) return [];
  return (chats ?? []).map((c) => ({ ...c, running: runningVersion(c.meta, c.startedMs, installed) }))
    .filter((c) => c.running && newer(installed, c.running));
}

/** why a chat isn't restarted now, else null: one never interrupted mid-turn or while it asks */
export function holdOf(state) {
  return state === "working" ? "working" : state === "blocked" ? "waiting on an answer" : null;
}

/** Which of the behind chats restart now and which wait, with why: { go, skip: [{ ...chat, why }] } */
export function planRestart(behind) {
  const go = [], skip = [];
  for (const c of behind ?? []) { const why = holdOf(c.state); if (why) skip.push({ ...c, why }); else go.push(c); }
  return { go, skip };
}

/** names as a list a person reads: "a", "a and b", "a, b and c" */
export function listWords(names) {
  const n = (names ?? []).filter(Boolean);
  return n.length <= 1 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

/** "5 other chats still run 2.1.332: #a, #b, …", or "" when none: the versions they run when all the same */
export function behindWords(behind) {
  const n = (behind ?? []).length;
  if (!n) return "";
  const vers = [...new Set(behind.map((c) => c.running))];
  const ver = vers.length === 1 ? vers[0] : "an older version";
  return `${n === 1 ? "1 other chat still runs" : `${n} other chats still run`} ${ver}: ${listWords(behind.map((c) => c.name))}.`;
}

/** What Restart all did, in words: restarted, skipped (and why), failed. */
export function restartAllWords(version, r) {
  const parts = [];
  if (r.done?.length) parts.push(`${listWords(r.done)} ${r.done.length === 1 ? "runs" : "run"} ${version} now.`);
  if (r.skip?.length) parts.push(`Left as ${r.skip.length === 1 ? "it was" : "they were"}: ${listWords(r.skip.map((s) => `${s.name} (${s.why})`))}. Restart ${r.skip.length === 1 ? "it" : "them"} once done.`);
  if (r.failed?.length) parts.push(`${listWords(r.failed)} didn't start again: open ${r.failed.length === 1 ? "its chat" : "each chat"} and press Restart.`);
  return parts.join(" ") || `Every chat already runs ${version}.`;
}
