// Infinite Canvas: the plan as a map on a paper desk. The whole page is the
// canvas. It opens on the home map — the initiatives in progress ringed
// round the centre, the rest one click away — and each initiative opens
// into its own map: a road left to right through its milestones (by
// `sequence`), each milestone's features in a plot beside it, and one card
// under the gate that opens its brainstorm as a tree of decisions.
// Green is done, a pulsing blue outline is being built now, amber is blocked
// or needs you, a dashed outline is not started; pencil (dashed, faint) is
// what an agent proposed and nobody accepted.
//
// Map is computed from the plan (lib/map.ts), never stored; so is the
// Brainstorm tree (lib/thinktree.ts). Nothing on either is moved by hand. The
// camera lives in a ref and writes the world's transform directly, so
// panning and zooming re-render nothing.
//
// Reads are the generic graph steps (lib/read.ts); every write is one
// `ops` run as the viewer; Jamie is strut/jamie's own Thread.
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useAppState, useHost, useToolInput } from "@strut/kit";
import { Toaster, toast } from "sonner";
import "./fonts.css";
import "./board.css";
import { storedSuggestionOf, suggestionDiffers, useBrainstorms, useCanvasFeed, useCardWork, useDecide, useLinkChatSilent, useLiveJobs, useOps, usePlan, usePlanWithPencils, useProposals, useWhy, useWork, type CardJob, type SuggestedStatus } from "./lib/read";
import { addDepRequest, addRequest, editRequest, goalOf, isWaiting, milestoneTag, PLAN, mapGoals, openingGoals, progress, removeDepRequest, waitingOn, type Card, type Plan, type Role, type State } from "./lib/plan";
import { CardDetailsPanel, words } from "./components/Details";
import { asksIn, jobsByCard, openByGoal } from "./lib/brainstorm";
import { fontOf } from "./lib/font";
import { authorOf, directoryOf } from "./lib/author";
import { AuthorDirectory, Byline } from "./components/Byline";
import { ADD_MILESTONE_SPOT, boundsOf, BRAINSTORM_SPOT, CARD_W, GROUP_W, goalMap, homeMap, MINI_COL_GAP, MINI_TILE_W, TILE_H, TILE_W, type MapLayout, type Spot } from "./lib/map";
import { canReverseDep, computeSequenceDrop, previewCurve, validateDepLink, type DepDropCheck, type DepPort, type SeqDropResult, type SeqDropTarget } from "./lib/drag";
import { JamieDock, newSession } from "./components/Jamie";
import { WhySheet, type Trace } from "./components/WhySheet";
import { ThinkTree } from "./components/ThinkTree";
import { asksAbove, subtreeBox, thinkTree, type Show } from "./lib/thinktree";
import { Palette } from "./components/Palette";
import { workFor } from "./lib/why";
import { usePresenter } from "./lib/present";
import { shouldFollow, shownAs, whyPlace } from "./lib/follow";
import type { Hit } from "./lib/search";
import { useCall, useCalls, useHandOver, useSummarize } from "./lib/call";
import { askText, cardsFor, type Recording } from "./lib/recordings";
import { citedBy, type CallRef } from "./lib/transcript";
import type { Topic } from "./lib/topics";
import { CallLinksContext, ChannelTap, FromCall, TranscriptView, type CallLinks, type Focus } from "./components/Transcript";
import { CallsPage } from "./components/Calls";
import { clampPipOffset, isDragGesture, PIP_STATE_KEY, validPipOffset, type PipOffset } from "./lib/pip";

const STATE_WORD: Record<State, string> = { idle: "Not started", prog: "In progress", done: "Done", block: "Blocked" };
const ROLE_WORD: Record<Role, string> = { goal: "Initiative", group: "Milestone", work: "Feature" };
const HOME = "all";
type Menu = "boards" | "needs" | "live" | null;

interface Camera {
  x: number;
  y: number;
  z: number;
}

/** The desk's size in its own pixels. Not getBoundingClientRect: shown in the small window the desk is scaled down,
 *  and the camera frames what it shows at full size. */
const sizeOf = (d: HTMLElement) => ({ width: d.clientWidth, height: d.clientHeight });

/** A card's small line: what it is, its state, how much under it is done. */
function metaOf(plan: Plan, c: Card): string {
  if (c.pencil) return `${ROLE_WORD[c.role]} · proposed`;
  const p = progress(plan, c.id);
  const done = p.total ? ` · ${p.done} of ${p.total} done` : "";
  if (c.role === "goal") return `${ROLE_WORD.goal}${c.state === "block" ? " · blocked" : c.status ? ` · ${c.status.replace(/_/g, " ")}` : ""}${done}`;
  if (c.role === "work") {
    const seq = typeof c.props["sequence"] === "number" ? ` · Step ${c.seq}` : "";
    const stateText = isWaiting(plan, c.id) ? "Waiting" : STATE_WORD[c.state];
    return `${ROLE_WORD.work}${seq} · ${stateText}`;
  }
  const msNum = c.role === "group" && Number.isFinite(c.seq) && c.seq < Number.MAX_SAFE_INTEGER ? `M${c.seq} · ` : "";
  return `${msNum}${ROLE_WORD[c.role]} · ${STATE_WORD[c.state]}${done}`;
}

/** A failure anywhere on the canvas says what it was, on the desk, instead of leaving a blank page. */
class Fence extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  override render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    return (
      <div className="sb">
        <div className="sb-note" style={{ width: "min(640px, calc(100% - 32px))", textAlign: "left" }}>
          <h2>The canvas hit a problem</h2>
          <p>{e.message}</p>
          <p style={{ marginTop: 8, fontSize: 11, whiteSpace: "pre-wrap" }}>{(e.stack ?? "").split("\n").slice(1, 6).join("\n")}</p>
        </div>
      </div>
    );
  }
}

export default function App() {
  // Who wrote what, by name: user id → login, from every author the board has read (lib/author.ts).
  const [authors, setAuthors] = useState<Record<string, string>>({});
  return (
    <Fence>
      <AuthorDirectory.Provider value={authors}>
        <Shell onAuthors={setAuthors} />
      </AuthorDirectory.Provider>
      <Toaster position="bottom-right" closeButton />
    </Fence>
  );
}

type View = "plan" | "transcript";
/** How long the small window pulses after the view it shows changed. */
const PULSE_MS = 4_000;

/** The small window can be dragged (mouse, touch, pen) off whatever it covers. Its offset from the home corner
 *  (bottom-left) lives in `--pip-x/--pip-y` on the canvas root, is kept inside the viewport (including on resize),
 *  and is remembered across visits via `useAppState`. A drag is told from a click by how far it went, so a tap
 *  still swaps the views and any nested interactive controls are left alone. */
function usePipDrag() {
  const cvRef = useRef<HTMLDivElement>(null);
  const off = useRef<PipOffset>({ x: 0, y: 0 });
  const drag = useRef<{ id: number; px: number; py: number; x: number; y: number; moved: boolean } | null>(null);
  const didMove = useRef(false);
  const userMoved = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [saved, setSaved, savedMeta] = useAppState<PipOffset | null>(PIP_STATE_KEY, null);

  const apply = useCallback((x: number, y: number) => {
    const r = cvRef.current?.getBoundingClientRect();
    off.current = r ? clampPipOffset(x, y, { width: r.width, height: r.height }) : { x, y };
    cvRef.current?.style.setProperty("--pip-x", `${off.current.x}px`);
    cvRef.current?.style.setProperty("--pip-y", `${off.current.y}px`);
  }, []);

  useEffect(() => {
    if (!savedMeta.loaded || userMoved.current) return;
    const restored = validPipOffset(saved);
    if (restored) apply(restored.x, restored.y);
  }, [savedMeta.loaded, saved, apply]);

  useEffect(() => {
    const onResize = () => apply(off.current.x, off.current.y);
    window.addEventListener("resize", onResize);
    const el = cvRef.current;
    const ro = el && typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
    if (ro && el) ro.observe(el);
    return () => {
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
    };
  }, [apply]);

  const finish = (el: HTMLElement, pointerId: number, persist: boolean) => {
    const d = drag.current;
    if (!d || d.id !== pointerId) return;
    drag.current = null;
    setDragging(false);
    try { if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId); } catch { /* not captured */ }
    if (d.moved) {
      if (persist) setSaved({ x: off.current.x, y: off.current.y });
      window.setTimeout(() => { didMove.current = false; }, 0);
    }
  };

  const handlers = {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (!e.isPrimary || e.button !== 0) return;
      const interactive = (e.target as HTMLElement | null)?.closest("button, a, input, [role='button']");
      if (interactive && interactive !== e.currentTarget) return;
      drag.current = { id: e.pointerId, px: e.clientX, py: e.clientY, x: off.current.x, y: off.current.y, moved: false };
      didMove.current = false;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic event */ }
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.px, dy = e.clientY - d.py;
      if (!d.moved && !isDragGesture(dx, dy)) return;
      if (!d.moved) {
        d.moved = didMove.current = userMoved.current = true;
        setDragging(true);
      }
      apply(d.x + dx, d.y + dy);
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => finish(e.currentTarget, e.pointerId, true),
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => finish(e.currentTarget, e.pointerId, false),
    onLostPointerCapture: (e: ReactPointerEvent<HTMLElement>) => finish(e.currentTarget, e.pointerId, true),
  };

  const consumeMoved = () => {
    if (!didMove.current) return false;
    didMove.current = false;
    return true;
  };

  return { cvRef, pipDrag: { handlers, dragging, consumeMoved, offset: () => ({ ...off.current }) } };
}

/** The two views of the canvas — the planning map and a call's transcript — one in front, the other live in a small
 *  window in the bottom left that swaps them on a click and pulses when what it shows changes. A recorded call
 *  (`present=<job>`) opens on its transcript, following it; the call's first initiative written by the scribe
 *  switches to the planning view on it, unless the person has used the toggle. Over both, the Calls page: every
 *  recorded call with its summary. Deep links: `present=<job>` (or `call=<job>`, a call opened without presenting),
 *  `view=plan|transcript|calls` (calls: the Calls page, on `call` when it names one), `line=<n>`; `sim=1` plays
 *  fixture channel frames (a look's check of the merge); `simturn=<runId>,…` (+ `simlive=1`) plays Jamie replying to
 *  those orchestrator turns and shows the work they started, `simattach=<link>[|title],…` a reply that attaches those
 *  links (a look's check of results in the transcript). */
function Shell({ onAuthors }: { onAuthors: (dir: Record<string, string>) => void }) {
  const input = useToolInput<Record<string, string>>();
  const str = (k: string) => (typeof input?.[k] === "string" && input[k] ? String(input[k]) : null);
  const present = str("present");
  const linkLine = str("line") !== null && Number.isInteger(Number(str("line"))) ? Number(str("line")) : null;
  const [call, setCall] = useState<string | null>(() => present ?? str("call"));
  const [view, setViewRaw] = useState<View>(() => (str("view") === "plan" ? "plan" : str("view") === "transcript" || linkLine !== null || (present ?? str("call")) ? "transcript" : "plan"));
  // A link may arrive after the first render (the host hands the input over): take it once.
  const tookLink = useRef(false);
  useEffect(() => {
    if (tookLink.current || !input) return;
    const c = str("present") ?? str("call");
    if (!c && !str("view") && linkLine === null) return;
    tookLink.current = true;
    if (c) setCall(c);
    setViewRaw(str("view") === "plan" ? "plan" : c || str("view") === "transcript" || linkLine !== null ? "transcript" : "plan");
    if (str("view") === "calls") setCallsOpen(true);
    if (linkLine !== null) setFocus({ n: linkLine, k: 1 });
  }, [input]);
  /** The person used the toggle (or the small window): the first initiative no longer switches the view. */
  const [toggled, setToggled] = useState(false);
  /** In a presented call (`present=<job>`), Autopilot lets Jamie steer the Planning view to new updates;
   *  defaults on, and turns off automatically as soon as a person pans or navigates the view. */
  const [autopilot, setAutopilot] = useState(true);
  useEffect(() => {
    if (present) setAutopilot(true);
  }, [present]);
  const switched = useRef(false);
  const [following, setFollowing] = useState(linkLine === null);
  const [focus, setFocus] = useState<Focus | null>(linkLine !== null ? { n: linkLine, k: 1 } : null);
  const [jump, setJump] = useState<{ id: string; n: number } | null>(null);
  const [refs, setRefs] = useState<CallRef[]>([]);
  const [callsOpen, setCallsOpen] = useState(() => str("view") === "calls");
  const summarizing = useSummarize();
  const [pulse, setPulse] = useState<{ n: number; why: string } | null>(null);
  const [channel, setChannel] = useState<boolean | null>(null);
  const [replay, setReplay] = useState<{ playing: boolean; shown: number; speed: number; marked: number | null }>({ playing: false, shown: 0, speed: 1, marked: null });
  const sim = str("sim") === "1";
  // `simturn=<runId>,…` plays a person asking Jamie and his reply naming each of those orchestrator turns; the work they
  // really started then shows as if started now (`simlive=1`: its recordings growing a frame at a time).
  const simTurns = useMemo(() => (str("simturn") ?? "").split(",").map((t) => t.trim()).filter((t) => /^\d{6,20}$/.test(t)), [input]);
  const simWork = useMemo(() => (simTurns.length ? { turns: simTurns, live: str("simlive") === "1" } : null), [simTurns, input]);
  // `simattach=<link>[|title],…` plays a reply of Jamie's that ATTACHES those links (a job's file, an app, a web link).
  const simAttach = useMemo(() => (str("simattach") ?? "").split(",").map((t) => t.trim()).filter(Boolean).slice(0, 8), [input]);
  // `simcard=<ref_id>` makes that card cite line `simline` of the call (a look's check of the tags and
  // "from the call" while no live card carries a back-link).
  const simCard = str("simcard");
  const simLine = Number(str("simline") ?? "1");
  const allRefs = useMemo<CallRef[]>(() => (simCard && call ? [...refs, { id: simCard, kind: "question", job: call, lines: [simLine], title: "a fixture card (sim)" }] : refs), [refs, simCard, call, simLine]);
  // `simtrim=<n>`: line n of the stored call arrives as the live channel cuts a line over 8 KB (a look's check of the fill-in).
  const simTrim = str("simtrim") !== null && Number.isInteger(Number(str("simtrim"))) ? Number(str("simtrim")) : null;
  const feed = useCall(call, { simTrim });
  const calls = useCalls(callsOpen || !!call);
  const shownView: View = call ? view : "plan";
  const hidden: View = shownView === "plan" ? "transcript" : "plan";

  const setView = (v: View, byPerson: boolean) => {
    if (byPerson) setToggled(true);
    setViewRaw(v);
    setPulse(null);
  };
  const bump = (why: string) => setPulse((p) => ({ n: (p?.n ?? 0) + 1, why }));
  useEffect(() => {
    if (!pulse) return;
    const t = setTimeout(() => setPulse(null), PULSE_MS);
    return () => clearTimeout(t);
  }, [pulse?.n]);

  // A new line while the transcript is in the small window: it pulses.
  const lineCount = feed.lines.length;
  const lastCount = useRef(0);
  useEffect(() => {
    const was = lastCount.current;
    lastCount.current = lineCount;
    if (was && lineCount > was && call && hidden === "transcript") bump("line");
  }, [lineCount]);

  const openLine = (job: string, n: number) => {
    setCall(job);
    setView("transcript", true);
    setCallsOpen(false);
    setFocus((f) => ({ n, k: (f?.k ?? 0) + 1 }));
  };
  const openCardId = (id: string) => {
    if (present) setAutopilot(false);
    setView("plan", true);
    setJump((j) => ({ id, n: (j?.n ?? 0) + 1 }));
  };
  const openCard = (r: CallRef) => openCardId(r.id);
  const [topics, setTopics] = useState<Topic[]>([]);
  const actOp = useOps();
  const deleteTopic = (t: Topic) => void actOp({ op: "remove", ref_id: t.id }, `Removing "${t.title}"`);
  const onFresh = (ids: string[], goals: string[]) => {
    // The call's first initiative: the planning view, zoomed to it — unless the person chose a view themselves or turned Autopilot off.
    const recording = !!call && !feed.done && (!!present || feed.live || feed.from === "stored");
    if (goals.length && recording && !switched.current) {
      switched.current = true;
      if (autopilot && !toggled && shownView === "transcript") {
        setViewRaw("plan");
        setJump((j) => ({ id: goals[0]!, n: (j?.n ?? 0) + 1 }));
        return;
      }
    }
    if (ids.length && call && hidden === "plan") bump(goals.length ? "initiative" : "card");
  };
  // Ask Jamie on a call's action item: marked started (hand-over), then sent with the call's context into a new chat
  // in the Jamie panel, which the planning view shows. An item someone else had handed over is left as the list now
  // shows it; one the viewer had opens its chat.
  const handOver = useHandOver();
  const [handoff, setHandoff] = useState<{ session: string; text?: string; n: number } | null>(null);
  const toJamie = (session: string, text?: string) => {
    setCallsOpen(false);
    setView("plan", true);
    setHandoff((h) => ({ session, ...(text ? { text } : {}), n: (h?.n ?? 0) + 1 }));
  };
  const handToJamie = async (c: Recording, who: string, item: string) => {
    const session = newSession();
    const out = await handOver.run(c.job, who, item, session);
    if (!out) return;
    if (!out.already) toJamie(session, askText(c, item, cardsFor(item, c.job, refs)));
    else if (out.session) toJamie(out.session);
  };
  const pickCall = (job: string) => {
    setCall(job);
    setCallsOpen(false);
    setView("transcript", true);
    // A call that is over opens at its start, for reading back; one recording now at its newest line.
    setFollowing(false);
    setFocus((f) => ({ n: 1, k: (f?.k ?? 0) + 1 }));
  };
  // Opening a call that is recording follows it instead.
  useEffect(() => {
    if (call && !feed.done && (feed.live || feed.from === "stored") && !focus) setFollowing(true);
  }, [feed.from]);

  const links: CallLinks = useMemo(() => {
    const byCard = new Map<string, CallRef[]>();
    for (const r of allRefs) byCard.set(r.id, [...(byCard.get(r.id) ?? []), r]);
    return { byCard, open: openLine };
  }, [allRefs]);
  const cited = useMemo(() => (call ? citedBy(allRefs, call) : new Map<number, CallRef[]>()), [allRefs, call]);
  // The call's summary title once it has one; until then "The call": no raw date stamp (the Calls page shows when it was).
  const callTitle = calls.data?.find((c) => c.job === call)?.title ?? "";

  // What a look checks that the page's text cannot say.
  useEffect(() => {
    (window as unknown as { __debug?: unknown }).__debug = () => {
      const board = (window as unknown as { __boardDebug?: () => unknown }).__boardDebug?.();
      return {
        view: shownView,
        calls: callsOpen,
        call,
        present,
        autopilot,
        toggled,
        autoSwitched: switched.current,
        following,
        lines: feed.lines.length,
        lineNs: feed.lines.length <= 60 ? feed.lines.map((l) => l.n) : `${feed.lines[0]?.n}…${feed.lines[feed.lines.length - 1]?.n}`,
        from: feed.from,
        done: feed.done,
        live: feed.live,
        channel: channel === null ? "none" : channel ? "joined" : "unavailable",
        frames: feed.frames,
        dropped: feed.dropped,
        speaking: feed.speaking.map((s) => s.speaker),
        pip: call ? { shows: hidden, pulsing: !!pulse, why: pulse?.why ?? null, offset: pipDrag.offset(), dragging: pipDrag.dragging } : null,
        replay,
        cited: [...cited.keys()],
        focus: focus?.n ?? null,
        transcript: (window as unknown as { __transcriptDebug?: () => unknown }).__transcriptDebug?.() ?? null,
        board,
      };
    };
  });

  const toggle = (v: View) => {
    // No call is open: Transcript has nothing to show but the calls to pick one from.
    if (v === "transcript" && !call) return setCallsOpen(true);
    setCallsOpen(false);
    setView(v, true);
  };

  const { cvRef, pipDrag } = usePipDrag();
  const pipPulseKey = useRef(0);
  if (!pipDrag.dragging) pipPulseKey.current = pulse?.n ?? 0;

  return (
    <CallLinksContext.Provider value={links}>
      <div ref={cvRef} className={`cv cv-${shownView}${call ? " cv-has-call" : ""}${present ? " cv-present" : ""}`}>
        <div className={`cv-layer ${shownView === "plan" ? "cv-main" : "cv-pip"}`} aria-hidden={shownView !== "plan"}>
          <Board onAuthors={onAuthors} active={shownView === "plan" && !callsOpen} jump={jump} onFresh={onFresh} onCallRefs={setRefs} onTopics={setTopics} handoff={handoff} autopilot={autopilot} onAutopilot={setAutopilot} />
        </div>
        {call && (
          <div className={`cv-layer ${shownView === "transcript" ? "cv-main" : "cv-pip"}`} aria-hidden={shownView !== "transcript"}>
            <TranscriptView job={call} title={callTitle} call={feed} cited={cited} following={following} setFollowing={setFollowing} focus={focus} onOpenCard={openCard} active={shownView === "transcript"} onReplay={setReplay} inCall={!!present} topics={topics} onOpenTopic={(t) => openCardId(t.id)} onDeleteTopic={deleteTopic} simWork={simWork} probe={str("probe")} />
          </div>
        )}
        {call && (
          <button
            type="button"
            className={`cv-pip-hit${pulse ? " cv-pulse" : ""}${pipDrag.dragging ? " cv-pip-dragging" : ""}`}
            key={pipPulseKey.current}
            title={`Drag to move · click to show the ${hidden === "plan" ? "planning view" : "transcript"}`}
            onClick={(e) => {
              if (pipDrag.consumeMoved()) { e.preventDefault(); return; }
              setView(hidden, true);
            }}
            {...pipDrag.handlers}
          >
            <span className="cv-pip-label">
              {hidden === "plan" ? "Planning" : "Transcript"}
              {pulse && <b>{pulse.why === "line" ? "new line" : pulse.why === "initiative" ? "new initiative" : "new card"}</b>}
            </span>
          </button>
        )}
        <div className="cv-switch" role="group" aria-label="Which view">
          <button type="button" className="sb-btn" aria-pressed={!callsOpen && shownView === "plan"} onClick={() => toggle("plan")}>
            Planning
          </button>
          <button type="button" className="sb-btn" aria-pressed={!callsOpen && shownView === "transcript"} onClick={() => toggle("transcript")}>
            Transcript{call && !feed.done && (feed.live || feed.from === "stored") && <i className="tv-live-dot" />}
          </button>
          <i className="sb-sep" />
          <button type="button" className="sb-btn" aria-pressed={callsOpen} onClick={() => setCallsOpen((o) => !o)}>
            Calls
          </button>
        </div>
        {callsOpen && (
          <CallsPage
            calls={calls.data}
            loading={calls.isLoading}
            error={calls.error ? (calls.error instanceof Error ? calls.error.message : String(calls.error)) : null}
            current={call}
            summarizing={summarizing}
            handing={{ busy: handOver.busy, failed: handOver.failed, ask: (c, who, item) => void handToJamie(c, who, item), open: (session) => toJamie(session) }}
            onOpen={pickCall}
            onClose={() => setCallsOpen(false)}
          />
        )}
        {call && <ChannelTap key={call} job={call} sim={sim} simTurns={simTurns} simAttach={simAttach} startN={feed.lines.length ? feed.lines[feed.lines.length - 1]!.n : feed.from === "none" ? 0 : null} ingest={feed.ingest} ingestStates={feed.ingestStates} onAvailable={setChannel} />}
      </div>
    </CallLinksContext.Provider>
  );
}

export interface BoardProps {
  onAuthors: (dir: Record<string, string>) => void;
  /** The planning view is the one in front (not the small window): only then does it take keys. */
  active: boolean;
  /** A card to go to, from the transcript (a line's tag, or the call's first initiative); `n` moves on each time. */
  jump: { id: string; n: number } | null;
  /** Cards that were not there at the last read (after the first), and which of them are initiatives an agent wrote. */
  onFresh: (ids: string[], goals: string[]) => void;
  /** Every card written from a call, with its lines (lib/transcript.ts). */
  onCallRefs: (refs: CallRef[]) => void;
  /** The canvas cards a call can be about (initiatives, milestones, features), for linking the transcript to them. */
  onTopics: (topics: Topic[]) => void;
  /** A chat for the Jamie panel to open, and a turn to send there (Ask Jamie on a call's action item); `n` moves on each time. */
  handoff: { session: string; text?: string; n: number } | null;
  /** In a presented call, whether Jamie automatically steers the Planning view to new updates. */
  autopilot: boolean;
  onAutopilot: (on: boolean) => void;
}

function Board({ onAuthors, active, jump, onFresh, onCallRefs, onTopics, handoff, autopilot, onAutopilot }: BoardProps) {
  // One graph change feed for every read (lib/feed.ts): a page has only so many connections to the server.
  const revs = useCanvasFeed();
  const { data, error, isLoading } = usePlan(revs.plan);
  const proposals = useProposals().data;
  const { plan, about: proposalAbout } = usePlanWithPencils(data?.plan, proposals?.records);
  const base = data?.plan;
  const b = useBrainstorms(base, revs.brainstorm).data;
  const why = useWhy(base, revs.why).data;
  const authorDir = useMemo(
    () =>
      directoryOf([
        ...Object.values(plan?.cards ?? {}).map((c) => authorOf(c.props)),
        ...Object.values(b?.asks ?? {}).map((a) => a.author),
        ...Object.values(b?.choices ?? {}).map((o) => o.author),
        ...Object.values(why?.stories ?? {}).map((s) => s.author),
        ...Object.values(why?.requirements ?? {}).map((r) => r.author),
      ]),
    [plan, b, why],
  );
  const authorKey = JSON.stringify(authorDir);
  useEffect(() => onAuthors(authorDir), [authorKey]);
  const live = useLiveJobs().data ?? [];
  const act = useOps();
  const linkChatSilent = useLinkChatSilent();
  const [dismissedLive, setDismissedLive] = useState<Set<string>>(() => new Set());
  const decide = useDecide();
  const toolInput = useToolInput<Record<string, string>>();
  // Presented (`present: <job>`): what Jamie shows a call. It follows that job's writes (lib/present.ts) while Autopilot is on.
  const present = typeof toolInput?.["present"] === "string" && toolInput["present"] ? toolInput["present"] : null;
  /** Human took over navigation or panning: turn Autopilot off so Jamie never moves the view until re-enabled. */
  const takeControl = useCallback(() => {
    if (present) onAutopilot(false);
  }, [present, onAutopilot]);
  const host = useHost();
  // The canvas always opens on the home map (the Board's rule): where the viewer was is not restored.
  // Earlier versions kept it in app state ("board", "camera"); an open clears those keys.
  const [where, setWhere] = useState<string>(HOME);
  const [oldBoard, setOldBoard, oldBoardMeta] = useAppState<string | null>("board", null);
  const [oldCams, setOldCams, oldCamsMeta] = useAppState<Record<string, Camera> | null>("camera", null);
  useEffect(() => {
    if (oldBoardMeta?.loaded && oldBoard !== null) setOldBoard(null);
  }, [oldBoardMeta?.loaded, oldBoard]);
  useEffect(() => {
    if (oldCamsMeta?.loaded && oldCams !== null) setOldCams(null);
  }, [oldCamsMeta?.loaded, oldCams]);
  /** A job to show in the docked chat (a press on it under Working now); a new `n` is a new press. */
  const [focusJob, setFocusJob] = useState<{ job: string; n: number } | null>(null);
  const [everything, setEverything] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [showCrossArcs, setShowCrossArcs] = useState(false);
  const [menu, setMenu] = useState<Menu>(null);
  const [chat, setChat] = useState(false);
  const [palette, setPalette] = useState(false);
  /** The Why sheet is open, and what is picked on it. */
  const [sheet, setSheet] = useState(false);
  const [trace, setTrace] = useState<Trace>({ story: null, requirement: null });

  const goal = plan && where !== HOME && plan.cards[where]?.role === "goal" ? where : null;
  const work = useWork(base, goal, revs.plan).data;
  const opening = useMemo(() => (plan ? openingGoals(plan) : []), [plan]);
  const all = useMemo(() => (plan ? mapGoals(plan) : []), [plan]);
  const shown = useMemo(() => (plan ? (everything ? all : opening) : []), [plan, everything, opening, all]);
  const shelf = useMemo(() => (plan && b && goal ? asksIn(plan, b, goal) : []), [plan, b, goal]);
  const mapped: MapLayout | null = useMemo(() => (plan ? (goal ? goalMap(plan, goal, shelf) : homeMap(plan, shown, !everything)) : null), [plan, goal, shown, shelf, everything]);
  // Map is the canvas's own drawing of the plan; Brainstorm is the initiative's questions as a tree.
  // The canvas always opens on the Map. (Free, a viewer's own arrangement, is gone: its saved
  // positions stay in app state under "free", unread.)
  const [mode, setMode] = useState<"map" | "think">("map");
  // Brainstorm: the initiative's questions as a tree on the canvas, grouped under what they are about.
  const think = mode === "think" && !!goal;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [showAsks, setShowAsks] = useState<Show>("all");
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const tree = useMemo(() => (think && plan && b && goal ? thinkTree(plan, b, goal, { folded, expanded, show: showAsks, sizes }) : null), [think, plan, b, goal, folded, expanded, showAsks, sizes]);
  const boardKey = goal ?? HOME;
  const layout: MapLayout | null = mapped;
  const openAsks = useMemo(() => (plan && b ? openByGoal(plan, b) : {}), [plan, b]);

  // The jobs and chats working on each card now: the build's (linked first, else guessed) and the viewer's
  // running jobs that wrote a question about it.
  const working = useMemo(() => {
    const out = new Map<string, { job: string; title: string; kind?: "job" | "chat" }>();
    for (const [card, jobs] of Object.entries(work?.jobs_by_ref ?? {})) {
      const j = (jobs as CardJob[]).find((x) => x.state === "running");
      if (j) out.set(card, { job: j.job, title: j.title, kind: "job" });
    }
    for (const [card, ls] of Object.entries(work?.links ?? {})) {
      if (out.has(card)) continue;
      const ch = ls.find((l) => l.kind === "chat" && l.state === "running");
      if (ch) out.set(card, { job: ch.job ?? "", title: ch.title ?? ch.session ?? "Chat", kind: "chat" });
    }
    if (b && live.length) {
      const busy = new Map(live.map((j) => [j.job, j.title]));
      for (const [card, jobs] of Object.entries(jobsByCard(b))) {
        const j = jobs.find((id) => busy.has(id));
        if (j && !out.has(card)) out.set(card, { job: j, title: busy.get(j)!, kind: "job" });
      }
    }
    return out;
  }, [work, b, live]);

  const desk = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const cam = useRef<Camera>({ x: 0, y: 0, z: 1 });
  // Threads: a dotted line from what is picked on the Why sheet to each lit card on the map. Drawn from
  // where the elements are on screen, so it is redrawn whenever the camera moves, without a render.
  const threads = useRef<SVGSVGElement>(null);
  const drawThreads = useCallback(() => {
    const svg = threads.current;
    const d = desk.current;
    if (!svg || !d) return;
    const o = d.getBoundingClientRect();
    const from = [...d.querySelectorAll<HTMLElement>('[data-thread="from"]')];
    const to = [...d.querySelectorAll<HTMLElement>(".sb-lit")];
    const edge = d.querySelector<HTMLElement>(".sb-why")?.getBoundingClientRect();
    const nodes: SVGElement[] = [];
    for (const f of from) {
      const a = f.getBoundingClientRect();
      const y1 = Math.max((edge?.top ?? a.top) + 14, Math.min((edge?.bottom ?? a.bottom) - 14, a.top + Math.min(a.height / 2, 22))) - o.top;
      const x1 = (edge?.right ?? a.right) - o.left + 2;
      const drawn = nodes.length;
      for (const t of to) {
        const r = t.getBoundingClientRect();
        if (r.right < x1 + o.left || r.left > o.right || r.bottom < o.top || r.top > o.bottom) continue;
        const x2 = Math.max(r.left - o.left, x1 + 12);
        const y2 = r.top + r.height / 2 - o.top;
        const m = x1 + (x2 - x1) / 2;
        const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
        p.setAttribute("d", `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`);
        nodes.push(p);
      }
      // A thread's knot at the sheet's edge, only where a thread leaves it.
      if (nodes.length === drawn) continue;
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", String(x1));
      c.setAttribute("cy", String(y1));
      c.setAttribute("r", "3");
      nodes.push(c);
    }
    svg.replaceChildren(...nodes);
  }, []);
  const apply = useCallback(
    (fly = false) => {
      const w = world.current;
      const d = desk.current;
      if (!w || !d) return;
      const c = cam.current;
      w.classList.toggle("sb-fly", fly);
      w.style.transform = `translate(${c.x}px,${c.y}px) scale(${c.z})`;
      // The linen moves with the cards.
      const tile = 320 * Math.max(c.z, 0.45);
      d.style.backgroundSize = `${tile}px ${tile}px`;
      d.style.backgroundPosition = `${c.x}px ${c.y}px`;
      drawThreads();
    },
    [drawThreads],
  );
  // A panel docked on the left (the Why sheet, or Jamie) covers that much of the desk; a picked card's details,
  // docked on the right, this much. The camera keeps what it frames clear of both.
  const inset = sheet || chat ? 444 : 0;
  const right = plan && picked && plan.cards[picked] ? 344 : 0;

  const fit = useCallback(
    (fly = false) => {
      const d = desk.current;
      const box = think ? tree?.box : layout && boundsOf(layout);
      if (!d || !box) return;
      const r = sizeOf(d);
      if (!r.width) return;
      const w = box.x1 - box.x0 + 80;
      const h = box.y1 - box.y0 + 190;
      // A goal's road can be long: open readable at its start, not shrunk to a line.
      const room = Math.max(240, r.width - inset - right);
      const z = Math.max(think ? 0.62 : goal ? 0.55 : 0.16, Math.min(1, room / w, r.height / h));
      cam.current = { z, x: inset + (w * z > room ? 16 : (room - w * z) / 2) - (box.x0 - 40) * z, y: (h * z > r.height ? (think ? 116 : 70) : (r.height - h * z) / 2 + 20) - (box.y0 - 40) * z };
      apply(fly);
    },
    [layout, goal, apply, inset, right, think, tree],
  );
  // A new board, or more of it shown: frame it. New cards landing offscreen (e.g. from Jamie while Autopilot is off) do not move the camera.
  const framed = useRef("");
  const hasPlan = !!(plan && Object.keys(plan.cards).length);
  useLayoutEffect(() => {
    const key = `${goal ?? HOME}/${everything}/${hasPlan}/${inset}/${think}/${think && !!tree}`;
    if (framed.current === key) return;
    framed.current = key;
    fit();
  }, [fit, goal, everything, hasPlan, inset, think, tree]);

  /** Bring a box of the world into view, moving the camera as little as it can; it never zooms out below 0.5. */
  const reveal = useCallback(
    (box: { x0: number; y0: number; x1: number; y1: number }, fly = true) => {
      const r = desk.current ? sizeOf(desk.current) : null;
      if (!r) return;
      const c = cam.current;
      // Zoom out only as far as the box's width needs (never below 0.5), about the window's middle.
      const z = Math.max(0.5, Math.min(c.z, (r.width - inset - right - 60) / (box.x1 - box.x0 + 40)));
      let x = c.x * (z / c.z) + (r.width / 2) * (1 - z / c.z);
      let y = c.y * (z / c.z) + (r.height / 2) * (1 - z / c.z);
      const left = inset + 24;
      const edge = r.width - right - 24;
      const top = 110;
      const bottom = r.height - 110;
      // Right edge into view, then the left edge wins; the same for the bottom, then the top.
      if (box.x1 * z + x > edge) x -= box.x1 * z + x - edge;
      if (box.x0 * z + x < left) x += left - (box.x0 * z + x);
      if (box.y1 * z + y > bottom) y -= box.y1 * z + y - bottom;
      if (box.y0 * z + y < top) y += top - (box.y0 * z + y);
      cam.current = { x, y, z };
      apply(fly);
    },
    [apply, inset, right],
  );
  /** A question to bring into view once the tree has drawn it opened. */
  const revealAsk = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = revealAsk.current;
    if (!id || !tree?.nodes[id]) return;
    revealAsk.current = null;
    const box = subtreeBox(tree, id);
    if (box) reveal(box);
  }, [tree, reveal]);
  /** Open a question on the brainstorm tree: its initiative's tree, the questions above it opened, it opened and in view. */
  const showAsk = (id: string) => {
    if (!b?.asks[id]) return;
    const chain = asksAbove(b, id);
    setMode("think");
    setShowAsks((s) => (s === "all" || (s === "open") === b.asks[chain[0] ?? id]!.open ? s : "all"));
    setExpanded((e) => new Set([...e, ...chain, id]));
    const top = chain[0] ?? id;
    const about = b.asks[top]!.about;
    if (about) setFolded((f) => {
      if (!f.size) return f;
      const n = new Set(f);
      let at: string | undefined = about;
      while (at) {
        n.delete(at);
        at = plan?.parent[at];
      }
      return n;
    });
    setPicked(id);
    setMenu(null);
    revealAsk.current = id;
  };
  const toggleAsk = (id: string) => {
    takeControl();
    setPicked(id);
    setExpanded((e) => {
      const n = new Set(e);
      if (n.has(id)) n.delete(id);
      else {
        n.add(id);
        revealAsk.current = id;
      }
      return n;
    });
  };

  /** Bring a card to the middle of the window: of what the panels leave clear, with its details open beside it. */
  const flyTo = useCallback(
    (id: string) => {
      const s = layout?.spots[id];
      const r = desk.current ? sizeOf(desk.current) : null;
      if (!s || !r) return;
      const z = Math.max(cam.current.z, 0.75);
      const clear = 344;
      cam.current = { z, x: inset + (r.width - inset - clear) / 2 - (s.x + 120) * z, y: r.height / 2 - (s.y + 50) * z };
      apply(true);
    },
    [layout, apply, inset],
  );
  /** Where a card sits on the map, as a box of the world. */
  const spotBox = (id: string) => {
    const s = layout?.spots[id];
    const role = plan?.cards[id]?.role;
    if (!s || !role) return null;
    const w = s.w ?? (role === "work" ? TILE_W : role === "group" ? GROUP_W : CARD_W);
    const h = s.h ?? (role === "work" ? TILE_H : 110);
    return { x0: s.x, y0: s.y, x1: s.x + w, y1: s.y + h };
  };
  // A card picked where its own details would cover it is brought out from under them.
  useLayoutEffect(() => {
    if (!picked || !right || think) return;
    const box = spotBox(picked);
    const r = desk.current ? sizeOf(desk.current) : null;
    if (!box || !r) return;
    const c = cam.current;
    if (box.x1 * c.z + c.x <= r.width - right - 12 && box.x0 * c.z + c.x >= inset + 12) return;
    reveal(box);
  }, [picked, right]);

  const zoomAt = useCallback(
    (factor: number, cx: number, cy: number) => {
      const d = desk.current;
      if (!d) return;
      const r = d.getBoundingClientRect();
      const c = cam.current;
      const z = Math.max(0.12, Math.min(2, c.z * factor));
      const px = cx - r.left;
      const py = cy - r.top;
      cam.current = { z, x: px - ((px - c.x) * z) / c.z, y: py - ((py - c.y) * z) / c.z };
      apply();
    },
    [apply],
  );
  // The wheel zooms about the pointer. Not passive: the page must not scroll.
  useEffect(() => {
    const d = desk.current;
    if (!d) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest("textarea, input, select, .sb-menu, .sb-detail, .sb-jamie, .sb-why, .sb-jbar, .ic-palette, .tv-bubble, .sb-create-pop, .sb-arc-pop")) return;
      e.preventDefault();
      takeControl();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    };
    d.addEventListener("wheel", onWheel, { passive: false });
    return () => d.removeEventListener("wheel", onWheel);
  }, [zoomAt, takeControl]);

  // Dragging the desk pans; a press that does not move clears what was picked. The move and the
  // release are listened for on the window for the length of the drag.
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, textarea, input, select, .sb-menu, .sb-detail, .sb-note, .sb-jamie, .sb-why, .sb-jbar, .sb-create-pop, .sb-arc-pop")) return;
    const d = e.currentTarget;
    const g = { x: e.clientX, y: e.clientY, cx: cam.current.x, cy: cam.current.y, moved: false };
    const move = (ev: PointerEvent) => {
      if (!g.moved && Math.hypot(ev.clientX - g.x, ev.clientY - g.y) < 4) return;
      if (!g.moved) takeControl();
      g.moved = true;
      d.classList.add("sb-drag");
      cam.current = { ...cam.current, x: g.cx + ev.clientX - g.x, y: g.cy + ev.clientY - g.y };
      apply();
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      d.classList.remove("sb-drag");
      if (!g.moved) {
        setPicked(null);
        setMenu(null);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };



  // The right-click menu: what a person can do by hand to the card under the pointer, or to the desk.
  const [ctx, setCtx] = useState<{ x: number; y: number; id: string | null } | null>(null);
  const [jamieAsk, setJamieAsk] = useState<{ text?: string; session?: string; n: number } | null>(null);
  useEffect(() => {
    if (!handoff) return;
    setSheet(false);
    setChat(true);
    setJamieAsk((a) => ({ session: handoff.session, ...(handoff.text ? { text: handoff.text } : {}), n: (a?.n ?? 0) + 1 }));
  }, [handoff?.n]);
  const onContext = (e: ReactMouseEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (!plan || t.closest("textarea, input, select, .sb-menu, .sb-detail, .sb-jamie, .sb-why, .sb-jbar, .sb-bar, .sb-create-pop, .sb-arc-pop")) return;
    e.preventDefault();
    takeControl();
    const r = e.currentTarget.getBoundingClientRect();
    const id = t.closest<HTMLElement>("[data-id]")?.dataset["id"] ?? null;
    setMenu(null);
    if (id) setPicked(id);
    setCtx({ x: Math.min(e.clientX - r.left, r.width - 250), y: Math.min(e.clientY - r.top, r.height - 220), id });
  };
  useEffect(() => {
    if (!ctx) return;
    const away = (e: PointerEvent) => !(e.target as HTMLElement).closest(".sb-ctx") && setCtx(null);
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [ctx]);
  /** Add a card by hand under `under` (or an initiative, under nothing), and pick it so it can be named. */
  const addCard = async (role: Role, under?: Card) => {
    takeControl();
    setCtx(null);
    const out = await act(addRequest(PLAN, role, `New ${ROLE_WORD[role].toLowerCase()}`, under), `Adding a ${ROLE_WORD[role].toLowerCase()}`);
    const id = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
    if (id) {
      if (role === "goal") setWhere(id);
      setPicked(id);
    }
  };
  /** Put a sticky note on a card: the viewer's own open question about it, picked so it can be written. */
  const addNote = async (about: Card) => {
    takeControl();
    setCtx(null);
    const out = await act({ op: "add_question", about: about.id, text: "New note" }, "Adding a sticky note");
    const id = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
    if (id) {
      setPicked(id);
      if (think) {
        setExpanded((e) => new Set(e).add(id));
        revealAsk.current = id;
      }
    }
  };
  const deleteCard = (c: Card) => {
    takeControl();
    setCtx(null);
    setPicked(null);
    void act({ op: "remove", ref_id: c.id }, `Removing ${ROLE_WORD[c.role].toLowerCase()} "${c.title}"`);
  };

  // Manual feature creation popover (top bar + milestone quick-add + context menu).
  const goalMilestones = useMemo(() => {
    if (!plan || !goal) return [] as Card[];
    return (plan.kids[goal] ?? [])
      .map((id) => plan.cards[id])
      .filter((c): c is Card => !!c && c.role === "group" && !c.pencil);
  }, [plan, goal]);
  const [creatingFeature, setCreatingFeature] = useState<{
    milestoneId: string;
    title: string;
    sequence: string;
    description: string;
    submitting: boolean;
    error: string | null;
    anchor?: { x: number; y: number };
  } | null>(null);
  const openCreateFeature = (preferredMilestoneId?: string, clientPt?: { x: number; y: number }) => {
    if (!plan || !goal) return;
    takeControl();
    setCtx(null);
    setMenu(null);
    setPickedArc(null);
    if (!goalMilestones.length) {
      toast.error("Add a milestone first before creating a feature.", { duration: 4000 });
      return;
    }
    const pickedMs =
      picked && plan.cards[picked]?.role === "group" && !plan.cards[picked]!.pencil
        ? picked
        : picked && plan.cards[picked]?.role === "work" && plan.parent[picked] && plan.cards[plan.parent[picked]!]?.role === "group"
          ? plan.parent[picked]!
          : null;
    const msId =
      (preferredMilestoneId && goalMilestones.some((m) => m.id === preferredMilestoneId) ? preferredMilestoneId : null) ??
      (pickedMs && goalMilestones.some((m) => m.id === pickedMs) ? pickedMs : null) ??
      goalMilestones[0]!.id;
    let anchor: { x: number; y: number } | undefined;
    if (clientPt && desk.current) {
      const r = desk.current.getBoundingClientRect();
      anchor = {
        x: Math.max(16, Math.min(clientPt.x - r.left - 160, r.width - 360)),
        y: Math.max(64, Math.min(clientPt.y - r.top + 14, r.height - 320)),
      };
    }
    setCreatingFeature({ milestoneId: msId, title: "", sequence: "", description: "", submitting: false, error: null, ...(anchor ? { anchor } : {}) });
  };
  const submitCreateFeature = async (e: FormEvent) => {
    e.preventDefault();
    if (!creatingFeature || !plan || creatingFeature.submitting) return;
    const title = creatingFeature.title.trim();
    if (!title) {
      setCreatingFeature((prev) => (prev ? { ...prev, error: "Enter a feature name" } : null));
      return;
    }
    const seqRaw = creatingFeature.sequence.trim();
    if (seqRaw) {
      const n = Number(seqRaw);
      if (!Number.isInteger(n) || n < 1) {
        setCreatingFeature((prev) => (prev ? { ...prev, error: "Step must be a whole number (1, 2, 3…)" } : null));
        return;
      }
    }
    const milestoneCard = plan.cards[creatingFeature.milestoneId];
    if (!milestoneCard || milestoneCard.pencil) {
      setCreatingFeature((prev) => (prev ? { ...prev, error: "Choose a milestone" } : null));
      return;
    }
    const desc = creatingFeature.description.trim();
    setCreatingFeature((prev) => (prev ? { ...prev, submitting: true, error: null } : null));
    const out = await act(addRequest(PLAN, "work", title, milestoneCard), `Adding feature "${title}"`);
    const id = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
    setCreatingFeature(null);
    if (id) {
      setPicked(id);
      if (seqRaw) void act({ op: "edit", ref_id: id, field: "sequence", value: seqRaw }, `Setting step ${seqRaw}`);
      if (desc) void act({ op: "edit", ref_id: id, field: "description", value: desc }, "Saving description");
    }
  };
  useEffect(() => {
    if (!creatingFeature) return;
    const away = (e: PointerEvent) => !(e.target as HTMLElement).closest(".sb-create-pop") && setCreatingFeature(null);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCreatingFeature(null);
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc);
    };
  }, [creatingFeature]);

  // Interactive dependency arc popover (click an arc to remove or reverse it).
  const [pickedArc, setPickedArc] = useState<{ from: string; to: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!pickedArc) return;
    const away = (e: PointerEvent) => !(e.target as HTMLElement).closest(".sb-arc-pop") && setPickedArc(null);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPickedArc(null);
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc);
    };
  }, [pickedArc]);

  // Drag-and-drop dependency linking (from a feature's left/right connector port) and sequence reordering (by dragging a feature tile).
  const [depDrag, setDepDrag] = useState<{
    sourceId: string;
    port: DepPort;
    startWorld: Spot;
    pointerWorld: Spot;
    pointerClient: { x: number; y: number };
    hoverTargetId: string | null;
    check: DepDropCheck | null;
  } | null>(null);
  const [seqDrag, setSeqDrag] = useState<{
    featureId: string;
    groupId: string;
    pointerClient: { x: number; y: number };
    target: SeqDropTarget | null;
    result: SeqDropResult | null;
  } | null>(null);
  const suppressTileClick = useRef(false);

  const clientToWorld = (clientX: number, clientY: number): Spot | null => {
    const d = desk.current;
    if (!d) return null;
    const r = d.getBoundingClientRect();
    const c = cam.current;
    return { x: (clientX - r.left - c.x) / c.z, y: (clientY - r.top - c.y) / c.z };
  };

  const startDepDrag = (e: ReactPointerEvent<HTMLButtonElement>, sourceId: string, port: DepPort) => {
    if (e.button !== 0 || !plan || !layout) return;
    const spot = layout.spots[sourceId];
    if (!spot) return;
    e.stopPropagation();
    e.preventDefault();
    takeControl();
    setCtx(null);
    setMenu(null);
    setPickedArc(null);
    const w = spot.w ?? TILE_W;
    const h = spot.h ?? TILE_H;
    const startWorld: Spot = { x: port === "out" ? spot.x + w : spot.x, y: spot.y + h / 2 };
    const initialWorld = clientToWorld(e.clientX, e.clientY) ?? startWorld;
    let latestTargetId: string | null = null;
    let latestCheck: DepDropCheck | null = null;

    setDepDrag({
      sourceId,
      port,
      startWorld,
      pointerWorld: initialWorld,
      pointerClient: { x: e.clientX, y: e.clientY },
      hoverTargetId: null,
      check: null,
    });

    const move = (ev: PointerEvent) => {
      const pw = clientToWorld(ev.clientX, ev.clientY) ?? startWorld;
      const els = document.elementsFromPoint(ev.clientX, ev.clientY);
      const hitEl = els.find((el) => (el as HTMLElement).dataset?.["workId"]) as HTMLElement | undefined;
      const targetId = hitEl?.dataset["workId"] ?? null;
      const check = targetId ? validateDepLink(plan, sourceId, targetId, port) : null;
      latestTargetId = targetId;
      latestCheck = check;
      let endWorld = pw;
      if (targetId && check?.ok && layout.spots[targetId]) {
        const ts = layout.spots[targetId]!;
        const tw = ts.w ?? TILE_W;
        const th = ts.h ?? TILE_H;
        endWorld = { x: port === "out" ? ts.x : ts.x + tw, y: ts.y + th / 2 };
      }
      setDepDrag({
        sourceId,
        port,
        startWorld,
        pointerWorld: endWorld,
        pointerClient: { x: ev.clientX, y: ev.clientY },
        hoverTargetId: targetId,
        check,
      });
    };

    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setDepDrag(null);
      if (!commit || !latestTargetId || !latestCheck) return;
      if (latestCheck.ok) {
        const preTitle = plan.cards[latestCheck.prereqId]?.title ?? "feature";
        const depTitle = plan.cards[latestCheck.dependentId]?.title ?? "feature";
        void act(addDepRequest(latestCheck.dependentId, latestCheck.prereqId), `Linking "${preTitle}" → "${depTitle}"`);
      } else if (latestCheck.reason !== "self") {
        toast.error(latestCheck.message, { duration: 4000 });
      }
    };
    const onUp = () => end(true);
    const onCancel = () => end(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const startSeqDrag = (e: ReactPointerEvent<HTMLButtonElement>, featureId: string) => {
    if (e.button !== 0 || !plan || !layout) return;
    const card = plan.cards[featureId];
    const groupId = plan.parent[featureId];
    if (!card || card.pencil || !groupId) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    let latestTarget: SeqDropTarget | null = null;
    let latestResult: SeqDropResult | null = null;

    const move = (ev: PointerEvent) => {
      if (!moved) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        moved = true;
        suppressTileClick.current = true;
        takeControl();
        setCtx(null);
        setMenu(null);
        setPickedArc(null);
      }
      const els = document.elementsFromPoint(ev.clientX, ev.clientY);
      let target: SeqDropTarget | null = null;
      const workEl = els.find((el) => {
        const wid = (el as HTMLElement).dataset?.["workId"];
        return wid && wid !== featureId;
      }) as HTMLElement | undefined;
      if (workEl?.dataset["workId"]) {
        const rect = workEl.getBoundingClientRect();
        const position: "before" | "after" = ev.clientX - rect.left < rect.width / 2 ? "before" : "after";
        target = { kind: "feature", targetId: workEl.dataset["workId"], position };
      } else {
        const stageEl = els.find((el) => (el as HTMLElement).dataset?.["seqStageStep"]) as HTMLElement | undefined;
        if (stageEl?.dataset["seqStageStep"] && stageEl.dataset["seqStageGroup"]) {
          target = {
            kind: "stage",
            groupId: stageEl.dataset["seqStageGroup"],
            step: Number(stageEl.dataset["seqStageStep"]),
          };
        }
      }
      const result = target ? computeSequenceDrop(plan, featureId, target) : null;
      latestTarget = target;
      latestResult = result;
      setSeqDrag({
        featureId,
        groupId,
        pointerClient: { x: ev.clientX, y: ev.clientY },
        target,
        result,
      });
    };

    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setSeqDrag(null);
      if (moved) {
        window.setTimeout(() => {
          suppressTileClick.current = false;
        }, 0);
      }
      if (!commit || !moved || !latestTarget || !latestResult) return;
      if (latestResult.ok) {
        if (latestResult.updates.length > 0) {
          void (async () => {
            for (const u of latestResult!.updates) {
              const targetCard = plan.cards[u.refId];
              if (!targetCard) continue;
              await act(editRequest(PLAN, targetCard, { sequence: String(u.sequence) }), `Setting "${targetCard.title}" to Step ${u.sequence}`);
            }
          })();
        }
      } else if (latestResult.reason !== "self") {
        toast.error(latestResult.message, { duration: 4000 });
      }
    };
    const onUp = () => end(true);
    const onCancel = () => end(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };
  // Next: step through what needs the viewer on this board — the open questions on a goal's map,
  // the goals that have any on the map of them all.
  const nextAt = useRef(-1);
  const goNext = () => {
    if (!plan) return;
    takeControl();
    const list = goal ? openHere : plan.goals.filter((g) => openAsks[g]);
    if (!list.length) return;
    nextAt.current = (nextAt.current + 1) % list.length;
    const id = list[nextAt.current]!;
    setMenu(null);
    if (b?.asks[id]) showAsk(id);
    else if (layout?.spots[id]) show(id);
    else open(id);
  };
  const askJamie = (text: string) => {
    takeControl();
    setCtx(null);
    setSheet(false);
    setChat(true);
    setJamieAsk((a) => ({ text, n: (a?.n ?? 0) + 1 }));
  };
  /** A job opened from Working now: its card, in the conversation that started it, in the docked chat — as the Jamie app opens one. */
  const openJob = (job: string) => {
    takeControl();
    setMenu(null);
    setSheet(false);
    setChat(true);
    setFocusJob((f) => ({ job, n: (f?.n ?? 0) + 1 }));
  };

  const open = (id: string) => {
    setWhere(id);
    setPicked(null);
    setMenu(null);
    setTrace({ story: null, requirement: null });
    setSheet(false);
  };
  const show = (id: string) => {
    setPicked(id);
    setMenu(null);
    flyTo(id);
  };
  /** Go to any card: open the board it is on, then bring it to the middle. */
  const pending = useRef<string | null>(null);
  /** Where a person came from when a link took them to another card: Back returns there. */
  const [trail, setTrail] = useState<string[]>([]);
  const nav = (id: string) => {
    takeControl();
    const here = picked ?? goal;
    if (here && here !== id) setTrail((t) => [...t.slice(-19), here]);
    goTo(id);
  };
  const goBack = () => {
    const t = trail;
    const to = t[t.length - 1];
    if (!to) return;
    takeControl();
    setTrail(t.slice(0, -1));
    goTo(to);
  };
  const goTo = (id: string) => {
    if (!plan) return;
    // A question opens on its initiative's brainstorm tree, opened, with the questions above it.
    if (b?.asks[id]) {
      const top = asksAbove(b, id)[0] ?? id;
      const about = b.asks[top]!.about;
      const g = about ? (plan.cards[about]?.role === "goal" ? about : goalOf(plan, about)) : null;
      if (!g) return;
      if (g !== goal) open(g);
      showAsk(id);
      return;
    }
    const card = plan.cards[id] ? id : null;
    if (!card) return;
    const g = plan.cards[id]!.role === "goal" ? id : goalOf(plan, id);
    // An initiative opens its own map; anything else is brought to the middle of the map it is on.
    if (g === id && !plan.cards[id]!.pencil) return open(id);
    if (think) setMode("map");
    if (layout?.spots[id]) return show(id);
    if (g && g !== goal) {
      pending.current = id;
      open(g);
      if (id === g) pending.current = null;
    } else setPicked(id);
  };
  useEffect(() => {
    const id = pending.current;
    if (id && layout?.spots[id]) {
      pending.current = null;
      setTimeout(() => show(id), 80);
    }
  }, [layout]);
  const pick = (h: Hit) => {
    takeControl();
    setPalette(false);
    if (h.kind === "story" || h.kind === "requirement") {
      if (h.card) {
        open(h.card);
        setTimeout(() => {
          setSheet(true);
          setTrace(h.kind === "story" ? { story: h.id, requirement: null } : { story: why?.requirements[h.id]?.story ?? null, requirement: h.id });
        }, 60);
      }
      return;
    }
    goTo(h.id);
  };
  const presenter = usePresenter(present, base, b, why);
  const followedTarget = useRef(0);
  useEffect(() => {
    const t = presenter.target;
    if (!shouldFollow(autopilot, t, followedTarget.current)) return;
    followedTarget.current = t!.n;
    // A brief, story or requirement shows on its initiative's Why sheet, its story opened; anything else on the map
    // or the brainstorm tree.
    const w = why ? whyPlace(t!.id, why) : null;
    if (w) {
      if (w.goal !== goal) open(w.goal);
      setMode("map");
      setSheet(true);
      setTrace({ story: w.story, requirement: w.requirement });
      return;
    }
    setSheet(false);
    goTo(t!.id);
    // Every question the job just wrote is shown open: the call sees the options people named.
    if (b?.asks[t!.id]) setExpanded((e) => new Set([...e, ...[...presenter.fresh].filter((id) => b.asks[id])]));
  }, [presenter.target, autopilot]);

  /** Go to a card from the transcript: a story or requirement on its initiative's Why sheet, an option on its
   *  question, anything else where goTo takes it. */
  const jumpTo = (ref: string) => {
    const w = why ? whyPlace(ref, why) : null;
    if (w) {
      if (w.goal !== goal) open(w.goal);
      setMode("map");
      setTimeout(() => {
        setSheet(true);
        setTrace({ story: w.story, requirement: w.requirement });
      }, 60);
      return;
    }
    const id = shownAs(ref, plan, b, why) ?? ref;
    setSheet(false);
    goTo(id);
  };
  useEffect(() => {
    if (jump) jumpTo(jump.id);
  }, [jump?.n]);

  // What is new on the canvas since the last read: the transcript's small window pulses, and the call's first
  // initiative may switch the view (the shell decides). The first read is what was already there.
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!base || !b || !why) return;
    const ids = [...Object.keys(base.cards), ...Object.keys(b.asks), ...Object.keys(b.choices), ...Object.keys(why.stories), ...Object.keys(why.requirements)];
    const was = known.current;
    known.current = new Set(ids);
    if (!was) return;
    const fresh = ids.filter((id) => !was.has(id));
    if (!fresh.length) return;
    onFresh(fresh, fresh.filter((id) => base.cards[id]?.role === "goal" && base.cards[id]!.by !== "person"));
  }, [base, b, why]);

  // The cards written from a call, for the transcript's tags and the cards' "from the call".
  const refsKey = JSON.stringify([b?.calls ?? [], why?.calls ?? []]);
  useEffect(() => onCallRefs([...(b?.calls ?? []), ...(why?.calls ?? [])]), [refsKey]);

  // The cards as topics for the transcript: written ones only (a pencil is a proposal), re-sent only when they change.
  const topicsKey = plan ? JSON.stringify(Object.values(plan.cards).filter((c) => !c.pencil).map((c) => [c.id, c.title, c.role])) : "";
  useEffect(() => {
    if (!plan) return;
    onTopics(Object.values(plan.cards).filter((c) => !c.pencil && c.title.trim()).map((c) => ({ id: c.id, title: c.title, role: c.role })));
  }, [topicsKey]);

  // A deep link opens where it points: `at` (or focus / ref / node / canvas) is a card, `roadmap` an initiative;
  // `view: brainstorm` opens that initiative's brainstorm tree, and `ask` a question on it, opened.
  // Tracks the last navigated target so a new deep link sent into an already-open side panel focuses the new card.
  const linked = useRef<string | null>(null);
  useEffect(() => {
    const ref = toolInput?.["ask"] ?? toolInput?.["at"] ?? toolInput?.["focus"] ?? toolInput?.["ref"] ?? toolInput?.["node"] ?? toolInput?.["canvas"] ?? toolInput?.["roadmap"];
    const view = toolInput?.["view"] ?? "";
    const key = ref ? `${ref}|${view}` : null;
    if (!ref || !key || linked.current === key || !plan) return;
    const byName = Object.values(plan.cards).find((c) => c.role === "goal" && c.title.toLowerCase() === String(ref).toLowerCase());
    // A link to a brainstorm or Why card (brief, story, requirement) waits for those reads to land.
    if (!plan.cards[ref] && !byName && (!b || !why)) return;
    if (view === "brainstorm" && !b) return;
    linked.current = key;
    jumpTo(plan.cards[ref] ? ref : (byName?.id ?? ref));
    if (view === "brainstorm") setMode("think");
  }, [toolInput, plan, b, why]);

  // New cards a job (or anyone else) wrote: a toast says so, with a way to go there. The first read is what was already there.
  // A burst of writes (a job writing a whole plan) is one toast that counts up, not one per read.
  const seen = useRef<Set<string> | null>(null);
  const burst = useRef<{ ids: string[]; until: number }>({ ids: [], until: 0 });
  useEffect(() => {
    if (!base || !b) return;
    const ids = [...Object.keys(base.cards), ...Object.values(b.asks).filter((q) => q.root && q.about).map((q) => q.id)];
    const was = seen.current;
    seen.current = new Set(ids);
    if (!was || (present && autopilot)) return;
    const fresh = ids.filter((id) => !was.has(id) && id !== picked);
    const fresh2 = fresh.filter((id) => (base.cards[id]?.by ?? b.asks[id]?.by) !== "person");
    if (!fresh2.length) return;
    const now = Date.now();
    const kept = now < burst.current.until ? burst.current.ids.filter((id) => base.cards[id] || b.asks[id]) : [];
    const theirs = [...kept, ...fresh2.filter((id) => !kept.includes(id))];
    burst.current = { ids: theirs, until: now + 15_000 };
    const first = theirs[0]!;
    const name = (id: string) => base.cards[id]?.title ?? b.asks[id]?.text ?? "";
    const kind = base.cards[first] ? ROLE_WORD[base.cards[first]!.role].toLowerCase() : "brainstorm";
    toast(theirs.length === 1 ? `New ${kind} on the canvas` : `${theirs.length} new cards on the canvas`, {
      id: "new-cards",
      duration: 15_000,
      description: theirs.slice(0, 3).map(name).filter(Boolean).join(" · "),
      action: { label: "Show me", onClick: () => (takeControl(), goTo(first)) },
      onDismiss: () => {
        burst.current = { ids: [], until: 0 };
      },
    });
  }, [base, b]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        takeControl();
        setPalette((o) => !o);
        return;
      }
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
      if (e.key !== "Escape") return;
      if (palette) setPalette(false);
      else if (menu) setMenu(null);
      else if (picked) setPicked(null);
      else if (goal) {
        takeControl();
        open(HOME);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  // What a look can check that the page's text cannot say.
  useEffect(() => {
    (window as unknown as { __boardDebug?: unknown }).__boardDebug = () => ({
      board: boardKey,
      mode,
      autopilot,
      camera: cam.current,
      cards: layout ? Object.keys(layout.spots).length : 0,
      roads: layout?.roads.length ?? 0,
      plots: layout?.plots.map((p) => p.state) ?? [],
      miniRoadPlots: layout?.plots.filter((p) => p.miniRoad).length ?? 0,
      depArcs: layout?.depArcs.length ?? 0,
      crossArcs: layout?.depArcs.filter((a) => a.cross).length ?? 0,
      waiting: plan && goal ? Object.keys(layout?.spots ?? {}).filter((id) => isWaiting(plan, id)).length : 0,
      picked,
      pencils: plan ? Object.values(plan.cards).filter((c) => c.pencil).length : 0,
      working: [...working.keys()],
      brainstorm: tree
        ? {
            show: showAsks,
            questions: tree.shownAsks.length,
            open: tree.all.open,
            decided: tree.all.decided,
            expanded: [...expanded],
            folded: [...folded],
            options: tree.order.filter((id) => tree.nodes[id]!.kind === "option").length,
            plan: tree.order.filter((id) => ["group", "work"].includes(tree.nodes[id]!.kind)).map((id) => `${plan?.cards[id]?.title}: ${tree.nodes[id]!.kids.length}`),
            box: tree.box,
          }
        : null,
    });
  });

  const center = () => {
    const r = desk.current?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: 0, y: 0 };
  };
  const pickedCard = plan && picked ? plan.cards[picked] : undefined;
  const cardWork = useCardWork(base, pickedCard && !pickedCard.pencil ? pickedCard.id : null).data;
  const pickedAsk = b && picked ? b.asks[picked] : undefined;
  // Tracing: with the Why sheet open, what is picked on it lights the work that answers it; picking
  // work on the map lights what it is for instead.
  const tracing = sheet && !!goal && !!why;
  const serving = tracing && pickedCard && pickedCard.role !== "goal" ? new Set(why!.serves[pickedCard.id] ?? []) : null;
  const lit = new Set<string>(!tracing ? [] : serving ? [pickedCard!.id] : trace.requirement ? (why!.answers[trace.requirement] ?? []) : trace.story ? workFor(why!, trace.story) : []);
  const dimmed = tracing && (serving !== null || !!trace.story);
  const storyCount = goal && why ? (why.byGoal[goal]?.length ?? 0) : 0;
  const toggleWhy = () => {
    takeControl();
    setChat(false);
    setMenu(null);
    setPicked(sheet ? null : goal);
    setSheet((v) => !v);
    if (!trace.story) setTrace({ story: why?.byGoal[goal!]?.[0] ?? null, requirement: null });
  };
  useLayoutEffect(() => drawThreads());
  const openHere = goal ? shelf.filter((id) => b?.asks[id]?.open) : [];
  const openTotal = goal ? openHere.length : Object.values(openAsks).reduce((n, k) => n + k, 0);
  const planWaiting = proposals?.records.filter((r) => proposalAbout.has(r.id)) ?? [];
  const needs = planWaiting.length + openTotal;
  // What Jamie is told the person is looking at, with ids it can act on.
  const name = (id: string) => `the ${ROLE_WORD[plan!.cards[id]!.role].toLowerCase()} "${plan!.cards[id]!.title}" (ref_id ${id})`;
  const subject = pickedCard && !pickedCard.pencil ? pickedCard.id : pickedAsk?.about && plan?.cards[pickedAsk.about] ? pickedAsk.about : null;
  // Said even before the plan is read: a turn sent then is still about the canvas.
  const canvasJob = `Plan changes and brainstorms on these cards are a Canvas Planning job, written with the \`stadeum/canvas/canvas\` workflow (a brainstorm about a card is a Question about its ref_id).`;
  const about = !plan
    ? `On the Infinite Canvas: on the map of every initiative, nothing picked. ${canvasJob}`
    : `On the Infinite Canvas: ${
        [pickedAsk ? `looking at the brainstorm question "${pickedAsk.text}" (ref_id ${pickedAsk.id})${subject ? ` about ${name(subject)}` : ""}` : subject ? `looking at ${name(subject)}` : "", goal && goal !== subject ? `in ${name(goal)}` : !goal && !subject ? "on the map of every initiative, nothing picked" : ""]
          .filter(Boolean)
          .join(", ")
      }. "This" and "it" mean ${pickedAsk ? `the question ${pickedAsk.id}` : subject ? `ref_id ${subject}` : "nothing in particular"}. ${canvasJob}`;
  const subjectTitle = pickedAsk ? pickedAsk.text : pickedCard ? pickedCard.title : null;
  const decideOne = async (id: string, action: "accept" | "reject") => {
    const t = toast.loading(action === "accept" ? "Accepting" : "Rejecting");
    const problem = await decide(id, action);
    if (!problem) return void toast.success(action === "accept" ? "Accepted." : "Rejected.", { id: t });
    // Only strut's own apps may decide a proposal: this one opens it where the person decides.
    if (/strut's own app|person's decision/i.test(problem)) {
      toast("Opened the change in strut: say yes or no there.", { id: t, duration: 8_000 });
      host.openLink(`/proposals/${id}`);
      return;
    }
    toast.error(`Not ${action === "accept" ? "accepted" : "rejected"}: ${problem}`, { id: t, duration: 10_000 });
  };
  const jobsOf = (id: string): CardJob[] => (work?.jobs_by_ref?.[id] ?? []) as CardJob[];
  const linksOf = (id: string) => work?.links?.[id] ?? [];
  const suggestedOf = (c: Card): SuggestedStatus | null => {
    if (c.pencil) return null;
    const raw =
      (pickedCard?.id === c.id ? cardWork?.suggested_by_ref?.[c.id] : undefined) ??
      work?.suggested_by_ref?.[c.id] ??
      storedSuggestionOf(c.props);
    if (!raw) return null;
    if (raw.source === "live" && dismissedLive.has(`${c.id}:${raw.status}`)) return null;
    return suggestionDiffers(c.status, c.state === "block", raw) ? raw : null;
  };

  return (
    <div
      className={`sb${present ? " sb-present" : ""}`}
      ref={desk}
      onPointerDown={onDown}
      onContextMenu={onContext}
      // The camera is the only way the desk moves: focusing a card off screen must not scroll it under the camera.
      onScroll={(e) => {
        if (e.target !== e.currentTarget) return;
        e.currentTarget.scrollTop = 0;
        e.currentTarget.scrollLeft = 0;
      }}
    >
      {present && chat && <div className="sb-present-line" style={{ left: `calc(50% + ${inset / 2}px)` }}>{presenter.line ?? "Taking notes"}</div>}
      <div className={`sb-world${dimmed ? " sb-trace" : ""}`} ref={world} onTransitionEnd={drawThreads}>
        {think && tree && plan && b ? (
          <ThinkTree
            t={tree}
            plan={plan}
            b={b}
            expanded={expanded}
            folded={folded}
            picked={picked}
            act={act}
            onToggleAsk={toggleAsk}
            onToggleFold={(id) => {
              takeControl();
              setFolded((f) => {
                const n = new Set(f);
                if (n.has(id)) n.delete(id);
                else n.add(id);
                return n;
              });
            }}
            onAsk={(id, text) => {
              setPicked(id);
              askJamie(text);
            }}
            onSizes={(s) => setSizes((was) => ({ ...was, ...s }))}
            onGo={nav}
          />
        ) : plan && layout && (
          <>
            {layout.rings.map((r, i) => (
              <div key={i} className="sb-ring" style={{ left: -r.rx, top: -r.ry, width: r.rx * 2, height: r.ry * 2 }} />
            ))}
            {layout.plots.map((p, i) => (
              <div key={i} className={`sb-plot sb-plot-${p.state}${p.miniRoad ? " sb-plot-mini" : ""}`} style={{ left: p.x, top: p.y, width: p.w, height: p.h }} />
            ))}
            {layout.stageLabels.map((l, i) => (
              <div key={i} className="sb-stage-label" style={{ left: l.x, top: l.y, width: l.w }}>
                {l.text}
              </div>
            ))}
            {layout.labels.map((l, i) => (
              <div key={i} className="sb-label" style={{ left: l.x, top: l.y }}>
                {l.text}
              </div>
            ))}
            <svg className="sb-roads" aria-hidden="true">
              {layout.roads.map((r, i) => (
                <path key={i} className={`sb-road-${r.kind}`} d={`M${r.a.x},${r.a.y} L${r.b.x},${r.b.y}`} />
              ))}
            </svg>
            {seqDrag && (() => {
              const plot = layout.plots.find((p) => p.groupId === seqDrag.groupId);
              if (!plot) return null;
              const stages = layout.stageLabels.filter((l) => l.groupId === seqDrag.groupId && typeof l.step === "number");
              const nextStep = stages.length > 0 ? Math.max(...stages.map((l) => l.step!)) + 1 : 2;
              return (
                <>
                  {stages.map((l) => {
                    const active = seqDrag.target?.kind === "stage" && seqDrag.target.groupId === seqDrag.groupId && seqDrag.target.step === l.step;
                    return (
                      <div
                        key={`drop-${l.groupId}-${l.step}`}
                        className={`sb-stage-drop${active ? " sb-stage-drop-on" : ""}`}
                        data-seq-stage-group={seqDrag.groupId}
                        data-seq-stage-step={l.step}
                        style={{ left: l.x - 6, top: plot.y + 6, width: l.w + 12, height: plot.h - 12 }}
                      />
                    );
                  })}
                  <div
                    className={`sb-stage-drop sb-stage-drop-new${seqDrag.target?.kind === "stage" && seqDrag.target.groupId === seqDrag.groupId && seqDrag.target.step === nextStep ? " sb-stage-drop-on" : ""}`}
                    data-seq-stage-group={seqDrag.groupId}
                    data-seq-stage-step={nextStep}
                    style={{
                      left: plot.x + plot.w + 10,
                      top: plot.y + 6,
                      width: Math.min(120, MINI_TILE_W * 0.65),
                      height: plot.h - 12,
                    }}
                  >
                    <span>+ Step {nextStep}</span>
                  </div>
                </>
              );
            })()}
            {(layout.depArcs.length > 0 || depDrag) && (
              <svg className="sb-deps" aria-hidden={!layout.depArcs.length}>
                <defs>
                  {(["done", "prog", "block", "idle"] as const).map((k) => (
                    <marker key={k} id={`sb-arr-${k}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path className={`sb-arr-${k}`} d="M0,1 L7,4 L0,7 Z" />
                    </marker>
                  ))}
                  <marker id="sb-arr-preview-ok" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                    <path className="sb-arr-prog" d="M0,1 L7,4 L0,7 Z" />
                  </marker>
                  <marker id="sb-arr-preview-bad" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                    <path className="sb-arr-block" d="M0,1 L7,4 L0,7 Z" />
                  </marker>
                </defs>
                {layout.depArcs.map((a) => {
                  const isPickedArc = pickedArc?.from === a.from && pickedArc?.to === a.to;
                  const focused = isPickedArc || hovered === a.from || hovered === a.to || picked === a.from || picked === a.to;
                  if (a.cross && !showCrossArcs && !focused) return null;
                  const crossKind = a.kind === "done" ? "done" : "block";
                  const cls = a.cross
                    ? `sb-dep sb-dep-cross sb-dep-cross-${crossKind}${focused ? " sb-dep-lit" : ""}`
                    : `sb-dep sb-dep-${a.kind}${focused ? " sb-dep-lit" : ""}`;
                  const marker = a.cross ? `url(#sb-arr-${crossKind})` : `url(#sb-arr-${a.kind})`;
                  return (
                    <g key={a.id}>
                      <path className={cls} d={a.d} markerEnd={marker} />
                      <path
                        className="sb-dep-hit"
                        d={a.d}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          const r = desk.current?.getBoundingClientRect();
                          if (!r) return;
                          takeControl();
                          setCtx(null);
                          setMenu(null);
                          setPickedArc({
                            from: a.from,
                            to: a.to,
                            x: Math.min(ev.clientX - r.left, r.width - 260),
                            y: Math.min(ev.clientY - r.top, r.height - 140),
                          });
                        }}
                      />
                    </g>
                  );
                })}
                {depDrag && (() => {
                  const invalid = depDrag.check !== null && !depDrag.check.ok;
                  const a = depDrag.port === "out" ? depDrag.startWorld : depDrag.pointerWorld;
                  const b = depDrag.port === "out" ? depDrag.pointerWorld : depDrag.startWorld;
                  return (
                    <path
                      className={`sb-dep-preview${invalid ? " sb-dep-preview-bad" : ""}`}
                      d={previewCurve(a, b)}
                      markerEnd={invalid ? "url(#sb-arr-preview-bad)" : "url(#sb-arr-preview-ok)"}
                    />
                  );
                })()}
              </svg>
            )}
            {!goal && (
              <>
                <div className="sb-centre">
                  Initiatives
                  <small>{everything || shown.length === all.length ? `${all.length} in all` : `${shown.length} most recent of ${all.length}`}</small>
                </div>
                {all.length > opening.length && (
                  <div className="sb-more-row">
                    <button type="button" className="sb-btn sb-more" onClick={() => (takeControl(), setEverything((v) => !v))}>
                      {everything ? "Collapse" : `Show all ${all.length}`}
                    </button>
                  </div>
                )}
              </>
            )}
            {Object.entries(layout.spots).map(([id, s]) => {
              const on = (picked === id ? " sb-on" : "") + (presenter.fresh.has(id) ? " sb-fresh" : "");
              if (id === ADD_MILESTONE_SPOT && goal && plan.cards[goal] && !plan.cards[goal]!.pencil) {
                return (
                  <button
                    key={id}
                    type="button"
                    data-id={id}
                    data-testid="ic-add-milestone-node"
                    className="sb-add-ms-node"
                    style={{ left: s.x, top: s.y, width: s.w, height: s.h }}
                    title="Add a milestone to this initiative"
                    onClick={() => void addCard("group", plan.cards[goal])}
                  >
                    + Milestone
                  </button>
                );
              }
              if (id === BRAINSTORM_SPOT && b && goal) {
                const open = shelf.filter((q) => b.asks[q]!.open).length;
                const decided = shelf.length - open;
                const groups = new Set(shelf.map((q) => b.asks[q]!.about)).size;
                return (
                  <button key={id} type="button" data-id={id} className="sb-sticky bt-entry" style={{ left: s.x, top: s.y }} onClick={() => (takeControl(), setMode("think"))}>
                    <span className="sb-meta">Brainstorm · {shelf.length} question{shelf.length === 1 ? "" : "s"} about {groups} card{groups === 1 ? "" : "s"}</span>
                    <span className="bt-tally">
                      {open > 0 && <b className="bt-chip bt-chip-open">{open} open</b>}
                      {decided > 0 && <b className="bt-chip bt-chip-done">{decided} decided</b>}
                    </span>
                    <span className="sb-title">Open the decision tree ›</span>
                  </button>
                );
              }
              const ask = b?.asks[id];
              if (ask) {
                const person = ask.hand;
                return (
                  <button key={id} type="button" data-id={id} className={`sb-sticky${ask.open ? " sb-asking" : " sb-decided"}${person ? " ic-person" : ""}${on}`} style={{ left: s.x, top: s.y }} onClick={() => (takeControl(), setPicked(id))}>
                    <span className="sb-meta">{person && !ask.options.length ? `Note · ${ask.open ? "Open" : "Decided"}` : `Question · ${ask.open ? "Open" : "Decided"} · ${ask.options.length} option${ask.options.length === 1 ? "" : "s"}`}</span>
                    <span className={`sb-title${person ? " ic-hand" : ""}`}>{ask.text}</span>
                    <span className="sb-meta sb-sticky-by">
                      <Byline author={ask.author} prefix="" />
                    </span>
                  </button>
                );
              }
              const c = plan.cards[id];
              if (!c) return null;
              const busy = (working.has(id) ? " sb-working" : "") + (lit.has(id) ? " sb-lit" : "");
              const pencil = c.pencil ? " sb-pencil-card" : "";
              const linkedN = linksOf(id).length;
              const sug = suggestedOf(c);
              const blockedWork = work?.work?.[id]?.state === "blocked" || linksOf(id).some((l) => l.state === "failed");
              const hand = fontOf("plan", c.by) === "hand" ? " ic-hand" : "";
              if (c.role === "work") {
                const waiting = isWaiting(plan, id);
                const waitingList = waiting ? waitingOn(plan, id) : [];
                const hasSeq = typeof c.props["sequence"] === "number" && Number.isFinite(c.props["sequence"]);
                const crossPrereqs = (plan.deps[id] ?? []).filter((p) => plan.parent[p] !== plan.parent[id]);
                const isMini = s.w !== undefined;
                const stateSummary = c.pencil
                  ? "proposed"
                  : waiting
                    ? `Waiting on ${waitingList.map((w) => plan.cards[w]?.title ?? w).join(", ")}`
                    : STATE_WORD[c.state];
                const tileTitle = `${c.title}${hasSeq ? ` (Step ${c.seq})` : ""} · ${stateSummary}${linkedN ? ` · ${linkedN} linked` : ""}${sug ? ` · Suggested: ${words(sug.status)}` : ""}`;
                const isDepSource = depDrag?.sourceId === id;
                const isDepHover = depDrag?.hoverTargetId === id && id !== depDrag.sourceId;
                const depDropCls = isDepHover
                  ? depDrag!.check?.ok
                    ? " sb-drop-valid"
                    : " sb-drop-invalid"
                  : "";
                const isSeqDragging = seqDrag?.featureId === id;
                const isSeqHover = seqDrag?.target?.kind === "feature" && seqDrag.target.targetId === id;
                const seqDropCls = isSeqHover
                  ? seqDrag!.result?.ok
                    ? seqDrag!.target!.kind === "feature" && seqDrag!.target!.position === "before"
                      ? " sb-drop-before"
                      : " sb-drop-after"
                    : " sb-drop-invalid"
                  : "";
                const tileClass =
                  `sb-tile sb-tile-in-host sb-s-${c.state}${waiting ? " sb-waiting" : ""}${isMini ? " sb-tile-mini" : ""}${crossPrereqs.length ? " sb-tile-hosted" : ""}` +
                  `${isDepSource ? " sb-tile-link-source" : ""}${isSeqDragging ? " sb-tile-dragging" : ""}${depDropCls}${seqDropCls}${busy}${pencil}${on}`;
                const tileBody = (
                  <>
                    <span className="sb-tile-row">
                      {hasSeq && (
                        <span className="sb-step-num" data-testid="ic-tile-seq">
                          {c.seq}
                        </span>
                      )}
                      <span className={`sb-title${hand}`}>{c.pencilEdit ? c.pencilEdit.name : c.title}</span>
                    </span>
                    {sug && <span className="ic-suggest-dot" title={`Suggested: ${words(sug.status)}`} data-testid="ic-map-suggest-dot" />}
                    {(linkedN > 0 || jobsOf(id).length > 0) && <span className="ic-badge">{Math.max(jobsOf(id).length, linkedN)}</span>}
                  </>
                );
                const first = crossPrereqs[0];
                const firstCard = first ? plan.cards[first] : undefined;
                const firstDone = firstCard?.state === "done";
                const tag = first ? milestoneTag(plan, first) : null;
                const firstSeq = firstCard && typeof firstCard.props["sequence"] === "number" ? ` #${firstCard.seq}` : "";
                const pillText = first
                  ? `${firstDone ? "✓" : "←"} after ${tag ?? firstCard?.title ?? "upstream"}${firstSeq}${crossPrereqs.length > 1 ? ` +${crossPrereqs.length - 1}` : ""}`
                  : "";
                const pillTooltip = first
                  ? `Depends on ${crossPrereqs.map((p) => `${milestoneTag(plan, p) ? `${milestoneTag(plan, p)} · ` : ""}${plan.cards[p]?.title ?? p}`).join(", ")} — click to jump`
                  : "";
                const canLink = !c.pencil && !id.startsWith("__pending_");
                return (
                  <div
                    key={id}
                    className={`sb-tile-host${depDrag ? " sb-tile-host-linking" : ""}`}
                    data-work-id={id}
                    style={{ left: s.x, top: s.y, width: s.w ?? TILE_W, height: s.h ?? TILE_H }}
                    onMouseEnter={() => setHovered(id)}
                    onMouseLeave={() => setHovered((h) => (h === id ? null : h))}
                  >
                    <button
                      type="button"
                      data-id={id}
                      data-work-id={id}
                      className={tileClass}
                      title={tileTitle}
                      onPointerDown={canLink ? (e) => startSeqDrag(e, id) : undefined}
                      onClick={() => {
                        if (suppressTileClick.current) return;
                        takeControl();
                        setPicked(id);
                      }}
                    >
                      {tileBody}
                    </button>
                    {canLink && (
                      <>
                        <button
                          type="button"
                          className="sb-port sb-port-in"
                          data-testid="ic-link-handle-in"
                          data-port="in"
                          aria-label={`Drag from ${c.title} to set a prerequisite`}
                          title="Drag to a prerequisite feature (this depends on target)"
                          onPointerDown={(e) => startDepDrag(e, id, "in")}
                          onClick={(e) => e.stopPropagation()}
                        />
                        <button
                          type="button"
                          className="sb-port sb-port-out"
                          data-testid="ic-link-handle-out"
                          data-port="out"
                          aria-label={`Drag from ${c.title} to link a dependent feature`}
                          title="Drag to a feature that depends on this one"
                          onPointerDown={(e) => startDepDrag(e, id, "out")}
                          onClick={(e) => e.stopPropagation()}
                        />
                      </>
                    )}
                    {first && (
                      <button
                        type="button"
                        className={`sb-cross-pill${firstDone ? " sb-cross-pill-done" : " sb-cross-pill-wait"}`}
                        data-testid="ic-cross-pill"
                        title={pillTooltip}
                        onClick={() => (takeControl(), layout?.spots[first] ? show(first) : nav(first))}
                      >
                        {pillText}
                      </button>
                    )}
                  </div>
                );
              }
              const draft = c.role === "goal" && c.state === "idle" ? " sb-draft" : "";
              const faded = layout.faded.includes(id) ? " sb-faded" : "";
              const asking = c.role === "goal" ? (openAsks[id] ?? 0) : (b?.byCard[id] ?? []).filter((q) => b!.asks[q]!.open).length;
              const cardBtn = (
                <button
                  key={c.role === "group" && goal && !c.pencil ? undefined : id}
                  type="button"
                  data-id={id}
                  className={`sb-card sb-${c.role} sb-s-${c.state}${draft}${faded}${busy}${pencil}${on}${c.role === "group" && goal && !c.pencil ? " sb-card-in-host" : ""}`}
                  style={c.role === "group" && goal && !c.pencil ? undefined : { left: s.x, top: s.y }}
                  aria-pressed={id === goal ? sheet : undefined}
                  // On its own map, the initiative opens why it exists: its brief, stories and requirements.
                  onClick={() => (id === goal && why ? toggleWhy() : (takeControl(), setPicked(id)))}
                  // On the home map an initiative opens on a second press: the first shows what it is.
                  onDoubleClick={() => c.role === "goal" && !goal && !c.pencil && (takeControl(), open(id))}
                >
                  <span className="sb-meta">
                    {c.role === "group" && <i className={`sb-dot sb-s-${c.state}`} />}
                    {metaOf(plan, c)}
                    {id === goal && storyCount > 0 && ` · ${storyCount} ${storyCount === 1 ? "story" : "stories"}`}
                    {linkedN > 0 && ` · ${linkedN} linked`}
                    {sug && (
                      <span className="sb-suggest-chip" data-testid="ic-map-suggest-chip">
                        {" "}
                        · → {words(sug.status)}
                      </span>
                    )}
                    {!sug && blockedWork && c.state !== "block" && (
                      <span className="sb-need"> · blocked work</span>
                    )}
                    {asking > 0 && (
                      <span className="sb-need">
                        {" "}
                        · {asking} open question{asking === 1 ? "" : "s"}
                      </span>
                    )}
                  </span>
                  <span className={`sb-title${hand}`}>{c.pencilEdit ? c.pencilEdit.name : c.title}</span>
                  {c.pencilEdit && <span className="sb-meta sb-pencil-note">renamed, waiting on you</span>}
                  {c.role === "goal" && !goal && (plan.kids[id]?.length ?? 0) > 0 && (
                    <span className="sb-dots">
                      {plan.kids[id]!.map((k) => (
                        <i key={k} className={`sb-dot sb-s-${plan.cards[k]!.state}`} />
                      ))}
                    </span>
                  )}
                </button>
              );
              if (c.role === "group" && goal && !c.pencil) {
                return (
                  <div key={id} className="sb-card-host" style={{ left: s.x, top: s.y }}>
                    {cardBtn}
                    <button
                      type="button"
                      className="sb-ms-add"
                      data-testid="ic-milestone-add-feature"
                      aria-label={`Add feature to ${c.title}`}
                      title={`Add feature to ${c.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openCreateFeature(id, { x: e.clientX, y: e.clientY });
                      }}
                    >
                      +
                    </button>
                  </div>
                );
              }
              return cardBtn;
            })}
          </>
        )}
      </div>

      <div className="sb-bar sb-bar-left">
        <button type="button" className="sb-btn sb-where" aria-haspopup="true" aria-expanded={menu === "boards"} onClick={() => setMenu((m) => (m === "boards" ? null : "boards"))}>
          <span>{goal && plan ? plan.cards[goal]!.title : "All initiatives"}</span>
        </button>
        {plan && (
          <>
            <i className="sb-sep" />
            <button type="button" className="sb-btn" aria-haspopup="true" aria-expanded={menu === "needs"} onClick={() => setMenu((m) => (m === "needs" ? null : "needs"))}>
              Needs you{needs > 0 && <b className="sb-count">{needs}</b>}
            </button>
            {openTotal > 0 && (
              <button type="button" className="sb-btn" title="Go to the next open question" onClick={goNext}>
                Next ›
              </button>
            )}
          </>
        )}
        {(live.length > 0 || working.size > 0) && (
          <button type="button" className="sb-btn sb-livebtn" aria-haspopup="true" aria-expanded={menu === "live"} onClick={() => setMenu((m) => (m === "live" ? null : "live"))}>
            <i className="sb-dot sb-s-prog" />
            Working now · {Math.max(live.length, working.size)}
          </button>
        )}
        <button type="button" className="sb-btn sb-quietbtn" title="Find a card (⌘K)" onClick={() => (takeControl(), setPalette(true))}>
          Find ⌘K
        </button>
        {plan && !goal && (
          <>
            <i className="sb-sep" />
            <button type="button" className="sb-btn sb-addbtn" title="Add a new initiative" onClick={() => void addCard("goal")}>
              + Initiative
            </button>
          </>
        )}
      </div>

      {menu === "boards" && plan && (
        <div className="sb-menu">
          <button type="button" onClick={() => (takeControl(), open(HOME))}>
            <span>All initiatives</span>
            <b>{plan.goals.length}</b>
          </button>
          {(["prog", "rest"] as const).map((part) => {
            const list = plan.goals.filter((g) => !plan.cards[g]!.pencil && (plan.cards[g]!.state === "prog") === (part === "prog"));
            if (!list.length) return null;
            return (
              <div key={part} className="sb-group-list">
                <h4>{part === "prog" ? "In progress" : "Everything else"}</h4>
                {list.map((g) => (
                  <button key={g} type="button" onClick={() => (takeControl(), open(g))}>
                    <span>{plan.cards[g]!.title}</span>
                    <b>{plan.kids[g]?.length || ""}</b>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {menu === "needs" && plan && (
        <div className="sb-menu">
          {needs === 0 && <h4>Nothing about the plan needs you here</h4>}
          {planWaiting.length > 0 && (
            <div className="sb-group-list">
              <h4>Changes to the plan waiting on you · {planWaiting.length}</h4>
              {planWaiting.map((w) => (
                <div key={w.id} className="sb-row">
                  <span>{proposalAbout.get(w.id)}</span>
                  {w.rationale && <small>{w.rationale}</small>}
                  <span className="sb-row-btns">
                    <button type="button" className="sb-btn sb-small" onClick={() => void decideOne(w.id, "accept")}>
                      Accept
                    </button>
                    <button type="button" className="sb-btn sb-small" onClick={() => void decideOne(w.id, "reject")}>
                      Reject
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
          {goal && openHere.length > 0 && (
            <div className="sb-group-list">
              <h4>Open questions here · {openHere.length}</h4>
              {openHere.map((id) => (
                <button key={id} type="button" onClick={() => (takeControl(), showAsk(id))}>
                  <span>{b!.asks[id]!.text}</span>
                  <b>{b!.asks[id]!.options.length || ""}</b>
                </button>
              ))}
            </div>
          )}
          {!goal && openTotal > 0 && (
            <div className="sb-group-list">
              <h4>Open questions, by initiative · {openTotal}</h4>
              {plan.goals
                .filter((g) => openAsks[g])
                .sort((x, y) => openAsks[y]! - openAsks[x]!)
                .map((g) => (
                  <button key={g} type="button" onClick={() => (takeControl(), open(g))}>
                    <span>{plan.cards[g]!.title}</span>
                    <b>{openAsks[g]}</b>
                  </button>
                ))}
            </div>
          )}
          {(proposals?.others ?? 0) > 0 && <small className="sb-hint">{proposals!.others} other change{proposals!.others === 1 ? "" : "s"}, not about the plan, wait on you in Jamie.</small>}
        </div>
      )}

      {menu === "live" && (
        <div className="sb-menu">
          {working.size > 0 && (
            <div className="sb-group-list">
              <h4>On this map · {working.size}</h4>
              {[...working.entries()].map(([card, w]) => (
                <button key={card} type="button" data-job={w.job} onClick={() => openJob(w.job)}>
                  <span>{w.title}</span>
                  <b>{plan?.cards[card]?.title ?? ""}</b>
                </button>
              ))}
            </div>
          )}
          {live.length > 0 && (
            <div className="sb-group-list">
              <h4>Your jobs working now · {live.length}</h4>
              {live.map((j) => (
                <button key={j.job} type="button" data-job={j.job} onClick={() => openJob(j.job)}>
                  <span>{j.title}</span>
                  <b>open</b>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="sb-bar sb-bar-right">
        {present && (
          <>
            <button
              type="button"
              className="sb-btn sb-autopilot"
              data-testid="ic-autopilot"
              aria-pressed={autopilot}
              title={autopilot ? "Autopilot is on — Jamie steers the view as updates land. Pan or navigate to take over." : "Autopilot is off — you're in control. Jamie's updates still land offscreen. Click to follow Jamie again."}
              onClick={() => onAutopilot(!autopilot)}
            >
              <i className="sb-autopilot-dot" aria-hidden="true" />
              Autopilot
            </button>
            <i className="sb-sep" />
          </>
        )}
        <div className="sb-seg" role="group" aria-label="How the cards are laid out">
          <button type="button" className="sb-btn" aria-pressed={!think} title="Laid out for you from the plan" onClick={() => (takeControl(), setMode("map"))}>
            Map
          </button>
          {goal && (
            <button type="button" className="sb-btn" aria-pressed={think} title="The questions and their options as a tree of decisions" onClick={() => (takeControl(), setMode("think"))}>
              Brainstorm{shelf.length > 0 && <b className="bt-segcount">{shelf.length}</b>}
            </button>
          )}
        </div>
        {!think && goal && layout?.depArcs.some((a) => a.cross) && (
          <>
            <i className="sb-sep" />
            <button
              type="button"
              className="sb-btn sb-quietbtn"
              aria-pressed={showCrossArcs}
              data-testid="ic-cross-links-toggle"
              title={showCrossArcs ? "Hide cross-milestone arcs until hovered or selected" : "Show all cross-milestone dependency arcs"}
              onClick={() => (takeControl(), setShowCrossArcs((v) => !v))}
            >
              Cross-links
            </button>
          </>
        )}
        <i className="sb-sep" />
        <button type="button" className="sb-btn" aria-label="Zoom in" onClick={() => (takeControl(), zoomAt(1.25, center().x, center().y))}>
          +
        </button>
        <button type="button" className="sb-btn" aria-label="Zoom out" onClick={() => (takeControl(), zoomAt(0.8, center().x, center().y))}>
          −
        </button>
        <button type="button" className="sb-btn" onClick={() => (takeControl(), fit(true))}>
          Fit
        </button>
      </div>

      {think && tree && b && (
        <div className="sb-bar bt-bar" style={{ left: 12 + inset }}>
          <span className="bt-bar-title">
            Brainstorm · {tree.all.open + tree.all.decided}
            <span className="bt-tally">
              <b className="bt-chip bt-chip-open">{tree.all.open} open</b>
              <b className="bt-chip bt-chip-done">{tree.all.decided} decided</b>
            </span>
          </span>
          <i className="sb-sep" />
          <div className="sb-seg" role="group" aria-label="Which questions">
            {(["all", "open", "decided"] as const).map((s) => (
              <button key={s} type="button" className="sb-btn" aria-pressed={showAsks === s} onClick={() => (takeControl(), setShowAsks(s))}>
                {s === "all" ? "All" : s === "open" ? "Open" : "Decided"}
              </button>
            ))}
          </div>
          <i className="sb-sep" />
          <button type="button" className="sb-btn" title="Open every question shown, with its options" onClick={() => (takeControl(), setExpanded(new Set(tree.everyAsk)))}>
            Open all
          </button>
          <button
            type="button"
            className="sb-btn"
            title="Close every question; with none open, fold every milestone too"
            onClick={() => {
              takeControl();
              if (expanded.size) setExpanded(new Set());
              else setFolded((f) => (f.size ? new Set() : new Set(Object.keys(tree.tally).filter((id) => id !== goal))));
            }}
          >
            {expanded.size ? "Close all" : folded.size ? "Unfold all" : "Fold all"}
          </button>
          {goal && plan?.cards[goal] && (
            <>
              <i className="sb-sep" />
              <button type="button" className="sb-btn sb-addbtn" title="Add a question to this brainstorm" onClick={() => void addNote(plan.cards[goal]!)}>
                + Question
              </button>
            </>
          )}
        </div>
      )}
      <svg className="sb-threads" ref={threads} aria-hidden="true" />
      {tracing && plan && goal && why && (
        <WhySheet
          plan={plan}
          why={why}
          goal={goal}
          trace={trace}
          serving={serving}
          fresh={presenter.fresh}
          act={act}
          onTrace={(t) => {
            takeControl();
            setTrace(t);
            setPicked(null);
          }}
          onClose={() => (takeControl(), setSheet(false))}
          onScroll={drawThreads}
        />
      )}
      <JamieDock
        about={about}
        subject={subjectTitle && subjectTitle.length > 48 ? `${subjectTitle.slice(0, 48)}…` : subjectTitle}
        status={present ? (presenter.line ?? "Taking notes") : null}
        open={chat}
        ask={jamieAsk}
        focusJob={focusJob}
        shift={inset}
        onOpen={() => {
          takeControl();
          setSheet(false);
          setChat(true);
        }}
        onClose={() => setChat(false)}
        onSent={({ session, prompt }) => {
          if (subject && plan?.cards[subject] && !plan.cards[subject]!.pencil) {
            linkChatSilent(subject, session, prompt);
          }
        }}
      />

      {pickedCard && plan && pickedCard.pencil && (
        <div className="sb-detail sb-pencil-detail">
          <span className="sb-meta">Proposed · waiting on your yes or no</span>
          <h3>{pickedCard.title}</h3>
          <p>{pickedCard.pencil.title}</p>
          {pickedCard.pencil.rationale && <p>{pickedCard.pencil.rationale}</p>}
          <span className="sb-row-btns">
            <button type="button" className="sb-btn sb-primary" onClick={() => void decideOne(pickedCard.pencil!.proposalId, "accept")}>
              Accept
            </button>
            <button type="button" className="sb-btn" onClick={() => void decideOne(pickedCard.pencil!.proposalId, "reject")}>
              Reject
            </button>
          </span>
        </div>
      )}
      {pickedCard && plan && !pickedCard.pencil && (
        <CardDetailsPanel
          card={pickedCard}
          plan={plan}
          roles={PLAN}
          act={act}
          initiativeId={goalOf(plan, pickedCard.id)}
          activeGoal={goal}
          trail={trail}
          trailBackLabel={
            trail.length > 0
              ? plan.cards[trail[trail.length - 1]!]?.title ?? (b?.asks[trail[trail.length - 1]!] ? "the question" : undefined)
              : undefined
          }
          onGoBack={goBack}
          onNav={nav}
          onJump={(targetId) => (takeControl(), layout?.spots[targetId] ? show(targetId) : nav(targetId))}
          onOpenInitiative={(id) => (takeControl(), open(id))}
          sheet={sheet}
          onToggleWhy={why ? toggleWhy : undefined}
          brief={why?.brief[pickedCard.id]}
          requirements={
            why && pickedCard.role === "work" && (why.serves[pickedCard.id]?.length ?? 0) > 0
              ? why.serves[pickedCard.id]!.map((r) => ({ id: r, text: why.requirements[r]!.text }))
              : undefined
          }
          architecture={why?.architecture[pickedCard.id]}
          questions={
            b && (b.byCard[pickedCard.id]?.length ?? 0) > 0
              ? b.byCard[pickedCard.id]!.map((q) => ({ id: q, text: b.asks[q]!.text, open: b.asks[q]!.open }))
              : undefined
          }
          workingJob={working.get(pickedCard.id) ?? null}
          onOpenJob={openJob}
          suggested={suggestedOf(pickedCard)}
          onDismissLive={(st) => setDismissedLive((prev) => new Set(prev).add(`${pickedCard.id}:${st}`))}
          onDecideProposal={(proposalId, decision) => void decideOne(proposalId, decision)}
          work={cardWork?.work?.[pickedCard.id] ?? work?.work?.[pickedCard.id]}
          jobs={(cardWork?.jobs_by_ref?.[pickedCard.id] as CardJob[] | undefined) ?? jobsOf(pickedCard.id)}
          links={cardWork?.links?.[pickedCard.id] ?? linksOf(pickedCard.id)}
          workLoading={!cardWork}
          onOpenChat={(session) => {
            takeControl();
            setSheet(false);
            setChat(true);
            setJamieAsk((a) => ({ session, n: (a?.n ?? 0) + 1 }));
          }}
          fromCall={<FromCall id={pickedCard.id} />}
          onAddChild={(role, parent) => void addCard(role, parent)}
          onAddNote={(c) => void addNote(c)}
          onDelete={deleteCard}
          stateWord={STATE_WORD}
        />
      )}
      {/* A question is answered on the tree itself, never in a panel beside it. */}

      {isLoading && !plan && (
        <div className="sb-note">
          <h2>Reading the graph</h2>
          <p>Collecting initiatives, milestones and features.</p>
        </div>
      )}
      {error && !plan && (
        <div className="sb-note">
          <h2>The plan could not be read</h2>
          <p>{error instanceof Error ? error.message : String(error)}</p>
        </div>
      )}
      {plan && !plan.goals.length && (
        <div className="sb-note">
          <h2>No initiatives yet</h2>
          <p>Right-click to add one, or ask Jamie to plan one.</p>
        </div>
      )}
      {palette && plan && <Palette plan={plan} why={why ?? null} b={b ?? null} close={() => setPalette(false)} pick={pick} />}
      {ctx &&
        plan &&
        (() => {
          const card = ctx.id ? plan.cards[ctx.id] : undefined;
          const q = ctx.id ? b?.asks[ctx.id] : undefined;
          // On the desk of a goal's map, the menu is about that goal.
          const on = card && !card.pencil ? card : !ctx.id && goal ? plan.cards[goal] : undefined;
          return (
            <div className="sb-menu sb-ctx" style={{ left: ctx.x, top: ctx.y }} role="menu">
              {on && <h4>{on.title}</h4>}
              {q && <h4>{q.text}</h4>}
              {!q && (
                <button type="button" role="menuitem" onClick={() => void addCard("goal")}>
                  <span>Add initiative</span>
                </button>
              )}
              {on?.role === "goal" && (
                <button type="button" role="menuitem" onClick={() => void addCard("group", on)}>
                  <span>Add milestone</span>
                </button>
              )}
              {on?.role === "group" && (
                <button type="button" role="menuitem" onClick={(e) => openCreateFeature(on.id, { x: e.clientX, y: e.clientY })}>
                  <span>Add feature</span>
                </button>
              )}
              {!q && goal && goalMilestones.length > 0 && on?.role !== "group" && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="ic-ctx-add-feature"
                  onClick={(e) => {
                    const preferred = on?.role === "work" ? plan.parent[on.id] : undefined;
                    openCreateFeature(preferred, { x: e.clientX, y: e.clientY });
                  }}
                >
                  <span>Add feature</span>
                </button>
              )}
              {on && (
                <button type="button" role="menuitem" onClick={() => void addNote(on)}>
                  <span>Add sticky note</span>
                </button>
              )}
              {on && (
                <button type="button" role="menuitem" onClick={() => (setPicked(on.id), askJamie(`Brainstorm this ${ROLE_WORD[on.role].toLowerCase()} with me: what are the open questions and the options for each?`))}>
                  <span>Brainstorm with Jamie</span>
                </button>
              )}
              {on && (
                <button type="button" role="menuitem" onClick={() => (setPicked(on.id), setCtx(null), setSheet(false), setChat(true))}>
                  <span>Ask Jamie about this</span>
                </button>
              )}
              {q && (
                <button type="button" role="menuitem" onClick={() => askJamie("Help me decide this question: lay out the options and what each leads to.")}>
                  <span>Work through it with Jamie</span>
                </button>
              )}
              {on && on.role === "goal" && !goal && (
                <button type="button" role="menuitem" onClick={() => (setCtx(null), open(on.id))}>
                  <span>Open its map</span>
                </button>
              )}
              {card && !card.pencil && (
                <button type="button" role="menuitem" onClick={() => deleteCard(card)}>
                  <span>Delete</span>
                </button>
              )}
            </div>
          );
        })()}
      {creatingFeature && plan && (
        <form
          className="sb-create-pop"
          data-testid="ic-create-feature-dialog"
          style={creatingFeature.anchor ? { left: creatingFeature.anchor.x, top: creatingFeature.anchor.y } : undefined}
          onSubmit={(e) => void submitCreateFeature(e)}
        >
          <div className="sb-create-head">
            <h4>New feature</h4>
            <button type="button" className="sb-unlink" aria-label="Close" onClick={() => setCreatingFeature(null)}>
              ×
            </button>
          </div>
          <label className="sb-create-field">
            <span>Feature name</span>
            <input
              type="text"
              autoFocus
              placeholder="e.g. OAuth sign-in flow"
              data-testid="ic-create-feature-title"
              value={creatingFeature.title}
              onChange={(e) => setCreatingFeature((prev) => (prev ? { ...prev, title: e.target.value, error: null } : null))}
            />
          </label>
          <div className="sb-create-row">
            <label className="sb-create-field sb-create-grow">
              <span>Milestone</span>
              <select
                data-testid="ic-create-feature-milestone"
                value={creatingFeature.milestoneId}
                onChange={(e) => setCreatingFeature((prev) => (prev ? { ...prev, milestoneId: e.target.value, error: null } : null))}
              >
                {goalMilestones.map((m, idx) => (
                  <option key={m.id} value={m.id}>
                    M{idx + 1} · {m.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="sb-create-field sb-create-step">
              <span>Step</span>
              <input
                type="number"
                min={1}
                step={1}
                placeholder="Auto"
                data-testid="ic-create-feature-sequence"
                value={creatingFeature.sequence}
                onChange={(e) => setCreatingFeature((prev) => (prev ? { ...prev, sequence: e.target.value, error: null } : null))}
              />
            </label>
          </div>
          <label className="sb-create-field">
            <span>Description (optional)</span>
            <textarea
              rows={2}
              placeholder="Short summary of what this feature delivers"
              data-testid="ic-create-feature-desc"
              value={creatingFeature.description}
              onChange={(e) => setCreatingFeature((prev) => (prev ? { ...prev, description: e.target.value } : null))}
            />
          </label>
          {creatingFeature.error && <span className="sb-seq-err">{creatingFeature.error}</span>}
          <div className="sb-create-actions">
            <button type="button" className="sb-btn sb-small" onClick={() => setCreatingFeature(null)}>
              Cancel
            </button>
            <button type="submit" className="sb-btn sb-primary sb-small" data-testid="ic-create-feature-submit" disabled={creatingFeature.submitting}>
              {creatingFeature.submitting ? "Adding…" : "Create feature"}
            </button>
          </div>
        </form>
      )}
      {pickedArc && plan && (() => {
        const fromCard = plan.cards[pickedArc.from];
        const toCard = plan.cards[pickedArc.to];
        if (!fromCard || !toCard) return null;
        const reversible = canReverseDep(plan, pickedArc.from, pickedArc.to);
        return (
          <div className="sb-menu sb-arc-pop" data-testid="ic-arc-popover" style={{ left: pickedArc.x, top: pickedArc.y }}>
            <div className="sb-arc-title">
              <strong>{fromCard.title}</strong>
              <span aria-hidden="true"> → </span>
              <strong>{toCard.title}</strong>
            </div>
            <div className="sb-arc-actions">
              {reversible && (
                <button
                  type="button"
                  className="sb-btn sb-small"
                  data-testid="ic-arc-reverse"
                  onClick={() => {
                    const { from, to } = pickedArc;
                    setPickedArc(null);
                    void (async () => {
                      const removed = await act(removeDepRequest(to, from), `Reversing link "${fromCard.title}" → "${toCard.title}"`);
                      if (removed) await act(addDepRequest(from, to), `Linking "${toCard.title}" → "${fromCard.title}"`);
                    })();
                  }}
                >
                  Reverse
                </button>
              )}
              <button
                type="button"
                className="sb-btn sb-small sb-arc-remove"
                data-testid="ic-arc-remove"
                onClick={() => {
                  const { from, to } = pickedArc;
                  setPickedArc(null);
                  void act(removeDepRequest(to, from), `Removing link "${fromCard.title}" → "${toCard.title}"`);
                }}
              >
                Remove link
              </button>
            </div>
          </div>
        );
      })()}
      {depDrag && plan && (() => {
        const srcTitle = plan.cards[depDrag.sourceId]?.title ?? "Feature";
        const tgtTitle = depDrag.hoverTargetId ? plan.cards[depDrag.hoverTargetId]?.title : null;
        let label = depDrag.port === "out" ? `Link "${srcTitle}" → drop on dependent feature` : `Drop on prerequisite for "${srcTitle}"`;
        let bad = false;
        if (depDrag.check) {
          if (depDrag.check.ok) {
            const pre = plan.cards[depDrag.check.prereqId]?.title ?? "Prerequisite";
            const dep = plan.cards[depDrag.check.dependentId]?.title ?? "Dependent";
            label = `Link: ${pre} → ${dep}`;
          } else {
            label = depDrag.check.message;
            bad = depDrag.check.reason !== "self";
          }
        } else if (tgtTitle) {
          label = `Link with ${tgtTitle}`;
        }
        return (
          <div
            className={`sb-drag-pill${bad ? " sb-drag-pill-bad" : depDrag.check?.ok ? " sb-drag-pill-ok" : ""}`}
            data-testid="ic-drag-pill"
            style={{ left: depDrag.pointerClient.x + 14, top: depDrag.pointerClient.y + 14 }}
          >
            {label}
          </div>
        );
      })()}
      {seqDrag && plan && (() => {
        const title = plan.cards[seqDrag.featureId]?.title ?? "Feature";
        let label = `Reorder "${title}" — drop on a step or sibling`;
        let bad = false;
        let ok = false;
        if (seqDrag.result) {
          if (seqDrag.result.ok) {
            label = `${title}: ${seqDrag.result.label}`;
            ok = seqDrag.result.updates.length > 0;
          } else {
            label = seqDrag.result.message;
            bad = seqDrag.result.reason !== "self";
          }
        }
        return (
          <div
            className={`sb-drag-pill${bad ? " sb-drag-pill-bad" : ok ? " sb-drag-pill-ok" : ""}`}
            data-testid="ic-drag-pill"
            style={{ left: seqDrag.pointerClient.x + 14, top: seqDrag.pointerClient.y + 14 }}
          >
            {label}
          </div>
        );
      })()}
      {data?.truncated && <div className="sb-cut">Too many cards to show them all.</div>}
      {!think && goal && layout && (layout.depArcs.length > 0 || layout.plots.some((p) => p.miniRoad)) && (
        <div className="sb-legend" aria-label="Feature status legend">
          <span><i className="sb-dot sb-s-done" /> Done</span>
          <span><i className="sb-dot sb-s-prog" /> Active</span>
          <span><i className="sb-wait-dot" /> Waiting</span>
          <span className="sb-legend-arrow">→ Prerequisite</span>
        </div>
      )}
    </div>
  );
}
