// fork: (Away trigger for schedules) the page's "seen" ping: visible and in use only, at most every 5 minutes
import { expect, test } from "bun:test";
import { SEEN_EVERY, seenPing } from "./seen";

test("the seen ping goes at most every 5 minutes, and only while the page is visible", () => {
  let t = 1_000_000, visible = true, sent = 0;
  const ping = seenPing(() => { sent++; }, () => t, () => visible);
  ping();
  expect(sent).toBe(1); // the first touch says so at once
  t += 1000; ping(); t += SEEN_EVERY - 2000; ping();
  expect(sent).toBe(1); // within 5 minutes: nothing more
  t += 1000; ping();
  expect(sent).toBe(2);
  visible = false; t += SEEN_EVERY * 3; ping();
  expect(sent).toBe(2); // a hidden tab (a locked phone) sends nothing
  visible = true; ping();
  expect(sent).toBe(3);
});
