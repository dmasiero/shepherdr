#!/usr/bin/env bash
# The check's steps, the one list: GitHub's Check workflow (.github/workflows/check.yml, started by hand) and
# scripts/lab-check (a fresh box on our own machine) both run this file, from the commit being checked. An upstream
# sync that changes a step in check.yml conflicts there: move the change here. Each step starts with a line
# "==> <name>"; the first one that fails ends the run. Needs python 3.12, node 22 and the bun check.yml names on PATH,
# and a Chrome ($CHROME, or the usual places: web/demo/tap-check.ts).
set -eo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

step() { printf '==> %s\n' "$1"; }

step "the helpers carry layout.py's paths (the SHEP block)"
python3 bin/sync-shared --check

step "JavaScript parses (the shared core, the Herdr button)"
fail=0
for f in core/*.js $(find herdr -name 'main.js'); do
  node --input-type=module --check < "$f" || { echo "::error file=$f::doesn't parse"; fail=1; }
done
[ "$fail" = 0 ]

step "JSON parses"
for f in package.json tsconfig.json web/plugins.json lib/addons.json $(find herdr -name '*.json'); do
  python3 -m json.tool "$f" > /dev/null
done

# the one step that needs the network: scripts/lab-check knows it by this name
step "the packages"
bun install --frozen-lockfile

step "service, shared core and web app: types"
bun web/build-plugins.ts   # web/generated/ (not in git): the plugin list the app imports
bunx tsc --noEmit -p .

step "service, shared core and web app: tests"
bun test service core web

step "service, shared core and web app: build"
bun run build

# SHEP-317: web/demo/tap-check.ts in the machine's own Chrome; it names what's under the minimum
step "every tappable thing is big enough for a finger (the built demo, phone and tablet widths)"
bun web/demo/tap-check.ts

step "chats and terminals open at the newest line (the built demo, phone and desktop)"
bun web/demo/scroll-check.ts

# (Typing in the chat box burns CPU) web/demo/perf-check.ts in the machine's own Chrome
step "typing in a long chat's box doesn't lay out or restyle the whole page (the built demo, ?case=heavy)"
bun web/demo/perf-check.ts --keys 40 --guard

# web/demo/dict-check.ts in the machine's own Chrome with a fake microphone (3.2.3's broken dictation)
step "dictation and the call stay inside the message box, their wave moves, their buttons stay put"
bun web/demo/dict-check.ts

# every script under plain bash (macOS's bash 3.2 is what people run; #908), and one whose first line says sh
# also under sh (dash here). test_repo's test_each_parses checks every shipped script the same way.
step "shell scripts parse"
for f in install.sh bin/shepherdr-browser bin/shepherdr-desktop hooks/*.sh $(ls service/restart.sh 2>/dev/null); do
  bash -n "$f" || { echo "::error file=$f::doesn't parse under bash"; exit 1; }
  case "$(head -1 "$f")" in *bash*) ;; *) sh -n "$f" || { echo "::error file=$f::doesn't parse under sh"; exit 1; } ;; esac
done

step "tests (repo rules, installer, shepherdr-task)"
python3 -m unittest discover -s test -v

step "installer into a brand-new throwaway home (dry run, install, doctor, uninstall)"
root=$(mktemp -d)
./install.sh --root "$root" --dry-run --yes
./install.sh --root "$root" --yes
python3 bin/shepherdr doctor --root "$root"
python3 bin/shepherdr uninstall --root "$root"

printf '==> done\n'
