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
