# Agents on another box

Should Momentum's agents themselves live on disconix, Doug's Discobox server? Tried and read on 2026-12-19 with
Discobox 0.20.0 and herdr-core 0.1.23. Nothing here is built, and no agent was signed in: a stand-in program played
the agent.

## Answer

Yes, as a direction, in one shape: **one lasting box on disconix that Shepherdr sees as another machine**. herdr-core
runs inside the box, Momentum's tasks run there, and the person signs the agent in once, in its own terminal there.
Not on disconix itself, and not with Discobox holding the subscription sign-in.

The reason is reach. Today a Momentum agent runs as Doug on nextgate, next to his files and sign-ins. In the box it
has the repos it was given, its own sign-in, and no way into the home network. It doesn't make the agents faster,
and it doesn't keep a run going without nextgate: the lead, the cards and the app stay there.

Until Doug says yes, the standing limit holds: no agent and no sign-in inside a box.

## The three ways

| | (a) As now: agent on nextgate, risky work in a box | (b) herdr-core on disconix, agents there | (c) Agent inside a box |
| --- | --- | --- | --- |
| Chat, questions, status | Work today | Should work as on any linked machine (not tried) | Screen, message, "blocked: question", done and end all came through herdr-core's link. With Discobox's own commands Shepherdr would need a second way to do all of it |
| Ready and proof | Work today | Needs git and GitHub access there | The same, or nextgate fetches the commits (tried, 0.5 s) and pushes them. shepherdr-task itself in a box: not tried |
| Stop and the guard | Work today | As on any linked machine | The link's end and keys work. The guard must also refuse `discobox` commands on the agent's own box |
| Other machines | Nothing new | One more machine | One more machine, if it isn't linked with `--temp`: Shepherdr skips those |
| Doug, once | Nothing | A new user without sudo, herdr-core and the agents in renix, a sign-in | A yes to a sign-in in a box, then one sign-in in that box |
| A misbehaving agent reaches | Doug's files, sign-ins and the home network | That user's files and the home network; as `doug`, everything there (sudo without a password, every box) | Its repos, its own sign-in, the internet unless shut. Home addresses refused (two tried) |
| disconix down | Agents carry on; their boxes are gone | Agents gone until it is back | The same. A stopped box ends its agent; its files and commits stay |
| To build | Nothing | Small in Shepherdr, more in renix | Medium: make and keep the box, start its link, resume after a stop, bring commits back |

Discobox can also lead boxes from a box (`--discobox-api`). That would let the agent's own risky tests run in
throwaway boxes beside it. Not tried.

## What was tried

From nextgate, through an SSH-forwarded socket, while other boxes were being made on the same server:

| Step | Discobox's own commands | herdr-core in the box, linked |
| --- | --- | --- |
| Start the stand-in | 0.2 s | 5.4 s |
| Send it a message | 0.2 s | 1.8 s |
| Notice its question | 3.3 s, of which it worked 3 s | Noticed 1.5 s after the send returned |
| Answer | 0.2 s | 2.6 s, as keys. `hc send` refuses to type over an open question |
| Notice it is done | `wait --until done` never did (3 of 3). The events feed showed it, 8 to 17 s late for questions | 0.4 s |
| Bring its commits back | 0.4 s | 0.5 s |
| Notice its end | Not noticed: the terminal became a shell, and the next messages were typed into it | At once, with exit code 0 |

- Making the box took about 2 min 40 s with other boxes being made at the same time (26 s alone, measured earlier).
- Tunnel cut: herdr-core said "unreachable", refused a send at once, and lost and repeated nothing. The link was back
  30 s after the tunnel.
- Box stopped (43 s) and started (9.5 s): the link came back 3 s later and the commits were there. The running
  stand-in was not: herdr-core listed it as finished, `holder_lost`.
- Egress: as made, the box reached GitHub, Anthropic and any site. After `--egress-deny-by-default` on that box,
  none of them.

0.20.0 is older than the manual on Discobox's main branch. It has no `discobox pull`, no `--egress-*` on `run`, and
`wait --for 0s` waits without end. `discobox run` also adds the caller's SSH key to the server's project, so a
throwaway client leaves a key behind (`discobox admin ssh-key rm`).

An idle box stops on its own, after 30 minutes by default in the current source. An agent waiting for an answer looks
idle, and the stop ends it. Whether herdr-core's open link counts as activity was not tested.

## The providers' terms

Read on 2026-12-19. The bar is [AGENTS.md](../AGENTS.md)'s: no explicit yes means no. Where the agent runs changes
nothing about the other rules in [Agent accounts and provider rules](agents-and-terms.md).

| | Anthropic, Claude subscription | OpenAI, ChatGPT sign-in |
| --- | --- | --- |
| (a) On nextgate | Yes, as today | Yes, as today |
| (b) On your own server, signed in there | Yes [1] | Yes [2] |
| (c) In a box, signed in there by the person | Yes [3] | Yes [4], one sign-in per box, never a shared file [5] |
| (c) Discobox holds the sign-in and swaps it in | **No** [6] | **No** [7] |
| The same with an API key | Yes [8], billed per use | Yes [9], billed per use |

1. [SSH sessions](https://code.claude.com/docs/en/desktop-ssh): "An SSH session runs Claude Code on a remote machine,
   such as a dev box or a cloud VM [...] or to leave a task running after you close your laptop."
2. [Authentication](https://learn.chatgpt.com/docs/auth): "You're running the CLI in a remote or headless environment.
   [...] prefer device code authentication (beta)."
3. [Development containers](https://code.claude.com/docs/en/devcontainer): "sign in through a browser with your Claude
   or Anthropic Console account". It also warns that anything in the container can take "the Claude Code credentials".
4. [Authentication](https://learn.chatgpt.com/docs/auth) has a section "Copy into a Docker container". The
   [dev box page](https://learn.chatgpt.com/docs/environments/dev-box) says "don't copy another host's Codex
   authentication cache", so the person signs in in the box.
5. [Account auth in CI/CD](https://learn.chatgpt.com/docs/auth/ci-cd-auth): "Do not share the same file across
   concurrent jobs or multiple machines."
6. [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance): "developers may not collect, store, or
   intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's
   own flow". Discobox's server keeps the login and renews it itself. Whether the sentence covers a tool you run for
   yourself is not said, and doubt means no.
7. The same CI/CD page keeps the sign-in working "without calling the OAuth token endpoint yourself". Discobox's server
   calls it.
8. [Secure deployment](https://code.claude.com/docs/en/agent-sdk/secure-deployment): "The recommended approach is to run
   a proxy outside the agent's security boundary that injects credentials into outgoing requests." Its example is an
   API key.
9. The same CI/CD page: "The right way to authenticate automation is with an API key." It doesn't mention a proxy like
   Discobox's.

Anthropic's [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) (2025-10-08) bar automated access "Except
when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it". That applies
to Momentum's own starts wherever they run, and a box makes it neither better nor worse.

So in way (c) the box uses the shell harness (Discobox's Claude Code and Codex harnesses save sign-ins), and the
providers' hosts go through the box's proxy unread (`--egress-passthrough`). Neither was tried with a real agent.

## The smallest first step

No sign-in needed: one lasting box, linked to a throwaway Shepherdr, and one ordinary task in it with the stand-in as
its agent, from start to the Ready card with a proof.

It proves this wrong if any of these happens:

- the task can't reach Ready with its proof over the link;
- the box stops itself while its agent waits for an answer, and nothing keeps it up;
- an agent can't be resumed after the box stops;
- a message is lost or arrives twice after the link drops.

Then, only with Doug's yes, he signs in once in that box and Momentum sends it one piece with `--on`. It is wrong
there if the sign-in doesn't last, or if the agent needs something from nextgate that the box shouldn't have.

For Momentum as the main driver this is the part that counts: the less a piece can break, the less of it Doug has to
check by card. Momentum already starts and follows pieces on other machines, so its runs need no new idea of a box.
