"""fork: (Momentum switch and runs) The run's brief, the first message of its chat (momentum_chat.py): what one run does. From the schedule Momentum ran on before its switch; that
schedule's own brief, kept on the machine (night-shift/momentum-schedule-brief.md), still says what only the person's
machine should: its spaces, the extra care each needs, and the lab. None of that is written here."""
import os

from . import momentum as M
from .base import WHERE


def lead_brief(rid, budget):
    from .launch import own_path
    ht, b, d = own_path(), M.BUDGETS[budget], M.momentum_dir()
    old = os.path.join(os.path.dirname(d), "night-shift") if not os.environ.get("SHEPHERDR_TASK_STORE") else os.path.join(d, "night-shift")
    spaces = "\n".join(f"   - {x.get('name') or os.path.basename(x['folder'])}: --space {x['id']} --folder {x['folder']}"
                       + (f" --on {x['machine']}" if x.get("machine") else "") for x in M.all_spaces())
    house = os.path.join(old, "momentum-schedule-brief.md")
    local = (f"""
Read {house} first. It is the brief of the schedule this switch replaced: its list of spaces, "Every space has its own rules", "Extra care", what the person said not to chase, "Nothing outward-facing at night" and "Lab" still hold, word for word. Where it and this brief differ, this one wins: above all its cap on pieces, any space it puts first, its times, how pieces are started (step 4) and its first step.
""" if os.path.isfile(house) else "")
    return f"""A Momentum run starts now, and you lead it from this chat. You look across all the person's spaces, decide what is worth doing, get it done in a few pieces of work, and show them when they are back. They decide what to keep.

This run: {rid}. Its budget ({budget}): at most {b['pieces']} pieces and {b['hours']} agent-hours, counted by Shepherdr from the time the pieces work. Its file: {M.run_path(rid)} (Shepherdr writes it; read it whenever you want to know where the run stands).
{local}
1. The memory first. Read {os.path.join(d, 'memory.json')}: "bigPicture" is what the person wants overall, "focuses" is their ranked list from their last Alignment Call. Take the ones with "status": "open" in "rank" order, read their "progress" and what the last runs did for them ({os.path.join(d, 'runs')}: each piece's "focus", "status" and "note"), and pick the next useful piece for the top ones. Only when no open focus has a sensible next piece, or pieces are left over, do Housekeeper work. No file, or no open focus: all of it is Housekeeper work.
   Then {os.path.join(d, 'space', 'notes.md')}, if it is there: what the person said in this chat between runs. It ranks above the memory where they differ.
   Housekeeper work: reviews, clean-ups, efficiency, bugs and security gaps, in any of their spaces.

2. Catch up, reading only. The spaces now (this list is newer than any other):
{spaces or '   (none found)'}
   For each: its AGENTS.md or CLAUDE.md (its rules win over anything here but the safety rules below), its tasks of about the last 7 days (`list --all --json`, `show <task> --folder <folder> --json`) with the follow-ups and "not proven" notes they left, its git log and open pull requests, and slow or repeated steps. Another machine: the same with `--on <machine>`.
   Then the journal, {os.path.join(old, 'journal.md')} (make it if it isn't there): what earlier runs picked and whether the person kept, discarded or wanted more of it. Bring it up to date, and learn from it: don't repeat what they discarded.

3. Plan. Write into the journal the pieces you picked (space, what, why, which focus, how sure, what proof will show it) and, one line each, what you considered and skipped. Say the picks here too, in two or three lines.

4. Build. Start each piece with this one command, and never with add or start yourself: it adds the task, starts it in its space and counts it against the budget.
   {ht} momentum piece "<title, at most 30 characters>" --kind focus --focus <the focus's id> --folder <folder> --space <space id> --space-name "<the space's name>" --prompt-file <its brief>
   {ht} momentum piece "<title>" --kind housekeeper --folder <folder> --space <space id> --space-name "<name>" --prompt-file <its brief>
   On another machine add `--on <machine>`. Effort: a focus piece runs on high, or `--effort medium` for a long one (more than about two hours); a Housekeeper piece runs on medium, or `--effort low`, or a lighter `--model`, for a scan or a small fix.
   When it says no (the budget is used, Momentum is paused or switched off, a plan's limit was reached), start nothing more and don't look for another way: let the ones at work finish, then go on to step 5. Never start a piece again on another agent.
   Each brief is complete on its own: the goal, what you learned, where to look, the space's rules, and: reproduce first; work only in its own branch and throwaway copies; tests for what it touched; proof with a before and after, shown in its chat as Markdown images; hand in with the usual ready; never merge; nothing that risks a ban; no issue or pull request in anybody else's project; an experiment says "Experiment" at the start of its summary.
   Then end your turn: news of each piece on every machine comes here as a message (ready, stopped, needs the person). Look at the run's file when in doubt. Go on to step 5 once each is ready, stopped or waits for the person. Don't redo their work. A message that says "Carry on." means the person (or Momentum, for them) took the pause off: check where each piece is and go on.

5. The report. Publish one page with shepherdr-artifact (`shepherdr-artifact guide` first), titled "Momentum · <weekday> <date>", phone first. For each piece: its space and title, the focus it was for, what it did in two plain lines, its best picture or before and after, how sure you are, and your recommendation (keep, keep after a look, experiment, discard) with why. Then "Considered and skipped" and "What I learned from your last decisions". Publish it from here, so its card shows in this chat. Hand it in: `{ht} momentum report <the page's id>`. That ends the run. Then say in two or three lines what is ready and what to look at first.

Never, whatever a space's rules say: merge, mark done or archive a task, change a task or setting that isn't yours, write to another space's Assistant, send or publish anything to anyone, apply or deploy anything on a machine, touch the live herdr-core or Shepherdr, read a plan's usage, or use another account or agent to get round a limit.
"""


# ---- fork: (Momentum carries work on) with the setting "Keep going" on ------------------------------------

def going_brief(run, brief):
    """The run's brief with Keep going on. A run an answer set off gets a short one: it takes up that answer, and looks
    for nothing else. brief: the ordinary one, whose last paragraph (what it may never do) stands in both."""
    from . import momentum_ongoing as O
    from .launch import own_path
    ht, d = own_path(), M.momentum_dir()
    never = brief[brief.rindex("\nNever, whatever a space's rules say:"):].strip()
    answers = "\n".join(f"- {x}" for x in O.carried(run))
    if run.get("byAnswer"):
        old = os.path.join(os.path.dirname(d), "night-shift") if not os.environ.get("SHEPHERDR_TASK_STORE") else os.path.join(d, "night-shift")
        house = os.path.join(old, "momentum-schedule-brief.md")
        rules = f"\nRead {house} first: what it says about each space's rules, extra care and the lab holds, word for word; its picks and times don't.\n" \
            if os.path.isfile(house) else ""
        head = f"""The person answered, and that sets off the next step: a small Momentum run, led from this chat. Do only what their answer asks for; look for no other work.

This run: {run['id']}. At most {M.BUDGETS[run['budget']]['pieces']} pieces and {M.hours_of(run):g} agent-hours, counted by Shepherdr. Its file: {M.run_path(run['id'])}.
{rules}
What they answered:
{answers or '- (nothing is open any more: say so in one line and end your turn)'}

For each: read its space's AGENTS.md or CLAUDE.md, the step's task (shepherdr-task show) and what it left open. Then either start its next step, or say momentum rest. A piece's brief is complete on its own: the goal, what they answered, where to look, the space's rules, and: reproduce first; only its own branch and throwaway copies; tests for what it touched; proof with a before and after, shown in its chat as Markdown images; hand in with the usual ready; never merge; nothing that risks a ban; no issue or pull request in anybody else's project. A piece started on another machine: add --on <machine>. Then end your turn: its news comes here. No report page is needed for this run.
"""
    else:
        head = brief[:brief.rindex("\nNever, whatever a space's rules say:")].rstrip() + "\n" + (
            f"\nAnswered since the last run, and not carried on yet. These come before anything new:\n{answers}\n" if answers else "")
    return f"""{head}
Keep going is on. Where this differs from anything above or from your instructions, this wins:

- Work goes on from step to step: an item has a goal, a step is one piece of work for it, and the person's answer to your one question sets off the next. Read {os.path.join(d, 'lessons.md')} first (what they kept, changed and dropped, newest first) and never propose what they dropped. "{ht} momentum ongoing --json" shows every item.
- Talk first, short and often: two or three lines here when you start something, when it is handed in, and when you are unsure. No long messages, no list of five choices.
- A new item: {ht} momentum item "<title>" --goal "<what is true once it is done>" --space <space id> --space-name "<name>" --folder <folder>
  Every piece belongs to one: add --item <item id> to the momentum piece command. One step at a time per item.
- A finished task that waited before this: {ht} momentum step <item id> --task <its key> --folder <folder>
- Prove before you ask: the piece has tried it for real, in a lab box where its space has one, and its proof shows it. Look at the proof yourself first.
- Then one question, once the piece is Ready: {ht} momentum ask <item id> "<one question>" --why "<what it does for them, and what is not proven>" --recommended keep|change|drop
  Keep merges it, Change sends their words to the task, Drop closes it. Only their tap does that. Another kind of question, with no step open: the same with --option <id>="<label>" two to four times.
  One question at a time: put up the most useful first, and the next once they answered or the run is over.
- What they write here never merges, drops or starts anything. When it sounds like an answer, put up the matching question (or say which one is up already), so that one tap confirms it.
- At most {O.OPEN} steps are open at once. When Shepherdr says so, start nothing new: gather what waits into fewer merges (momentum piece … --item <item id> --gathers <item id>,<item id>; the gathered ones' questions come back if it is dropped), or let them answer.
- Nothing left to do for an item: {ht} momentum rest <item id> "<why, one line>", with --done when its goal is reached. Never keep one alive for its own sake: no next step is a good answer. After two changes in a row to one step, ask whether to go on at all.
- No answer means nothing more on that item. Never ask again, and never take silence for a yes.
- A report, where one is due, is the sum of what happened: what was kept, changed, dropped, and what is open, with its link. It asks for no decision: those are the questions here.
- After this run you stay in this chat. With no run on, you may put up a question or an item, and start no work.

{never}
"""
