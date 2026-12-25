# Plugins

Every feature of the app is a plugin. A plugin fills named places in the shell, so one can be added without touching
the rest. [`web/plugins.json`](../web/plugins.json) is the list, in order.

| Plugin | Switch | What it is | Off means |
|---|---|---|---|
| chat | always on | A chat's messages, cards and message box | |
| tasks | always on | The Tasks pane, a task's thread, the review card | |
| artifacts | always on | The Artifacts pane, a page's tile in a chat, Mark up | |
| search | always on | The command palette: finds anything and runs any command (⌘K, Ctrl+K) | |
| shortcuts | always on | The shortcuts sheet (?), Settings › Shortcuts and the app's own commands ([shortcuts.md](shortcuts.md)) | |
| alerts | always on | Push alerts, one choice per device | |
| analytics | always on | Settings › Personal analytics, kept only on your machines ([analytics.md](analytics.md)); its own switch turns recording off | |
| terminal | yes | Your own terminal in a space or a task, and "View as terminal" | No Terminal menu items |
| screens | yes | An agent's browser and desktop: watch, Take over, Hand back | No Screen menu item, live picture or card |
| voice | yes | Voice over the whole app, dictation in the message box, and Settings › Voice (the ElevenLabs key) | No voice or mic button, no Voice page |
| momentum-call | yes | Alignment Call: talk or type for as long as you like, get a recap, rank what comes first, and save it to Momentum's memory. Start it from the palette, or from Momentum's or Everything's menu | No Alignment Call, and its part of the service answers nothing |
| schedules | yes | Tasks › Scheduled | No Scheduled tab |
| reactions | yes | Emoji reactions on messages | No emoji row in a message's menu |
| mcp-apps | yes | MCP Apps: the view of an MCP tool an agent called, drawn in the chat ([mcp-apps.md](mcp-apps.md)) | Calls show as plain steps |
| next | yes | Next waiting (an experiment): N (Alt+N while typing, ⌥⇧N on a Mac) and a small Next button open the next task that waits on you, across spaces, oldest first, at its card | No Next button or N |
| back | yes | Back to the last task (an experiment): ⌥\` (Alt+\`) flips between the last two tasks or chats you looked at, across spaces; ⌥⇧\` lists the recent ones. Kept on this device only | Neither key |
| tiles | yes | Task tiles on desktop (an experiment): up to three task chats side by side in the Tasks pane ([below](#task-tiles)) | One task at a time, no Open beside or its keys |
| onebox | yes | One box for the tiles (an experiment): with two or more task chats side by side, one message box under the space's chat writes to whichever you choose ([below](#one-box-for-the-tiles)) | Every tile has its own box |
| momentum | yes | Momentum (an experiment): a switch in the top bar and a space of its own under Everything. On, it starts a few pieces of work once you have been away 30 minutes, within a budget, and shows them when you are back ([below](#momentum)) | No switch, no space, no page in Settings. A run already on goes on: switch Momentum off first, or tap Stop run to end it at once |
| momentum-memory | yes | Momentum's memory and its runs' reports ([below](#momentums-memory)) | No memory page, no run report; runs and calls go on |
| recaps | yes | Recap in a chat's menu and the palette: a short recap, asked only when you pick it | No Recap row (an agent's own recaps still show) |
| files | yes, off until switched on | Files: the shown space's folder as a tree, on its machine ([below](#files)) | No Files button, pane or bar item |
| diff | yes, off until switched on | Diff viewer: the Changes pane beside Tasks and Artifacts. What a task changed against its base, or what isn't committed in a space's folder, file by file; read only. A Ready card's files open there | No Changes button, pane or menu row |

Settings › Plugins has the switches. They are kept as `everywhere.plugins_off` in `~/.config/shepherdr/settings.json`
(`service/next.ts` `PLUGINS`). A plugin marked `offByDefault` there stays off until switched on, kept as
`everywhere.plugins_on`. An open page starts again when a switch flips.

## Files

- Off until you switch it on in Settings › Plugins. Then Files sits beside Artifacts and Tasks (the folder button in a
  chat's header, Files in a phone's bottom bar, G F).
- It shows the shown space's folder on the machine the space lives on, as a tree. Tap a file to read it (text, and
  pictures). Drop files from your computer on a folder to put them there; drag a file or folder onto another folder to
  move it (on a computer). A right click, or a long press on a phone, has Download: a file as it is, a folder as a zip.
- Only inside the space's folder: a path never leaves it, and a link that leads out of it is shown greyed and never
  followed. `.git` is left out of the tree and of a zip. Dropped folders aren't uploaded: zip them first.
- Sizes: text shows its first 400 KB. On the machine that serves Shepherdr, an upload is at most 100 MB. On another
  machine, a file or zip is at most 8 MB either way (what herdr-core carries in one call).
- Each step runs a small Python program on the space's machine through herdr-core (`service/files.ts`); nothing is
  public, the same private link as the rest of the app.

## Diff viewer

- Off until you switch it on in Settings › Plugins. Then Changes sits beside Artifacts and Tasks (the branch button in a
  chat's header, Changes in a phone's bottom bar), and a task's menu has Changes.
- Pick a task (what it changed against its base, committed or not) or a space's folder (what isn't committed). Tap a
  file for its lines. A Ready card's changed files open here too. Read only: nothing is staged, committed or edited.
- git runs on the task's or space's machine through herdr-core (`service/worktree.ts`, `GET /api/worktree`).

## Task tiles

- On a desktop, the Tasks pane holds up to three task chats as equal columns. The space's own chat stays beside them.
- **Open beside** in a task's row menu opens it as a new tile. **Open another beside** in an open task's menu (B, or
  ⌥B while typing) puts the task list beside it, to pick one from. The list gives its place when there is no room for
  another tile.
- One tile has the focus (a thin line around it): a click in a tile or `[` and `]` (with ⌥ while typing) move it. What
  you open, N, F, E and the other keys act on it. A task already shown is focused, never opened twice.
- Each tile is the whole task chat: its own box, draft, cards and scroll place. Esc leaves its message box, so the keys
  work again. × closes that tile; maximizing one leaves the others, and minimizing puts it back in its place.
- A tile is at least 380 px wide and the space's chat 360 px, so 1920 px holds three, 1440 px two and 1280 px one (two
  with the list hidden). No room: a short notice says so. Narrower later: as many as fit show, the rest come back.
- The tiles are in the page's address, so a reload keeps them. Closing the pane lets them go.

## One box for the tiles

- Only on a desktop (a mouse), with two or more task chats side by side. One task, a maximized task, a phone or a fold:
  as without it. So too while the space's chat shows its terminal or its machine can't be reached.
- The tiles have no message box. The line over the space's box says who it writes to, the space's chat or a tile by its
  title; Send says it again and that tile has a blue line around it. The box is that chat's own: its draft, files,
  dictation, model, queued messages and answers.
- Each tile keeps its own task's suggested replies at its foot, where its box was (the chosen one's too, so they show
  once). A tap sends that reply to that tile's task at once, whoever the box writes to; a hold puts it in the box with
  that task chosen. The space's chat has its own over the box, as always.
- Pick by clicking a name, clicking in a chat (a plain click puts the cursor in the box too) or `[` and `]` (with ⌥
  while typing), which step through the space's chat and the tiles. Esc leaves the box, R goes back to it. A pen marks a name with a draft.
- With anything in the box (words, files, a quote, dictation) only such a pick changes who it writes to. Next waiting
  (⌥N while typing too), a task ending or a tile closing doesn't: the line says the chat is closed, with **Show it**. This holds when one task
  or none is left, until you send, empty the box or pick another name. A task gone from the list can't be sent to; its
  words can be moved to the space's box.
- An empty box goes with you to the tile you open or focus. If its tile closes, it is the space's again once the cursor
  leaves it.
- The rules are `web/src/one-box.ts`. In a real page: `bun web/demo/onebox-check.ts <demo URL>`.

## Momentum's memory

- One window with two pages: **Memory** (the big picture, the ranked focuses, your calls) and **Last run** (a run's pieces
  by focus, then the Housekeeper's, its budget and why it stopped). The palette has both; Momentum's menu and its page in Settings open them.
- Every line says where it came from: which call, when, or edited by you. The grip puts them in another order (drag it, or its arrow keys or menu), the pen changes the words;
  a focus can be marked as done or taken off, and put back.
- A call updates the memory, it never replaces it. The same focus said again is moved or reworded, not doubled, and what
  you changed after a call is never undone by that call.
- The files are `momentum/` in Shepherdr's data (`memory.json`, `calls/`, `runs/`); `service/momentum/memory.ts` is the only
  writer of `memory.json`. Other plugins open the pages by command: `momentum.memory.open`, `momentum.run.open` with a run's id.

## Screens

- Each space has one browser with one profile, so its agents share the sign-ins. Each chat and each task has its own
  page in it: `shepherdr-browser <agent-browser command>`.
- Each agent has a desktop too: `shepherdr-desktop <agent-desktop command>`. On Linux it is the agent's own virtual
  display (Xvnc, or Xvfb with x11vnc). A Mac has one real screen, shared by its agents one at a time.
- You watch a screen live and Take over; the agent's commands are refused until you Hand back. An agent asks for a
  step only a person can do with `shepherdr-browser hands "<what>"`.
- For now, live views and actions work only for agents on the machine that serves Shepherdr.
- The streams listen on the machine itself only (127.0.0.1) and reach the page through the Shepherdr service.

## The places

`Registry` in [`web/src/kernel.ts`](../web/src/kernel.ts) names every place a plugin can fill. The shell
(`web/src/App.tsx`) only lays them out.

| Place | What goes there |
|---|---|
| `views` | The parts of a thread: `messages`, `box`, `taskHead`, `taskTop`, `scheduled`, `tile`, `search` |
| `header`, `taskHeader` | Buttons in a chat's or a task's header (Artifacts, then Tasks last where its pane's Close lands; Terminal and Screen are menu rows) |
| `panes` | What the right-hand pane can show |
| `bar` | The phone's bottom bar |
| `spaceMenu`, `taskMenu`, `messageMenu` | Rows of a space's, a task's and a message's menu |
| `messageParts`, `messageEdge` | Drawn under a message, and the reaction chips on its bubble's lower edge |
| `messageQuick` | First in the quick bar a tap or a mouse over a message shows (add a reaction) |
| `chatCards`, `chatTail`, `chatBody` | Cards put in a chat from a task's status, what follows the messages, what takes the chat's place |
| `aboveBox`, `boxButtons`, `drawer` | Above the message box, inside its bar, and under the column |
| `sideHead`, `middle`, `topBars` | The list's top row, the whole middle column, thin lines at the top |
| `windows` | A plugin's own window or whole screen, drawn under the menus and dialogs opened from it (Momentum's memory, the Alignment Call on a phone) |
| `overlays` | Over everything but the toasts, dialogs too: mostly plugins that draw nothing. A window goes in `windows` |
| `phoneBar` | First in the top bar of a phone's Tasks, Artifacts, Files and Changes (an open task, file or artifact has none) |
| `settings` | Sections of the settings window, for everything, a space, or both; `after` names the page it sits right after |
| `commands` | What the palette lists and the shortcuts run: each with its default keys ([shortcuts.md](shortcuts.md)) |
| `keys` | Raw key handlers that run before the commands' shortcuts |

## Momentum

<!-- fork: (Momentum switch and runs), (Momentum space), (Four Shepherdr suspicions) this part -->

- The switch is in the top bar, the same as every other switch. To its left: what it is doing and one button (Pause all,
  Resume or Start again). On a phone: its sign, with how many tasks run, and the switch, in the chat, Tasks, Artifacts,
  Files and Changes.
- Run now, in the menu, in Settings › Momentum and in the palette ("Run Momentum now"), starts one run at once: the same
  run as an absence starts. With the switch off it does that one run and leaves the switch off; Stop run ends it at once. It isn't
  offered while a run is on or paused, or after a plan's limit, and only you can do it, never an agent. The banner doesn't
  ask about a run you started, unless you were away long enough since to have started one (switch on). The next absence
  after it starts a run as before.
- Its name (the sign on a phone) opens a short menu: the same button, the budget, an Alignment Call, the memory, the last
  run and Settings › Momentum, which has the rest: what runs now and how long you must be away (15, 30 or 60 minutes).
- Away is the same as a schedule's "when I've been away": nothing from you in Shepherdr on any of your machines. One
  run per absence.
- Every run is led from one chat: the Momentum space, right under Everything in the list. No task is made for the run itself. It
  shows how the run started, what it picked and why, and the report at the end; the sign is lit while a run is on. Its
  Tasks list the pieces of its runs from every space and machine, the latest run's first. The pieces are ordinary tasks
  in their own spaces. They end Ready; nothing is merged.
- Write there what matters next, during a run or between two: the next run takes it up. Talking never starts a run.
- Each run starts a new conversation, so a long chat never wears out. The earlier runs stay above it, and the new one
  gets the memory, the journal, its own notes and what you wrote since the last run, also when the chat's terminal was
  closed or the machine restarted meanwhile. While the chat is in the middle of
  an answer, a run waits for it (30 minutes at most).
- The space's menu has the Alignment Call, the memory, the last run, Momentum's settings and the agent it runs on. It
  can't be renamed, moved, archived or removed; switching the plugin off puts it away, with everything kept.
- Budget per run: Light (2 pieces, 2 agent-hours), Normal (4, 6; the default), Heavy (6, 8). Agent-hours are
  Shepherdr's own count of how long the pieces worked; it never reads your plan's usage. At the budget nothing new
  starts and the pieces at work are told to wrap up.
- When a piece stops at its plan's limit, nothing new starts until you tap Start again, also after switching off
  and on. It never moves to another agent.
- Switching off while a run is on stops nothing: the pieces at work finish, no new one starts (one still waiting for a
  free place goes back to To do), the report comes, then Momentum rests at Off. The top bar says how many are finishing.
  On again before that: the same run goes on as a normal one.
- Stop run, there whenever the switch is off and a run is on, ends it at once: every agent stops, files and
  conversation are kept, and no report comes.
- Switched off while paused or at a plan's limit, the run stays as it is: Resume or Start again finishes what had begun,
  and starts nothing new; Stop run ends it. Nothing carries it on by itself.
- Back while it runs: Keep going or Pause all. Paused agents stop at once and keep their files and conversation; Resume,
  or your next absence (switch on), carries on; one that can't be reached then is tried again once a minute for ten
  minutes.
- Decide in its chat (an experiment, off until switched on in Settings › Momentum; there only once Momentum writes what it
  carries on with). What needs you comes up at the end of Momentum's chat, one card at a time: what it is, the proof's
  before and after (else its first picture), what Momentum would do and why, then Keep, Change and Drop, or the
  question's own answers. Keep is your own Accept, with its merge and checks; Change takes your words, typed or dictated;
  Drop closes without merging and keeps the branch. The next one comes by itself while an answer is on its way, and each
  answer stays as a short line. One that fails comes back with why. Only a tap on a card answers, never words in the chat.
- Ongoing (the line at the end of that chat, the space's menu, the palette) lists what it carries on with: the goal, what
  was done last, what comes next and whether it waits for you. Tap one to say something about it: it goes to the chat.
- From a terminal: `shepherdr-task momentum show|on|off|stop|run-now|pause|resume|budget|away`.
- Kept in Shepherdr's data folder under `momentum/`: `state.json`, `runs/<id>.json`, `chat.json` (its chat's
  conversations), `ongoing.json` (what it carries on with, written by shepherdr-task only), `decide.json` and
  `answers.json` (that setting, and the answers given in the chat, written by the service) and `space/` (its folder, with `notes.md`).

## Add one

1. Make `web/plugins/<name>/client.tsx`. Its default export is `definePlugin({ name, setup(reg) { ... } })`. In
   `setup`, push into the places it fills. Give each entry an `order`.
2. Add `<name>` to `web/plugins.json`.
3. Run `bun web/build-plugins.ts`. It writes `web/generated/client-plugins.ts`, which the app imports.
4. For a switch, add it to `PLUGINS` in `service/next.ts` without `always`. In the plugin, `has('<name>')` from the
   kernel says whether another plugin is on.

A plugin reads the server's data with `useSnap()` and `useChat(key)`, what is on screen with `useUI()`, and acts
with `act()` or `tryAct()`. What the person sees for a status comes from `web/shared/view.ts`, by plain rules.
