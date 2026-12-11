// fork: (Chats stall at the exec limit) herdr-core runs at most 16 execs at once on each machine (counted by the
// core that runs them, for every client together: this service, shepherdr-task, agents' own `hc exec`, other
// machines' services). Every chat a page follows reads its log with one exec a second, all on the same beat, so 16
// chats on one machine filled every slot by themselves, and any other exec was refused; each refused chat logged
// "chat <id>: 16 execs are running already" and tried again the next second.
//
// This gate is the service's side: at most MAX of its own execs run on a machine at once (the rest wait in line,
// chats' reads first), and a call the core refuses for full slots waits and is sent again (BACKOFF, doubling to
// BACKOFF_MAX) instead of failing, the machine's line held meanwhile, for at most HOLD_FOR; then it fails as before.
// One line is logged when a machine's slots fill and one when they free again.

/** the service's own execs at once on one machine: half the core's 16, the rest left for everyone else */
export const MAX = 8;
export const BACKOFF = 250;
export const BACKOFF_MAX = 1000;
/** how long a refused call keeps trying before it fails as the core said */
export const HOLD_FOR = 30_000;

export const isFull = (e: unknown) => /execs are running already/.test(String((e as any)?.message ?? ""));

type Waiter = { go: () => void };
type Line = { running: number; first: Waiter[]; rest: Waiter[]; full: { since: number; refused: number } | null };

export class ExecGate {
  private lines = new Map<string, Line>();
  constructor(private o: { max?: number; backoff?: number; backoffMax?: number; holdFor?: number; log?: (s: string) => void; now?: () => number } = {}) {}

  private line(machine: string) {
    let l = this.lines.get(machine);
    if (!l) this.lines.set(machine, (l = { running: 0, first: [], rest: [], full: null }));
    return l;
  }

  /** what waits or runs now, for tests and the repro */
  state(machine = "") { const l = this.lines.get(machine); return { running: l?.running ?? 0, waiting: (l?.first.length ?? 0) + (l?.rest.length ?? 0), full: !!l?.full }; }

  /** while a machine's slots are full only the calls already sent try again (one, once they all gave up) */
  private cap(l: Line) { return l.full ? 1 : this.o.max ?? MAX; }

  private take(l: Line, first: boolean) {
    if (l.running < this.cap(l) && !l.first.length && !(l.rest.length && !first)) { l.running++; return Promise.resolve(); }
    return new Promise<void>((go) => (first ? l.first : l.rest).push({ go }));
  }

  private next(l: Line) {
    while (l.running < this.cap(l)) {
      const w = l.first.shift() ?? l.rest.shift();
      if (!w) return;
      l.running++;
      w.go();
    }
  }

  /** Runs one exec on a machine ("" here) through the gate. first: a chat's read, ahead of the rest. */
  async run<T>(machine: string, first: boolean, fn: () => Promise<T>): Promise<T> {
    const l = this.line(machine);
    const now = this.o.now ?? Date.now, log = this.o.log ?? ((s: string) => console.error(s));
    const started = now();
    let wait = this.o.backoff ?? BACKOFF;
    await this.take(l, first);
    try {
      for (;;) {
        try {
          const r = await fn();
          if (l.full) {
            log(`exec slots on ${machine || "this machine"} free again after ${((now() - l.full.since) / 1000).toFixed(1)} s (${l.full.refused} refused, sent again)`);
            l.full = null;
          }
          return r;
        } catch (e) {
          if (!isFull(e) || now() - started + wait > (this.o.holdFor ?? HOLD_FOR)) throw e;
          if (!l.full) {
            l.full = { since: now(), refused: 0 };
            log(`exec slots on ${machine || "this machine"} are full (herdr-core: ${(e as Error).message}); this service's execs there wait and try again`);
          }
          l.full.refused++;
          await new Promise((r) => setTimeout(r, wait));
          wait = Math.min(wait * 2, this.o.backoffMax ?? BACKOFF_MAX);
        }
      }
    } finally {
      l.running--;
      this.next(l);
    }
  }
}
