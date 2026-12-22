# Develop

```text
web/src/                 the app's shell: kernel.ts (the places, the store, the link), App.tsx, list, picker, settings
web/plugins/<name>/      the features, each a plugin (docs/plugins.md); web/plugins.json lists them
web/shared/              what the page and the service share: types.ts, view.ts (the status rules), alerts
web/demo/                the demo (serve.ts, data.ts) and live.ts, a go-between for a throwaway service
service/                 the always-on service (Bun): the app's API, background work, tailnet sharing (docs/web.md)
core/                    plain JavaScript the service and the page share
mods/tasks/bin/          shepherdr-task (entry) and its shepherdr_task package
mods/tasks/bin/shepherdr_task/layout.py   where Shepherdr's data lives (the one source); core/paths.js says the same
mods/artifacts/          shepherdr-artifact (bin/) and ARTIFACTS.md, the guide agents read
bin/shepherdr            the installer (install, update, uninstall, doctor); ./install.sh runs it
bin/                     shepherdr-secret, shepherdr-browser, shepherdr-desktop, sync-shared
herdr/open-shepherdr/    the one Herdr mod: an "Open Shepherdr" button
hooks/                   the agents' question and permission hooks
templates/               assistant.md, worker.md, reviewer.md, momentum.md: the agents' instructions (herdr-core templates)
lib/addons.json          a marker 3.1's `shepherdr update` looks for; nothing reads it
test/                    python tests: repo rules, the installer in throwaway roots, shepherdr-task
```

`shepherdr-task` and `shepherdr-artifact` keep their 3.1 paths under `mods/`, so machines on 3.1 and 3.2 find each other's
copies.

## Rules

- Agent account integrations and provider rules are tracked in [Agent accounts and provider rules](agents-and-terms.md).
- A new feature is a plugin: [Plugins](plugins.md).
- Behaviour is words, not code. A setting reaches an agent as a line in its brief or its instructions. Shepherdr's
  code never judges work.
- No model in the status path: a status comes from the agent's report and plain facts (`web/shared/view.ts`).
- The app never says Assistant, worker or coordinator. It says Shepherdr, Everything, space, task, schedule.
- Nothing personal: no absolute home paths, no machine or account names. `test/test_repo.py` checks.
- Version: `VERSION` in `bin/shepherdr`, `package.json`, the top of `CHANGELOG.md` and the README say the same.

## Where data lives

- Shepherdr's data is in its own folders ([Install](install.md)). Never write a `~/.herdr/...` path in new code.
  Python reads `layout.Where().path(kind)` (shepherdr-task: `base.WHERE`), the service `where()` from `service/paths.ts`,
  a one-file helper (shepherdr-secret, shepherdr-artifact) its SHEP block, which `bin/sync-shared` writes from `layout.py`.
- A new kind of data: add it to `KINDS` in `layout.py` and `core/paths.js` (`test/test_layout.py` checks they agree),
  then run `bin/sync-shared`.
- Tests never touch the real folders: shepherdr-task moves nothing when `SHEPHERDR_TASK_STORE`, `SHEPHERDR_TASK_SETTINGS` or
  `SHEPHERDR_NO_MIGRATE` is set. `shepherdr --root <scratch>` ignores `SHEPHERDR_HOME` and `XDG_*`.

## Checks

A task runs only the ones for what it touched (the test files for its area, plus a type check or build if its change
could break one). The whole list below is the full suite: the lab check's run on main, and a release, which starts only from
a green main and runs all of it before it ships.

```bash
python3 bin/sync-shared --check
for f in core/*.js herdr/open-shepherdr/main.js; do node --input-type=module --check < "$f"; done
bun install --frozen-lockfile && bun web/build-plugins.ts
bunx tsc --noEmit -p . && bun test service core web && bun run build
bun web/demo/tap-check.ts          # tap sizes on a touch screen, against the build (needs a Chrome; $CHROME)
for f in install.sh bin/shepherdr-browser bin/shepherdr-desktop hooks/*.sh service/restart.sh; do bash -n "$f"; done
python3 -m unittest discover -s test
```

`scripts/check.sh` is the one list of these steps (and then it installs into a new throwaway home: dry run, install,
doctor, uninstall). The lab check runs it on every pull request to main and on main once a night; GitHub's workflow
(`.github/workflows/check.yml`) runs the same file, only when started by hand: `gh workflow run check.yml --ref <branch>`.

### The lab check

`scripts/lab-check` checks one commit in a fresh box on our own machine and reports it on that commit as the status
`lab check`. A new push is a new commit, so it needs a new check.

```bash
scripts/lab-check run --pr 12        # or --branch main; waits its turn (one at a time), --again repeats a finished one
scripts/lab-check log [12]           # the last check (or that one's): times per step, the log's path and its end
scripts/lab-check on                 # look every 2 minutes by itself (a systemd user timer); off stops it
```

- **Results.** `success` and `failure` are the commit's. `error` is the lab's trouble (no Docker, no disk, no network,
  out of memory, too slow, stopped), never the code's: the timer tries it again, 3 times at most, 15 minutes apart.
- **What it runs.** Only the newest commit of a branch in this repo that its owner pushed. Never another repo's pull
  request: the repo is public and this is somebody's machine.
- **Who decides.** main's copy of `scripts/lab-check`, fetched at each start. To work on that file use `--this-copy`, with
  `--no-report` to say nothing on GitHub. The steps are the commit's own `scripts/check.sh`, as on GitHub.
- **The box.** A [byre](https://github.com/pjlsergeant/byre) box: Ubuntu 24.04 with the Python, Node and Bun that
  `check.yml` names and a pinned Chrome, baked into an image the first time. 8 GB of memory, 8 CPUs, 4096 processes, 10 GB
  of disk, 20 minutes. It gets a throwaway copy of the commit and no other folder, no Docker socket and no sign-in, and
  reaches only the npm registry (and public DNS). It is a container: it shares the machine's kernel.
- **A discobox instead.** `scripts/lab-check box discobox --ssh USER@HOST` runs the checks in a
  [Discobox](https://github.com/discobox-ai/discobox) on another machine from then on, `box byre` here again, `box` alone
  says which. Off unless chosen, and nothing falls back to the other by itself: a machine that can't be reached is the lab's
  trouble. Each check makes a new discobox over SSH, and in it one container of the same image as byre's (built here once,
  kept in `images/`), with the same limits, as a plain user, all of it in the other machine's memory. What differs:
  - The container has no network. One pipe leads to the discobox's proxy, which lets only the npm registry through,
    unread; no DNS either.
  - Files count as memory there: one limit of 18 GB holds the programs' 8 and the files' 10. Past 10 GB of files is
    noticed within about 15 seconds, as in byre's box; past 18 the box is out of memory. Both are the lab's trouble.
  - It shares the kernel of the other machine's pool of boxes, not this machine's. The discobox around the container is
    weaker than byre's box (root, a cache folder shared with other boxes): the commit's code never runs there itself.
  - A lost link is noticed within 20 seconds. The box is then removed at the next start that reaches the machine; its
    container ends by itself after 25 minutes.
- **Where things are.** Logs, results and its byre home: `~/.local/state/shepherdr-lab-check` (`LAB_CHECK_HOME`). byre:
  `~/scratch-byre/bin/byre` (`LAB_CHECK_BYRE`). The timer's log: `journalctl --user -u shepherdr-lab-check`.
- **An upstream sync** that changes a step in `check.yml` conflicts there: make the change in `scripts/check.sh`.

## Looking at the app

The demo, with a fictional day and no service:

```bash
bun run build
bun web/demo/serve.ts [port]      # then open it; ?case=empty and ?case=down show those states
```

A real service that touches nothing of yours. It keeps your real HOME but its own herdr-core session and its own
folders:

```bash
SHEPHERDR_SESSION=try HC_SESSION=try SHEPHERDR_PORT=7801 SHEPHERDR_WEB=off SHEPHERDR_DATA=<scratch> \
  SHEPHERDR_TASK_STORE=<scratch> SHEPHERDR_TASK_SETTINGS=<scratch file> SHEPHERDR_NO_MIGRATE=1 bun service/main.ts
bun web/demo/live.ts 7801 <scratch>/token 7802      # a page in front of it, on 127.0.0.1:7802
```

Put wrapper scripts for `shepherdr-task` and `shepherdr-artifact` first on the PATH, so they run this checkout's copies with
the same variables. A page can't use the service on 127.0.0.1 by itself, so `live.ts` stands between them and adds
the token.

Never run the service or shepherdr-task on a changed `HOME`: a scheduler on another home can overwrite every machine's
spaces.

## The lab

`scripts/lab` gives a worktree a throwaway box of its own on a machine that runs [Discobox](https://github.com/discobox-ai/discobox):
this worktree's code, Node, Bun and Python as `check.yml` names them, the check's Chrome, hc, and the packages installed.

```bash
scripts/lab up                          # about half a minute; a minute or more when others make boxes too
scripts/lab run -- bun test core        # any command; its output and exit code come back
scripts/lab serve demo -- bun web/demo/serve.ts 7799 && scripts/lab port 7799      # prints the address here
scripts/lab down                        # gone, with all its data
```

- **Once per machine:** `machine = login@machine` in `~/.config/shepherdr/lab.conf`, and `discobox = /path/to/discobox` when
  that command isn't on the PATH (the same version as the server's). SSH must work without a question. Nothing else to
  start: one SSH connection forwards the server's socket and ends by itself 2 minutes after the last command.
- **Always this worktree's code.** `run` and `serve` say which commit and how many uncommitted files the box holds, and sync
  first when the worktree moved on or a command changed files there (`--as-is` keeps those). Ignored files stay.
- **Closed.** A box reaches only the npm registry; `lab up --allow github.com,*.pypi.org` adds hosts, now or later, and `lab ls`
  shows them. No agent, sign-in or secret goes into a box.
- **Nothing left.** `lab ls` lists every lab box; `lab gc` removes this machine's whose worktree is gone or task is done.
- **Trouble** is exit 125 with what to do; any other exit is the command's. A command silent for a minute gets a "still
  running" line; one that a dropped connection left going is ended by the next. A box stops after 30 idle minutes; the
  next command starts it again, `serve`'s programs not.
- A program that must outlive its command goes through `serve`: a dev server, or a core of your own
  (`lab serve core -- sh -c 'HC_SESSION=try hc server start; exec sleep infinity'`). Chrome is `$CHROME`.
- The tools are pinned in `scripts/lab` (`KIT`, `DEBS`), downloaded here once and kept in the pool's shared cache; every box
  checks their sums. A new version in `check.yml`: change it there too (`test/test_lab.py` says so).
