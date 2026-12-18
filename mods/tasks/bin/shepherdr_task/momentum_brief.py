"""fork: (Momentum switch and runs) The lead's brief: what one run does. From the schedule Momentum ran on before its switch; that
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
    return f"""You lead one Momentum run. The person switched Momentum on and is away; you look across all their spaces, decide what is worth doing, get it done in a few pieces of work, and show them when they are back. They decide what to keep.

This run: {rid}. Its budget ({budget}): at most {b['pieces']} pieces and {b['hours']} agent-hours, counted by Shepherdr from the time the pieces work. Its file: {M.run_path(rid)} (Shepherdr writes it; read it whenever you want to know where the run stands).
{local}
1. The memory first. Read {os.path.join(d, 'memory.json')}: "bigPicture" is what the person wants overall, "focuses" is their ranked list from their last Alignment Call. Take the ones with "status": "open" in "rank" order, read their "progress" and what the last runs did for them ({os.path.join(d, 'runs')}: each piece's "focus", "status" and "note"), and pick the next useful piece for the top ones. Only when no open focus has a sensible next piece, or pieces are left over, do Housekeeper work. No file, or no open focus: all of it is Housekeeper work.
   Housekeeper work: reviews, clean-ups, efficiency, bugs and security gaps, in any of their spaces.

2. Catch up, reading only. The spaces now (this list is newer than any other):
{spaces or '   (none found)'}
   For each: its AGENTS.md or CLAUDE.md (its rules win over anything here but the safety rules below), its tasks of about the last 7 days (`list --all --json`, `show <task> --folder <folder> --json`) with the follow-ups and "not proven" notes they left, its git log and open pull requests, and slow or repeated steps. Another machine: the same with `--on <machine>`.
   Then the journal, {os.path.join(old, 'journal.md')} (make it if it isn't there): what earlier runs picked and whether the person kept, discarded or wanted more of it. Bring it up to date, and learn from it: don't repeat what they discarded.

3. Plan. Write into the journal the pieces you picked (space, what, why, which focus, how sure, what proof will show it) and, one line each, what you considered and skipped.

4. Build. Start each piece with this one command, and never with add or start yourself: it adds the task, starts it in its space and counts it against the budget.
   {ht} momentum piece "<title, at most 30 characters>" --kind focus --focus <the focus's id> --folder <folder> --space <space id> --space-name "<the space's name>" --prompt-file <its brief>
   {ht} momentum piece "<title>" --kind housekeeper --folder <folder> --space <space id> --space-name "<name>" --prompt-file <its brief>
   On another machine add `--on <machine>`. Effort: a focus piece runs on high, or `--effort medium` for a long one (more than about two hours); a Housekeeper piece runs on medium, or `--effort low`, or a lighter `--model`, for a scan or a small fix.
   When it says no (the budget is used, Momentum is paused, a plan's limit was reached), start nothing more and don't look for another way: let the ones at work finish, then go on to step 5. Never start a piece again on another agent.
   Each brief is complete on its own: the goal, what you learned, where to look, the space's rules, and: reproduce first; work only in its own branch and throwaway copies; tests for what it touched; proof with a before and after, shown in its chat as Markdown images; hand in with the usual ready; never merge; nothing that risks a ban; no issue or pull request in anybody else's project; an experiment says "Experiment" at the start of its summary.
   Then wait for them (`hc wait`, and look at the run's file now and then) until each is ready, stopped or asks the person something. Don't redo their work. A message that says "Carry on." means the person (or Momentum, for them) took the pause off: check where each piece is and go on.

5. The report. Publish one page with shepherdr-artifact (`shepherdr-artifact guide` first), titled "Momentum · <weekday> <date>", phone first. For each piece: its space and title, the focus it was for, what it did in two plain lines, its best picture or before and after, how sure you are, and your recommendation (keep, keep after a look, experiment, discard) with why. Then "Considered and skipped" and "What I learned from your last decisions". Keep it on the run: `{ht} momentum page <the page's id>`. Then say ready with the page as proof and a summary of at most 160 characters.

Never, whatever a space's rules say: merge, mark done or archive a task, change a task or setting that isn't yours, write to another space's Assistant, send or publish anything to anyone, apply or deploy anything on a machine, touch the live herdr-core or Shepherdr, read a plan's usage, or use another account or agent to get round a limit.
"""
