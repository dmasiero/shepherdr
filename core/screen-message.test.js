// fork: (Question card shows the message it refers to)
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { logLacksIt, messageAbove, sameWords, screenMedia } from "./screen-message.js";
import { mediaIn } from "./chat-view.js";

const fixture = (n) => readFileSync(join(import.meta.dir, "fixtures", "screen-message", n), "utf8");
const RULE = "─".repeat(80);
const BOX = [RULE, " ☐ Send reply", "", "Should I send it?", "", "❯ 1. Send it", "  2. Hold", RULE, "  3. Chat about this"].join("\n");

describe("the message above an open question, read from a Claude Code screen", () => {
  test("a real Claude Code 2.1.337 screen (200 columns): heading, list, the draft as a quote, wrapped lines joined", () => {
    const r = messageAbove(fixture("claude-haiku-question.txt"));
    expect(r?.cut).toBe(false);
    const t = r.text;
    // only the blocks after the last tool step: not the person's prompt, not the banner
    expect(t.startsWith("Ticket summary\n\nSabrina reports that her phone is stuck on speaker mode")).toBe(true);
    expect(t).not.toContain("Listed 1 directory");
    expect(t).not.toContain("First run");
    // the screen wrapped this paragraph at 200 columns: one line again
    expect(t).toContain("so she needs help restoring normal audio routing.");
    expect(t).toContain("- Troubleshooting so far: Sabrina says she already restarted the phone and toggled the speaker button during a call, but the audio still plays through the speaker even after she unplugs wired headphones and turns off Bluetooth.");
    expect(t).toContain("\n- Priority: Medium, since Sabrina can still make and receive calls.\n- Owner:");
    expect(t).toContain("> Hi Sabrina, thank you for reaching out about your phone being stuck on speaker mode. I am sorry for the frustration this is causing, especially during calls where you need privacy or a clear earpiece connection.");
    expect(t).toContain("\n>\n> In the meantime,");
    expect(t.endsWith("> Thanks, Pat")).toBe(true);
    // never the question's box
    expect(t).not.toContain("Should I send");
    expect(t).not.toContain("─");
  });

  test("a ticket write-up's shape: nested lists, a draft whose signature keeps its line breaks", () => {
    const t = messageAbove(fixture("ticket-draft-question.txt")).text;
    expect(t.startsWith("T-100: Hillside Grocers – One phone on speaker, one can't talk\n\nDone so far\n- Acknowledgement:")).toBe(true);
    // the earlier messages, each followed by tool steps, are the log's already
    expect(t).not.toContain("Acknowledgement went out");
    expect(t).toContain("\n  - Checkout (204) answered the first call, which hung up about 11 seconds later.\n");
    expect(t).toContain("- Earlier tickets: none to continue. The last Hillside Grocers tickets (T-1, T-2, T-3, T-4, T-5) were all about the intercom, paging or the alarm line after power outages, and none is still active.");
    expect(t).toContain("> Hello Dana,\n>\n> Thanks for letting us know.");
    expect(t).toContain("> Thank you,  \n> Pat Lee  \n> Network Support Engineer  \n> Example IT");
  });

  test("a question with no words of its own (straight after a tool step) has nothing above it", () => {
    expect(messageAbove(["● Earlier words.", "", "  Ran 2 shell commands", "", BOX].join("\n"))).toBeNull();
    expect(messageAbove(["● Earlier words.", "", "● Bash(date)", "  ⎿  Mon Dec  7", "", BOX].join("\n"))).toBeNull();
    expect(messageAbove(["❯ hi", "", BOX].join("\n"))).toBeNull();
  });

  test("several blocks after the last step are one message; a step's own lines are not words", () => {
    const s = ["● Old words.", "", "  Read 1 file, ran 5 shell commands · 1 failed", "", "● First part.", "", "● Second part.", "", BOX].join("\n");
    expect(messageAbove(s)).toEqual({ text: "First part.\n\nSecond part.", cut: false });
    const call = ["● Read(a.txt)", "  ⎿  Read 3 lines", "", "● The file says hi.", "", BOX].join("\n");
    expect(messageAbove(call)?.text).toBe("The file says hi.");
  });

  test("a block whose start is above the screen's top: the rest shows, and it says so", () => {
    const s = ["  lines of a message cut at the top", "", "● Draft reply", "", "  ▎ Hi,", "", BOX].join("\n");
    expect(messageAbove(s)).toEqual({ text: "Draft reply\n\n> Hi,", cut: true });
  });

  test("no question on screen: nothing", () => {
    expect(messageAbove("● Words.\n")).toBeNull();
    expect(messageAbove("")).toBeNull();
  });
});

describe("whether the log still lacks the words", () => {
  test("its last item after the turn's last step is not words: lacking", () => {
    expect(logLacksIt([{ kind: "user", text: "hi" }, { kind: "agent", text: "a" }, { kind: "tools", steps: [] }])).toBe(true);
    expect(logLacksIt([{ kind: "user", text: "hi" }])).toBe(true);
    // once answered, Claude Code writes them: the log has them
    expect(logLacksIt([{ kind: "tools", steps: [] }, { kind: "agent", text: "Draft" }])).toBe(false);
    expect(logLacksIt([{ kind: "tools" }, { kind: "agent", text: "Draft" }, { kind: "ask", text: "Send?" }])).toBe(false);
  });

  test("the same words, spaces and Markdown marks aside", () => {
    expect(sameWords("> Hi\n>\n> there", "Hi there")).toBe(true);
    expect(sameWords("**Draft**", "Draft reply")).toBe(false);
    expect(sameWords("", "")).toBe(false);
  });
});

// fork: (Previews show in the chat)
describe("pictures and PDFs in the words read from a screen", () => {
  const SIGN = "/tmp/claude-1000/s/855286702216/scratchpad/repro/sign";
  test("a real Claude Code 2.1.340 screen (Opus 5.5): its pictures drawn as words and paths come back as pictures", () => {
    const r = messageAbove(fixture("opus-picture-pdf-question.txt"));
    // REPL's "● Working · 7s…" under the words is a step, not words
    expect(r).toEqual({ cut: false, text: `Here's the sign as a picture and as a 2-page PDF:\n\nThe sign (${SIGN}.png)\n\nThe PDF (${SIGN}.pdf)\n\nI haven't opened either file myself, so the question below is about what you see above.` });
    const md = mediaIn(screenMedia(r.text));
    expect(md.media).toEqual([
      { path: `${SIGN}.png`, name: "sign.png", alt: "The sign", kind: "image" },
      { path: `${SIGN}.pdf`, name: "sign.pdf", alt: "The PDF", kind: "pdf" },
    ]);
    expect(md.text).toBe("Here's the sign as a picture and as a 2-page PDF:\n\nI haven't opened either file myself, so the question below is about what you see above.");
  });

  test("the running step's status line, while its blinking dot is off, is no words either", () => {
    const off = fixture("opus-picture-pdf-question.txt").replace("● Working · 7s…", "  Working · 53s…");
    expect(off).toContain("  Working · 53s…");
    expect(messageAbove(off)?.text).toBe(messageAbove(fixture("opus-picture-pdf-question.txt"))?.text);
    // a line of the agent's own words that ends in "…" stays
    expect(messageAbove(["● Checking it…", "", BOX].join("\n"))?.text).toBe("Checking it…");
  });

  test("a path alone, in brackets in a sentence, or written out; a label's colon goes", () => {
    expect(screenMedia("/tmp/a.png")).toBe("![](/tmp/a.png)");
    expect(screenMedia("- Before: (/tmp/b.png)")).toBe("- ![Before](/tmp/b.png)");
    expect(screenMedia("> The draft (~/d.pdf)")).toBe("> ![The draft](~/d.pdf)");
    expect(screenMedia("I made the sign, which is ready (/tmp/s.png)")).toBe("I made the sign, which is ready ![](/tmp/s.png)");
    expect(screenMedia("Saved it to /tmp/a/b.pdf. Done")).toBe("Saved it to ![](/tmp/a/b.pdf). Done");
  });

  test("only a picture, video or PDF that is there; code, a Markdown picture and paths up stay as they are", () => {
    const there = (p) => p !== "/tmp/gone.png";
    for (const s of ["The old one (/tmp/gone.png)", "`/tmp/c.png`", "![x](/tmp/y.png)", "notes (/tmp/n.txt)", "/a/../b.png", "see https://x.test/a.png"]) expect(screenMedia(s, there)).toBe(s);
  });
});
