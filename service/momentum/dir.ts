// fork: (Momentum) where Momentum keeps its files: momentum/ in Shepherdr's data. A test copy of the service
// (SHEPHERDR_TASK_STORE) has its own, in its task store, so it never reads or writes the real ones.
// A stand-in until "Momentum switch and runs" brings momentumDir() to service/paths.ts: the same rule.
import { join, resolve } from "node:path";
import { where } from "../paths.ts";

export function momentumDir(env: Record<string, string | undefined> = process.env): string {
  return env.SHEPHERDR_TASK_STORE ? join(resolve(env.SHEPHERDR_TASK_STORE), "momentum") : join(where().roots.data, "momentum");
}
