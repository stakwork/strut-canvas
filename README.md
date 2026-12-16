# stadeum/canvas

The Infinite Canvas as a strut package: a canvas where a team plans
initiatives and brainstorms the decisions in them, with Jamie beside it.

- **The app** (`apps/canvas`, `stadeum/canvas/canvas`): the initiatives in
  progress ringed round the centre; each opens into a road through its
  milestones with their features beside it, why it exists on a sheet
  beside it (brief, stories, requirements), its brainstorms as trees of
  decisions, and what each feature's jobs built. Jamie is docked beside the
  map.
- **`canvas`** (`workflows/canvas.yaml`): the one workflow a Canvas Planning
  job writes through. No model runs in it: the job agent decides, it checks
  and writes. Modes: `read`, `write` (a typed plan), `brainstorm` (a draft of
  questions and options, checked whole before anything is written).
- **`ops`**: a person's act from the app (add, edit, set a status, remove,
  restore, accept or drop a requirement, choose an option), one run each, as
  the viewer.
- **`implement`**: starts a Code Change job on a feature that has an
  architecture, linked to the feature (`job/start`'s `about`) so its card
  shows the build.
- **A card's work**: the chats and jobs linked to a card are strut's links,
  kept on the chat or the job (stakwork/strut `plans/work-about-a-node.md`).
  The card's Work tab lists the viewer's own chats and every job linked to
  it, and a person links or unlinks one there (the `link` step, over
  strut's `about/link`, as the viewer). In Jamie a linked chat or job shows the card, and opens the
  canvas on it (`opens:` in `app.yaml`). "Start new chat" opens Jamie on a
  new chat about the card. The links cards once kept themselves (`jobs`,
  `chats`, `unlinked_work`) are copied into strut's by the first `upkeep`
  pass on a box (`links-copy`), and the fields dropped.
- **`upkeep`**: the canvas keeps itself in step, in passes (stakwork/strut
  `plans/synthesis.md` §4), never one run per card or per job turn: a call
  can write hundreds of cards. A pass is over `{ call }` (that call's
  cards — those citing its lines by `call_job`, and every tidied card made
  while it ran, a minute either side — and the jobs started from it: by a
  turn of its Jamie lines, or from a conversation one of its action items
  was handed to), started by `summarize` once a recording stops and its
  summary is kept, and not waited for: the summary never depends on it;
  or over `{ since }` (the cards a model wrote, and the jobs whose newest
  turn ENDED, since then: a job still running at one pass is the first
  pass's after it ends), run every hour by the package's schedule with `since: "{{
  last.startedAt || today }}"`, so each pass covers everything since the
  previous successful one began and a failed pass is covered by the next.
  Code finds candidates by the words two texts share
  (`steps/_similar.ts`, `steps/upkeep-scope.ts`); one model call judges
  every close pair of cards, one more every job and feature, reading the
  **Canvas Upkeep** page; a pass with nothing close asks no model. Tidy
  removes the newer card of a pair judged the same (Restore puts it back),
  only when a model wrote it and nothing links to it but its parent; a
  person's card is never touched, and brainstorms are not tidied. Link
  links a job or a chat to the cards it is for, with strut's own links
  (`about/link`, kept on the job or the chat, never on the card), and
  never links again one a person unlinked; nothing is created from a job. A call's pass is kept beside its summary
  (`upkeep.json`) and the Calls page says how many cards it merged and
  jobs it linked. `write` also says, in its output's `similar` and a line
  of its text, which new card is close to one already there: that is what
  keeps duplicates down while a call is writing. The single-card and
  single-job steps (`tidy-candidates`, `tidy-apply`, `link-candidates`,
  `link-apply`) are what a pass runs for each.
- **The pages** (`concepts/`): Canvas Planning (a job kind, under Job),
  Canvas Upkeep, Brainstorm, Brainstorm Method, Brainstorm Framing, Call
  Canvas (the scribe of a recorded call) and Call Summary under it. They are what the
  job agent, Jamie and the summary's model read; change how they plan and
  write there, not in code.

## Recorded calls

A group call recorded on a box is a `call-…` job (the scribe, a Call
Canvas job, which writes the cards). Beside it, in that job's files:

| File | Written by | Holds |
| --- | --- | --- |
| `transcript.jsonl` | `transcript-append`, called by the voice service with each batch | one line per thing said: `{ n, at, speaker, identity?, source, text }` |
| `transcript.end` | `transcript-append { end: true }` | the recording stopped |
| `call.json` | `transcript-append`, with each batch | who spoke (never Jamie), from when to when, how many lines |
| `summary.json` | `call-summary`, the last step of `summarize` | title, discussed, decided, action items by person, open questions |
| `started.json` | `call-started`, the step of `hand-over` | the action items handed to Jamie: whose, what, the conversation, who sent it and when |
| `upkeep.json` | `call-upkeep`, the last step of the call's `upkeep` pass | the cards merged into the card they repeat and the jobs put on features, added to with each pass |

- **`summarize`** (`workflows/summarize.yaml`): one model call over the
  transcript. It starts by itself when a recording stops (the first
  `end: true`), and from Summarize on a call that has none. How a summary
  is written is the **Call Summary** page; the workflow keeps the reads,
  the shape and the rule that the transcript is data. It reads the call
  with the team's own words put right (strut's `lingo/correct`: a plain
  replace of what someone taught, "stadium" → Stadeum, with no model) and
  is given those words to spell as written. The stored transcript stays
  as it was heard: the page shows it with the corrections marked. On a
  strut server from before `lingo/correct`, the lines are read as heard
  and the words are still given.
- **The Calls page** (the app's Calls button, or `view=calls` in its
  link, with `call=<job>` to open on one): every recorded call, newest
  first, with who spoke and how long, its summary, and its transcript one
  click away. It reads `calls`, which reads the small files per call
  and never a transcript.
- **For you and Ask Jamie** (stakwork/strut `plans/synthesis.md` §5): the
  action items stay as the summary writes them, since not every one is a
  job ("ask Peter about the budget"). The viewer's own items carry **Ask
  Jamie**, and For you, above the calls, lists the ones from the last 14
  days that nobody has handed over. An item is the viewer's when the summary
  names them by their first name (`people/names`) and no two people on the
  call share it: a speaker's identity is minted per join, so it cannot say
  who they are. Ask Jamie launches **`hand-over`** as the viewer, which
  marks the item started (`started.json`, so a second summary keeps it),
  then sends the item, what the call decided, the call's cards the item
  names and the call's job into a new chat in the Jamie panel. Jamie's turn
  decides whether there is a job. The item then reads Started for
  everyone, with Open chat for the one who sent it.

### Lingo: correcting a word in a transcript

Right-click a word in a call's transcript (or select a few and
right-click) to say what it should have been. The pair goes into the
server's vocabulary, the one strut's dictation uses (`dictation/add`: the
word, and how it was heard), and every line of every call is shown with
that vocabulary's corrections (`memory/lexicon`), each marked and showing
what was heard. Undo on the toast takes the last one back
(`dictation/undo`). Click a corrected word to see what was heard and to
remove the correction (`dictation/remove`); the Calls page lists every
one of them under its calls, each with Remove. The app keeps no type of its own for this. On a
server whose strut keeps no vocabulary the transcript is plain text and
there is nothing to right-click.

## The graph

| Type | Holds | Links |
| --- | --- | --- |
| Initiative | the goal; status, blocked | HAS_BRIEF, HAS_STORY, HAS_MILESTONE |
| Milestone | a stage, by `sequence` | HAS_FEATURE |
| Feature | a piece of the solution | SATISFIES Requirement, HAS_ARCHITECTURE |
| Brief | why the initiative exists | |
| UserStory | a story, as text | HAS_REQUIREMENT |
| Requirement | proposed, accepted or dropped | |
| Architecture | how a feature is built; optional mermaid `diagram` | |
| Question | a decision; open or decided | PARENT_OF Option or Question, ABOUT a plan card |
| Option | an answer; chosen or not, `recommended`, `fast`/`good`/`cheap`, `makes` | PARENT_OF a follow-up Question, HAS_EFFECT |
| Effect | what choosing an option causes, `score` -1..1 | AGAINST a Requirement |

Statuses of an initiative, milestone or feature: `planned`, `active`,
`done`, `dropped`, with a `blocked` flag beside them. A removed card keeps
its place in the graph (`removed_at`) with everything under it, so it can
be restored; every reader leaves it out. Every step reaches the graph
through strut's own `graph/*` steps, so the package runs on Neo4j and on a
LadybugDB file alike, and every write shows in strut's change feed.

## Working on it

On a box, open this repository as a package repo (strut's Packages page:
Open repo) and build there, with Jamie or by hand. Commit pushes the
workflows, steps, app and pages back here; tick "Push straight to main" to
skip the pull request. Edits made here come back with Pull. Graph types
(`graph/`) and `strut.yaml` are edited here.

## Testing

```bash
STRUT_DIR=../strut npm test
```

installs the package into a strut started from a checkout of
stakwork/strut (with its install) on a LadybugDB file, and drives the
`canvas`, `ops` and `implement` workflows, a recorded call (lines appended
as the voice service sends them, its list entry, its summary kept) and the
app's reads. No model runs in it. CI runs the
same on every pull request. `promote.yml` moves `stable`, the branch boxes
follow, to a commit of main whose checks passed.

## Where it came from

swarm38's `brainstorm-canvas` app (v71), its `canvas`, `canvas-ops` and
`canvas-implement` workflows and the 19 steps they reach, cut down to what
runs: Hive's type names and statuses, the org id, the legacy `Choice` type,
the fast/good/cheap nodes (now numbers on the option), the "(recommended)"
text suffix (now a field) and the raw Neo4j queries are gone.
