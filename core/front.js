// fork: (Codex task wrongly shown gone) The program in front of a terminal, when herdr-core can't say: Codex (seen with
// 0.179) closes its process to others of its account, so its folder can't be read, and herdr-core, whose foreground must
// have one, gives none at all while Codex runs. The system still tells the terminal's foreground process group and its
// leader's name. As shepherdr-task's foreground.py.

/** Prints "<pid> <name>" of what is in front on the terminal process $1 is on, or nothing. */
export const FRONT = `
pid="$1"
if [ -r /proc/self/stat ]; then
  f=$(sed 's/^.*) //' "/proc/$pid/stat" 2>/dev/null | cut -d' ' -f6)
else
  f=$(ps -o tpgid= -p "$pid" 2>/dev/null | tr -d ' ')
fi
case "$f" in ''|0|*[!0-9]*) exit 0;; esac
if [ -r /proc/self/stat ]; then n=$(cat "/proc/$f/comm" 2>/dev/null); else n=$(ps -o comm= -p "$f" 2>/dev/null); fi
[ -n "$n" ] && echo "$f $n"
true`;

/** A live terminal's foreground { pid, name } looked up on its machine (run: a script and its args -> { stdout }), or
 *  null when that can't be told either. */
export async function lookFront(run, t) {
  if (t?.state !== "live" || !t.pid) return null;
  const m = /^(\d+) (.+)$/.exec(String((await run(FRONT, ["front", String(t.pid)]))?.stdout ?? "").trim());
  return m ? { pid: Number(m[1]), name: m[2] } : null;
}
