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
import { Component, Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Diamond, Loader2 } from "lucide-react";
import { useAppState, useHost, useNames, useToolInput } from "@strut/kit";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster, toast } from "sonner";
import "./fonts.css";
import "./board.css";
import { storedSuggestionOf, suggestionDiffers, useBrainstorms, useCanvasFeed, useCardWork, useClaims, useDecide, useLiveJobs, useLiveWorkRefresh, useOps, usePlan, usePlanWithPencils, useProposals, useSchematic, useWhy, useWork, type CardArtifact, type SuggestedStatus } from "./lib/read";
import {
  addClaimRequest,
  boardKeyForBrainstorm,
  boardKeyForGoal,
  CLAIM_H,
  CLAIM_W,
  EMPTY_CLAIMS,
  type ClaimItem,
  type RectBox,
} from "./lib/claims";
import { ClaimLayer } from "./components/ClaimLayer";
import { ClaimDetailsPanel } from "./components/ClaimDetailsPanel";
import { CreateClaimDialog, type CreateClaimDraft } from "./components/CreateClaimDialog";
import { activeGoalIdsFor, collectWorkingCards } from "./lib/activeJobs";
import { artifactKindLabel, artifactReactKey, curateArtifacts, shortArtifactTitle } from "./lib/artifacts";
import { ArtifactIcon, ArtifactPreviewModal } from "./components/ArtifactPreviewModal";
import { ParallelTracksModal } from "./components/ParallelTracksModal";
import { actionRequiredOf, addDepRequest, addMilestoneRequest, addRequest, editRequest, goalOf, isCompletionMilestone, isWaiting, MAX_PARALLEL_TRACKS, milestoneTag, moveFeatureRequest, parallelTracksFrom, PLAN, mapGoals, openingGoals, progress, removeDepRequest, renameTrackRequest, waitingOn, type Card, type Plan, type Role, type State } from "./lib/plan";
import { buildContextMenuSpec, currentStatusChoice, featureCreateDefaults, resolveContextTarget, STATUS_CHOICES, type ContextMenuActionId, type FeatureDepLink, type StatusChoiceValue } from "./lib/contextMenu";
import { CardDetailsPanel, words } from "./components/Details";
import { activeBrainstormForCard, activeBrainstormForQuestion, activeBrainstormQuestionIds, addActiveBrainstorm, asksIn, brainstormStartJamieTurn, brainstormSummary, detectCompletedBrainstorms, dismissQuestionRequest, jobsByCard, openByGoal, outcomeLabel, pruneCompletedBrainstorms, removeActiveBrainstorm, rootOfAsk, shortQuestionTitle, snapshotBrainstorms, startBrainstormRequest, undismissQuestionRequest, type ActiveBrainstormTurn, type AnchorHint, type Brainstorms, type BrainstormSnapshot } from "./lib/brainstorm";
import { fontOf } from "./lib/font";
import { actorIdsOf, authorOf, directoryOf } from "./lib/author";
import { AuthorDirectory } from "./components/Byline";
import { buildPersonIndex, initiativeContributors, milestoneContributors, type Contributor } from "./lib/contributors";
import { formatInitiativeRunning } from "./lib/duration";
import { ContributorStack } from "./components/ContributorStack";
import { ADD_MILESTONE_SPOT, anchorHintForPoint, boundsOf, CARD_W, COMPLETION_W, GROUP_W, goalMap, homeMap, MINI_TILE_W, TILE_H, TILE_W, type MapLayout, type Spot, type TrackEdgeLabel } from "./lib/map";
import {
  canReverseDep,
  computeMilestoneDrop,
  computeMilestoneDropSlots,
  computeSequenceDrop,
  eligibleArcTargets,
  eligibleDepTargets,
  previewCurve,
  validateArcReassign,
  validateDepLink,
  type ArcEndpoint,
  type ArcReassignCheck,
  type DepDropCheck,
  type DepPort,
  type MilestoneDropResult,
  type MilestoneDropSlot,
  type MilestoneDropTarget,
  type SeqDropResult,
  type SeqDropTarget,
} from "./lib/drag";
import { JamieDock, newSession } from "./components/Jamie";
import { WhySheet, type Trace } from "./components/WhySheet";
import { BrainstormView } from "./components/BrainstormView";
import { StartBrainstormComposer } from "./components/StartBrainstormComposer";
import { BrainstormDonePopup, type BrainstormDoneNotice } from "./components/BrainstormDonePopup";
import { asksAbove, brainstormSpatialLayout } from "./lib/thinktree";
import { Palette } from "./components/Palette";
import { SchematicView, type SchematicTarget } from "./components/SchematicView";
import { HeroTriad } from "./components/HeroTriad";
import { topPriorityGoals } from "./lib/priority";
import { ownedScopeForViewer } from "./lib/schematic";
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
import { bringOverlayToFront, INITIAL_OVERLAY_ORDER, overlayZIndex, type OverlayKey } from "./lib/overlay";
import {
  RECENT_INITIATIVES_KEY,
  recordRecentInitiative,
  resolveRecentInitiatives,
  sameRecentList,
  validRecentInitiatives,
} from "./lib/recent";
import { canvasZoomShortcut, computeTopBarLayout, type TopBarLayout } from "./lib/topbar";
import { buildCanvasRefIndex } from "./lib/refs";
import { CanvasRefsContext, LinkedText } from "./components/CanvasRef";
import {
  CANVAS_VIEW_STATE_KEY,
  CANVAS_VIEW_STATE_VERSION,
  cameraKey,
  hasDeepLinkNavigation,
  parseCanvasViewState,
  resolveCanvasViewState,
  sameCanvasViewState,
  upsertCamera,
  type CanvasViewState,
  type DetailsTab,
  type LiveCanvasIndex,
  type SavedCamera,
} from "./lib/viewState";

const STATE_WORD: Record<State, string> = { idle: "Not started", prog: "In progress", done: "Done", block: "Blocked" };
const ROLE_WORD: Record<Role, string> = { goal: "Initiative", group: "Milestone", work: "Feature" };
const HOME = "all";
type Menu = "boards" | "needs" | "live" | null;

const BranchIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="4" cy="4" r="2" />
    <circle cx="12" cy="4" r="2" />
    <circle cx="12" cy="12" r="2" />
    <path d="M6 4h4M4 6v2a4 4 0 0 0 4 4h2" />
  </svg>
);

const CheckIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 8.5 6.5 11.5 12.5 5" />
  </svg>
);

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
    const stateText = c.status === "dropped" ? "Dropped" : isWaiting(plan, c.id) ? "Waiting" : STATE_WORD[c.state];
    return `${ROLE_WORD.work}${seq} · ${stateText}`;
  }
  if (c.role === "group" && isCompletionMilestone(c)) {
    const stateText = c.status === "dropped" ? "Dropped" : c.state === "idle" ? "Target" : STATE_WORD[c.state];
    return `Completion · ${stateText}${done}`;
  }
  const msNum = c.role === "group" && Number.isFinite(c.seq) && c.seq < Number.MAX_SAFE_INTEGER ? `M${c.seq} · ` : "";
  const stateText = c.status === "dropped" ? "Dropped" : STATE_WORD[c.state];
  return `${msNum}${ROLE_WORD[c.role]} · ${stateText}${done}`;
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
      <TooltipProvider delayDuration={200}>
        <AuthorDirectory.Provider value={authors}>
          <Shell onAuthors={setAuthors} />
        </AuthorDirectory.Provider>
      </TooltipProvider>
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
  const cvSwitchRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const sw = cvSwitchRef.current;
    const cv = cvRef.current;
    if (!sw || !cv) return;
    const sync = () => {
      const w = Math.ceil(sw.offsetWidth);
      if (w > 0) cv.style.setProperty("--cv-sw", `${w}px`);
    };
    sync();
    document.fonts?.ready?.then(sync);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(sync);
    ro.observe(sw);
    return () => ro.disconnect();
  }, [cvRef, call, feed.done, feed.live, feed.from]);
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
        <div ref={cvSwitchRef} className="cv-switch" role="group" aria-label="Which view">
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
  const bQuery = useBrainstorms(base, revs.brainstorm);
  const b = bQuery.data;
  const whyQuery = useWhy(base, revs.why);
  const why = whyQuery.data;
  const schematicQuery = useSchematic(base, revs.schematic);
  const schematic = schematicQuery.data ?? null;
  const claimsQuery = useClaims(revs.claims);
  const claims = claimsQuery.data ?? EMPTY_CLAIMS;
  const [pickedClaimId, setPickedClaimId] = useState<string | null>(null);
  const [claimLinkPickerOpen, setClaimLinkPickerOpen] = useState(false);
  const [createClaimDraft, setCreateClaimDraft] = useState<CreateClaimDraft | null>(null);
  const [creatingClaim, setCreatingClaim] = useState(false);
  const homeReady = !bQuery.isLoading && !schematicQuery.isLoading;
  const [schematicView, setSchematicView] = useState<SchematicTarget | null>(null);
  const [schematicReturn, setSchematicReturn] = useState<{ kind: "product" | "subsystem"; id: string; label: string } | null>(null);
  const allAuthors = useMemo(
    () => [
      ...Object.values(plan?.cards ?? {}).map((c) => authorOf(c.props)),
      ...Object.values(b?.asks ?? {}).map((a) => a.author),
      ...Object.values(b?.asks ?? {}).flatMap((a) => (a.dismissedBy ? [{ kind: "person" as const, login: a.dismissedBy }] : [])),
      ...Object.values(b?.choices ?? {}).map((o) => o.author),
      ...Object.values(b?.choices ?? {}).flatMap((o) => (o.minimizedBy ? [{ kind: "person" as const, login: o.minimizedBy }] : [])),
      ...Object.values(why?.stories ?? {}).map((s) => s.author),
      ...Object.values(why?.requirements ?? {}).map((r) => r.author),
      ...claims.list.flatMap((cl) => (cl.speaker ? [{ kind: "person" as const, login: cl.speaker }] : [])),
    ],
    [plan, b, why, claims],
  );
  const actorIds = useMemo(() => actorIdsOf(allAuthors), [allAuthors]);
  const resolvedNames = useNames(actorIds);
  const authorDir = useMemo(() => directoryOf(allAuthors, resolvedNames.data), [allAuthors, resolvedNames.data]);
  const authorKey = JSON.stringify(authorDir);
  useEffect(() => onAuthors(authorDir), [authorKey]);
  const liveQuery = useLiveJobs();
  const live = liveQuery.data ?? [];
  useLiveWorkRefresh(liveQuery.data);
  const qc = useQueryClient();
  const act = useOps();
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
  // Exact canvas view state (board, brainstorm drill-down, per-view camera pan/zoom, selected card & tab,
  // expanded sections, filters, overlays, Why sheet, and Jamie dock) persisted per viewer via `useAppState`.
  const [where, setWhere] = useState<string>(HOME);
  const [savedViewRaw, setSavedViewRaw, savedViewMeta] = useAppState<CanvasViewState | null>(CANVAS_VIEW_STATE_KEY, null);
  const savedViewLoaded = savedViewMeta?.loaded ?? false;
  const [detailsTab, setDetailsTab] = useState<DetailsTab>("overview");
  const [detailsShowArch, setDetailsShowArch] = useState(false);
  const [briefExpanded, setBriefExpanded] = useState(false);
  const [restoredJamieThread, setRestoredJamieThread] = useState<string | null>(null);
  const [restoreTick, setRestoreTick] = useState(0);
  const jamieThreadRef = useRef<string | null>(null);
  const camerasRef = useRef<Record<string, SavedCamera>>({});
  const lastSavedViewRef = useRef<CanvasViewState | null>(null);
  const restoredViewRef = useRef(false);
  const restoringCamRef = useRef<SavedCamera | null>(null);
  const suppressRevealOnceRef = useRef(false);
  const suppressArtOverflowClearRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A job to show in the docked chat (a press on it under Working now); a new `n` is a new press. */
  const [focusJob, setFocusJob] = useState<{ job: string; n: number } | null>(null);
  const [everything, setEverything] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    if (picked) {
      setPickedClaimId(null);
      setClaimLinkPickerOpen(false);
    }
  }, [picked]);
  const [hovered, setHovered] = useState<string | null>(null);
  const [showCrossArcs, setShowCrossArcs] = useState(false);
  const [menu, setMenu] = useState<Menu>(null);
  const [overlayOrder, setOverlayOrder] = useState<OverlayKey[]>(() => [...INITIAL_OVERLAY_ORDER]);
  const focusOverlay = useCallback((key: OverlayKey) => {
    setOverlayOrder((o) => bringOverlayToFront(o, key));
  }, []);
  const zOf = (key: OverlayKey) => overlayZIndex(overlayOrder, key);
  const [chat, setChat] = useState(false);
  /** The Why sheet is open, and what is picked on it. */
  const [sheet, setSheet] = useState(false);
  const [trace, setTrace] = useState<Trace>({ story: null, requirement: null });

  const goal = plan && where !== HOME && plan.cards[where]?.role === "goal" ? where : null;
  const [recentRaw, setRecentRaw, recentMeta] = useAppState<string[]>(RECENT_INITIATIVES_KEY, []);
  const recentLoaded = recentMeta?.loaded ?? false;
  const recentIds = useMemo(() => validRecentInitiatives(recentRaw), [recentRaw]);
  useEffect(() => {
    if (!recentLoaded || !goal || !plan) return;
    const card = plan.cards[goal];
    if (!card || card.role !== "goal" || card.pencil || goal.startsWith("__pending_")) return;
    const next = recordRecentInitiative(recentIds, goal);
    if (sameRecentList(recentIds, next)) return;
    setRecentRaw(next);
  }, [recentLoaded, goal, plan, recentIds]);
  const recentGoals = useMemo(() => {
    if (!plan) return [];
    const valid = new Set(plan.goals.filter((g) => !plan.cards[g]?.pencil));
    return resolveRecentInitiatives(recentIds, valid);
  }, [plan, recentIds]);
  const work = useWork(base, goal, revs.plan).data;
  const personIndex = useMemo(
    () => buildPersonIndex(schematic?.people, authorDir),
    [schematic?.people, authorDir],
  );
  const contributorsByCard = useMemo(() => {
    const out: Record<string, Contributor[]> = {};
    if (!plan) return out;
    const ctx = {
      people: schematic?.people,
      authorDir,
      brainstorms: b,
      why,
      jobsByRef: work?.jobs_by_ref,
    };
    for (const c of Object.values(plan.cards)) {
      if (c.pencil) continue;
      if (c.role === "goal") {
        const list = initiativeContributors(plan, c.id, ctx, personIndex);
        if (list.length) out[c.id] = list;
      } else if (c.role === "group") {
        const list = milestoneContributors(plan, c.id, ctx, personIndex);
        if (list.length) out[c.id] = list;
      }
    }
    return out;
  }, [plan, schematic?.people, authorDir, b, why, work?.jobs_by_ref, personIndex]);
  const [openContributorCard, setOpenContributorCard] = useState<string | null>(null);
  const curatedArtifactsByCard = useMemo(() => {
    const out: Record<string, CardArtifact[]> = {};
    if (!work?.artifacts_by_ref) return out;
    for (const [ref, raw] of Object.entries(work.artifacts_by_ref)) {
      const { items } = curateArtifacts(raw);
      if (items.length) out[ref] = items;
    }
    return out;
  }, [work?.artifacts_by_ref]);
  const opening = useMemo(() => (plan ? openingGoals(plan) : []), [plan]);
  const all = useMemo(() => (plan ? mapGoals(plan) : []), [plan]);
  const shown = useMemo(() => (plan ? (everything ? all : opening) : []), [plan, everything, opening, all]);
  const shelf = useMemo(() => (plan && b && goal ? asksIn(plan, b, goal) : []), [plan, b, goal]);
  const mapped: MapLayout | null = useMemo(
    () => (plan ? (goal ? goalMap(plan, goal, b ?? null, curatedArtifactsByCard) : homeMap(plan, shown, !everything)) : null),
    [plan, goal, shown, b, everything, curatedArtifactsByCard],
  );
  // Unified Map view + full-canvas spatial drill-down for a single brainstorm.
  const [activeBrainstorm, setActiveBrainstorm] = useState<string | null>(null);
  const [brainstormFilter, setBrainstormFilter] = useState(false);
  const [hoveredBs, setHoveredBs] = useState<string | null>(null);
  const [openOverflow, setOpenOverflow] = useState<string | null>(null);
  const [openArtOverflow, setOpenArtOverflow] = useState<string | null>(null);
  const [previewArtifact, setPreviewArtifact] = useState<CardArtifact | null>(null);
  useEffect(() => {
    if (suppressArtOverflowClearRef.current) {
      suppressArtOverflowClearRef.current = false;
      return;
    }
    setOpenArtOverflow(null);
  }, [where, picked]);
  const [bsPreviewByAsk, setBsPreviewByAsk] = useState<Record<string, string>>({});
  const [bsAddingOptionFor, setBsAddingOptionFor] = useState<string | null>(null);
  const [bsAddingFollowFor, setBsAddingFollowFor] = useState<string | null>(null);
  const [bsSizes, setBsSizes] = useState<Record<string, number>>({});
  const [activeBrainstorms, setActiveBrainstorms] = useState<ActiveBrainstormTurn[]>([]);
  const [freshCreatedIds, setFreshCreatedIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!freshCreatedIds.size) return;
    const t = window.setTimeout(() => setFreshCreatedIds(new Set()), 8_000);
    return () => window.clearTimeout(t);
  }, [freshCreatedIds]);
  useEffect(() => {
    setActiveBrainstorms((cur) => pruneCompletedBrainstorms(cur, b));
  }, [b]);
  const brainstormingFor = useMemo(() => activeBrainstormQuestionIds(activeBrainstorms), [activeBrainstorms]);
  const savedMapCamRef = useRef<{ goal: string; cam: Camera } | null>(null);
  const restoringMapCamRef = useRef<Camera | null>(null);
  const inBrainstorm = !!(activeBrainstorm && goal && b?.asks[activeBrainstorm]);
  const spatial = useMemo(
    () =>
      inBrainstorm && plan && b && activeBrainstorm
        ? brainstormSpatialLayout(plan, b, activeBrainstorm, {
            previewByAsk: bsPreviewByAsk,
            sizes: bsSizes,
            addingOptionFor: bsAddingOptionFor,
            addingFollowFor: bsAddingFollowFor,
            brainstormingFor,
          })
        : null,
    [inBrainstorm, plan, b, activeBrainstorm, bsPreviewByAsk, bsSizes, bsAddingOptionFor, bsAddingFollowFor, brainstormingFor],
  );
  const boardKey = goal ?? HOME;
  const layout: MapLayout | null = mapped;
  const openAsks = useMemo(() => (plan && b ? openByGoal(plan, b) : {}), [plan, b]);

  // The jobs and chats working on each card now: the build's (linked first, else guessed),
  // live jobs linked via `about`, and the viewer's running jobs that wrote a question about it.
  const working = useMemo(
    () =>
      collectWorkingCards({
        plan,
        work,
        live,
        brainstormJobs: b ? jobsByCard(b) : undefined,
      }),
    [plan, work, b, live],
  );

  const [heroFocusId, setHeroFocusId] = useState<string | null>(null);
  const workingKeys = useMemo(() => new Set(working.keys()), [working]);
  const workingJobCount = useMemo(() => new Set([...working.values()].map((w) => w.job || w.title)).size, [working]);
  const workingGoalIds = useMemo(() => activeGoalIdsFor(plan, workingKeys), [plan, workingKeys]);
  const ownedInitIds = useMemo(
    () => (schematic ? ownedScopeForViewer(schematic).initiativeIds : undefined),
    [schematic],
  );
  const waitingInitIds = useMemo(() => {
    if (!plan || !schematic) return undefined;
    const out = new Set<string>();
    for (const [iid, deps] of Object.entries(schematic.initDepsByInit)) {
      if (
        deps.some((did) => {
          const dc = plan.cards[did];
          return dc && !dc.pencil && dc.state !== "done" && dc.status !== "dropped";
        })
      ) {
        out.add(iid);
      }
    }
    return out;
  }, [plan, schematic]);
  const topThree = useMemo(
    () => (plan ? topPriorityGoals(plan, b, workingKeys, why, 3, ownedInitIds, waitingInitIds) : []),
    [plan, b, workingKeys, why, ownedInitIds, waitingInitIds],
  );

  const desk = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const topbarRef = useRef<HTMLDivElement>(null);
  const switchSpacerRef = useRef<HTMLDivElement>(null);
  const leftBarRef = useRef<HTMLDivElement>(null);
  const rightBarRef = useRef<HTMLDivElement>(null);
  const [topBarLayout, setTopBarLayout] = useState<TopBarLayout>({ stacked: false, wrapped: false, rightStacked: false });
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
  const buildViewSnapshotRef = useRef<() => CanvasViewState | null>(() => null);
  const flushViewState = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!restoredViewRef.current || !savedViewLoaded || present) return;
    const snap = buildViewSnapshotRef.current();
    if (!snap) return;
    if (sameCanvasViewState(lastSavedViewRef.current, snap)) return;
    lastSavedViewRef.current = snap;
    setSavedViewRaw(snap);
  }, [savedViewLoaded, present, setSavedViewRaw]);

  const scheduleSaveView = useCallback(
    (delayMs = 200) => {
      if (!restoredViewRef.current || !savedViewLoaded || present) return;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        flushViewState();
      }, delayMs);
    },
    [savedViewLoaded, present, flushViewState],
  );

  const apply = useCallback(
    (fly = false, skipSave = false) => {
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
      if (!skipSave) scheduleSaveView(250);
    },
    [drawThreads, scheduleSaveView],
  );
  // A panel docked on the left (the Why sheet, or Jamie) covers that much of the desk; a picked card's details,
  // docked on the right, this much. The camera keeps what it frames clear of both.
  const inset = sheet || chat ? 444 : 0;
  const right = (!inBrainstorm && plan && picked && plan.cards[picked]) || (pickedClaimId && claims.byId[pickedClaimId]) ? 344 : 0;

  const fit = useCallback(
    (fly = false) => {
      const d = desk.current;
      const box = inBrainstorm ? spatial?.box : layout && boundsOf(layout);
      if (!d || !box) return;
      const r = sizeOf(d);
      if (!r.width) return;
      const w = box.x1 - box.x0 + 80;
      const h = box.y1 - box.y0 + 190;
      const room = Math.max(240, r.width - inset - right);
      const topB = topbarRef.current ? topbarRef.current.offsetTop + topbarRef.current.offsetHeight : 52;
      const extraTop = Math.max(0, topB - 52);
      const z = Math.max(inBrainstorm ? 0.52 : goal ? 0.55 : 0.16, Math.min(1, room / w, r.height / h));
      cam.current = {
        z,
        x: inset + (w * z > room ? 24 : (room - w * z) / 2) - (box.x0 - 40) * z,
        y: (h * z > r.height ? (inBrainstorm ? 92 : 70) + extraTop : (r.height - h * z) / 2 + 20 + extraTop / 2) - (box.y0 - 40) * z,
      };
      apply(fly);
    },
    [layout, goal, apply, inset, right, inBrainstorm, spatial],
  );
  // A new board, or drilling into/out of a brainstorm: frame it (or restore exact prior/saved camera).
  const framed = useRef("");
  const hasPlan = !!(plan && Object.keys(plan.cards).length);
  useLayoutEffect(() => {
    const key = `${goal ?? HOME}/${everything}/${hasPlan}/${inset}/${inBrainstorm ? activeBrainstorm : "map"}`;
    if (restoringCamRef.current) {
      framed.current = key;
      cam.current = { ...restoringCamRef.current };
      restoringCamRef.current = null;
      apply(false, true);
      return;
    }
    if (framed.current === key) return;
    framed.current = key;
    if (!inBrainstorm && restoringMapCamRef.current) {
      cam.current = restoringMapCamRef.current;
      restoringMapCamRef.current = null;
      apply(false);
      return;
    }
    fit();
  }, [fit, apply, goal, everything, hasPlan, inset, inBrainstorm, activeBrainstorm, restoreTick]);

  /** Bring a box of the world into view, moving the camera as little as it can; it never zooms out below 0.5. */
  const reveal = useCallback(
    (box: { x0: number; y0: number; x1: number; y1: number }, fly = true) => {
      const r = desk.current ? sizeOf(desk.current) : null;
      if (!r) return;
      const c = cam.current;
      const z = Math.max(0.5, Math.min(c.z, (r.width - inset - right - 60) / (box.x1 - box.x0 + 40)));
      let x = c.x * (z / c.z) + (r.width / 2) * (1 - z / c.z);
      let y = c.y * (z / c.z) + (r.height / 2) * (1 - z / c.z);
      const left = inset + 24;
      const edge = r.width - right - 24;
      const topB = topbarRef.current ? topbarRef.current.offsetTop + topbarRef.current.offsetHeight : 52;
      const top = topB + 58;
      const bottom = r.height - 136;
      if (box.x1 * z + x > edge) x -= box.x1 * z + x - edge;
      if (box.x0 * z + x < left) x += left - (box.x0 * z + x);
      if (box.y1 * z + y > bottom) y -= box.y1 * z + y - bottom;
      if (box.y0 * z + y < top) y += top - (box.y0 * z + y);
      cam.current = { x, y, z };
      apply(fly);
    },
    [apply, inset, right],
  );

  /** Drill into the full-canvas spatial view for ONE brainstorm (saving exact prior map camera). */
  const openBrainstorm = useCallback(
    (id: string) => {
      const rootId = b ? rootOfAsk(b, id) : id;
      const ask = b?.asks[rootId];
      const aboutCard = ask?.about ?? null;
      const targetGoal = aboutCard && plan ? (plan.cards[aboutCard]?.role === "goal" ? aboutCard : goalOf(plan, aboutCard)) : goal;
      if (!inBrainstorm && goal && (!targetGoal || targetGoal === goal)) {
        savedMapCamRef.current = { goal, cam: { ...cam.current } };
      } else if (targetGoal && targetGoal !== goal) {
        savedMapCamRef.current = null;
        setWhere(targetGoal);
      }
      setMenu(null);
      setCtx(null);
      setHoveredBs(null);
      setHovered(null);
      setOpenOverflow(null);
      setSheet(false);
      setBsSizes({});
      setBsAddingOptionFor(null);
      setBsAddingFollowFor(null);
      setPicked(id);
      setActiveBrainstorm(rootId);
    },
    [b, plan, goal, inBrainstorm],
  );

  /** Return smoothly from a brainstorm drill-down to the exact prior map position & zoom (or focus a specific card). */
  const backToMap = useCallback(
    (focusCardId?: string, highlightIds?: string[]) => {
      takeControl();
      setBsAddingOptionFor(null);
      setBsAddingFollowFor(null);
      setMenu(null);
      setCtx(null);
      if (highlightIds?.length) {
        setFreshCreatedIds(new Set(highlightIds));
      }
      if (focusCardId) {
        restoringMapCamRef.current = null;
        setActiveBrainstorm(null);
        if (plan?.cards[focusCardId]) setPicked(focusCardId);
        pending.current = focusCardId;
        return;
      }
      if (savedMapCamRef.current && savedMapCamRef.current.goal === goal) {
        restoringMapCamRef.current = { ...savedMapCamRef.current.cam };
      } else {
        restoringMapCamRef.current = null;
      }
      setActiveBrainstorm(null);
      setPicked(null);
    },
    [takeControl, plan, goal],
  );

  // Bring a newly opened inline "+ Option" or "+ Follow-up" card into view if it sits below or past the viewport.
  useEffect(() => {
    if (!inBrainstorm || !spatial) return;
    const targetId = bsAddingOptionFor
      ? `__add_opt_${bsAddingOptionFor}`
      : bsAddingFollowFor
        ? `__add_follow_${bsAddingFollowFor}`
        : null;
    if (!targetId) return;
    const n = spatial.nodes[targetId];
    if (n) reveal({ x0: n.x, y0: n.y, x1: n.x + n.w, y1: n.y + n.h }, true);
  }, [bsAddingOptionFor, bsAddingFollowFor]);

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
    if (suppressRevealOnceRef.current) {
      suppressRevealOnceRef.current = false;
      return;
    }
    if (!picked || !right || inBrainstorm) return;
    const box = spotBox(picked);
    const r = desk.current ? sizeOf(desk.current) : null;
    if (!box || !r) return;
    const c = cam.current;
    if (box.x1 * c.z + c.x <= r.width - right - 12 && box.x0 * c.z + c.x >= inset + 12) return;
    reveal(box);
  }, [picked, right, inBrainstorm]);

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
      if ((e.target as HTMLElement).closest("textarea, input, select, .sb-bar, .sb-menu, .sb-detail, .sb-jamie, .sb-why, .sb-jbar, .ic-palette, .tv-bubble, .sb-create-pop, .sb-arc-pop, .sb-dep-handle, .sb-dep-hit, .bs-composer, .bs-overflow-pop, .ht-stage, .cl-create-pop, .cl-edge-pop")) return;
      e.preventDefault();
      takeControl();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    };
    d.addEventListener("wheel", onWheel, { passive: false });
    return () => d.removeEventListener("wheel", onWheel);
  }, [zoomAt, takeControl]);

  // Double-clicking bare canvas background refits the current view cleanly.
  const onDeskDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest("button, a, textarea, input, select, [data-id], [data-snode], [data-claim-id], .sb-bar, .sb-menu, .sb-detail, .sb-note, .sb-jamie, .sb-why, .sb-jbar, .sb-create-pop, .sb-arc-pop, .sb-dep-handle, .sb-dep-hit, .bs-composer, .bs-overflow-pop, .ic-palette, .ht-stage, .cl-card-host, .cl-create-pop, .cl-edge-pop")) return;
    takeControl();
    fit(true);
  };

  // Dragging the desk pans; a press that does not move clears what was picked. The move and the
  // release are listened for on the window for the length of the drag.
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, textarea, input, select, .sb-bar, .sb-menu, .sb-detail, .sb-note, .sb-jamie, .sb-why, .sb-jbar, .sb-create-pop, .sb-arc-pop, .sb-dep-handle, .sb-dep-hit, .bs-composer, .bs-overflow-pop, .ht-stage, .cl-card-host, .cl-create-pop, .cl-edge-pop")) return;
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
        if (!inBrainstorm) setPicked(null);
        setPickedClaimId(null);
        setClaimLinkPickerOpen(false);
        setMenu(null);
        setOpenOverflow(null);
      } else {
        flushViewState();
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };



  // The right-click menu: what a person can do by hand to the card under the pointer, or to the desk.
  const [ctx, setCtx] = useState<{ x: number; y: number; worldX: number; worldY: number; id: string | null } | null>(null);
  const [ctxSub, setCtxSub] = useState<"status" | "move" | "add-option" | null>(null);
  const [ctxOptionDraft, setCtxOptionDraft] = useState("");
  const [composer, setComposer] = useState<{ x: number; y: number; aboutId: string; anchorHint: AnchorHint | null; submitting: boolean } | null>(null);
  const [jamieAsk, setJamieAsk] = useState<{ text?: string; session?: string; about?: string; turnKey?: string; n: number } | null>(null);
  useEffect(() => {
    if (!handoff) return;
    setSheet(false);
    setChat(true);
    setJamieAsk((a) => ({ session: handoff.session, ...(handoff.text ? { text: handoff.text } : {}), n: (a?.n ?? 0) + 1 }));
  }, [handoff?.n]);
  const onContext = (e: ReactMouseEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (!plan || t.closest("textarea, input, select, .sb-menu, .sb-detail, .sb-jamie, .sb-why, .sb-jbar, .sb-bar, .sb-create-pop, .sb-arc-pop, .sb-dep-handle, .sb-dep-hit, .bs-composer, .bs-overflow-pop, .ht-stage, .cl-create-pop, .cl-edge-pop")) return;
    const id = t.closest<HTMLElement>("[data-claim-id]")?.dataset["claimId"] ?? t.closest<HTMLElement>("[data-id]")?.dataset["id"] ?? null;
    if (inBrainstorm) {
      e.preventDefault();
      takeControl();
      const r = e.currentTarget.getBoundingClientRect();
      setMenu(null);
      setComposer(null);
      setOpenOverflow(null);
      setCtxSub(null);
      setCtxOptionDraft("");
      if (id && claims.byId[id]) {
        setPickedClaimId(id);
        setPicked(null);
      } else if (id && b?.asks[id]) {
        setPicked(id);
        setPickedClaimId(null);
      }
      const worldPt = clientToWorld(e.clientX, e.clientY) ?? { x: 0, y: 0 };
      setCtx({
        x: Math.max(12, Math.min(e.clientX - r.left, r.width - 272)),
        y: Math.max(12, Math.min(e.clientY - r.top, r.height - 320)),
        worldX: worldPt.x,
        worldY: worldPt.y,
        id: id && (claims.byId[id] || b?.asks[id]) ? id : null,
      });
      return;
    }
    e.preventDefault();
    takeControl();
    const r = e.currentTarget.getBoundingClientRect();
    const target = resolveContextTarget({ plan, brainstorms: b ?? null, claims, clickedId: id, goalId: goal });
    setMenu(null);
    setComposer(null);
    setOpenOverflow(null);
    setCtxSub(null);
    setCtxOptionDraft("");
    if (!target) {
      setCtx(null);
      return;
    }
    if (target.kind === "claim") {
      setPickedClaimId(target.claim.id);
      setPicked(null);
    } else if (id && (target.kind === "feature" || target.kind === "milestone" || target.kind === "initiative")) {
      setPickedClaimId(null);
      setPicked(id);
    }
    const worldPt = clientToWorld(e.clientX, e.clientY) ?? { x: 0, y: 0 };
    setCtx({
      x: Math.max(12, Math.min(e.clientX - r.left, r.width - 272)),
      y: Math.max(12, Math.min(e.clientY - r.top, r.height - 320)),
      worldX: worldPt.x,
      worldY: worldPt.y,
      id,
    });
  };
  useEffect(() => {
    if (!ctx) return;
    const away = (e: PointerEvent) => !(e.target as HTMLElement).closest(".sb-ctx") && setCtx(null);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCtx(null);
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc);
    };
  }, [ctx]);
  /** Add a card by hand under `under` (or an initiative, under nothing), and pick it so it can be named. */
  /** The small creation modal for a new initiative: where it opens (the tap). The card is made on submit. */
  const [newInit, setNewInit] = useState<{ x: number | null; y: number | null; name: string; desc: string; showDesc: boolean } | null>(null);
  const addCard = async (role: Role, under?: Card, pt?: { x: number; y: number }) => {
    takeControl();
    setCtx(null);
    if (role === "goal") {
      setNewInit({ x: pt?.x ?? null, y: pt?.y ?? null, name: "", desc: "", showDesc: false });
      return;
    }
    const out = await act(addRequest(PLAN, role, `New ${ROLE_WORD[role].toLowerCase()}`, under), `Adding a ${ROLE_WORD[role].toLowerCase()}`);
    const id = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
    if (id) setPicked(id);
  };
  const cancelNewInit = () => setNewInit(null);
  const submitNewInit = async () => {
    const n = newInit;
    const name = n?.name.trim();
    if (!n || !name) return;
    setNewInit(null);
    const out = await act(addRequest(PLAN, "goal", name), "Adding an initiative");
    const id = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
    if (!id) return;
    const d = n.desc.trim();
    if (d) await act({ op: "edit", ref_id: id, field: PLAN.description, value: d }, "Saving the description");
    setWhere(id);
    setPicked(id);
  };
  /** Inline popover for defining an initiative's Completion milestone ("Done" box). */
  const [newCompletion, setNewCompletion] = useState<{ goalId: string; title: string; desc: string; x?: number; y?: number; saving?: boolean } | null>(null);
  const openNewCompletion = (goalId: string, pt?: { x: number; y: number }) => {
    takeControl();
    setCtx(null);
    setMenu(null);
    setPickedArc(null);
    setNewCompletion({ goalId, title: "Done", desc: "", x: pt?.x, y: pt?.y });
  };
  const cancelNewCompletion = () => setNewCompletion(null);
  const submitNewCompletion = async () => {
    const c = newCompletion;
    if (!c || c.saving || !plan) return;
    const initCard = plan.cards[c.goalId];
    if (!initCard || initCard.pencil) return;
    const title = c.title.trim() || "Done";
    const desc = c.desc.trim();
    setNewCompletion({ ...c, saving: true });
    const out = await act(
      addMilestoneRequest(PLAN, title, initCard, { kind: "completion", ...(desc ? { description: desc } : {}) }),
      "Adding completion milestone",
    );
    setNewCompletion(null);
    const id = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
    if (id) setPicked(id);
  };
  /** Inline rename state for a parallel track label placed over a branching road edge. */
  const [editingTrack, setEditingTrack] = useState<{ label: TrackEdgeLabel; draft: string } | null>(null);
  /** Parent initiative or milestone id for the parallel tracks modal (view existing tracks + add new tracks). */
  const [tracksModalParentId, setTracksModalParentId] = useState<string | null>(null);
  const openCreateParallelTrack = (parentCard: Card) => {
    takeControl();
    setCtx(null);
    setMenu(null);
    setPickedArc(null);
    setTracksModalParentId(parentCard.id);
  };
  const submitCreateParallelTrack = async (parentCard: Card, trackName: string, milestoneName: string): Promise<boolean> => {
    if (!plan) return false;
    const isGoal = parentCard.role === "goal";
    const initId = isGoal ? parentCard.id : (plan.parent[parentCard.id] ?? goal);
    const initCard = initId ? plan.cards[initId] : undefined;
    if (!initCard || initCard.pencil) return false;
    const trackParentKey = isGoal ? "" : parentCard.id;
    const existing = parallelTracksFrom(plan, initCard.id, trackParentKey);
    if (existing.length >= MAX_PARALLEL_TRACKS) return false;
    const out = await act(
      addMilestoneRequest(PLAN, milestoneName, initCard, {
        track: trackName,
        ...(trackParentKey ? { trackParent: trackParentKey } : {}),
      }),
      `Adding track "${trackName}"`,
    );
    const id = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
    if (id) setPicked(id);
    return Boolean(out);
  };
  const addMilestoneOnTrack = async (track: string, parentId: string) => {
    if (!plan || !goal) return;
    const initCard = plan.cards[goal];
    if (!initCard || initCard.pencil) return;
    takeControl();
    setCtx(null);
    const out = await act(
      addMilestoneRequest(PLAN, "New milestone", initCard, { track, trackParent: parentId }),
      track ? `Adding milestone to "${track}"` : "Adding milestone",
    );
    const id = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
    if (id) setPicked(id);
  };
  const commitTrackRename = async () => {
    if (!editingTrack) return;
    const { label, draft } = editingTrack;
    const next = draft.trim();
    setEditingTrack(null);
    if (!next || next === label.track) return;
    await act(
      renameTrackRequest(label.goalId, label.track, next, label.parentId || undefined),
      `Renaming track to "${next}"`,
    );
  };
  /** Add a new milestone right after `afterMilestone` in sequence. */
  const addNextMilestone = async (afterMilestone: Card) => {
    if (!plan) return;
    const parentId = plan.parent[afterMilestone.id] ?? goal;
    const parentCard = parentId ? plan.cards[parentId] : undefined;
    if (!parentCard || parentCard.pencil) return;
    takeControl();
    setCtx(null);
    const out = await act(
      { ...addRequest(PLAN, "group", "New milestone", parentCard), target: afterMilestone.id },
      "Adding next milestone",
    );
    const id = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
    if (id) setPicked(id);
  };
  const changeCardStatus = (card: Card, value: StatusChoiceValue) => {
    takeControl();
    setCtx(null);
    const choice = STATUS_CHOICES.find((s) => s.value === value);
    const label = choice ? `Setting status to ${choice.label}` : `Setting status to ${value}`;
    const req = value === "BLOCKED"
      ? editRequest(PLAN, card, { blocked: true })
      : editRequest(PLAN, card, { status: value });
    void act(req, label);
  };
  const moveFeatureToMilestone = (feature: Card, milestoneId: string, milestoneTitle: string) => {
    takeControl();
    setCtx(null);
    void act(moveFeatureRequest(feature.id, milestoneId), `Moving "${feature.title}" to "${milestoneTitle}"`);
  };
  const submitCtxOption = (questionId: string) => {
    const text = ctxOptionDraft.trim();
    if (!text) return;
    takeControl();
    setCtx(null);
    setCtxOptionDraft("");
    void act({ op: "add_option", parent: questionId, text }, "Adding your option");
  };
  /** Open the minimal "Start brainstorm" composer anchored cleanly inside the viewport. */
  const openStartBrainstorm = (aboutId: string, anchorHint: AnchorHint | null, pt?: { x: number; y: number }) => {
    takeControl();
    setCtx(null);
    setMenu(null);
    setOpenOverflow(null);
    const r = desk.current?.getBoundingClientRect();
    const vw = r?.width ?? window.innerWidth;
    const vh = r?.height ?? window.innerHeight;
    const rawX = pt ? pt.x : Math.round(vw / 2 - 170);
    const rawY = pt ? pt.y : Math.round(vh / 2 - 110);
    setComposer({
      x: Math.max(14, Math.min(rawX, vw - 356)),
      y: Math.max(66, Math.min(rawY, vh - 220)),
      aboutId,
      anchorHint,
      submitting: false,
    });
  };

  /** Persist a new brainstorm root Question, seed it into the local cache, drill straight into its spatial view,
   *  and immediately open & kick off a Jamie brainstorm chat for that exact new root question. */
  const submitStartBrainstorm = async (question: string) => {
    if (!composer || composer.submitting) return;
    const { aboutId, anchorHint } = composer;
    setComposer((prev) => (prev ? { ...prev, submitting: true } : null));
    const out = await act(startBrainstormRequest({ about: aboutId, text: question, anchorHint }), "Starting brainstorm");
    const newId = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
    if (!newId) {
      setComposer((prev) => (prev ? { ...prev, submitting: false } : null));
      return;
    }
    // Seed the new root Question into the query cache immediately so the spatial view renders with zero delay.
    qc.setQueriesData<Brainstorms>({ queryKey: ["ic", "brainstorms"] }, (old) => {
      if (!old || old.asks[newId]) return old;
      const nextAsk = {
        id: newId,
        text: question,
        open: true,
        by: "person" as const,
        author: { name: "You", kind: "person" as const },
        hand: true,
        job: null,
        at: Date.now(),
        about: aboutId,
        options: [],
        subs: [],
        root: true,
        follows: false,
        label: "",
        outcome: null,
        outcomeNote: "",
        outcomeAt: null,
        anchorHint,
        produced: [],
        dismissed: false,
        dismissedBy: null,
        dismissedAt: null,
      };
      return {
        ...old,
        asks: { ...old.asks, [newId]: nextAsk },
        byCard: { ...old.byCard, [aboutId]: [newId, ...(old.byCard[aboutId] ?? [])] },
      };
    });
    const targetGoal = plan ? (plan.cards[aboutId]?.role === "goal" ? aboutId : goalOf(plan, aboutId)) : goal;
    if (!inBrainstorm && goal && (!targetGoal || targetGoal === goal)) {
      savedMapCamRef.current = { goal, cam: { ...cam.current } };
    } else if (targetGoal && targetGoal !== goal) {
      savedMapCamRef.current = null;
      setWhere(targetGoal);
    }
    const aboutCard = plan?.cards[aboutId]
      ? { id: aboutId, title: plan.cards[aboutId]!.title, role: plan.cards[aboutId]!.role }
      : null;
    const initId = targetGoal ?? goal;
    const initiative = initId && plan?.cards[initId]
      ? { id: initId, title: plan.cards[initId]!.title }
      : null;
    const turn = brainstormStartJamieTurn({
      questionId: newId,
      questionText: question,
      aboutCard,
      initiative,
    });
    const session = newSession();
    const turnKey = `bs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    setComposer(null);
    setSheet(false);
    setBsSizes({});
    setBsAddingOptionFor(null);
    setBsAddingFollowFor(null);
    setPicked(newId);
    setActiveBrainstorm(newId);
    setActiveBrainstorms((cur) =>
      addActiveBrainstorm(cur, {
        id: turnKey,
        session,
        cardId: aboutId,
        questionId: newId,
        rootId: newId,
        label: shortQuestionTitle(question, 40),
        startedAt: Date.now(),
        initialOptionCount: 0,
      }),
    );
    setChat(true);
    focusOverlay("jamie");
    setJamieAsk((a) => ({ session, text: turn.prompt, about: turn.about, turnKey, n: (a?.n ?? 0) + 1 }));
  };

  /** Immediately seed a newly added inline Option into the query cache while the background refresh lands. */
  const handleAddedOption = (parentAskId: string, newId: string, text: string, makes: string[]) => {
    qc.setQueriesData<Brainstorms>({ queryKey: ["ic", "brainstorms"] }, (old) => {
      if (!old || !old.asks[parentAskId] || old.choices[newId]) return old;
      const ask = old.asks[parentAskId]!;
      const label = `${ask.label}${String.fromCharCode(65 + ask.options.length)}`;
      return {
        ...old,
        asks: { ...old.asks, [parentAskId]: { ...ask, options: [...ask.options, newId] } },
        choices: {
          ...old.choices,
          [newId]: {
            id: newId,
            text,
            state: "open",
            by: "person",
            author: { name: "You", kind: "person" },
            hand: true,
            asks: [],
            label,
            ratings: null,
            effects: [],
            recommended: false,
            makes,
            produced: [],
            said: null,
          },
        },
      };
    });
    setBsSizes({});
  };

  /** Immediately seed a newly added inline follow-up Question under an Option into the query cache. */
  const handleAddedFollow = (parentOptionId: string, newId: string, text: string) => {
    qc.setQueriesData<Brainstorms>({ queryKey: ["ic", "brainstorms"] }, (old) => {
      if (!old || !old.choices[parentOptionId] || old.asks[newId]) return old;
      const opt = old.choices[parentOptionId]!;
      return {
        ...old,
        choices: { ...old.choices, [parentOptionId]: { ...opt, asks: [...opt.asks, newId] } },
        asks: {
          ...old.asks,
          [newId]: {
            id: newId,
            text,
            open: true,
            by: "person",
            author: { name: "You", kind: "person" },
            hand: true,
            job: null,
            at: Date.now(),
            about: null,
            options: [],
            subs: [],
            root: false,
            follows: true,
            label: "",
            outcome: null,
            outcomeNote: "",
            outcomeAt: null,
            anchorHint: null,
            produced: [],
            dismissed: false,
            dismissedBy: null,
            dismissedAt: null,
          },
        },
      };
    });
    // Ensure the option's parent question previews this option's new follow-up branch when open.
    const parentAsk = b ? Object.values(b.asks).find((a) => a.options.includes(parentOptionId)) : null;
    if (parentAsk && parentAsk.open) {
      setBsPreviewByAsk((prev) => ({ ...prev, [parentAsk.id]: parentOptionId }));
    }
    setBsSizes({});
  };

  const deleteCard = (c: Card) => {
    takeControl();
    setCtx(null);
    setPicked(null);
    void act({ op: "remove", ref_id: c.id }, `Removing ${ROLE_WORD[c.role].toLowerCase()} "${c.title}"`);
  };
  const dismissQuestion = async (qId: string) => {
    takeControl();
    setCtx(null);
    if (bsAddingOptionFor === qId) setBsAddingOptionFor(null);
    if (inBrainstorm) setBsSizes({});
    await act(dismissQuestionRequest(qId), "Dismissing decision");
  };
  const undismissQuestion = async (qId: string) => {
    takeControl();
    setCtx(null);
    if (inBrainstorm) setBsSizes({});
    await act(undismissQuestionRequest(qId), "Restoring decision");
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
    depLink?: FeatureDepLink;
    submitting: boolean;
    error: string | null;
    anchor?: { x: number; y: number };
  } | null>(null);
  const openCreateFeature = (preferredMilestoneId?: string, clientPt?: { x: number; y: number }, depLink?: FeatureDepLink) => {
    if (!plan || !goal) return;
    takeControl();
    setCtx(null);
    setMenu(null);
    setPickedArc(null);
    const defaults = featureCreateDefaults(plan, goalMilestones, { preferredMilestoneId, pickedId: picked, depLink });
    if (!defaults) {
      toast.error("Add a milestone first before creating a feature.", { duration: 4000 });
      return;
    }
    let anchor: { x: number; y: number } | undefined;
    if (clientPt && desk.current) {
      const r = desk.current.getBoundingClientRect();
      anchor = {
        x: Math.max(16, Math.min(clientPt.x - r.left - 160, r.width - 360)),
        y: Math.max(64, Math.min(clientPt.y - r.top + 14, r.height - 340)),
      };
    }
    setCreatingFeature({
      milestoneId: defaults.milestoneId,
      title: "",
      sequence: defaults.sequence,
      description: "",
      ...(depLink ? { depLink } : {}),
      submitting: false,
      error: null,
      ...(anchor ? { anchor } : {}),
    });
  };
  const submitCreateFeature = async () => {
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
    const depLink = creatingFeature.depLink;
    setCreatingFeature((prev) => (prev ? { ...prev, submitting: true, error: null } : null));
    const out = await act(addRequest(PLAN, "work", title, milestoneCard), `Adding feature "${title}"`);
    const id = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
    setCreatingFeature(null);
    if (id) {
      setPicked(id);
      if (seqRaw) void act({ op: "edit", ref_id: id, field: "sequence", value: seqRaw }, `Setting step ${seqRaw}`);
      if (desc) void act({ op: "edit", ref_id: id, field: "description", value: desc }, "Saving description");
      if (depLink) {
        if (depLink.kind === "dependent") {
          void act(addDepRequest(id, depLink.featureId), `Linking "${title}" after "${depLink.featureTitle}"`);
        } else {
          void act(addDepRequest(depLink.featureId, id), `Linking "${title}" before "${depLink.featureTitle}"`);
        }
      }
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

  // Interactive dependency arc selection (click an arc to highlight it, drag either endpoint to reassign, or reverse/remove it).
  const [pickedArc, setPickedArc] = useState<{ from: string; to: string; x: number; y: number } | null>(null);
  const [arcDrag, setArcDrag] = useState<{
    from: string;
    to: string;
    endpoint: ArcEndpoint;
    fixedWorld: Spot;
    pointerWorld: Spot;
    pointerClient: { x: number; y: number };
    hoverTargetId: string | null;
    check: ArcReassignCheck | null;
    eligibleIds: Set<string>;
  } | null>(null);
  useEffect(() => {
    if (!pickedArc) return;
    const away = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest(".sb-arc-pop, .sb-dep-handle, .sb-dep-hit")) return;
      setPickedArc(null);
    };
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
    eligibleIds: Set<string>;
  } | null>(null);
  const [seqDrag, setSeqDrag] = useState<{
    featureId: string;
    groupId: string;
    pointerClient: { x: number; y: number };
    target: SeqDropTarget | null;
    result: SeqDropResult | null;
  } | null>(null);
  const [msDrag, setMsDrag] = useState<{
    milestoneId: string;
    goalId: string;
    pointerClient: { x: number; y: number };
    target: MilestoneDropTarget | null;
    result: MilestoneDropResult | null;
    slotId: string | null;
    slots: MilestoneDropSlot[];
  } | null>(null);
  const suppressTileClick = useRef(false);
  const suppressCardClick = useRef(false);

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

    const eligibleIds = eligibleDepTargets(plan, sourceId, port);
    setDepDrag({
      sourceId,
      port,
      startWorld,
      pointerWorld: initialWorld,
      pointerClient: { x: e.clientX, y: e.clientY },
      hoverTargetId: null,
      check: null,
      eligibleIds,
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
        eligibleIds,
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

  const startArcEndpointDrag = (
    e: ReactPointerEvent<SVGGElement>,
    arc: { from: string; to: string; a: Spot; b: Spot },
    endpoint: ArcEndpoint,
  ) => {
    if (e.button !== 0 || !plan || !layout) return;
    e.stopPropagation();
    e.preventDefault();
    takeControl();
    setCtx(null);
    setMenu(null);
    const fixedWorld: Spot = endpoint === "from" ? arc.b : arc.a;
    const startHandleWorld: Spot = endpoint === "from" ? arc.a : arc.b;
    const initialWorld = clientToWorld(e.clientX, e.clientY) ?? startHandleWorld;
    const eligibleIds = eligibleArcTargets(plan, arc.from, arc.to, endpoint);
    let latestTargetId: string | null = null;
    let latestCheck: ArcReassignCheck | null = null;

    setArcDrag({
      from: arc.from,
      to: arc.to,
      endpoint,
      fixedWorld,
      pointerWorld: initialWorld,
      pointerClient: { x: e.clientX, y: e.clientY },
      hoverTargetId: null,
      check: null,
      eligibleIds,
    });

    const move = (ev: PointerEvent) => {
      const pw = clientToWorld(ev.clientX, ev.clientY) ?? startHandleWorld;
      const els = document.elementsFromPoint(ev.clientX, ev.clientY);
      const hitEl = els.find((el) => (el as HTMLElement).dataset?.["workId"]) as HTMLElement | undefined;
      const targetId = hitEl?.dataset["workId"] ?? null;
      const check = targetId ? validateArcReassign(plan, arc.from, arc.to, endpoint, targetId) : null;
      latestTargetId = targetId;
      latestCheck = check;
      let endWorld = pw;
      if (targetId && check?.ok && layout.spots[targetId]) {
        const ts = layout.spots[targetId]!;
        const tw = ts.w ?? TILE_W;
        const th = ts.h ?? TILE_H;
        endWorld = { x: endpoint === "from" ? ts.x + tw : ts.x, y: ts.y + th / 2 };
      }
      setArcDrag({
        from: arc.from,
        to: arc.to,
        endpoint,
        fixedWorld,
        pointerWorld: endWorld,
        pointerClient: { x: ev.clientX, y: ev.clientY },
        hoverTargetId: targetId,
        check,
        eligibleIds,
      });
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") end(false);
    };

    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
      setArcDrag(null);
      if (!commit || !latestTargetId || !latestCheck) return;
      if (latestCheck.ok) {
        if (latestCheck.unchanged) return;
        const { oldPrereqId, oldDependentId, newPrereqId, newDependentId } = latestCheck;
        const preTitle = plan.cards[newPrereqId]?.title ?? "feature";
        const depTitle = plan.cards[newDependentId]?.title ?? "feature";
        setPickedArc(null);
        void (async () => {
          const removed = await act(
            removeDepRequest(oldDependentId, oldPrereqId),
            `Reassigning link to "${preTitle}" → "${depTitle}"`,
          );
          if (!removed) return;
          const added = await act(
            addDepRequest(newDependentId, newPrereqId),
            `Linking "${preTitle}" → "${depTitle}"`,
          );
          if (!added) {
            await act(
              addDepRequest(oldDependentId, oldPrereqId),
              "Restoring previous dependency link",
            );
          }
        })();
      } else {
        toast.error(latestCheck.message, { duration: 4000 });
      }
    };
    const onUp = () => end(true);
    const onCancel = () => end(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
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
        } else {
          const msEl = els.find((el) => (el as HTMLElement).dataset?.["milestoneId"]) as HTMLElement | undefined;
          if (msEl?.dataset["milestoneId"]) {
            target = { kind: "milestone", groupId: msEl.dataset["milestoneId"] };
          } else {
            const plotEl = els.find((el) => (el as HTMLElement).dataset?.["dropPlotGroup"]) as HTMLElement | undefined;
            if (plotEl?.dataset["dropPlotGroup"]) {
              target = { kind: "milestone", groupId: plotEl.dataset["dropPlotGroup"] };
            }
          }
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

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        end(false);
      }
    };

    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown, true);
      setSeqDrag(null);
      if (moved) {
        window.setTimeout(() => {
          suppressTileClick.current = false;
        }, 0);
      }
      if (!commit || !moved || !latestTarget || !latestResult) return;
      if (latestResult.ok) {
        const moveTo = latestResult.moveToGroupId;
        const updates = latestResult.updates;
        if (moveTo || updates.length > 0) {
          void (async () => {
            if (moveTo) {
              const destTitle = plan.cards[moveTo]?.title ?? "milestone";
              const movedOk = await act(moveFeatureRequest(featureId, moveTo), `Moving "${card.title}" to "${destTitle}"`);
              if (!movedOk) return;
            }
            for (const u of updates) {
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
    window.addEventListener("keydown", onKeyDown, true);
  };

  const startMsDrag = (e: ReactPointerEvent<HTMLButtonElement>, milestoneId: string) => {
    if (e.button !== 0 || !plan || !layout || !goal) return;
    const card = plan.cards[milestoneId];
    if (!card || card.pencil || card.role !== "group" || milestoneId.startsWith("__pending_")) return;
    if (plan.parent[milestoneId] !== goal) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    let latestTarget: MilestoneDropTarget | null = null;
    let latestResult: MilestoneDropResult | null = null;
    let slots: MilestoneDropSlot[] = [];

    const move = (ev: PointerEvent) => {
      if (!moved) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        moved = true;
        suppressCardClick.current = true;
        takeControl();
        setCtx(null);
        setMenu(null);
        setPickedArc(null);
        slots = computeMilestoneDropSlots(plan, goal, layout, milestoneId);
      }
      const els = document.elementsFromPoint(ev.clientX, ev.clientY);
      let target: MilestoneDropTarget | null = null;
      let slotId: string | null = null;

      const msEl = els.find((el) => {
        const mid = (el as HTMLElement).dataset?.["milestoneId"];
        return mid && mid !== milestoneId;
      }) as HTMLElement | undefined;
      if (msEl?.dataset["milestoneId"]) {
        const rect = msEl.getBoundingClientRect();
        const position: "before" | "after" = ev.clientX - rect.left < rect.width / 2 ? "before" : "after";
        target = { kind: "milestone", targetId: msEl.dataset["milestoneId"], position };
      } else {
        const slotEl = els.find((el) => (el as HTMLElement).dataset?.["msSlotId"]) as HTMLElement | undefined;
        if (slotEl?.dataset["msSlotId"]) {
          slotId = slotEl.dataset["msSlotId"];
          const tr = slotEl.dataset["msSlotTrack"] ?? "";
          const tp = slotEl.dataset["msSlotParent"] ?? "";
          const isEnd = slotEl.dataset["msSlotEnd"] === "1";
          const idx = Number(slotEl.dataset["msSlotIndex"] ?? "0");
          target = isEnd
            ? { kind: "track_end", goalId: goal, track: tr, trackParent: tp }
            : { kind: "track_slot", goalId: goal, track: tr, trackParent: tp, index: idx };
        } else {
          const trackLabelEl = els.find((el) => (el as HTMLElement).dataset?.["trackDropTrack"] !== undefined) as HTMLElement | undefined;
          if (trackLabelEl) {
            target = {
              kind: "track_slot",
              goalId: goal,
              track: trackLabelEl.dataset["trackDropTrack"] ?? "",
              trackParent: trackLabelEl.dataset["trackDropParent"] ?? "",
              index: 0,
            };
          } else {
            const trackEndEl = els.find((el) => (el as HTMLElement).dataset?.["trackEndTrack"] !== undefined) as HTMLElement | undefined;
            if (trackEndEl) {
              target = {
                kind: "track_end",
                goalId: goal,
                track: trackEndEl.dataset["trackEndTrack"] ?? "",
                trackParent: trackEndEl.dataset["trackEndParent"] ?? "",
              };
            }
          }
        }
      }

      const result = target ? computeMilestoneDrop(plan, milestoneId, target) : null;
      latestTarget = target;
      latestResult = result;
      setMsDrag({
        milestoneId,
        goalId: goal,
        pointerClient: { x: ev.clientX, y: ev.clientY },
        target,
        result,
        slotId,
        slots,
      });
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        end(false);
      }
    };

    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown, true);
      setMsDrag(null);
      if (moved) {
        window.setTimeout(() => {
          suppressCardClick.current = false;
        }, 0);
      }
      if (!commit || !moved || !latestTarget || !latestResult) return;
      if (latestResult.ok) {
        const updates = latestResult.updates;
        if (updates.length > 0) {
          void (async () => {
            for (const u of updates) {
              const targetCard = plan.cards[u.refId];
              if (!targetCard) continue;
              if (u.track !== undefined) {
                await act(editRequest(PLAN, targetCard, { track: u.track }), `Updating "${targetCard.title}" track`);
              }
              if (u.trackParent !== undefined) {
                await act(editRequest(PLAN, targetCard, { track_parent: u.trackParent }), `Updating "${targetCard.title}" track branch`);
              }
              if (u.sequence !== undefined) {
                await act(editRequest(PLAN, targetCard, { sequence: String(u.sequence) }), `Reordering "${targetCard.title}"`);
              }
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
    window.addEventListener("keydown", onKeyDown, true);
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
    if (b?.asks[id]) openBrainstorm(id);
    else if (layout?.spots[id]) show(id);
    else open(id);
  };
  const askJamie = (text: string, opts?: { session?: string; about?: string; turnKey?: string }) => {
    takeControl();
    setCtx(null);
    setSheet(false);
    setChat(true);
    focusOverlay("jamie");
    setJamieAsk((a) => ({
      text,
      ...(opts?.session ? { session: opts.session } : {}),
      ...(opts?.about !== undefined ? { about: opts.about } : {}),
      ...(opts?.turnKey ? { turnKey: opts.turnKey } : {}),
      n: (a?.n ?? 0) + 1,
    }));
  };
  const startBrainstormTurn = (opts: {
    prompt: string;
    cardId: string | null;
    questionId: string | null;
    rootId: string | null;
    label: string;
    about?: string;
    session?: string;
  }) => {
    const session = opts.session ?? jamieThreadRef.current ?? newSession();
    const turnKey = `bs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const initialOptionCount = opts.questionId ? (b?.asks[opts.questionId]?.options.length ?? 0) : 0;
    setActiveBrainstorms((cur) =>
      addActiveBrainstorm(cur, {
        id: turnKey,
        session,
        cardId: opts.cardId,
        questionId: opts.questionId,
        rootId: opts.rootId,
        label: shortQuestionTitle(opts.label, 40),
        startedAt: Date.now(),
        initialOptionCount,
      }),
    );
    askJamie(opts.prompt, { session, ...(opts.about !== undefined ? { about: opts.about } : {}), turnKey });
  };
  const focusBrainstormChat = (turn: ActiveBrainstormTurn) => {
    takeControl();
    setMenu(null);
    setCtx(null);
    setSheet(false);
    setChat(true);
    focusOverlay("jamie");
    setJamieAsk((a) => ({ session: turn.session, n: (a?.n ?? 0) + 1 }));
  };
  const handleBrainstormTurnSettled = useCallback((turnKey: string) => {
    setActiveBrainstorms((cur) => removeActiveBrainstorm(cur, turnKey));
  }, []);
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
    setActiveBrainstorm(null);
    setBrainstormFilter(false);
    setOpenOverflow(null);
    setComposer(null);
    setPicked(null);
    setPickedClaimId(null);
    setClaimLinkPickerOpen(false);
    setDetailsTab("overview");
    setDetailsShowArch(false);
    setMenu(null);
    setTrace({ story: null, requirement: null });
    setBriefExpanded(false);
    setSheet(false);
  };
  const show = (id: string) => {
    setPickedClaimId(null);
    setClaimLinkPickerOpen(false);
    setPicked(id);
    setMenu(null);
    flyTo(id);
  };

  const activeBoardKey = useMemo(() => {
    if (inBrainstorm && activeBrainstorm) return boardKeyForBrainstorm(activeBrainstorm);
    if (goal) return boardKeyForGoal(goal);
    return null;
  }, [inBrainstorm, activeBrainstorm, goal]);

  const visibleClaimTargetBoxes = useMemo(() => {
    const out: Record<string, RectBox> = {};
    if (inBrainstorm && spatial) {
      for (const [id, n] of Object.entries(spatial.nodes)) {
        if (id.startsWith("__")) continue;
        out[id] = { x: n.x, y: n.y, w: n.w, h: n.h };
      }
      return out;
    }
    if (layout && plan) {
      for (const [id, s] of Object.entries(layout.spots)) {
        if (id.startsWith("__")) continue;
        const role = plan.cards[id]?.role;
        if (!role) continue;
        out[id] = {
          x: s.x,
          y: s.y,
          w: s.w ?? (role === "work" ? TILE_W : role === "group" ? GROUP_W : CARD_W),
          h: s.h ?? (role === "work" ? TILE_H : role === "group" ? 104 : 118),
        };
      }
      for (const pill of layout.brainstormPills) {
        out[pill.id] = { x: pill.x, y: pill.y, w: pill.w, h: pill.h };
      }
    }
    return out;
  }, [inBrainstorm, spatial, layout, plan]);

  const openCreateClaim = useCallback((draft: CreateClaimDraft) => {
    takeControl();
    setCtx(null);
    setMenu(null);
    setPickedArc(null);
    setCreateClaimDraft(draft);
  }, [takeControl]);

  const openCreateClaimAtViewportCenter = useCallback(
    (opts?: { aboutId?: string; aboutLabel?: string; anchor?: { x: number; y: number } }) => {
      if (!activeBoardKey) return;
      const d = desk.current;
      const c = cam.current;
      let worldX = 80;
      let worldY = -220;
      if (opts?.aboutId && visibleClaimTargetBoxes[opts.aboutId]) {
        const bBox = visibleClaimTargetBoxes[opts.aboutId]!;
        worldX = Math.round(bBox.x);
        worldY = Math.round(bBox.y - CLAIM_H - 36);
      } else if (d) {
        const r = sizeOf(d);
        worldX = Math.round((r.width / 2 - c.x) / c.z - CLAIM_W / 2);
        worldY = Math.round((r.height / 2 - c.y) / c.z - CLAIM_H / 2);
      }
      openCreateClaim({
        board: activeBoardKey,
        x: worldX,
        y: worldY,
        ...(opts?.aboutId ? { aboutId: opts.aboutId, aboutLabel: opts.aboutLabel } : {}),
        ...(opts?.anchor ? { anchor: opts.anchor } : {}),
      });
    },
    [activeBoardKey, visibleClaimTargetBoxes, openCreateClaim],
  );

  const chainNextClaim = useCallback(
    (claim: ClaimItem) => {
      const board = claim.board ?? activeBoardKey ?? (schematicView ? (schematicView.kind === "product" ? `product:${schematicView.id}` : `subsystem:${schematicView.id}`) : "");
      if (!board) return;
      const baseX = claim.x ?? 80;
      const baseY = claim.y ?? 180;
      const offsetY = claim.leadsTo.length * (CLAIM_H + 24);
      openCreateClaim({
        board,
        x: Math.round(baseX + CLAIM_W + 68),
        y: Math.round(baseY + offsetY),
        parentClaimId: claim.id,
        parentClaimText: claim.text,
      });
    },
    [activeBoardKey, schematicView, openCreateClaim],
  );

  const submitCreateClaim = useCallback(
    async (text: string) => {
      if (!createClaimDraft || creatingClaim) return;
      const draft = createClaimDraft;
      setCreatingClaim(true);
      try {
        const out = await act(
          addClaimRequest({
            text,
            board: draft.board,
            x: draft.x,
            y: draft.y,
            parentClaimId: draft.parentClaimId,
            aboutId: draft.aboutId,
          }),
          draft.parentClaimId ? "Chaining claim" : "Placing claim",
        );
        setCreateClaimDraft(null);
        const newId = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
        if (newId) {
          setPicked(null);
          setPickedClaimId(newId);
          setClaimLinkPickerOpen(false);
        }
      } finally {
        setCreatingClaim(false);
      }
    },
    [createClaimDraft, creatingClaim, act],
  );

  const deleteClaim = useCallback(
    (claim: ClaimItem) => {
      takeControl();
      setCtx(null);
      if (pickedClaimId === claim.id) {
        setPickedClaimId(null);
        setClaimLinkPickerOpen(false);
      }
      void act({ op: "remove", ref_id: claim.id }, `Removing claim "${claim.name}"`);
    },
    [takeControl, pickedClaimId, act],
  );

  const navigateToClaim = useCallback(
    (claimId: string) => {
      const cl = claims.byId[claimId];
      if (!cl) return;
      takeControl();
      setMenu(null);
      setPicked(null);
      setPickedClaimId(cl.id);
      setClaimLinkPickerOpen(false);
      const bKey = cl.board;
      if (bKey?.startsWith("product:")) {
        setSchematicReturn(null);
        setSchematicView({ kind: "product", id: bKey.slice("product:".length) });
        return;
      }
      if (bKey?.startsWith("subsystem:")) {
        setSchematicReturn(null);
        setSchematicView({ kind: "subsystem", id: bKey.slice("subsystem:".length) });
        return;
      }
      if (bKey?.startsWith("brainstorm:")) {
        setSchematicView(null);
        setSchematicReturn(null);
        openBrainstorm(bKey.slice("brainstorm:".length));
        setPicked(null);
        setPickedClaimId(cl.id);
        return;
      }
      if (bKey?.startsWith("goal:")) {
        const gId = bKey.slice("goal:".length);
        setSchematicView(null);
        setSchematicReturn(null);
        if (gId !== goal || inBrainstorm) {
          setWhere(gId);
          setActiveBrainstorm(null);
        }
        return;
      }
      // Fallback: jump to the first linked object's board if no explicit board was stored.
      const firstLink = cl.links[0];
      if (firstLink) {
        if (schematic?.productsById[firstLink.targetId]) {
          setSchematicView({ kind: "product", id: firstLink.targetId });
        } else if (schematic?.subsystemsById[firstLink.targetId]) {
          setSchematicView({ kind: "subsystem", id: firstLink.targetId });
        } else if (plan?.cards[firstLink.targetId]) {
          const g = plan.cards[firstLink.targetId]!.role === "goal" ? firstLink.targetId : goalOf(plan, firstLink.targetId);
          if (g) {
            setSchematicView(null);
            setWhere(g);
            setActiveBrainstorm(null);
          }
        }
      }
    },
    [claims, takeControl, goal, inBrainstorm, schematic, plan, openBrainstorm],
  );

  const navigateFromClaimTarget = useCallback(
    (targetId: string, _targetType: string) => {
      takeControl();
      setMenu(null);
      if (claims.byId[targetId]) {
        navigateToClaim(targetId);
        return;
      }
      if (schematic?.productsById[targetId]) {
        setPickedClaimId(null);
        setSchematicReturn(null);
        setSchematicView({ kind: "product", id: targetId });
        return;
      }
      if (schematic?.subsystemsById[targetId]) {
        setPickedClaimId(null);
        setSchematicReturn(null);
        setSchematicView({ kind: "subsystem", id: targetId });
        return;
      }
      setPickedClaimId(null);
      setSchematicView(null);
      setSchematicReturn(null);
      jumpTo(targetId);
    },
    [takeControl, claims, navigateToClaim, schematic],
  );
  /** Go to any card: open the board it is on, then bring it to the middle. */
  const pending = useRef<string | null>(null);
  /** Where a person came from when a link took them to another card: Back returns there. */
  const [trail, setTrail] = useState<string[]>([]);

  // Build a complete, serializable snapshot of the viewer's current canvas & UI state.
  buildViewSnapshotRef.current = () => {
    if (!plan) return null;
    const activeBs = inBrainstorm ? activeBrainstorm : null;
    const cKey = cameraKey(boardKey, activeBs);
    const nextCams = upsertCamera(camerasRef.current, cKey, cam.current);
    camerasRef.current = nextCams;
    return {
      version: CANVAS_VIEW_STATE_VERSION,
      board: boardKey,
      activeBrainstorm: activeBs,
      cameras: nextCams,
      picked: picked && !picked.startsWith("__pending_") ? picked : null,
      details: { tab: detailsTab, showArch: detailsShowArch },
      everything,
      brainstormFilter,
      showCrossArcs,
      openOverflow,
      openArtOverflow,
      brainstormPreviewByAsk: bsPreviewByAsk,
      whySheet: {
        open: sheet,
        story: trace.story,
        requirement: trace.requirement,
        briefExpanded,
      },
      jamie: {
        open: chat,
        thread: jamieThreadRef.current,
      },
      trail,
      overlayOrder,
      updatedAt: Date.now(),
    };
  };

  // Restore exact canvas & UI state once app state and live graph data are loaded (unless a deep link or live call overrides it).
  useEffect(() => {
    if (restoredViewRef.current || !savedViewLoaded || !plan) return;
    if (present || hasDeepLinkNavigation(toolInput)) {
      restoredViewRef.current = true;
      return;
    }
    const parsed = parseCanvasViewState(savedViewRaw);
    if (!parsed) {
      restoredViewRef.current = true;
      return;
    }
    if (parsed.activeBrainstorm && !b) return;
    if (parsed.whySheet.open && !why) return;

    const goalIds = new Set(plan.goals.filter((g) => !plan.cards[g]?.pencil));
    const cardRoles = new Map<string, "goal" | "group" | "work">();
    for (const c of Object.values(plan.cards)) {
      if (!c.pencil) cardRoles.set(c.id, c.role);
    }
    const requirementToStory = new Map<string, string | null>();
    if (why) {
      for (const [reqId, req] of Object.entries(why.requirements)) {
        requirementToStory.set(reqId, req.story ?? null);
      }
    }
    const liveIndex: LiveCanvasIndex = {
      goalIds,
      cardRoles,
      askIds: new Set(Object.keys(b?.asks ?? {})),
      choiceIds: new Set(Object.keys(b?.choices ?? {})),
      storiesByGoal: why?.byGoal ?? {},
      requirementToStory,
      overlayKeys: INITIAL_OVERLAY_ORDER,
    };

    const resolved = resolveCanvasViewState(parsed, liveIndex);
    restoredViewRef.current = true;
    camerasRef.current = resolved.cameras;
    lastSavedViewRef.current = parsed;

    if (resolved.savedMapCamera && resolved.board !== HOME) {
      savedMapCamRef.current = { goal: resolved.board, cam: { ...resolved.savedMapCamera } };
    }
    if (resolved.camera) {
      restoringCamRef.current = { ...resolved.camera };
      suppressRevealOnceRef.current = true;
      setRestoreTick((n) => n + 1);
    }
    if (resolved.openArtOverflow) {
      suppressArtOverflowClearRef.current = true;
    }

    setWhere(resolved.board);
    setActiveBrainstorm(resolved.activeBrainstorm);
    setPicked(resolved.picked);
    setDetailsTab(resolved.details.tab);
    setDetailsShowArch(resolved.details.showArch);
    setEverything(resolved.everything);
    setBrainstormFilter(resolved.brainstormFilter);
    setShowCrossArcs(resolved.showCrossArcs);
    setOpenOverflow(resolved.openOverflow);
    setOpenArtOverflow(resolved.openArtOverflow);
    setBsPreviewByAsk(resolved.brainstormPreviewByAsk);
    setSheet(resolved.whySheet.open);
    setTrace({ story: resolved.whySheet.story, requirement: resolved.whySheet.requirement });
    setBriefExpanded(resolved.whySheet.briefExpanded);
    setChat(resolved.jamie.open);
    if (resolved.jamie.thread) {
      jamieThreadRef.current = resolved.jamie.thread;
      setRestoredJamieThread(resolved.jamie.thread);
    }
    setTrail(resolved.trail);
    setOverlayOrder(resolved.overlayOrder as OverlayKey[]);
  }, [savedViewLoaded, savedViewRaw, plan, b, why, present, toolInput]);

  // Persist UI state changes (debounced briefly to batch multi-setter transitions).
  useEffect(() => {
    scheduleSaveView(150);
  }, [
    where,
    activeBrainstorm,
    picked,
    detailsTab,
    detailsShowArch,
    everything,
    brainstormFilter,
    showCrossArcs,
    openOverflow,
    openArtOverflow,
    bsPreviewByAsk,
    sheet,
    trace.story,
    trace.requirement,
    briefExpanded,
    chat,
    trail,
    overlayOrder,
    savedViewLoaded,
    scheduleSaveView,
  ]);

  // Flush any pending debounced camera/UI save when leaving or hiding the page.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flushViewState();
    };
    const onPageHide = () => flushViewState();
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onHide);
      flushViewState();
    };
  }, [flushViewState]);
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
    // A question (or option) drills into its single brainstorm's full-canvas spatial view.
    if (b?.asks[id] || b?.choices[id]) {
      openBrainstorm(id);
      return;
    }
    const card = plan.cards[id] ? id : null;
    if (!card) return;
    const g = plan.cards[id]!.role === "goal" ? id : goalOf(plan, id);
    // An initiative opens its own map; anything else is brought to the middle of the map it is on.
    if (g === id && !plan.cards[id]!.pencil) return open(id);
    if (inBrainstorm) {
      restoringMapCamRef.current = null;
      setActiveBrainstorm(null);
    }
    if (layout?.spots[id] && !inBrainstorm) return show(id);
    if (g && g !== goal) {
      pending.current = id;
      open(g);
      if (id === g) pending.current = null;
    } else {
      pending.current = id;
      setPicked(id);
    }
  };
  useEffect(() => {
    const id = pending.current;
    if (!inBrainstorm && id && layout?.spots[id]) {
      pending.current = null;
      setTimeout(() => show(id), 80);
    }
  }, [layout, inBrainstorm]);
  const openSubsystem = useCallback(
    (subId: string, highlightId?: string) => {
      const sub = schematic?.subsystemsById[subId];
      if (!sub) {
        setSchematicView({ kind: "subsystem", id: subId, highlightId });
        return;
      }
      if (sub.childIds.length > 0) {
        setSchematicView({ kind: "subsystem", id: subId, highlightId });
      } else if (sub.parentKind === "subsystem" && sub.parentId) {
        setSchematicView({ kind: "subsystem", id: sub.parentId, highlightId: subId });
      } else {
        setSchematicView({ kind: "subsystem", id: subId, highlightId });
      }
    },
    [schematic],
  );
  const pick = (h: Hit) => {
    takeControl();
    setMenu(null);
    if (h.kind === "claim") {
      navigateToClaim(h.id);
      return;
    }
    if (h.kind === "product") {
      setSchematicReturn(null);
      setSchematicView({ kind: "product", id: h.id });
      return;
    }
    if (h.kind === "subsystem") {
      setSchematicReturn(null);
      openSubsystem(h.id);
      return;
    }
    setSchematicView(null);
    setSchematicReturn(null);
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
    const w = why ? whyPlace(t!.id, why) : null;
    if (w) {
      if (w.goal !== goal) open(w.goal);
      setActiveBrainstorm(null);
      setSheet(true);
      setTrace({ story: w.story, requirement: w.requirement });
      return;
    }
    setSheet(false);
    goTo(t!.id);
  }, [presenter.target, autopilot]);

  /** Go to a card from the transcript or an inline canvas ref link: a story, requirement, or brief on its
   *  initiative's Why sheet, a brainstorm/question/option in its spatial view, anything else where goTo takes it. */
  const jumpTo = (ref: string) => {
    const w = why ? whyPlace(ref, why) : null;
    if (w) {
      if (w.goal !== goal) open(w.goal);
      setActiveBrainstorm(null);
      setTimeout(() => {
        setSheet(true);
        setTrace({ story: w.story, requirement: w.requirement });
        focusOverlay("why");
      }, 60);
      return;
    }
    if (b?.asks[ref] || b?.choices[ref]) {
      setSheet(false);
      openBrainstorm(ref);
      return;
    }
    const id = shownAs(ref, plan, b, why) ?? ref;
    setSheet(false);
    goTo(id);
  };
  useEffect(() => {
    if (jump) jumpTo(jump.id);
  }, [jump?.n]);

  const canvasRefs = useMemo(() => buildCanvasRefIndex(plan, b, why), [plan, b, why]);
  const openRefLatest = useRef<(id: string) => void>(() => {});
  openRefLatest.current = (targetId: string) => {
    takeControl();
    const here = picked ?? goal;
    if (here && here !== targetId) setTrail((t) => [...t.slice(-19), here]);
    jumpTo(targetId);
  };
  const openRef = useCallback((targetId: string) => {
    openRefLatest.current(targetId);
  }, []);
  const canvasRefsApi = useMemo(() => ({ refs: canvasRefs, openRef }), [canvasRefs, openRef]);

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
  // `ask` drills straight into that brainstorm's spatial view; `view: brainstorm` opens the initiative's first
  // brainstorm (or turns on the Brainstorms highlight if none exists yet).
  const linked = useRef<string | null>(null);
  useEffect(() => {
    const prodRef = toolInput?.["product"];
    const subRef = toolInput?.["subsystem"];
    const ref = prodRef ?? subRef ?? toolInput?.["ask"] ?? toolInput?.["at"] ?? toolInput?.["focus"] ?? toolInput?.["ref"] ?? toolInput?.["node"] ?? toolInput?.["canvas"] ?? toolInput?.["roadmap"];
    const view = toolInput?.["view"] ?? "";
    const key = ref ? `${ref}|${view}` : null;
    if (!ref || !key || linked.current === key || !plan) return;
    if (schematic) {
      const low = String(ref).toLowerCase();
      const matchedProduct = schematic.productsById[ref] ?? schematic.products.find((p) => p.name.toLowerCase() === low);
      if (matchedProduct && !subRef) {
        linked.current = key;
        setSchematicReturn(null);
        setSchematicView({ kind: "product", id: matchedProduct.id });
        return;
      }
      const matchedSub = schematic.subsystemsById[ref] ?? schematic.subsystems.find((s) => s.name.toLowerCase() === low);
      if (matchedSub) {
        linked.current = key;
        setSchematicReturn(null);
        openSubsystem(matchedSub.id);
        return;
      }
    }
    const byName = Object.values(plan.cards).find((c) => c.role === "goal" && c.title.toLowerCase() === String(ref).toLowerCase());
    if (!plan.cards[ref] && !byName && (!b || !why)) return;
    if (view === "brainstorm" && !b) return;
    linked.current = key;
    const targetId = plan.cards[ref] ? ref : (byName?.id ?? ref);
    if (view === "brainstorm" && b) {
      if (b.asks[targetId] || b.choices[targetId]) {
        openBrainstorm(targetId);
      } else {
        const g = plan.cards[targetId]?.role === "goal" ? targetId : goalOf(plan, targetId);
        if (g) {
          const list = asksIn(plan, b, g);
          if (list.length) openBrainstorm(list[0]!);
          else {
            open(g);
            setBrainstormFilter(true);
          }
        }
      }
      return;
    }
    jumpTo(targetId);
  }, [toolInput, plan, b, why, schematic, openSubsystem]);

  // New cards a job (or anyone else) wrote: a toast says so, with a way to go there. The first read is what was already there.
  // A burst of writes (a job writing a whole plan) is one toast that counts up, not one per read.
  const seen = useRef<Set<string> | null>(null);
  const burst = useRef<{ ids: string[]; until: number }>({ ids: [], until: 0 });
  useEffect(() => {
    if (!base) return;
    const ids = Object.keys(base.cards);
    const was = seen.current;
    seen.current = new Set(ids);
    if (!was || (present && autopilot)) return;
    const fresh = ids.filter((id) => !was.has(id) && id !== picked);
    const fresh2 = fresh.filter((id) => base.cards[id]?.by !== "person");
    if (!fresh2.length) return;
    const now = Date.now();
    const kept = now < burst.current.until ? burst.current.ids.filter((id) => base.cards[id]) : [];
    const theirs = [...kept, ...fresh2.filter((id) => !kept.includes(id))];
    burst.current = { ids: theirs, until: now + 15_000 };
    const first = theirs[0]!;
    const name = (id: string) => base.cards[id]?.title ?? "";
    const kind = base.cards[first] ? ROLE_WORD[base.cards[first]!.role].toLowerCase() : "card";
    toast(theirs.length === 1 ? `New ${kind} on the canvas` : `${theirs.length} new cards on the canvas`, {
      id: "new-cards",
      duration: 15_000,
      description: theirs.slice(0, 3).map(name).filter(Boolean).join(" · "),
      action: { label: "Show me", onClick: () => (takeControl(), goTo(first)) },
      onDismiss: () => {
        burst.current = { ids: [], until: 0 };
      },
    });
  }, [base]);

  // Completed brainstorm session popup: fires when an agent-authored brainstorm or new agent options land on the canvas,
  // summarizing the session and offering to move the canvas straight to the brainstorm.
  const [brainstormDone, setBrainstormDone] = useState<BrainstormDoneNotice | null>(null);
  const bsSnapRef = useRef<BrainstormSnapshot | null>(null);
  useEffect(() => {
    if (!b) return;
    const prev = bsSnapRef.current;
    bsSnapRef.current = snapshotBrainstorms(b);
    if (!prev || (present && autopilot)) return;
    const completed = detectCompletedBrainstorms(prev, b);
    if (!completed.length) return;
    const top = completed[0]!;
    const rootAsk = b.asks[top.rootId];
    if (!rootAsk) return;
    const sum = brainstormSummary(b, top.rootId);
    const aboutTitle = rootAsk.about ? (base?.cards[rootAsk.about]?.title ?? null) : null;
    focusOverlay("brainstorm-done");
    setBrainstormDone((cur) => ({
      rootId: top.rootId,
      question: rootAsk.text,
      aboutTitle,
      newOptions: cur?.rootId === top.rootId ? cur.newOptions + top.newOptions : top.newOptions,
      totalOptions: sum.optionCount,
      openDecisions: sum.openDecisions,
      alreadyViewing: inBrainstorm && activeBrainstorm === top.rootId,
    }));
  }, [b, base, present, autopilot, inBrainstorm, activeBrainstorm, focusOverlay]);

  const center = () => {
    const r = desk.current?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: 0, y: 0 };
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        takeControl();
        setMenu((m) => (m === "boards" ? null : "boards"));
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable || t.closest("[contenteditable='true']"))) return;
      if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === "/" && !composer && !creatingFeature) {
        e.preventDefault();
        takeControl();
        setMenu("boards");
        return;
      }
      if (menu !== "boards" && !composer && !creatingFeature) {
        const zoomCmd = canvasZoomShortcut(e);
        if (zoomCmd) {
          e.preventDefault();
          takeControl();
          if (zoomCmd === "in") zoomAt(1.25, center().x, center().y);
          else if (zoomCmd === "out") zoomAt(0.8, center().x, center().y);
          else fit(true);
          return;
        }
      }
      if (e.key !== "Escape") return;
      if (createClaimDraft) setCreateClaimDraft(null);
      else if (brainstormDone) setBrainstormDone(null);
      else if (composer) setComposer(null);
      else if (openOverflow) setOpenOverflow(null);
      else if (menu) setMenu(null);
      else if (bsAddingOptionFor || bsAddingFollowFor) {
        setBsAddingOptionFor(null);
        setBsAddingFollowFor(null);
      } else if (pickedClaimId) {
        setPickedClaimId(null);
        setClaimLinkPickerOpen(false);
      } else if (inBrainstorm) {
        backToMap();
      } else if (picked) setPicked(null);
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
    (window as unknown as { __boardDebug?: unknown }).__boardDebug = () => {
      const jt = document.querySelector<HTMLElement>('[data-testid="jamie-embed"], [data-testid="ic-jamie-thread"]');
      return {
      board: boardKey,
      mode: inBrainstorm ? "brainstorm" : "map",
      activeBrainstorm: inBrainstorm ? activeBrainstorm : null,
      jamieOpen: chat,
      jamieScroll: jt
        ? {
            scrollTop: Math.round(jt.scrollTop),
            scrollHeight: jt.scrollHeight,
            clientHeight: jt.clientHeight,
            distanceFromBottom: Math.max(0, Math.round(jt.scrollHeight - jt.scrollTop - jt.clientHeight)),
          }
        : null,
      brainstormDone: brainstormDone ? { rootId: brainstormDone.rootId, question: brainstormDone.question } : null,
      brainstormFilter,
      autopilot,
      camera: cam.current,
      topbar: {
        ...topBarLayout,
        topBottom: topbarRef.current ? Math.ceil(topbarRef.current.offsetTop + topbarRef.current.offsetHeight) : null,
        hasRightBar: !!rightBarRef.current,
      },
      cards: layout ? Object.keys(layout.spots).length : 0,
      roads: layout?.roads.length ?? 0,
      plots: layout?.plots.map((p) => p.state) ?? [],
      miniRoadPlots: layout?.plots.filter((p) => p.miniRoad).length ?? 0,
      depArcs: layout?.depArcs.length ?? 0,
      crossArcs: layout?.depArcs.filter((a) => a.cross).length ?? 0,
      pickedArc: pickedArc ? { from: pickedArc.from, to: pickedArc.to } : null,
      arcDrag: arcDrag
        ? {
            from: arcDrag.from,
            to: arcDrag.to,
            endpoint: arcDrag.endpoint,
            hoverTargetId: arcDrag.hoverTargetId,
            eligibleCount: arcDrag.eligibleIds.size,
          }
        : null,
      brainstormPills: layout?.brainstormPills.length ?? 0,
      overflowPills: layout?.overflowPills.length ?? 0,
      artifactPills: layout?.artifactPills.length ?? 0,
      artifactOverflowPills: layout?.artifactOverflowPills.length ?? 0,
      previewOpen: !!previewArtifact,
      lineageArcs: layout?.lineageArcs.length ?? 0,
      waiting: plan && goal ? Object.keys(layout?.spots ?? {}).filter((id) => isWaiting(plan, id)).length : 0,
      picked,
      claims: claims.list.length,
      pickedClaim: pickedClaimId,
      pencils: plan ? Object.values(plan.cards).filter((c) => c.pencil).length : 0,
      working: [...working.keys()],
      recentInitiatives: recentGoals,
      heroTriad: !goal && plan ? { heroId: heroFocusId ?? topThree[0]?.id ?? null, ids: topThree.map((t) => t.id) } : null,
      overlays: { order: overlayOrder, menuZ: zOf("menu"), jamieZ: zOf("jamie") },
      viewState: {
        restored: restoredViewRef.current,
        cameraKey: cameraKey(boardKey, inBrainstorm ? activeBrainstorm : null),
        savedCameraCount: Object.keys(camerasRef.current).length,
        detailsTab,
        detailsShowArch,
        everything,
        showCrossArcs,
        openOverflow,
        openArtOverflow,
        whyOpen: sheet,
        briefExpanded,
        trace,
      },
      brainstorm: spatial
        ? {
            rootId: spatial.rootId,
            nodes: spatial.order.length,
            decisions: spatial.trace.decisions.length,
            openCount: spatial.trace.openCount,
            allChosen: spatial.trace.allChosen,
            candidateFeatures: spatial.trace.candidateFeatures.length,
            producedCards: spatial.trace.producedCards.length,
            box: spatial.box,
          }
        : null,
      };
    };
  });
  const pickedCard = !inBrainstorm && plan && picked ? plan.cards[picked] : undefined;
  const cardWork = useCardWork(base, pickedCard && !pickedCard.pencil ? pickedCard.id : null).data;
  const pickedAsk = b && picked ? b.asks[picked] : inBrainstorm && activeBrainstorm && b ? b.asks[activeBrainstorm] : undefined;
  const pickedChoice = b && picked ? b.choices[picked] : undefined;
  // Tracing: with the Why sheet open, what is picked on it lights the work that answers it; picking
  // work on the map lights what it is for instead.
  const tracing = sheet && !!goal && !!why && !inBrainstorm;
  useEffect(() => {
    if (menu) focusOverlay("menu");
  }, [menu, focusOverlay]);
  useEffect(() => {
    if (chat) focusOverlay("jamie");
  }, [chat, jamieAsk?.n, focusJob?.n, focusOverlay]);
  useEffect(() => {
    if (tracing) focusOverlay("why");
  }, [tracing, focusOverlay]);
  useEffect(() => {
    if (pickedCard) focusOverlay("detail");
  }, [pickedCard?.id, focusOverlay]);
  useEffect(() => {
    if (ctx) focusOverlay("ctx");
  }, [ctx, focusOverlay]);
  useEffect(() => {
    if (creatingFeature) focusOverlay("create");
  }, [creatingFeature, focusOverlay]);
  useEffect(() => {
    if (pickedArc) focusOverlay("arc");
  }, [pickedArc, focusOverlay]);
  useEffect(() => {
    if (composer) focusOverlay("composer");
  }, [composer, focusOverlay]);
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
  const openHere = goal && b ? shelf.filter((id) => brainstormSummary(b, id).open) : [];
  const openTotal = goal ? openHere.length : Object.values(openAsks).reduce((n, k) => n + k, 0);
  const planWaiting = proposals?.records.filter((r) => proposalAbout.has(r.id)) ?? [];
  const needs = planWaiting.length + openTotal;
  // Active brainstorm filter / hover highlight sets on the unified map.
  const bsFilterActive = !inBrainstorm && !!goal && brainstormFilter && shelf.length > 0;
  const hoveredBsIds = useMemo(() => {
    const out = new Set<string>();
    if (hoveredBs) out.add(hoveredBs);
    if (hovered && b?.producedBy?.[hovered]) {
      for (const bid of b.producedBy[hovered]!) out.add(bid);
    }
    return out;
  }, [hoveredBs, hovered, b]);
  const bsConnectedCards = useMemo(() => {
    const out = new Set<string>();
    if (!layout) return out;
    for (const arc of layout.lineageArcs) {
      if (bsFilterActive || hoveredBsIds.has(arc.brainstormId)) {
        out.add(arc.targetId);
      }
    }
    if (bsFilterActive && b) {
      for (const qid of shelf) {
        const ab = b.asks[qid]?.about;
        if (ab) out.add(ab);
        for (const tid of b.asks[qid]?.produced ?? []) out.add(tid);
      }
    }
    return out;
  }, [layout, bsFilterActive, hoveredBsIds, b, shelf]);

  // What Jamie is told the person is looking at, with ids it can act on.
  const name = (id: string) => `the ${ROLE_WORD[plan!.cards[id]!.role].toLowerCase()} "${plan!.cards[id]!.title}" (ref_id ${id})`;
  const activeBsRoot = inBrainstorm && activeBrainstorm && b ? b.asks[activeBrainstorm] : undefined;
  const bsContextAsk = pickedAsk ?? activeBsRoot;
  const bsRootAbout = activeBsRoot?.about ?? (bsContextAsk ? b?.asks[asksAbove(b, bsContextAsk.id)[0] ?? bsContextAsk.id]?.about : null) ?? null;
  const subject = pickedCard && !pickedCard.pencil ? pickedCard.id : bsRootAbout && plan?.cards[bsRootAbout] ? bsRootAbout : null;
  const canvasJob = `Plan changes and brainstorms on these cards are a Canvas Planning job, written with the \`stadeum/canvas/canvas\` workflow (a brainstorm about a card is a Question about its ref_id).`;
  const schematicProd =
    schematicView && schematic
      ? schematicView.kind === "product"
        ? schematic.productsById[schematicView.id] ?? null
        : (schematic.products.find((p) => p.subsystemIds.includes(schematicView.id)) ?? null)
      : null;
  const schematicSub =
    schematicView?.kind === "subsystem" && schematic
      ? (schematic.subsystemsById[schematicView.id] ?? null)
      : null;
  const about = schematicSub
    ? `On the Infinite Canvas: viewing subsystem "${schematicSub.name}" (ref_id ${schematicSub.id})${schematicProd ? ` in product "${schematicProd.name}" (ref_id ${schematicProd.id})` : ""} on the schematic view. "This" and "it" mean the subsystem ${schematicSub.id}. ${canvasJob}`
    : schematicProd
      ? `On the Infinite Canvas: viewing product "${schematicProd.name}" (ref_id ${schematicProd.id}) on the product schematic view. "This" and "it" mean the product ${schematicProd.id}. ${canvasJob}`
      : !plan
        ? `On the Infinite Canvas: on the map of every initiative, nothing picked. ${canvasJob}`
        : `On the Infinite Canvas: ${
            [
              pickedChoice
                ? `looking at brainstorm option "${pickedChoice.text}" (ref_id ${pickedChoice.id})${activeBsRoot ? ` in brainstorm "${activeBsRoot.text}" (root ref_id ${activeBsRoot.id})` : ""}${subject ? ` about ${name(subject)}` : ""}`
                : bsContextAsk
                  ? `looking at the brainstorm question "${bsContextAsk.text}" (ref_id ${bsContextAsk.id})${activeBsRoot && activeBsRoot.id !== bsContextAsk.id ? ` (root ref_id ${activeBsRoot.id})` : ""}${subject ? ` about ${name(subject)}` : ""}`
                  : subject
                    ? `looking at ${name(subject)}`
                    : "",
              goal && goal !== subject ? `in ${name(goal)}` : !goal && !subject ? "on the map of every initiative, nothing picked" : "",
            ]
              .filter(Boolean)
              .join(", ")
          }. "This" and "it" mean ${pickedChoice ? `the option ${pickedChoice.id}` : bsContextAsk ? `the question ${bsContextAsk.id}` : subject ? `ref_id ${subject}` : "nothing in particular"}. ${canvasJob}`;
  const subjectTitle = schematicSub
    ? schematicSub.name
    : schematicProd
      ? schematicProd.name
      : pickedChoice
        ? pickedChoice.text
        : bsContextAsk
          ? bsContextAsk.text
          : pickedCard
            ? pickedCard.title
            : null;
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

  const hasCrossLinks = !inBrainstorm && !!goal && !!layout?.depArcs.some((a) => a.cross);
  const hasBrainstormsFilter = !inBrainstorm && !!goal && shelf.length > 0;
  const hasBsStatus = !!(inBrainstorm && spatial);
  const rightItems: ReactNode[] = [];
  if (goal && activeBoardKey) {
    rightItems.push(
      <button
        key="add-claim"
        type="button"
        className="sb-btn cl-topbar-btn"
        data-testid="ic-add-claim-btn"
        title="Place a Claim anywhere on this canvas"
        onClick={(e) =>
          openCreateClaimAtViewportCenter({
            anchor: {
              x: Math.max(16, Math.min(e.clientX - 180, window.innerWidth - 360)),
              y: Math.max(64, e.clientY + 12),
            },
          })
        }
      >
        <Diamond size={12} />
        + Claim
      </button>,
    );
  }
  if (present) {
    rightItems.push(
      <button
        key="autopilot"
        type="button"
        className="sb-btn sb-autopilot"
        data-testid="ic-autopilot"
        aria-pressed={autopilot}
        title={autopilot ? "Autopilot is on — Jamie steers the view as updates land. Pan or navigate to take over." : "Autopilot is off — you're in control. Jamie's updates still land offscreen. Click to follow Jamie again."}
        onClick={() => onAutopilot(!autopilot)}
      >
        <i className="sb-autopilot-dot" aria-hidden="true" />
        Autopilot
      </button>,
    );
  }
  if (hasBsStatus) {
    rightItems.push(
      <span
        key="bs-status"
        className={`bs-status-pill${spatial!.trace.dismissed ? " is-dismissed" : spatial!.trace.openCount > 0 ? " is-open" : " is-done"}`}
        data-testid="ic-bs-status-pill"
      >
        <i className={`sb-dot ${spatial!.trace.dismissed ? "sb-s-idle" : spatial!.trace.openCount > 0 ? "sb-s-block" : "sb-s-done"}`} aria-hidden="true" />
        {spatial!.trace.dismissed
          ? "Dismissed"
          : spatial!.trace.openCount > 0
            ? `${spatial!.trace.openCount} open decision${spatial!.trace.openCount === 1 ? "" : "s"}`
            : spatial!.trace.producedCards.length > 0
              ? `Decided · ${spatial!.trace.producedCards.length} on map`
              : "Decided"}
      </span>,
    );
  } else {
    if (hasBrainstormsFilter) {
      rightItems.push(
        <button
          key="brainstorms"
          type="button"
          className="sb-btn bs-filter-btn"
          aria-pressed={brainstormFilter}
          data-testid="ic-brainstorms-filter"
          title={brainstormFilter ? "Show all cards normally" : "Highlight brainstorm pills, lineage arcs, and the features they produced"}
          onClick={() => (takeControl(), setBrainstormFilter((v) => !v))}
        >
          <span>Brainstorms</span>
          <b className="bs-filter-count">{shelf.length}</b>
        </button>,
      );
    }
    if (hasCrossLinks) {
      rightItems.push(
        <button
          key="cross-links"
          type="button"
          className="sb-btn sb-quietbtn"
          aria-pressed={showCrossArcs}
          data-testid="ic-cross-links-toggle"
          title={showCrossArcs ? "Hide cross-milestone arcs until hovered or selected" : "Show all cross-milestone dependency arcs"}
          onClick={() => (takeControl(), setShowCrossArcs((v) => !v))}
        >
          Cross-links
        </button>,
      );
    }
  }
  const rightCount = rightItems.length;

  // Measure actual top-bar chrome widths so the left bar never crushes into a narrow vertical sliver:
  // when space tightens, it drops cleanly onto Row 2 at full width and updates --sb-top-b / --sb-left-x.
  useLayoutEffect(() => {
    const d = desk.current;
    const tb = topbarRef.current;
    const lb = leftBarRef.current;
    if (!d || !tb || !lb) return;

    const measureLeftNatural = (): number => {
      const barW = tb.clientWidth;
      const whereCap = barW <= 696 ? 180 : 240;
      let total = 8; // 4px horizontal padding each side
      const kids = [...lb.children] as HTMLElement[];
      for (let i = 0; i < kids.length; i++) {
        const el = kids[i]!;
        if (i > 0) total += 2;
        if (el.classList.contains("sb-sep")) {
          total += 9; // 1px divider + 4px margins (invariant even when hidden by .is-wrapped)
        } else if (el.classList.contains("sb-where")) {
          const span = el.querySelector<HTMLElement>("span");
          const cs = getComputedStyle(el);
          const extra =
            (parseFloat(cs.paddingLeft) || 0) +
            (parseFloat(cs.paddingRight) || 0) +
            (parseFloat(cs.columnGap || cs.gap) || 6) +
            10;
          const natural = span ? Math.ceil(span.scrollWidth + extra) : Math.max(el.offsetWidth, el.scrollWidth);
          total += Math.min(whereCap, Math.max(el.offsetWidth, natural));
        } else {
          total += Math.max(el.offsetWidth, el.scrollWidth);
        }
      }
      return Math.ceil(total);
    };

    const sync = () => {
      const barWidth = tb.clientWidth;
      if (!barWidth) return;
      const swEl = switchSpacerRef.current;
      const switchWidth = swEl && getComputedStyle(swEl).display !== "none" ? Math.ceil(swEl.offsetWidth) : 0;
      const rb = rightBarRef.current;
      const rightWidth = rb ? Math.ceil(Math.max(rb.offsetWidth, rb.scrollWidth)) : 0;
      const leftNaturalWidth = measureLeftNatural();
      const next = computeTopBarLayout({
        barWidth,
        switchWidth,
        leftNaturalWidth,
        rightWidth,
        leftTruncates: inBrainstorm,
      });
      setTopBarLayout((prev) =>
        prev.stacked === next.stacked && prev.wrapped === next.wrapped && prev.rightStacked === next.rightStacked
          ? prev
          : next,
      );
      d.style.setProperty("--sb-top-b", `${Math.ceil(tb.offsetTop + tb.offsetHeight)}px`);
      d.style.setProperty("--sb-left-x", `${Math.round(tb.offsetLeft + lb.offsetLeft)}px`);
    };

    sync();
    document.fonts?.ready?.then(sync);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(sync);
    ro.observe(tb);
    if (switchSpacerRef.current) ro.observe(switchSpacerRef.current);
    if (rightBarRef.current) ro.observe(rightBarRef.current);
    return () => ro.disconnect();
  }, [
    inBrainstorm,
    goal,
    plan ? plan.cards[goal ?? ""]?.title : "",
    activeBsRoot?.text,
    needs,
    openTotal,
    live.length,
    working.size,
    rightCount,
    spatial?.trace.openCount,
    spatial?.trace.producedCards.length,
    shelf.length,
  ]);

  useLayoutEffect(() => {
    const d = desk.current;
    const tb = topbarRef.current;
    const lb = leftBarRef.current;
    if (!d || !tb || !lb) return;
    d.style.setProperty("--sb-top-b", `${Math.ceil(tb.offsetTop + tb.offsetHeight)}px`);
    d.style.setProperty("--sb-left-x", `${Math.round(tb.offsetLeft + lb.offsetLeft)}px`);
  }, [topBarLayout, inBrainstorm, rightCount]);

  return (
    <CanvasRefsContext.Provider value={canvasRefsApi}>
    <div
      className={`sb${present ? " sb-present" : ""}${!goal && plan ? " sb-home" : ""}${seqDrag || msDrag || arcDrag ? " sb-reordering" : ""}`}
      ref={desk}
      onPointerDown={onDown}
      onDoubleClick={onDeskDoubleClick}
      onContextMenu={onContext}
      // The camera is the only way the desk moves: focusing a card off screen must not scroll it under the camera.
      onScroll={(e) => {
        if (e.target !== e.currentTarget) return;
        e.currentTarget.scrollTop = 0;
        e.currentTarget.scrollLeft = 0;
      }}
    >
      {present && chat && <div className="sb-present-line" style={{ left: `calc(50% + ${inset / 2}px)` }}>{presenter.line ?? "Taking notes"}</div>}
      {!goal && plan ? (
        !homeReady ? (
          <div className="ht-stage" data-testid="ic-hero-loading" style={inset ? { paddingLeft: inset + 28 } : undefined} />
        ) : (
        <HeroTriad
          items={topThree}
          inset={inset}
          contributorsByGoal={contributorsByCard}
          ownersByGoal={schematic?.ownersByInitiative}
          onOpenInitiative={(id) => {
            takeControl();
            setMenu(null);
            open(id);
          }}
          onOpenQuestion={(qid) => {
            takeControl();
            setMenu(null);
            openBrainstorm(qid);
          }}
          onDismissQuestion={(qid) => void dismissQuestion(qid)}
          onAskJamie={(goalId, prompt) => {
            askJamie(prompt, { about: goalId });
          }}
          onCreateInitiative={(pt) => void addCard("goal", undefined, pt)}
          onFocusChange={setHeroFocusId}
        />
        )
      ) : (
      <div className={`sb-world${dimmed ? " sb-trace" : ""}${bsFilterActive ? " sb-bs-filter" : ""}`} ref={world} onTransitionEnd={drawThreads}>
        {inBrainstorm && spatial && plan && b && goal ? (
          <BrainstormView
            layout={spatial}
            plan={plan}
            b={b}
            goal={goal}
            picked={picked}
            addingOptionFor={bsAddingOptionFor}
            addingFollowFor={bsAddingFollowFor}
            brainstormingFor={brainstormingFor}
            act={act}
            onSelectNode={(id) => {
              takeControl();
              setPicked(id);
            }}
            onPreviewBranch={(askId, optId) => {
              takeControl();
              setBsPreviewByAsk((prev) => ({ ...prev, [askId]: optId }));
              setBsSizes({});
            }}
            onStartAddOption={(askId) => {
              takeControl();
              setBsAddingFollowFor(null);
              setBsAddingOptionFor(askId);
            }}
            onStartAddFollow={(optId) => {
              takeControl();
              setBsAddingOptionFor(null);
              setBsAddingFollowFor(optId);
            }}
            onAddedOption={handleAddedOption}
            onAddedFollow={handleAddedFollow}
            onAskJamie={(nodeId, prompt) => {
              setPicked(nodeId);
              const askNode = b?.asks[nodeId];
              const rootId = b ? rootOfAsk(b, nodeId) : nodeId;
              const rootAsk = b?.asks[rootId];
              const aboutId = rootAsk?.about ?? goal;
              const aboutCard = aboutId && plan?.cards[aboutId]
                ? { id: aboutId, title: plan.cards[aboutId]!.title, role: plan.cards[aboutId]!.role }
                : null;
              const initiative = goal && plan?.cards[goal] ? { id: goal, title: plan.cards[goal]!.title } : null;
              const turn = askNode
                ? brainstormStartJamieTurn({ questionId: askNode.id, questionText: askNode.text, rootId, aboutCard, initiative })
                : null;
              startBrainstormTurn({
                prompt: turn?.prompt ?? prompt,
                cardId: aboutId ?? null,
                questionId: nodeId,
                rootId,
                label: askNode?.text ?? aboutCard?.title ?? "Brainstorm",
                ...(turn ? { about: turn.about } : {}),
              });
            }}
            onFocusBrainstormChat={(questionId) => {
              const turn = activeBrainstormForQuestion(activeBrainstorms, questionId);
              if (turn) focusBrainstormChat(turn);
              else {
                takeControl();
                setSheet(false);
                setChat(true);
                focusOverlay("jamie");
              }
            }}
            onDismissQuestion={dismissQuestion}
            onUndismissQuestion={undismissQuestion}
            onJumpToMapCard={(cardId) => backToMap(cardId)}
            onMerged={({ milestoneId, featureIds, label }) => {
              setBsSizes({});
              const focusId = featureIds[0] ?? (milestoneId && milestoneId !== "__new__" ? milestoneId : undefined);
              const highlight = featureIds.length ? featureIds : focusId ? [focusId] : [];
              backToMap(focusId, highlight);
              toast.success(label, { duration: 6_000 });
            }}
            onSizes={(s) => setBsSizes((was) => ({ ...was, ...s }))}
          />
        ) : plan && layout && (
          <>
            {layout.rings.map((r, i) => (
              <div key={i} className="sb-ring" style={{ left: -r.rx, top: -r.ry, width: r.rx * 2, height: r.ry * 2 }} />
            ))}
            {layout.plots.map((p, i) => {
              const isOtherMsPlot = !!seqDrag && !!p.groupId && p.groupId !== seqDrag.groupId && plan.cards[p.groupId]?.role === "group";
              const isPlotHover = isOtherMsPlot && seqDrag!.target?.kind === "milestone" && seqDrag!.target.groupId === p.groupId;
              return (
                <div
                  key={i}
                  data-drop-plot-group={p.groupId && plan.cards[p.groupId]?.role === "group" ? p.groupId : undefined}
                  className={`sb-plot sb-plot-${p.state}${p.miniRoad ? " sb-plot-mini" : ""}${isOtherMsPlot ? " sb-plot-drop-target" : ""}${isPlotHover ? " sb-plot-drop-on" : ""}`}
                  style={{ left: p.x, top: p.y, width: p.w, height: p.h }}
                />
              );
            })}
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
                <path key={i} className={`sb-road-${r.kind}`} d={r.d ?? `M${r.a.x},${r.a.y} L${r.b.x},${r.b.y}`} />
              ))}
            </svg>
            {layout.trackLabels.map((tl) => {
              const isEditing = editingTrack?.label.id === tl.id;
              const isTrackDrop = !!msDrag && !isEditing;
              const isTrackHover =
                isTrackDrop &&
                msDrag!.target?.kind === "track_slot" &&
                msDrag!.slotId === null &&
                msDrag!.target.track === tl.track &&
                msDrag!.target.trackParent === tl.parentId;
              return (
                <div
                  key={tl.id}
                  className={`sb-track-label${isEditing ? " sb-track-label-editing" : ""}${isTrackDrop ? " sb-track-label-drop" : ""}${isTrackHover ? (msDrag!.result?.ok ? " sb-track-label-drop-on" : " sb-track-label-drop-bad") : ""}`}
                  data-testid="ic-track-label"
                  data-track-name={tl.text}
                  data-track-drop-track={tl.track}
                  data-track-drop-parent={tl.parentId}
                  style={{ left: tl.x, top: tl.y }}
                  onPointerDown={(ev) => ev.stopPropagation()}
                  onClick={(ev) => ev.stopPropagation()}
                >
                  {isEditing ? (
                    <input
                      type="text"
                      autoFocus
                      className="sb-track-label-input"
                      aria-label="Track name"
                      value={editingTrack.draft}
                      onChange={(e) => setEditingTrack((prev) => (prev ? { ...prev, draft: e.target.value } : null))}
                      onBlur={() => void commitTrackRename()}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void commitTrackRename();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          setEditingTrack(null);
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="sb-track-label-btn"
                      title="Click to rename track"
                      onClick={() => {
                        takeControl();
                        setEditingTrack({ label: tl, draft: tl.track });
                      }}
                    >
                      {tl.text || "Name track"}
                    </button>
                  )}
                </div>
              );
            })}
            {goal && plan.cards[goal] && !plan.cards[goal]!.pencil && layout.trackAddSpots.map((ta) => (
              <button
                key={ta.id}
                type="button"
                data-id={ta.id}
                data-testid="ic-add-track-milestone-node"
                data-track-end-track={ta.track}
                data-track-end-parent={ta.parentId}
                className="sb-add-ms-node"
                style={{ left: ta.x, top: ta.y, width: ta.w, height: ta.h }}
                title={ta.track ? `Add a milestone to "${ta.track}"` : "Add a milestone to this track"}
                onClick={() => void addMilestoneOnTrack(ta.track, ta.parentId)}
              >
                + Add milestone
              </button>
            ))}
            {seqDrag && layout.plots.map((plot) => {
              if (!plot.groupId || plan.cards[plot.groupId]?.role !== "group") return null;
              const gid = plot.groupId;
              const stages = layout.stageLabels.filter((l) => l.groupId === gid && typeof l.step === "number");
              const isOwn = gid === seqDrag.groupId;
              if (!isOwn && stages.length === 0) return null;
              const nextStep = stages.length > 0 ? Math.max(...stages.map((l) => l.step!)) + 1 : 2;
              return (
                <div key={`stage-drops-${gid}`} className="sb-stage-drop-group">
                  {stages.map((l) => {
                    const active = seqDrag.target?.kind === "stage" && seqDrag.target.groupId === gid && seqDrag.target.step === l.step;
                    return (
                      <div
                        key={`drop-${gid}-${l.step}`}
                        className={`sb-stage-drop${active ? " sb-stage-drop-on" : ""}`}
                        data-seq-stage-group={gid}
                        data-seq-stage-step={l.step}
                        style={{ left: l.x - 6, top: plot.y + 6, width: l.w + 12, height: plot.h - 12 }}
                      />
                    );
                  })}
                  <div
                    className={`sb-stage-drop sb-stage-drop-new${seqDrag.target?.kind === "stage" && seqDrag.target.groupId === gid && seqDrag.target.step === nextStep ? " sb-stage-drop-on" : ""}`}
                    data-seq-stage-group={gid}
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
                </div>
              );
            })}
            {msDrag && msDrag.slots.map((slot) => {
              const active = msDrag.slotId === slot.id;
              const cls = `sb-ms-slot${slot.isEnd ? " sb-ms-slot-end" : ""}${active ? (slot.valid ? " sb-ms-slot-on" : " sb-ms-slot-bad") : ""}${!slot.valid ? " sb-ms-slot-disabled" : ""}`;
              return (
                <div
                  key={slot.id}
                  className={cls}
                  data-testid={slot.isEnd ? "ic-ms-drop-end" : "ic-ms-drop-gap"}
                  data-ms-slot-id={slot.id}
                  data-ms-slot-track={slot.track}
                  data-ms-slot-parent={slot.trackParent}
                  data-ms-slot-index={slot.index}
                  data-ms-slot-end={slot.isEnd ? "1" : "0"}
                  style={{ left: slot.x, top: slot.y, width: slot.w, height: slot.h }}
                >
                  <span className="sb-ms-slot-bar" aria-hidden="true" />
                  {slot.isEnd && <span className="sb-ms-slot-label">{active && slot.valid ? "Drop here" : "End"}</span>}
                </div>
              );
            })}
            {layout.depArcs.length > 0 && (
              <svg className="sb-deps" aria-hidden={!layout.depArcs.length}>
                <defs>
                  {(["done", "prog", "block", "idle"] as const).map((k) => (
                    <marker key={k} id={`sb-arr-${k}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path className={`sb-arr-${k}`} d="M0,1 L7,4 L0,7 Z" />
                    </marker>
                  ))}
                  <marker id="sb-arr-selected" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto">
                    <path className="sb-arr-prog" d="M0,1 L7,4 L0,7 Z" />
                  </marker>
                </defs>
                {layout.depArcs.map((a) => {
                  const isPickedArc = pickedArc?.from === a.from && pickedArc?.to === a.to;
                  const isReconnecting = arcDrag?.from === a.from && arcDrag?.to === a.to;
                  const focused = isPickedArc || isReconnecting || hovered === a.from || hovered === a.to || picked === a.from || picked === a.to;
                  if (a.cross && !showCrossArcs && !focused) return null;
                  const crossKind = a.kind === "done" ? "done" : "block";
                  const baseCls = a.cross
                    ? `sb-dep sb-dep-cross sb-dep-cross-${crossKind}${focused ? " sb-dep-lit" : ""}`
                    : `sb-dep sb-dep-${a.kind}${focused ? " sb-dep-lit" : ""}`;
                  const cls = `${baseCls}${isPickedArc && !isReconnecting ? " sb-dep-selected" : ""}${isReconnecting ? " sb-dep-reconnecting" : ""}`;
                  const marker =
                    isPickedArc && !isReconnecting
                      ? "url(#sb-arr-selected)"
                      : a.cross
                        ? `url(#sb-arr-${crossKind})`
                        : `url(#sb-arr-${a.kind})`;
                  return (
                    <g key={a.id}>
                      {isPickedArc && !isReconnecting && <path className="sb-dep-selected-halo" d={a.d} />}
                      <path className={cls} d={a.d} markerEnd={marker} />
                      <path
                        className="sb-dep-hit"
                        d={a.d}
                        data-testid={`ic-dep-arc-${a.from}-${a.to}`}
                        data-arc-from={a.from}
                        data-arc-to={a.to}
                        data-arc-selected={isPickedArc ? "1" : "0"}
                        onPointerDown={(ev) => ev.stopPropagation()}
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
                            y: Math.min(ev.clientY - r.top, r.height - 160),
                          });
                        }}
                      />
                    </g>
                  );
                })}
              </svg>
            )}
            {layout.lineageArcs.length > 0 && (
              <svg className="sb-deps bs-lineage-svg" aria-hidden="true">
                <defs>
                  <marker id="bs-arr-done" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                    <path className="bs-arr-done" d="M0,1 L7,4 L0,7 Z" />
                  </marker>
                  <marker id="bs-arr-open" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                    <path className="bs-arr-open" d="M0,1 L7,4 L0,7 Z" />
                  </marker>
                </defs>
                {layout.lineageArcs.map((arc) => {
                  const isLit = bsFilterActive || hoveredBsIds.has(arc.brainstormId) || hovered === arc.targetId || picked === arc.targetId;
                  return (
                    <path
                      key={arc.id}
                      className={`bs-lineage-arc bs-lineage-${arc.kind} bs-lineage-${arc.tone}${isLit ? " bs-lineage-lit" : ""}`}
                      d={arc.d}
                      markerEnd={arc.tone === "done" ? "url(#bs-arr-done)" : "url(#bs-arr-open)"}
                    />
                  );
                })}
              </svg>
            )}
            {Object.entries(layout.spots).map(([id, s]) => {
              const on = (picked === id ? " sb-on" : "") + (presenter.fresh.has(id) || freshCreatedIds.has(id) ? " sb-fresh" : "");
              if (id === ADD_MILESTONE_SPOT && goal && plan.cards[goal] && !plan.cards[goal]!.pencil) {
                return (
                  <div
                    key={id}
                    className="sb-completion-host"
                    style={{ left: s.x, top: s.y, width: s.w ?? COMPLETION_W }}
                  >
                    <button
                      type="button"
                      data-id={id}
                      data-testid="ic-completion-placeholder"
                      className="sb-card sb-group sb-card-in-host sb-completion sb-completion-empty"
                      title="Define when this initiative is considered Done"
                      onClick={(e) => openNewCompletion(goal, { x: e.clientX, y: e.clientY })}
                    >
                      <span className="sb-meta">
                        <CheckCircle2 className="sb-completion-ico" aria-hidden="true" />
                        Completion · Done
                      </span>
                      <span className="sb-title">Define Done</span>
                      <span className="sb-completion-desc sb-completion-prompt">
                        What is the achievement? An app, concrete change, plan, or video…
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid="ic-add-milestone-node"
                      data-track-end-track=""
                      data-track-end-parent=""
                      className="sb-extend-ms"
                      title="Extend with a new milestone"
                      onClick={() => void addCard("group", plan.cards[goal])}
                    >
                      + Extend with milestone
                    </button>
                  </div>
                );
              }
              const c = plan.cards[id];
              if (!c) return null;
              const bsLit = bsConnectedCards.has(id) ? " bs-lineage-connected" : "";
              const cardBrainstorm = activeBrainstormForCard(activeBrainstorms, id);
              const isWorking = working.has(id) || !!cardBrainstorm;
              const busy = (isWorking ? " sb-working" : "") + (lit.has(id) ? " sb-lit" : "") + bsLit;
              const pencil = c.pencil ? " sb-pencil-card" : "";
              const linkedN = linksOf(id).length;
              const sug = suggestedOf(c);
              const blockedWork = work?.work?.[id]?.state === "blocked" || linksOf(id).some((l) => l.state === "failed");
              const hand = fontOf("plan", c.by) === "hand" ? " ic-hand" : "";
              if (c.role === "work") {
                const waiting = isWaiting(plan, id);
                const waitingList = waiting ? waitingOn(plan, id) : [];
                const actionReq = actionRequiredOf(c);
                const hasSeq = typeof c.props["sequence"] === "number" && Number.isFinite(c.props["sequence"]);
                const crossPrereqs = (plan.deps[id] ?? []).filter((p) => plan.parent[p] !== plan.parent[id]);
                const isMini = s.w !== undefined;
                const isDropped = c.status === "dropped";
                const stateSummary = c.pencil
                  ? "proposed"
                  : isDropped
                    ? "Dropped"
                    : actionReq
                      ? `Action required: ${actionReq.action}`
                      : waiting
                        ? `Waiting on ${waitingList.map((w) => plan.cards[w]?.title ?? w).join(", ")}`
                        : STATE_WORD[c.state];
                const fromBsIds = b?.producedBy?.[id] ?? [];
                const tileTitle = `${c.title}${hasSeq ? ` (Step ${c.seq})` : ""} · ${stateSummary}${linkedN ? ` · ${linkedN} linked` : ""}${fromBsIds.length ? " · From brainstorm" : ""}${sug ? ` · Suggested: ${words(sug.status)}` : ""}`;
                const isDepSource = depDrag?.sourceId === id;
                const isDepHover = depDrag?.hoverTargetId === id && id !== depDrag.sourceId;
                const depDropCls = isDepHover
                  ? depDrag!.check?.ok
                    ? " sb-drop-valid"
                    : " sb-drop-invalid"
                  : "";
                const isArcFixed =
                  !!arcDrag && ((arcDrag.endpoint === "from" && arcDrag.to === id) || (arcDrag.endpoint === "to" && arcDrag.from === id));
                const isArcHover = !!arcDrag && arcDrag.hoverTargetId === id;
                const arcDropCls = isArcHover
                  ? arcDrag!.check?.ok
                    ? arcDrag!.check.unchanged
                      ? ""
                      : " sb-drop-valid"
                    : " sb-drop-invalid"
                  : "";
                const activeEligible = arcDrag?.eligibleIds ?? depDrag?.eligibleIds ?? null;
                const isEligibleTarget = !!activeEligible && activeEligible.has(id);
                const eligibleCls = !isDepHover && !isArcHover && isEligibleTarget ? " sb-drop-eligible" : "";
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
                  `sb-tile sb-tile-in-host sb-s-${c.state}${isDropped ? " sb-dropped" : ""}${actionReq ? " sb-tile-action" : ""}${waiting && !isDropped && !actionReq ? " sb-waiting" : ""}${isMini ? " sb-tile-mini" : ""}${crossPrereqs.length || actionReq ? " sb-tile-hosted" : ""}` +
                  `${isDepSource || isArcFixed ? " sb-tile-link-source" : ""}${isSeqDragging ? " sb-tile-dragging" : ""}${eligibleCls}${depDropCls}${arcDropCls}${seqDropCls}${busy}${pencil}${on}`;
                const tileBody = (
                  <>
                    {isWorking && <span className="sb-active-bar" data-testid="ic-active-job-bar" aria-hidden="true" />}
                    <span className="sb-tile-row">
                      {hasSeq && (
                        <span className="sb-step-num" data-testid="ic-tile-seq">
                          {c.seq}
                        </span>
                      )}
                      <span className={`sb-title${hand}`}>{c.pencilEdit ? c.pencilEdit.name : c.title}</span>
                    </span>
                    {actionReq && (
                      <span
                        className={`sb-action-pill${crossPrereqs.length ? " sb-action-pill-top" : ""}`}
                        data-testid="ic-action-required-badge"
                        title={actionReq.action}
                      >
                        <i className="sb-action-dot" aria-hidden="true" />
                        Action required
                      </span>
                    )}
                    {sug && <span className="ic-suggest-dot" title={`Suggested: ${words(sug.status)}`} data-testid="ic-map-suggest-dot" />}
                    {(linkedN > 0 || jobsOf(id).length > 0) && <span className="ic-badge">{Math.max(jobsOf(id).length, linkedN)}</span>}
                    {fromBsIds.length > 0 && (
                      <span className="bs-from-mark" title="Produced by a brainstorm" data-testid="ic-tile-from-brainstorm">
                        <BranchIcon />
                      </span>
                    )}
                    {cardBrainstorm && (
                      <span
                        role="button"
                        tabIndex={0}
                        className="bs-working-badge bs-working-badge-tile"
                        data-testid={`ic-card-brainstorming-${id}`}
                        title="Click to focus Jamie's brainstorm chat"
                        onClick={(e) => {
                          e.stopPropagation();
                          focusBrainstormChat(cardBrainstorm);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            e.stopPropagation();
                            focusBrainstormChat(cardBrainstorm);
                          }
                        }}
                      >
                        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                        Jamie is brainstorming…
                      </span>
                    )}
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
                    className={`sb-tile-host${depDrag || arcDrag ? " sb-tile-host-linking" : ""}`}
                    data-work-id={id}
                    data-eligible-target={isEligibleTarget ? "1" : undefined}
                    style={{ left: s.x, top: s.y, width: s.w ?? TILE_W, height: s.h ?? TILE_H }}
                    onMouseEnter={() => setHovered(id)}
                    onMouseLeave={() => setHovered((h) => (h === id ? null : h))}
                  >
                    <button
                      type="button"
                      data-id={id}
                      data-work-id={id}
                      data-active-job={isWorking ? "true" : undefined}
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
                    {(() => {
                      const tileArts = curatedArtifactsByCard[id] ?? [];
                      if (!tileArts.length) return null;
                      const primary = tileArts[0]!;
                      const extra = tileArts.length - 1;
                      const isOpen = openArtOverflow === id;
                      return (
                        <div className={`art-tile-strip${first ? " art-tile-strip-right" : ""}`} data-testid={`ic-tile-artifacts-${id}`}>
                          <button
                            type="button"
                            className="art-tile-pill"
                            data-testid="ic-art-pill"
                            title={`${primary.title} (${artifactKindLabel(primary)}) — click to preview`}
                            onClick={(e) => {
                              e.stopPropagation();
                              takeControl();
                              setOpenArtOverflow(null);
                              setPreviewArtifact(primary);
                            }}
                          >
                            <ArtifactIcon artifact={primary} className="art-ico-xs" />
                            <span>{shortArtifactTitle(primary.title, extra > 0 ? 15 : 22)}</span>
                          </button>
                          {extra > 0 && (
                            <button
                              type="button"
                              className={`art-tile-more${isOpen ? " is-open" : ""}`}
                              data-testid="ic-art-overflow"
                              aria-expanded={isOpen}
                              title={`${tileArts.length} deliverables`}
                              onClick={(e) => {
                                e.stopPropagation();
                                takeControl();
                                setOpenArtOverflow((cur) => (cur === id ? null : id));
                              }}
                            >
                              +{extra}
                            </button>
                          )}
                          {isOpen && (
                            <div
                              className="art-overflow-pop"
                              role="menu"
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) => e.stopPropagation()}
                            >
                              {tileArts.map((a) => (
                                <button
                                  key={artifactReactKey(a)}
                                  type="button"
                                  role="menuitem"
                                  className="art-overflow-item"
                                  onClick={() => {
                                    setOpenArtOverflow(null);
                                    setPreviewArtifact(a);
                                  }}
                                >
                                  <ArtifactIcon artifact={a} className="art-ico-xs" />
                                  <span className="art-overflow-item-title">{a.title}</span>
                                  <small>{artifactKindLabel(a)}</small>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                );
              }
              const dropped = c.status === "dropped" ? " sb-dropped" : "";
              const draft = c.role === "goal" && c.state === "idle" && !dropped ? " sb-draft" : "";
              const faded = layout.faded.includes(id) ? " sb-faded" : "";
              const asking = c.role === "goal" ? (openAsks[id] ?? 0) : (b?.byCard[id] ?? []).filter((q) => brainstormSummary(b!, q).open).length;
              const isComp = isCompletionMilestone(c);
              const compDesc = isComp && typeof c.props["description"] === "string" ? c.props["description"].trim() : "";
              const cardContributors = !c.pencil && (c.role === "goal" || c.role === "group") ? (contributorsByCard[id] ?? []) : [];
              const hasAddBtn = c.role === "group" && !isComp && !!goal && !c.pencil;
              const canDragMs = c.role === "group" && !isComp && !!goal && !c.pencil && !id.startsWith("__pending_");
              const isMsDragging = msDrag?.milestoneId === id;
              const isMsHover = msDrag?.target?.kind === "milestone" && msDrag.target.targetId === id;
              const msDropCls = isMsHover
                ? msDrag!.result?.ok
                  ? msDrag!.target!.kind === "milestone" && msDrag!.target!.position === "before"
                    ? " sb-ms-drop-before"
                    : " sb-ms-drop-after"
                  : " sb-drop-invalid"
                : "";
              const isFeatAcceptMs = canDragMs && !!seqDrag && seqDrag.groupId !== id;
              const isFeatDropOnMs = isFeatAcceptMs && seqDrag!.target?.kind === "milestone" && seqDrag!.target.groupId === id;
              const useHost = hasAddBtn || cardContributors.length > 0 || (isComp && !!goal && !c.pencil);
              const cardBtn = (
                <button
                  key={useHost ? undefined : id}
                  type="button"
                  data-id={id}
                  data-milestone-id={canDragMs ? id : undefined}
                  data-completion-milestone={isComp ? "true" : undefined}
                  data-testid={isComp ? "ic-completion-milestone" : undefined}
                  data-active-job={isWorking ? "true" : undefined}
                  className={`sb-card sb-${c.role} sb-s-${c.state}${isComp ? " sb-completion" : ""}${isComp && c.state === "done" ? " sb-completion-done" : ""}${dropped}${draft}${faded}${busy}${pencil}${on}${canDragMs ? " sb-card-draggable" : ""}${isMsDragging ? " sb-card-dragging" : ""}${msDropCls}${isFeatAcceptMs ? " sb-ms-accept-feature" : ""}${isFeatDropOnMs ? " sb-ms-drop-feature-on" : ""}${useHost ? " sb-card-in-host" : ""}`}
                  style={useHost ? undefined : { left: s.x, top: s.y, ...(isComp ? { width: s.w ?? COMPLETION_W } : {}) }}
                  aria-pressed={id === goal ? sheet : undefined}
                  onPointerDown={canDragMs ? (e) => startMsDrag(e, id) : undefined}
                  // On its own map, the initiative opens why it exists: its brief, stories and requirements.
                  onClick={() => {
                    if (suppressCardClick.current) return;
                    if (id === goal && why) toggleWhy();
                    else (takeControl(), setPicked(id));
                  }}
                  // On the home map an initiative opens on a second press: the first shows what it is.
                  onDoubleClick={() => c.role === "goal" && !goal && !c.pencil && (takeControl(), open(id))}
                >
                  {isWorking && <span className="sb-active-bar" data-testid="ic-active-job-bar" aria-hidden="true" />}
                  <span className="sb-meta">
                    {isComp ? (
                      <CheckCircle2 className="sb-completion-ico" aria-hidden="true" />
                    ) : (
                      c.role === "group" && <i className={`sb-dot sb-s-${c.state}`} />
                    )}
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
                  {isComp && (
                    <span className={`sb-completion-desc${compDesc ? "" : " sb-completion-prompt"}`}>
                      {compDesc || "Describe the achievement (app, concrete change, plan, video…)"}
                    </span>
                  )}
                  {cardBrainstorm && (
                    <span
                      role="button"
                      tabIndex={0}
                      className="bs-working-badge"
                      data-testid={`ic-card-brainstorming-${id}`}
                      title="Click to focus Jamie's brainstorm chat"
                      onClick={(e) => {
                        e.stopPropagation();
                        focusBrainstormChat(cardBrainstorm);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          e.stopPropagation();
                          focusBrainstormChat(cardBrainstorm);
                        }
                      }}
                    >
                      <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                      Jamie is brainstorming…
                    </span>
                  )}
                  {c.pencilEdit && <span className="sb-meta sb-pencil-note">renamed, waiting on you</span>}
                  {c.role === "goal" && !goal && (plan.kids[id]?.length ?? 0) > 0 && (
                    <span className="sb-dots">
                      {plan.kids[id]!.map((k) => (
                        <i key={k} className={`sb-dot sb-s-${plan.cards[k]!.state}`} />
                      ))}
                    </span>
                  )}
                  {c.role === "goal" && !c.pencil && (schematic?.ownersByInitiative?.[id]?.length ?? 0) > 0 && (
                    <span className="sc-owner-pill sb-card-owner" data-testid="ic-initiative-owner-pill">
                      Owner: {schematic!.ownersByInitiative[id]!.map((o) => o.personName || o.actor).join(", ")}
                    </span>
                  )}
                  {c.role === "goal" && !c.pencil && (() => {
                    const running = formatInitiativeRunning(c);
                    return running ? (
                      <span className="sb-running" data-testid="ic-initiative-running" title={running.title}>
                        {running.label}
                      </span>
                    ) : null;
                  })()}
                </button>
              );
              if (useHost) {
                return (
                  <div
                    key={id}
                    className={`sb-card-host${isComp ? " sb-completion-host" : ""}${cardContributors.length > 0 ? " has-contributors" : ""}${openContributorCard === id ? " is-cs-open" : ""}`}
                    style={{ left: s.x, top: s.y, ...(isComp ? { width: s.w ?? COMPLETION_W } : {}) }}
                  >
                    {cardBtn}
                    {cardContributors.length > 0 && (
                      <ContributorStack
                        contributors={cardContributors}
                        placement="corner"
                        size="md"
                        cardId={id}
                        onOpenChange={(isOpen) => setOpenContributorCard((cur) => (isOpen ? id : cur === id ? null : cur))}
                      />
                    )}
                    {hasAddBtn && (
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
                    )}
                    {isComp && goal && plan.cards[goal] && !plan.cards[goal]!.pencil && (
                      <button
                        type="button"
                        data-testid="ic-add-milestone-node"
                        data-track-end-track=""
                        data-track-end-parent=""
                        className="sb-extend-ms"
                        title="Extend with a new milestone before completion"
                        onClick={(e) => {
                          e.stopPropagation();
                          void addCard("group", plan.cards[goal]);
                        }}
                      >
                        + Extend with milestone
                      </button>
                    )}
                  </div>
                );
              }
              return cardBtn;
            })}
            {(() => {
              const selectedArc = pickedArc
                ? layout.depArcs.find((a) => a.from === pickedArc.from && a.to === pickedArc.to) ?? null
                : null;
              if (!selectedArc && !depDrag && !arcDrag) return null;
              return (
                <svg className="sb-deps sb-deps-overlay">
                  <defs>
                    <marker id="sb-arr-preview-ok" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path className="sb-arr-prog" d="M0,1 L7,4 L0,7 Z" />
                    </marker>
                    <marker id="sb-arr-preview-bad" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                      <path className="sb-arr-block" d="M0,1 L7,4 L0,7 Z" />
                    </marker>
                  </defs>
                  {selectedArc && !arcDrag && !depDrag && (
                    <>
                      <g
                        className="sb-dep-handle"
                        data-testid="ic-arc-handle-from"
                        data-arc-endpoint="from"
                        role="button"
                        aria-label="Drag to reassign prerequisite"
                        onPointerDown={(ev) => startArcEndpointDrag(ev, selectedArc, "from")}
                      >
                        <title>Drag to reassign prerequisite</title>
                        <circle className="sb-dep-handle-hit" cx={selectedArc.a.x} cy={selectedArc.a.y} r={13} />
                        <circle className="sb-dep-handle-ring" cx={selectedArc.a.x} cy={selectedArc.a.y} r={9.5} />
                        <circle className="sb-dep-handle-dot" cx={selectedArc.a.x} cy={selectedArc.a.y} r={6} />
                      </g>
                      <g
                        className="sb-dep-handle"
                        data-testid="ic-arc-handle-to"
                        data-arc-endpoint="to"
                        role="button"
                        aria-label="Drag to reassign dependent"
                        onPointerDown={(ev) => startArcEndpointDrag(ev, selectedArc, "to")}
                      >
                        <title>Drag to reassign dependent</title>
                        <circle className="sb-dep-handle-hit" cx={selectedArc.b.x} cy={selectedArc.b.y} r={13} />
                        <circle className="sb-dep-handle-ring" cx={selectedArc.b.x} cy={selectedArc.b.y} r={9.5} />
                        <circle className="sb-dep-handle-dot" cx={selectedArc.b.x} cy={selectedArc.b.y} r={6} />
                      </g>
                    </>
                  )}
                  {depDrag && (() => {
                    const invalid = depDrag.check !== null && !depDrag.check.ok;
                    const a = depDrag.port === "out" ? depDrag.startWorld : depDrag.pointerWorld;
                    const b = depDrag.port === "out" ? depDrag.pointerWorld : depDrag.startWorld;
                    return (
                      <>
                        <path
                          className={`sb-dep-preview${invalid ? " sb-dep-preview-bad" : ""}`}
                          d={previewCurve(a, b)}
                          markerEnd={invalid ? "url(#sb-arr-preview-bad)" : "url(#sb-arr-preview-ok)"}
                        />
                        <circle
                          className={`sb-dep-handle-live${invalid ? " sb-dep-handle-live-bad" : ""}`}
                          cx={depDrag.pointerWorld.x}
                          cy={depDrag.pointerWorld.y}
                          r={5.5}
                        />
                      </>
                    );
                  })()}
                  {arcDrag && (() => {
                    const invalid = arcDrag.check !== null && !arcDrag.check.ok;
                    const a = arcDrag.endpoint === "from" ? arcDrag.pointerWorld : arcDrag.fixedWorld;
                    const b = arcDrag.endpoint === "from" ? arcDrag.fixedWorld : arcDrag.pointerWorld;
                    return (
                      <>
                        <path
                          className={`sb-dep-preview${invalid ? " sb-dep-preview-bad" : ""}`}
                          d={previewCurve(a, b)}
                          markerEnd={invalid ? "url(#sb-arr-preview-bad)" : "url(#sb-arr-preview-ok)"}
                        />
                        <circle className="sb-dep-handle-anchor" cx={arcDrag.fixedWorld.x} cy={arcDrag.fixedWorld.y} r={4.5} />
                        <circle
                          className={`sb-dep-handle-live${invalid ? " sb-dep-handle-live-bad" : ""}`}
                          cx={arcDrag.pointerWorld.x}
                          cy={arcDrag.pointerWorld.y}
                          r={6}
                        />
                      </>
                    );
                  })()}
                </svg>
              );
            })()}
            {b && layout.brainstormPills.map((pill) => {
              const ask = b.asks[pill.id];
              if (!ask) return null;
              const sum = brainstormSummary(b, pill.id);
              const isLit = bsFilterActive || hoveredBsIds.has(pill.id);
              if (sum.dismissed) {
                return (
                  <div
                    key={`bs-pill-${pill.id}`}
                    data-id={pill.id}
                    data-dismissed="true"
                    data-testid={`ic-bs-pill-${pill.id}`}
                    className={`bs-pill bs-pill-dismissed${isLit ? " bs-pill-lit" : ""}`}
                    style={{ left: pill.x, top: pill.y, width: pill.w, height: pill.h }}
                    onMouseEnter={() => setHoveredBs(pill.id)}
                    onMouseLeave={() => setHoveredBs((cur) => (cur === pill.id ? null : cur))}
                  >
                    <button
                      type="button"
                      className="bs-pill-main"
                      title={`${ask.text} (dismissed) — click to inspect`}
                      onClick={(e) => {
                        e.stopPropagation();
                        takeControl();
                        openBrainstorm(pill.id);
                      }}
                    >
                      <span className="bs-pill-icon bs-pill-icon-dismissed" aria-hidden="true">−</span>
                      <span className="bs-pill-body">
                        <span className={`bs-pill-title${ask.hand ? " ic-hand" : ""}`}>{shortQuestionTitle(ask.text, 26)}</span>
                        <span className="bs-pill-meta">Dismissed</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="sb-btn sb-small bs-pill-undo"
                      data-testid={`ic-bs-pill-undo-${pill.id}`}
                      title="Undo dismiss — restore decision to its previous state"
                      onClick={(e) => {
                        e.stopPropagation();
                        void undismissQuestion(pill.id);
                      }}
                    >
                      Undo
                    </button>
                  </div>
                );
              }
              const metaParts: string[] = [];
              if (sum.open) {
                metaParts.push("Open");
                if (sum.openDecisions > 0) metaParts.push(`${sum.openDecisions} decision${sum.openDecisions === 1 ? "" : "s"}`);
                else if (sum.optionCount > 0) metaParts.push(`${sum.optionCount} option${sum.optionCount === 1 ? "" : "s"}`);
              } else {
                metaParts.push("Decided");
                if (sum.producedCount > 0) metaParts.push(`${sum.producedCount} on map`);
              }
              const outcomeText = outcomeLabel(sum.outcome);
              return (
                <button
                  key={`bs-pill-${pill.id}`}
                  type="button"
                  data-id={pill.id}
                  data-testid={`ic-bs-pill-${pill.id}`}
                  className={`bs-pill${sum.open ? " bs-pill-open" : " bs-pill-decided"}${isLit ? " bs-pill-lit" : ""}${presenter.fresh.has(pill.id) ? " sb-fresh" : ""}`}
                  style={{ left: pill.x, top: pill.y, width: pill.w, height: pill.h }}
                  title={`${ask.text} — click to open brainstorm`}
                  onMouseEnter={() => setHoveredBs(pill.id)}
                  onMouseLeave={() => setHoveredBs((cur) => (cur === pill.id ? null : cur))}
                  onClick={(e) => {
                    e.stopPropagation();
                    takeControl();
                    openBrainstorm(pill.id);
                  }}
                >
                  <span className={`bs-pill-icon${sum.open ? " bs-pill-icon-open" : " bs-pill-icon-done"}`}>
                    {sum.open ? <BranchIcon /> : <CheckIcon />}
                  </span>
                  <span className="bs-pill-body">
                    <span className={`bs-pill-title${ask.hand ? " ic-hand" : ""}`}>{shortQuestionTitle(ask.text, 34)}</span>
                    <span className="bs-pill-meta">
                      {sum.outcome && (
                        <i className={`bs-pill-outcome-dot bs-pill-outcome-${sum.outcome}`} aria-hidden="true" />
                      )}
                      <span>
                        {metaParts.join(" · ")}
                        {outcomeText ? ` · ${outcomeText}` : ""}
                      </span>
                    </span>
                  </span>
                </button>
              );
            })}
            {b && layout.overflowPills.map((ov) => {
              const isOpen = openOverflow === ov.anchorId;
              return (
                <div
                  key={`bs-ov-${ov.anchorId}`}
                  className="bs-overflow-wrap"
                  style={{ left: ov.x, top: ov.y, width: ov.w }}
                >
                  <button
                    type="button"
                    className={`bs-overflow-pill${isOpen ? " is-open" : ""}`}
                    data-testid={`ic-bs-overflow-${ov.anchorId}`}
                    aria-expanded={isOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      takeControl();
                      setOpenOverflow((cur) => (cur === ov.anchorId ? null : ov.anchorId));
                    }}
                  >
                    +{ov.ids.length} more brainstorm{ov.ids.length === 1 ? "" : "s"}
                  </button>
                  {isOpen && (
                    <div
                      className="bs-overflow-pop"
                      role="menu"
                      data-testid="ic-bs-overflow-menu"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      {ov.ids.map((qid) => {
                        const ask = b.asks[qid];
                        if (!ask) return null;
                        const sum = brainstormSummary(b, qid);
                        return (
                          <button
                            key={qid}
                            type="button"
                            role="menuitem"
                            className={`bs-overflow-item${sum.dismissed ? " is-dismissed" : ""}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenOverflow(null);
                              openBrainstorm(qid);
                            }}
                          >
                            <i className={`sb-dot ${sum.dismissed ? "sb-s-idle" : sum.open ? "sb-s-block" : "sb-s-done"}`} aria-hidden="true" />
                            <span>{sum.dismissed ? `${ask.text} (dismissed)` : ask.text}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {layout.artifactPills.map((pill) => {
              const a = pill.artifact;
              const kindLabel = artifactKindLabel(a);
              return (
                <button
                  key={`art-pill-${pill.anchorId}-${artifactReactKey(a)}`}
                  type="button"
                  data-testid="ic-art-pill"
                  className="art-pill"
                  style={{ left: pill.x, top: pill.y, width: pill.w, height: pill.h }}
                  title={`${a.title} (${kindLabel}) — click to preview`}
                  onClick={(e) => {
                    e.stopPropagation();
                    takeControl();
                    setOpenArtOverflow(null);
                    setPreviewArtifact(a);
                  }}
                >
                  <span className="art-pill-ico">
                    <ArtifactIcon artifact={a} className="art-ico-xs" />
                  </span>
                  <span className="art-pill-title">{shortArtifactTitle(a.title, 24)}</span>
                  <span className="art-pill-kind">{kindLabel}</span>
                </button>
              );
            })}
            {layout.artifactOverflowPills.map((ov) => {
              const isOpen = openArtOverflow === ov.anchorId;
              return (
                <div
                  key={`art-ov-${ov.anchorId}`}
                  className="art-overflow-wrap"
                  style={{ left: ov.x, top: ov.y, width: ov.w }}
                >
                  <button
                    type="button"
                    className={`art-overflow-pill${isOpen ? " is-open" : ""}`}
                    data-testid={`ic-art-overflow-${ov.anchorId}`}
                    aria-expanded={isOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      takeControl();
                      setOpenArtOverflow((cur) => (cur === ov.anchorId ? null : ov.anchorId));
                    }}
                  >
                    +{ov.artifacts.length} more deliverable{ov.artifacts.length === 1 ? "" : "s"}
                  </button>
                  {isOpen && (
                    <div
                      className="art-overflow-pop"
                      role="menu"
                      data-testid="ic-art-overflow-menu"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      {ov.artifacts.map((a) => (
                        <button
                          key={artifactReactKey(a)}
                          type="button"
                          role="menuitem"
                          className="art-overflow-item"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenArtOverflow(null);
                            setPreviewArtifact(a);
                          }}
                        >
                          <ArtifactIcon artifact={a} className="art-ico-xs" />
                          <span className="art-overflow-item-title">{a.title}</span>
                          <small>{artifactKindLabel(a)}</small>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}
        {activeBoardKey && (
          <ClaimLayer
            boardKey={activeBoardKey}
            claims={claims}
            visibleObjectBoxes={visibleClaimTargetBoxes}
            selectedClaimId={pickedClaimId}
            hoveredTargetId={hovered}
            scale={cam.current.z}
            clientToWorld={clientToWorld}
            plan={plan}
            brainstorms={b ?? null}
            schematic={schematic}
            act={act}
            onTakeControl={takeControl}
            onSelectClaim={(cid) => {
              setPicked(null);
              setPickedClaimId(cid);
              setClaimLinkPickerOpen(false);
              focusOverlay("detail");
            }}
            onChainNext={chainNextClaim}
            onNavigateTarget={navigateFromClaimTarget}
          />
        )}
      </div>
      )}

      <div
        ref={topbarRef}
        className={`sb-topbar${rightCount > 0 ? " has-right" : ""}${topBarLayout.stacked ? " is-stacked" : ""}${topBarLayout.rightStacked ? " is-right-stacked" : ""}`}
      >
        <div ref={switchSpacerRef} className="sb-switch-spacer" aria-hidden="true" />
        {inBrainstorm && activeBsRoot && spatial && plan ? (
          <div ref={leftBarRef} className="sb-bar sb-bar-left bs-top-bar" data-testid="ic-bs-top-bar">
            <button
              type="button"
              className="sb-btn bs-bar-back"
              data-testid="ic-bs-back-to-map"
              title="Return to the initiative map (Esc)"
              onClick={() => backToMap()}
            >
              ← Back to map
            </button>
            <i className="sb-sep" />
            <span className="bs-bar-crumb" title={activeBsRoot.text}>
              <strong>{shortQuestionTitle(activeBsRoot.text, 46)}</strong>
              {(() => {
                const hint = activeBsRoot.anchorHint?.label;
                const abCard = activeBsRoot.about && plan.cards[activeBsRoot.about] ? plan.cards[activeBsRoot.about]! : null;
                const ctxText =
                  hint ||
                  (abCard && abCard.id !== goal
                    ? abCard.role === "group" && Number.isFinite(abCard.seq) && abCard.seq < Number.MAX_SAFE_INTEGER
                      ? `M${abCard.seq} · ${shortQuestionTitle(abCard.title, 28)}`
                      : shortQuestionTitle(abCard.title, 32)
                    : plan.cards[goal!]?.title
                      ? shortQuestionTitle(plan.cards[goal!]!.title, 32)
                      : "");
                return ctxText ? <small className="bs-bar-anchor">{ctxText}</small> : null;
              })()}
            </span>
          </div>
        ) : (
          <div
            ref={leftBarRef}
            className={`sb-bar sb-bar-left${topBarLayout.wrapped ? " is-wrapped" : ""}`}
            data-testid="ic-map-top-bar"
          >
            {goal && schematicReturn && (
              <>
                <button
                  type="button"
                  className="sb-btn"
                  data-testid="ic-back-to-schematic"
                  onClick={() => {
                    takeControl();
                    setMenu(null);
                    setSchematicView({ kind: schematicReturn.kind, id: schematicReturn.id });
                    setSchematicReturn(null);
                  }}
                >
                  ← {schematicReturn.label}
                </button>
                <i className="sb-sep" />
              </>
            )}
            <button type="button" className="sb-btn sb-where" aria-haspopup="true" aria-expanded={menu === "boards"} onClick={() => setMenu((m) => (m === "boards" ? null : "boards"))}>
              <span>{goal && plan ? plan.cards[goal]!.title : "All initiatives"}</span>
            </button>
            {plan && (
              <>
                <i className="sb-sep" />
                <button type="button" className="sb-btn" aria-haspopup="true" aria-expanded={menu === "needs"} onClick={() => setMenu((m) => (m === "needs" ? null : "needs"))}>
                  Needs you{needs > 0 && <b className="sb-count">{needs}</b>}
                </button>
              </>
            )}
            {(live.length > 0 || working.size > 0 || activeBrainstorms.length > 0) && (
              <button type="button" className="sb-btn sb-livebtn" data-testid="ic-working-now-btn" aria-haspopup="true" aria-expanded={menu === "live"} onClick={() => setMenu((m) => (m === "live" ? null : "live"))}>
                <i className="sb-dot sb-s-prog" />
                Working now · {Math.max(live.length, workingJobCount) + activeBrainstorms.length}
              </button>
            )}
            {plan && !goal && (
              <>
                <i className="sb-sep" />
                <button type="button" className="sb-btn sb-addbtn" title="Add a new initiative" onClick={(e) => void addCard("goal", undefined, { x: e.clientX, y: e.clientY })}>
                  + Initiative
                </button>
              </>
            )}
          </div>
        )}
        {rightCount > 0 && (
          <div ref={rightBarRef} className="sb-bar sb-bar-right" data-testid="ic-top-bar-right">
            {rightItems.map((item, i) => (
              <Fragment key={i}>
                {i > 0 && <i className="sb-sep" />}
                {item}
              </Fragment>
            ))}
          </div>
        )}
      </div>

      {menu === "boards" && plan && (
        <Palette
          plan={plan}
          why={why ?? null}
          b={b ?? null}
          schematic={schematic}
          claims={claims}
          goal={goal}
          activeProductId={schematicView?.kind === "product" ? schematicView.id : null}
          recentGoals={recentGoals}
          close={() => setMenu(null)}
          onOpenHome={() => {
            takeControl();
            setMenu(null);
            setSchematicView(null);
            setSchematicReturn(null);
            open(HOME);
          }}
          onOpenGoal={(g) => {
            takeControl();
            setMenu(null);
            setSchematicView(null);
            setSchematicReturn(null);
            open(g);
          }}
          pick={pick}
          zIndex={zOf("menu")}
          onFocusOverlay={() => focusOverlay("menu")}
        />
      )}

      {menu === "needs" && plan && (
        <div
          className="sb-menu"
          style={{ zIndex: zOf("menu") }}
          onPointerDownCapture={() => focusOverlay("menu")}
        >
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
              <h4>Open brainstorms here · {openHere.length}</h4>
              {openHere.map((id) => (
                <button key={id} type="button" onClick={() => (takeControl(), openBrainstorm(id))}>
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
        <div
          className="sb-menu"
          data-testid="ic-working-now-menu"
          style={{ zIndex: zOf("menu") }}
          onPointerDownCapture={() => focusOverlay("menu")}
        >
          {activeBrainstorms.length > 0 && (
            <div className="sb-group-list" data-testid="ic-working-brainstorms">
              <h4>Brainstorming · {activeBrainstorms.length}</h4>
              {activeBrainstorms.map((bs) => (
                <button key={bs.id} type="button" data-testid={`ic-working-bs-${bs.id}`} onClick={() => focusBrainstormChat(bs)}>
                  <span className="bs-working-menu-item">
                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                    Jamie is brainstorming…
                  </span>
                  <b>{bs.label}</b>
                </button>
              ))}
            </div>
          )}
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
          briefExpanded={briefExpanded}
          onBriefExpandedChange={setBriefExpanded}
          owners={schematic?.ownersByInitiative?.[goal]}
          people={schematic?.people}
          zIndex={zOf("why")}
          onFocusOverlay={() => focusOverlay("why")}
        />
      )}
      <JamieDock
        about={about}
        subject={subjectTitle && subjectTitle.length > 48 ? `${subjectTitle.slice(0, 48)}…` : subjectTitle}
        status={present ? (presenter.line ?? "Taking notes") : null}
        open={chat}
        ask={jamieAsk}
        onTurnSettled={handleBrainstormTurnSettled}
        focusJob={focusJob}
        shift={schematicView ? 0 : inset}
        restoredThread={restoredJamieThread}
        onThreadChange={(session) => {
          if (jamieThreadRef.current !== session) {
            jamieThreadRef.current = session;
            if (chat) scheduleSaveView(150);
          }
        }}
        zIndex={zOf("jamie")}
        onFocusOverlay={() => focusOverlay("jamie")}
        onOpen={() => {
          takeControl();
          setSheet(false);
          setChat(true);
        }}
        onClose={() => setChat(false)}
      />

      {pickedCard && plan && pickedCard.pencil && (
        <div
          className="sb-detail sb-pencil-detail"
          style={{ zIndex: zOf("detail") }}
          onPointerDownCapture={() => focusOverlay("detail")}
        >
          <span className="sb-meta">Proposed · waiting on your yes or no</span>
          <h3>{pickedCard.title}</h3>
          <p><LinkedText text={pickedCard.pencil.title} /></p>
          {pickedCard.pencil.rationale && <p><LinkedText text={pickedCard.pencil.rationale} /></p>}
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
      {newInit && (() => {
        const W = 380, H = newInit.showDesc ? 250 : 150;
        const vw = window.innerWidth, vh = window.innerHeight;
        const cx = newInit.x ?? vw / 2, cy = newInit.y ?? vh / 2;
        const left = Math.max(12, Math.min(cx - W / 2, vw - W - 12));
        const top = Math.max(12, Math.min(cy - H / 2, vh - H - 12));
        return (
          <div className="sb-newinit-scrim" data-testid="ic-new-initiative-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) cancelNewInit(); }}>
            <div className="sb-newinit" role="dialog" aria-label="New initiative" data-testid="ic-new-initiative" style={{ left, top, width: W }}
              onKeyDown={(e) => { if (e.key === "Escape") cancelNewInit(); }}>
              <input
                autoFocus
                className="sb-newinit-name"
                aria-label="Name"
                placeholder="Name"
                value={newInit.name}
                                onChange={(e) => setNewInit({ ...newInit, name: e.target.value })}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); submitNewInit(); } }}
              />
              {newInit.showDesc ? (
                <textarea
                  autoFocus
                  className="sb-newinit-desc"
                  aria-label="Description"
                  placeholder="Add a description"
                  rows={3}
                  value={newInit.desc}
                  onChange={(e) => setNewInit({ ...newInit, desc: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submitNewInit(); } }}
                />
              ) : (
                <button type="button" className="sb-newinit-add" data-testid="ic-new-initiative-add-desc" onClick={() => setNewInit({ ...newInit, showDesc: true })}>
                  Add a description
                </button>
              )}
            </div>
          </div>
        );
      })()}
      {newCompletion && (() => {
        const vw = desk.current?.clientWidth ?? window.innerWidth;
        const vh = desk.current?.clientHeight ?? window.innerHeight;
        const W = 320, H = 220;
        const cx = newCompletion.x ?? vw / 2, cy = newCompletion.y ?? vh / 2;
        const left = Math.max(12, Math.min(cx - W / 2, vw - W - 12));
        const top = Math.max(12, Math.min(cy - H / 2, vh - H - 12));
        return (
          <div
            className="sb-newinit-scrim"
            data-testid="ic-new-completion-scrim"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) cancelNewCompletion();
            }}
          >
            <div
              className="sb-newinit sb-completion-pop"
              role="dialog"
              aria-label="Define Done"
              data-testid="ic-new-completion"
              style={{ left, top, width: W }}
              onKeyDown={(e) => {
                if (e.key === "Escape") cancelNewCompletion();
              }}
            >
              <span className="sb-meta sb-completion-pop-head">
                <CheckCircle2 className="sb-completion-ico" aria-hidden="true" />
                Completion milestone
              </span>
              <input
                className="sb-newinit-name"
                aria-label="Completion title"
                placeholder="Done"
                value={newCompletion.title}
                onChange={(e) => setNewCompletion({ ...newCompletion, title: e.target.value })}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void submitNewCompletion();
                  }
                }}
              />
              <textarea
                autoFocus
                className="sb-newinit-desc"
                aria-label="Achievement description"
                placeholder="What makes this done? e.g. an app, concrete change or code, a plan, or a video"
                rows={3}
                value={newCompletion.desc}
                onChange={(e) => setNewCompletion({ ...newCompletion, desc: e.target.value })}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void submitNewCompletion();
                  }
                }}
              />
              <div className="sb-completion-pop-actions">
                <button type="button" className="sb-btn sb-small" onClick={cancelNewCompletion}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="sb-btn sb-small sb-completion-save"
                  disabled={!!newCompletion.saving}
                  data-testid="ic-save-completion"
                  onClick={() => void submitNewCompletion()}
                >
                  {newCompletion.saving ? "Saving…" : "Save completion"}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {pickedCard && plan && !pickedCard.pencil && (
        <CardDetailsPanel
          card={pickedCard}
          plan={plan}
          roles={PLAN}
          act={act}
          zIndex={zOf("detail")}
          onFocusOverlay={() => focusOverlay("detail")}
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
              ? b.byCard[pickedCard.id]!.map((q) => {
                  const sum = brainstormSummary(b, q);
                  return { id: q, text: b.asks[q]!.text, open: sum.open, dismissed: sum.dismissed };
                })
              : undefined
          }
          producedByBrainstorms={
            b && (b.producedBy?.[pickedCard.id]?.length ?? 0) > 0
              ? b.producedBy[pickedCard.id]!
                  .filter((q) => !!b.asks[q])
                  .map((q) => {
                    const sum = brainstormSummary(b, q);
                    return { id: q, text: b.asks[q]!.text, open: sum.open, dismissed: sum.dismissed };
                  })
              : undefined
          }
          linkedClaims={
            (claims.byTarget[pickedCard.id]?.length ?? 0) > 0
              ? claims.byTarget[pickedCard.id]!
                  .filter((cid) => !!claims.byId[cid])
                  .map((cid) => ({ id: cid, text: claims.byId[cid]!.text }))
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
          artifacts={cardWork?.artifacts_by_ref?.[pickedCard.id] ?? work?.artifacts_by_ref?.[pickedCard.id]}
          workLoading={!cardWork}
          onPreviewArtifact={(a) => {
            takeControl();
            setOpenArtOverflow(null);
            setPreviewArtifact(a);
          }}
          fromCall={<FromCall id={pickedCard.id} />}
          onAddChild={(role, parent) => void addCard(role, parent)}
          onAddParallelTrack={(ms) => openCreateParallelTrack(ms)}
          onStartBrainstorm={(c) => openStartBrainstorm(c.id, null)}
          onAddClaim={(c) => openCreateClaimAtViewportCenter({ aboutId: c.id, aboutLabel: c.title })}
          onSelectClaim={(cid) => navigateToClaim(cid)}
          onDismissQuestion={(qid) => void dismissQuestion(qid)}
          onUndismissQuestion={(qid) => void undismissQuestion(qid)}
          onDelete={deleteCard}
          stateWord={STATE_WORD}
          tab={detailsTab}
          onTabChange={setDetailsTab}
          showArch={detailsShowArch}
          onShowArchChange={setDetailsShowArch}
          owners={pickedCard.role === "goal" ? schematic?.ownersByInitiative?.[pickedCard.id] : undefined}
          people={schematic?.people}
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
      {!schematicView && pickedClaimId && claims.byId[pickedClaimId] && (
        <ClaimDetailsPanel
          claim={claims.byId[pickedClaimId]!}
          claims={claims}
          plan={plan}
          brainstorms={b ?? null}
          schematic={schematic}
          act={act}
          initialLinkPickerOpen={claimLinkPickerOpen}
          zIndex={zOf("detail")}
          onFocusOverlay={() => focusOverlay("detail")}
          onClose={() => {
            setPickedClaimId(null);
            setClaimLinkPickerOpen(false);
          }}
          onSelectClaim={(cid) => navigateToClaim(cid)}
          onChainNext={chainNextClaim}
          onNavigateTarget={navigateFromClaimTarget}
          onDelete={deleteClaim}
        />
      )}
      {schematicView && schematic && plan && (
        <SchematicView
          target={schematicView}
          schematic={schematic}
          plan={plan}
          brainstorms={b ?? null}
          claims={claims}
          selectedClaimId={pickedClaimId}
          claimLinkPickerOpen={claimLinkPickerOpen}
          act={act}
          contributorsByGoal={contributorsByCard}
          workingGoalIds={workingGoalIds}
          onHome={() => {
            setSchematicView(null);
            setSchematicReturn(null);
            setPickedClaimId(null);
            open(HOME);
          }}
          onSelectProduct={(pid) => {
            setSchematicReturn(null);
            setPickedClaimId(null);
            setSchematicView({ kind: "product", id: pid });
          }}
          onSelectSubsystem={(sid, hid) => {
            setSchematicReturn(null);
            setPickedClaimId(null);
            openSubsystem(sid, hid);
          }}
          onOpenInitiative={(initId, returnCtx) => {
            takeControl();
            setMenu(null);
            setSchematicView(null);
            setSchematicReturn(returnCtx);
            setPickedClaimId(null);
            open(initId);
          }}
          onOpenSearch={() => {
            setMenu((m) => (m === "boards" ? null : "boards"));
            focusOverlay("menu");
          }}
          onSelectClaim={(cid, openPicker) => {
            setPicked(null);
            setPickedClaimId(cid);
            setClaimLinkPickerOpen(Boolean(openPicker));
          }}
          onStartCreateClaim={openCreateClaim}
          onChainNextClaim={chainNextClaim}
          onDeleteClaim={deleteClaim}
          onNavigateTarget={navigateFromClaimTarget}
          menuOpen={menu !== null}
          onCloseMenu={() => setMenu(null)}
        />
      )}
      {createClaimDraft && (
        <CreateClaimDialog
          draft={createClaimDraft}
          submitting={creatingClaim}
          zIndex={zOf("create") + 2}
          onFocusOverlay={() => focusOverlay("create")}
          onCancel={() => setCreateClaimDraft(null)}
          onSubmit={(text) => void submitCreateClaim(text)}
        />
      )}
      {previewArtifact && <ArtifactPreviewModal artifact={previewArtifact} onClose={() => setPreviewArtifact(null)} />}
      {ctx &&
        plan &&
        (() => {
          const target = resolveContextTarget({ plan, brainstorms: b ?? null, claims, clickedId: ctx.id, goalId: goal });
          if (!target) return null;
          const jamieAvailable = !host.public || (Array.isArray(host.runnable) && host.runnable.includes("orchestrator"));
          const spec = buildContextMenuSpec(target, {
            plan,
            goalId: goal,
            why: why ?? null,
            whyLoading: whyQuery.isLoading && !why,
            jamieAvailable,
            inBrainstorm,
          });
          const cardForAction =
            target.kind === "feature" || target.kind === "milestone" || target.kind === "initiative"
              ? target.card
              : target.kind === "initiative-bg"
                ? target.initiative
                : undefined;
          const statusCard =
            target.kind === "feature" || target.kind === "milestone" || target.kind === "initiative"
              ? target.card
              : undefined;
          const currentStatus = statusCard ? currentStatusChoice(statusCard) : null;

          const runAction = (actionId: ContextMenuActionId, e: ReactMouseEvent<HTMLButtonElement>) => {
            const pt = { x: e.clientX, y: e.clientY };
            switch (actionId) {
              case "add-initiative":
                void addCard("goal", undefined, pt);
                return;
              case "open-map":
                if (target.kind === "initiative") {
                  setCtx(null);
                  open(target.card.id);
                }
                return;
              case "add-milestone":
                if (target.kind === "initiative") void addCard("group", target.card);
                else if (target.kind === "initiative-bg") void addCard("group", target.initiative);
                return;
              case "add-next-milestone":
                if (target.kind === "milestone") void addNextMilestone(target.card);
                return;
              case "add-parallel-track":
                if (target.kind === "milestone" || target.kind === "initiative") openCreateParallelTrack(target.card);
                else if (target.kind === "initiative-bg") openCreateParallelTrack(target.initiative);
                return;
              case "add-feature":
                if (target.kind === "milestone") openCreateFeature(target.card.id, pt);
                else openCreateFeature(undefined, pt);
                return;
              case "add-dependent-feature":
                if (target.kind === "feature") {
                  openCreateFeature(plan.parent[target.card.id], pt, {
                    kind: "dependent",
                    featureId: target.card.id,
                    featureTitle: target.card.title,
                  });
                }
                return;
              case "add-prerequisite-feature":
                if (target.kind === "feature") {
                  openCreateFeature(plan.parent[target.card.id], pt, {
                    kind: "prerequisite",
                    featureId: target.card.id,
                    featureTitle: target.card.title,
                  });
                }
                return;
              case "start-brainstorm": {
                if (target.kind === "initiative-bg") {
                  const hint = goal && layout ? anchorHintForPoint(plan, layout, goal, ctx.worldX) : null;
                  openStartBrainstorm(target.initiative.id, hint, { x: ctx.x, y: ctx.y });
                } else if (cardForAction) {
                  openStartBrainstorm(cardForAction.id, null, { x: ctx.x, y: ctx.y });
                }
                return;
              }
              case "open-brainstorm-pill":
                if (target.kind === "question") {
                  openBrainstorm(target.ask.id);
                }
                return;
              case "change-status":
                setCtxSub((cur) => (cur === "status" ? null : "status"));
                return;
              case "move-milestone":
                setCtxSub((cur) => (cur === "move" ? null : "move"));
                return;
              case "implement-jamie":
                if (target.kind === "feature") {
                  setPicked(target.card.id);
                  askJamie(`Implement the feature "${target.card.title}" with me.`);
                }
                return;
              case "brainstorm-jamie":
                if (cardForAction) {
                  setPicked(cardForAction.id);
                  startBrainstormTurn({
                    prompt: `Brainstorm this ${ROLE_WORD[cardForAction.role].toLowerCase()} with me: what are the open questions and the options for each?`,
                    cardId: cardForAction.id,
                    questionId: null,
                    rootId: null,
                    label: cardForAction.title,
                  });
                }
                return;
              case "ask-jamie":
                if (cardForAction) {
                  setPicked(cardForAction.id);
                  setCtx(null);
                  setSheet(false);
                  setChat(true);
                }
                return;
              case "add-option":
                setCtxSub((cur) => (cur === "add-option" ? null : "add-option"));
                return;
              case "work-through-jamie":
                if (target.kind === "question") {
                  setPicked(target.ask.id);
                  const rId = b ? rootOfAsk(b, target.ask.id) : target.ask.id;
                  const aboutCardId = b?.asks[rId]?.about ?? null;
                  startBrainstormTurn({
                    prompt: "Help me decide this question: lay out the options and what each leads to.",
                    cardId: aboutCardId,
                    questionId: target.ask.id,
                    rootId: rId,
                    label: target.ask.text,
                  });
                }
                return;
              case "undismiss":
                if (target.kind === "question") void undismissQuestion(target.ask.id);
                return;
              case "add-claim": {
                if (!activeBoardKey) return;
                const aboutId =
                  target.kind === "feature" || target.kind === "milestone" || target.kind === "initiative"
                    ? target.card.id
                    : target.kind === "question"
                      ? target.ask.id
                      : undefined;
                const aboutLabel =
                  target.kind === "feature" || target.kind === "milestone" || target.kind === "initiative"
                    ? target.card.title
                    : target.kind === "question"
                      ? target.ask.text
                      : undefined;
                const targetBox = aboutId ? visibleClaimTargetBoxes[aboutId] : undefined;
                openCreateClaim({
                  board: activeBoardKey,
                  x: targetBox ? Math.round(targetBox.x) : Math.round(ctx.worldX - CLAIM_W / 2),
                  y: targetBox ? Math.round(targetBox.y - CLAIM_H - 36) : Math.round(ctx.worldY - CLAIM_H / 2),
                  ...(aboutId ? { aboutId, aboutLabel } : {}),
                  anchor: { x: ctx.x, y: ctx.y },
                });
                return;
              }
              case "chain-claim":
                if (target.kind === "claim") chainNextClaim(target.claim);
                return;
              case "link-claim":
                if (target.kind === "claim") {
                  setCtx(null);
                  setPicked(null);
                  setPickedClaimId(target.claim.id);
                  setClaimLinkPickerOpen(true);
                  focusOverlay("detail");
                }
                return;
              case "delete":
                if (target.kind === "claim") deleteClaim(target.claim);
                else if (target.kind === "question") void dismissQuestion(target.ask.id);
                else if (target.kind === "feature" || target.kind === "milestone" || target.kind === "initiative") deleteCard(target.card);
                return;
            }
          };

          return (
            <div
              className="sb-menu sb-ctx"
              style={{ left: ctx.x, top: ctx.y, zIndex: zOf("ctx") }}
              onPointerDownCapture={() => focusOverlay("ctx")}
              role="menu"
              data-testid="ic-ctx-menu"
              data-ctx-target={target.kind}
            >
              {spec.header && (
                <div className="sb-ctx-head">
                  {spec.headerRole && <span className="sb-ctx-role">{spec.headerRole}</span>}
                  <h4>{spec.header}</h4>
                </div>
              )}
              {spec.sections.map((section, sIdx) => (
                <div key={sIdx} className="sb-ctx-sec">
                  {sIdx > 0 && <hr className="sb-ctx-sep" />}
                  {section.map((item) => {
                    const isSubOpen = !!item.submenu && ctxSub === item.submenu;
                    return (
                      <div key={item.id} className="sb-ctx-entry">
                        <button
                          type="button"
                          role="menuitem"
                          disabled={!!item.disabled}
                          aria-disabled={item.disabled || undefined}
                          title={item.disabledReason}
                          className={`sb-ctx-item${item.highlight ? " sb-ctx-highlight" : ""}${item.danger ? " sb-ctx-danger" : ""}${item.disabled ? " sb-ctx-disabled" : ""}${isSubOpen ? " ic-active" : ""}`}
                          data-testid={`ic-ctx-${item.id}`}
                          aria-expanded={item.submenu ? isSubOpen : undefined}
                          onClick={(e) => {
                            if (item.disabled) return;
                            runAction(item.id, e);
                          }}
                        >
                          <span className="sb-ctx-left">
                            {item.highlight && <BranchIcon />}
                            <span className="sb-ctx-text">
                              <span>{item.label}</span>
                              {item.disabled && item.disabledReason && (
                                <span className="sb-ctx-reason" data-testid={`ic-ctx-${item.id}-reason`}>
                                  {item.disabledReason}
                                </span>
                              )}
                            </span>
                          </span>
                          {item.submenu && <b aria-hidden="true">{isSubOpen ? "▾" : "▸"}</b>}
                        </button>
                        {item.submenu === "status" && isSubOpen && statusCard && (
                          <div className="sb-ctx-sub" role="group" aria-label="Change status" data-testid="ic-ctx-status-sub">
                            {STATUS_CHOICES.map((choice) => {
                              const active = currentStatus === choice.value;
                              return (
                                <button
                                  key={choice.value}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={active}
                                  className={`sb-ctx-sub-item${active ? " ic-active" : ""}`}
                                  data-testid={`ic-ctx-status-${choice.value.toLowerCase()}`}
                                  onClick={() => changeCardStatus(statusCard, choice.value)}
                                >
                                  <span className="sb-ctx-status-lbl">
                                    <i className={`sb-ctx-dot sb-ctx-dot-${choice.state}`} aria-hidden="true" />
                                    {choice.label}
                                  </span>
                                  {active && <b aria-hidden="true">✓</b>}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        {item.submenu === "move" && isSubOpen && target.kind === "feature" && (
                          <div className="sb-ctx-sub" role="group" aria-label="Move to milestone" data-testid="ic-ctx-move-sub">
                            {spec.otherMilestones.map((ms) => (
                              <button
                                key={ms.id}
                                type="button"
                                role="menuitem"
                                className="sb-ctx-sub-item"
                                data-testid={`ic-ctx-move-${ms.id}`}
                                onClick={() => moveFeatureToMilestone(target.card, ms.id, ms.title)}
                              >
                                <span>{ms.label}</span>
                              </button>
                            ))}
                          </div>
                        )}
                        {item.submenu === "add-option" && isSubOpen && target.kind === "question" && (
                          <div className="sb-ctx-opt-form" data-testid="ic-ctx-option-form">
                            <input
                              type="text"
                              autoFocus
                              placeholder="Option text…"
                              value={ctxOptionDraft}
                              onChange={(e) => setCtxOptionDraft(e.target.value)}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  submitCtxOption(target.ask.id);
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="sb-btn sb-small sb-primary"
                              disabled={!ctxOptionDraft.trim()}
                              onClick={() => submitCtxOption(target.ask.id)}
                            >
                              Add
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          );
        })()}
      {brainstormDone && (
        <BrainstormDonePopup
          notice={brainstormDone}
          shift={inset}
          zIndex={zOf("brainstorm-done")}
          onFocusOverlay={() => focusOverlay("brainstorm-done")}
          onDismiss={() => setBrainstormDone(null)}
          onMoveToBrainstorm={() => {
            const targetId = brainstormDone.rootId;
            const alreadyThere = inBrainstorm && activeBrainstorm === targetId;
            setBrainstormDone(null);
            takeControl();
            if (alreadyThere) {
              fit(true);
            } else {
              openBrainstorm(targetId);
            }
          }}
        />
      )}
      {composer && (
        <StartBrainstormComposer
          x={composer.x}
          y={composer.y}
          submitting={composer.submitting}
          onCancel={() => setComposer(null)}
          onSubmit={(q) => void submitStartBrainstorm(q)}
          zIndex={zOf("composer")}
          onFocusOverlay={() => focusOverlay("composer")}
        />
      )}
      {creatingFeature && plan && (
        <div
          className="sb-create-pop"
          role="dialog"
          aria-label="New feature"
          data-testid="ic-create-feature-dialog"
          style={
            creatingFeature.anchor
              ? { left: creatingFeature.anchor.x, top: creatingFeature.anchor.y, zIndex: zOf("create") }
              : { zIndex: zOf("create") }
          }
          onPointerDownCapture={() => focusOverlay("create")}
        >
          <div className="sb-create-head">
            <h4>
              {creatingFeature.depLink?.kind === "dependent"
                ? "Add dependent feature"
                : creatingFeature.depLink?.kind === "prerequisite"
                  ? "Add prerequisite feature"
                  : "New feature"}
            </h4>
            <button type="button" className="sb-unlink" aria-label="Close" onClick={() => setCreatingFeature(null)}>
              ×
            </button>
          </div>
          {creatingFeature.depLink && (
            <div className="sb-create-dep" data-testid="ic-create-feature-dep-banner">
              <span>
                {creatingFeature.depLink.kind === "dependent" ? "Depends on " : "Prerequisite for "}
                <strong>{creatingFeature.depLink.featureTitle}</strong>
              </span>
              <button
                type="button"
                className="sb-unlink"
                title="Remove dependency link"
                aria-label="Remove dependency link"
                onClick={() => setCreatingFeature((prev) => (prev ? { ...prev, depLink: undefined } : null))}
              >
                ×
              </button>
            </div>
          )}
          <label className="sb-create-field">
            <span>Feature name</span>
            <input
              type="text"
              autoFocus
              placeholder="e.g. OAuth sign-in flow"
              data-testid="ic-create-feature-title"
              value={creatingFeature.title}
              onChange={(e) => setCreatingFeature((prev) => (prev ? { ...prev, title: e.target.value, error: null } : null))}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submitCreateFeature();
                }
              }}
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
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void submitCreateFeature();
                  }
                }}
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
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
          {creatingFeature.error && <span className="sb-seq-err">{creatingFeature.error}</span>}
          <div className="sb-create-actions">
            <button type="button" className="sb-btn sb-small" onClick={() => setCreatingFeature(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="sb-btn sb-primary sb-small"
              data-testid="ic-create-feature-submit"
              disabled={creatingFeature.submitting}
              onClick={() => void submitCreateFeature()}
            >
              {creatingFeature.submitting ? "Adding…" : "Create feature"}
            </button>
          </div>
        </div>
      )}
      {tracksModalParentId && plan && (() => {
        const parentCard = plan.cards[tracksModalParentId];
        if (!parentCard) return null;
        const isGoal = parentCard.role === "goal";
        const initId = isGoal ? parentCard.id : (plan.parent[parentCard.id] ?? goal);
        const trackParentKey = isGoal ? "" : parentCard.id;
        const existingTracks = initId ? parallelTracksFrom(plan, initId, trackParentKey) : [];
        return (
          <ParallelTracksModal
            parentCard={parentCard}
            tracks={existingTracks}
            onAddTrack={(trackName, milestoneName) => submitCreateParallelTrack(parentCard, trackName, milestoneName)}
            onSelectTrack={(milestoneId) => {
              takeControl();
              setPicked(milestoneId);
              if (layout?.spots[milestoneId]) show(milestoneId);
            }}
            onClose={() => setTracksModalParentId(null)}
          />
        );
      })()}
      {pickedArc && !arcDrag && plan && (() => {
        const fromCard = plan.cards[pickedArc.from];
        const toCard = plan.cards[pickedArc.to];
        if (!fromCard || !toCard) return null;
        const reversible = canReverseDep(plan, pickedArc.from, pickedArc.to);
        return (
          <div
            className="sb-menu sb-arc-pop"
            data-testid="ic-arc-popover"
            style={{ left: pickedArc.x, top: pickedArc.y, zIndex: zOf("arc") }}
            onPointerDownCapture={() => focusOverlay("arc")}
          >
            <div className="sb-arc-title">
              <strong>{fromCard.title}</strong>
              <span aria-hidden="true"> → </span>
              <strong>{toCard.title}</strong>
            </div>
            <div className="sb-arc-hint">Drag either endpoint handle to reassign</div>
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
      {arcDrag && plan && (() => {
        let label =
          arcDrag.endpoint === "from"
            ? "Drop on a highlighted feature to reassign prerequisite"
            : "Drop on a highlighted feature to reassign dependent";
        let bad = false;
        let ok = false;
        if (arcDrag.check) {
          if (arcDrag.check.ok) {
            if (arcDrag.check.unchanged) {
              label = "Keep current connection";
            } else {
              const pre = plan.cards[arcDrag.check.newPrereqId]?.title ?? "Prerequisite";
              const dep = plan.cards[arcDrag.check.newDependentId]?.title ?? "Dependent";
              label = `Reassign: ${pre} → ${dep}`;
              ok = true;
            }
          } else {
            label = arcDrag.check.message;
            bad = true;
          }
        }
        return (
          <div
            className={`sb-drag-pill${bad ? " sb-drag-pill-bad" : ok ? " sb-drag-pill-ok" : ""}`}
            data-testid="ic-drag-pill"
            style={{ left: arcDrag.pointerClient.x + 14, top: arcDrag.pointerClient.y + 14 }}
          >
            {label}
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
        const card = plan.cards[seqDrag.featureId];
        const title = card?.title ?? "Feature";
        const hasSeq = card && typeof card.props["sequence"] === "number" && Number.isFinite(card.props["sequence"]);
        let label = "Drop on a step, sibling, or another milestone";
        let bad = false;
        let ok = false;
        if (seqDrag.result) {
          if (seqDrag.result.ok) {
            label = seqDrag.result.label;
            ok = Boolean(seqDrag.result.moveToGroupId) || seqDrag.result.updates.length > 0;
          } else {
            label = seqDrag.result.message;
            bad = seqDrag.result.reason !== "self";
          }
        }
        return (
          <div
            className="sb-drag-ghost-wrap"
            data-testid="ic-drag-ghost"
            style={{ left: seqDrag.pointerClient.x + 14, top: seqDrag.pointerClient.y + 14 }}
          >
            <div className={`sb-drag-ghost sb-drag-ghost-tile sb-s-${card?.state ?? "idle"}`}>
              <span className="sb-tile-row">
                {hasSeq && <span className="sb-step-num">{card.seq}</span>}
                <span className="sb-drag-ghost-title">{title}</span>
              </span>
            </div>
            <div
              className={`sb-drag-badge${bad ? " sb-drag-pill-bad" : ok ? " sb-drag-pill-ok" : ""}`}
              data-testid="ic-drag-pill"
            >
              {label}
            </div>
          </div>
        );
      })()}
      {msDrag && plan && (() => {
        const card = plan.cards[msDrag.milestoneId];
        const title = card?.title ?? "Milestone";
        const featCount = (plan.kids[msDrag.milestoneId] ?? []).filter((k) => plan.cards[k]?.role === "work" && !plan.cards[k]?.pencil).length;
        let label = "Drop before/after a milestone or onto another track";
        let bad = false;
        let ok = false;
        if (msDrag.result) {
          if (msDrag.result.ok) {
            label = msDrag.result.label;
            ok = msDrag.result.updates.length > 0;
          } else {
            label = msDrag.result.message;
            bad = msDrag.result.reason !== "self";
          }
        }
        return (
          <div
            className="sb-drag-ghost-wrap"
            data-testid="ic-ms-drag-ghost"
            style={{ left: msDrag.pointerClient.x + 14, top: msDrag.pointerClient.y + 14 }}
          >
            <div className={`sb-drag-ghost sb-drag-ghost-card sb-s-${card?.state ?? "idle"}`}>
              <span className="sb-meta">
                <i className={`sb-dot sb-s-${card?.state ?? "idle"}`} />
                {featCount > 0 ? `${featCount} feature${featCount === 1 ? "" : "s"}` : "Milestone"}
              </span>
              <span className="sb-drag-ghost-title">{title}</span>
            </div>
            <div
              className={`sb-drag-badge${bad ? " sb-drag-pill-bad" : ok ? " sb-drag-pill-ok" : ""}`}
              data-testid="ic-drag-pill"
            >
              {label}
            </div>
          </div>
        );
      })()}
      {data?.truncated && <div className="sb-cut">Too many cards to show them all.</div>}
      {inBrainstorm ? (
        <div className="sb-legend" aria-label="Brainstorm legend">
          <span><i className="sb-dot sb-s-block" /> Open decision</span>
          <span><i className="sb-dot sb-s-done" /> Chosen path</span>
        </div>
      ) : (
        goal &&
        layout &&
        (layout.depArcs.length > 0 || layout.plots.some((p) => p.miniRoad)) && (
          <div className="sb-legend" aria-label="Feature status legend">
            <span><i className="sb-dot sb-s-done" /> Done</span>
            <span><i className="sb-dot sb-s-prog" /> Active</span>
            <span><i className="sb-wait-dot" /> Waiting</span>
            <span className="sb-legend-arrow">→ Prerequisite</span>
          </div>
        )
      )}
    </div>
    </CanvasRefsContext.Provider>
  );
}
