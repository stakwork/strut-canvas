// Jamie on the canvas: a message bar on the desk, and the conversation docked
// beside the canvas. Each turn is a run of the same `orchestrator` the Jamie
// app talks to, as the viewer; what the viewer has picked rides along in the
// turn's context, with ref_ids. The thread is drawn with strut/jamie's own
// pieces — its Markdown, Composer (attachments, model/agent/effort pickers,
// "/" Concept autocomplete, Stop), JobCard, ProposalCard, SecretBox,
// Deliverables, ArtifactCard (PullRequestCard, RequirementsCard, CaptchaCard,
// AppClaims), SignInCard, ErrorCard, TurnAttachments — compiled in.
//
// It follows a turn as live as a non-first-party app may: long-polling each
// in-flight turn (`run/get { wait }`), reading its events once settled for
// jobs and proposals, and reading job updates/proposals for any jobs it started.
import { Component, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Bot, ExternalLink, Loader2, Maximize2, Square } from "lucide-react";
import { assistantJobs, filesData, runKeys, useAppState, useHost, useJobUpdates, useRun, useRunEvents, useStrutClient, type RunSummary } from "@strut/kit";
import { friendlyError } from "@strut/kit/folds";
import { CanvasMarkdown as Markdown, LinkedText } from "./CanvasRef";
import { ConceptProposalModal } from "./ConceptProposalModal";
import { JobCard, useJob } from "strut/jamie/components/JobCard";
import { ArtifactCard } from "strut/jamie/components/ArtifactCard";
import { Deliverables } from "strut/jamie/components/Deliverables";
import { ProposalCard } from "strut/jamie/components/ProposalCard";
import { ThreadCards } from "strut/jamie/components/PullRequestCard";
import { Composer } from "strut/jamie/components/Composer";
import { SecretBox } from "strut/jamie/components/SecretBox";
import { SignInCard } from "strut/jamie/components/SignInCard";
import { ErrorCard } from "strut/jamie/components/ErrorCard";
import { TurnAttachments } from "strut/jamie/components/Attachments";
import { Plan } from "strut/jamie/components/Concepts";
import { CopyButton, Notice, Pill, errorText } from "strut/jamie/components/bits";
import { useModelPick, useStop } from "strut/jamie/hooks";
import { DEFAULT_EFFORT, NEW_CHAT, modelParams, pickedAgent, pickedAgentModel, sendRefusal, signInOf, silentReply, turnContext, withoutAsk, type SendRefusal } from "strut/jamie/lib/chat";
import { carded, threadCardKey, type Shown } from "strut/jamie/lib/artifacts";
import { askMarkdown, cardTurn, jobLook, jobRunWorkflow, liveStrip, settledChecklist, type LiveUpdate } from "strut/jamie/lib/jobs";
import { prOf } from "strut/jamie/lib/pr";
import { planConcepts } from "strut/jamie/lib/trace";
import type { ArtifactRef, ProposalBrief, TurnJob } from "strut/jamie/lib/types";
import {
  INITIAL_VISIBLE_TURNS,
  OLDER_TURNS_PAGE_SIZE,
  activeRunningRunId,
  assignSessionProposalsToTurns,
  attachmentsFromRun,
  computeChatHeaderStatus,
  extractAsk,
  implementRunsOf,
  isConceptProposalStep,
  isNearBottom,
  isNearTop,
  isTurnInFlight,
  jobSummaryParts,
  mergeProposals,
  newestSettledAt,
  nextVisibleTurnCount,
  normalizeJamieAppArtifact,
  preservedScrollTop,
  proposalsForSession,
  proposalsFromEvents,
  proposalsFromJobUpdates,
  pruneSeenThreads,
  threadCardsForRuns,
  turnRunsFor,
  visibleRunIdsWindow,
  type ChangedThread,
  type JobRunEntry,
  type SeenThreadsState,
  type ThreadStatusKind,
} from "../lib/jamie";

const say = (err: unknown) => (err instanceof Error ? err.message : String(err));
const ASSISTANT = "orchestrator";
/** The builder's own test conversations (the v63–v64 checks, sessions "infinite-canvas" and "infinite-canvas-…"): never listed or opened. */
const HIDDEN = ["infinite-canvas"];
const isHidden = (s: string) => HIDDEN.some((h) => s === h || s.startsWith(`${h}-`));
/** A new conversation's id, named as the earlier Infinite Canvas named them, so old and new list together. */
export const newSession = () => `canvas-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** One of the viewer's conversations held in this app or in Jamie, as `threads` reads them in place. */
export interface Thread {
  session: string;
  title: string;
  startedAt: string;
  lastAt: string;
  turns: number;
  runIds: string[];
  running: boolean;
  waiting?: boolean;
  source?: "canvas" | "jamie";
}

/** A turn this page sent: shown the moment it is sent, with its run once the launch answers. */
interface Sent {
  key: string;
  session: string;
  prompt: string;
  runId?: string;
  error?: string;
  turnKey?: string;
}

interface SayOpts {
  session?: string;
  about?: string;
  files?: readonly File[];
  pick?: string;
  model?: string;
  effort?: string;
  turnKey?: string;
}

const promptOf = (r: RunSummary | undefined) => {
  const p = (r?.input as { prompt?: unknown } | undefined)?.prompt;
  return typeof p === "string" ? p : "";
};

/** The viewer's conversations on the canvas: the list, the open one's turns, the ones just sent, and a turn sent with what is picked.
 *  The canvas opens on a new conversation, as the Jamie app does; an earlier one opens from the list and goes on in its own thread. */
function useJamie(about: string, open: boolean) {
  const host = useHost();
  const client = useStrutClient();
  const [thread, setThread] = useState<string>(newSession);
  const [sent, setSent] = useState<Sent[]>([]);
  const hasLocalInFlightRef = useRef(false);
  hasLocalInFlightRef.current = sent.some((s) => !s.error);
  // The list: the turns where they live (this app's orchestrator runs, the viewer's own), grouped by session on the server.
  // Polls in the background while the panel is open so status changes on other chats surface without opening Chats.
  const threads = useQuery({
    queryKey: ["ic", "jamie-threads"],
    enabled: open,
    queryFn: () => client.run<{ threads: Thread[]; cut: boolean }>("stadeum/canvas/threads", { hide: HIDDEN }),
    staleTime: 10_000,
    refetchInterval: (q) => {
      if (!open) return false;
      const anyRunning = q.state.data?.threads?.some((t) => t.running) || hasLocalInFlightRef.current;
      return anyRunning ? 8_000 : 25_000;
    },
  });
  const current = threads.data?.threads.find((t) => t.session === thread);
  const allRunIds = current?.runIds ?? [];
  const [visibleCount, setVisibleCount] = useState<number>(INITIAL_VISIBLE_TURNS);
  const prevThreadLenRef = useRef<{ session: string; len: number }>({ session: thread, len: 0 });
  useEffect(() => {
    const prev = prevThreadLenRef.current;
    if (prev.session !== thread) {
      prevThreadLenRef.current = { session: thread, len: allRunIds.length };
      setVisibleCount(INITIAL_VISIBLE_TURNS);
      return;
    }
    if (prev.len > 0 && allRunIds.length > prev.len) {
      const delta = allRunIds.length - prev.len;
      setVisibleCount((v) => v + delta);
    }
    prevThreadLenRef.current = { session: thread, len: allRunIds.length };
  }, [thread, allRunIds.length]);
  // Only fetch the newest window of turns on open; older turns load on demand as the user scrolls up.
  const visibleWindow = useMemo(() => visibleRunIdsWindow(allRunIds, visibleCount), [allRunIds, visibleCount]);
  const reads = useQueries({
    queries: visibleWindow.runIds.map((runId) => ({
      queryKey: runKeys.run(ASSISTANT, runId),
      queryFn: () => client.run<RunSummary>("run/get", { workflow: ASSISTANT, runId }),
      staleTime: (q: { state: { data?: RunSummary } }) => (isTurnInFlight(q.state.data) ? 0 : Infinity),
    })),
  });
  const loadingOlder = reads.some((q) => q.isLoading);
  const history = useMemo(
    () => reads.map((q) => q.data).filter((r): r is RunSummary => !!r),
    [reads.map((q) => `${q.data?.runId}:${q.data?.status}:${q.dataUpdatedAt}`).join(",")],
  );
  const [refusal, setRefusal] = useState<SendRefusal | null>(null);
  const aboutRef = useRef(about);
  aboutRef.current = about;
  // A sent turn leaves the local list once the read-back history has it.
  const known = new Set(history.map((r) => r.runId));
  const live = sent.filter((s) => s.session === thread && (!s.runId || !known.has(s.runId)));
  const sentRunIds = useMemo(() => live.map((s) => s.runId).filter((id): id is string => !!id), [live]);
  // Observe locally sent runs from the same React Query cache entry that LiveTurn's useRun populates.
  const sentReads = useQueries({
    queries: sentRunIds.map((runId) => ({
      queryKey: runKeys.run(ASSISTANT, runId),
      queryFn: () => client.run<RunSummary>("run/get", { workflow: ASSISTANT, runId }),
      enabled: false,
    })),
  });
  const sentRuns = useMemo(() => {
    const map = new Map<string, RunSummary>();
    for (const q of sentReads) {
      if (q.data) map.set(q.data.runId, q.data);
    }
    return map;
  }, [sentReads.map((q) => `${q.data?.runId}:${q.data?.status}:${q.dataUpdatedAt}`).join(",")]);
  return {
    thread,
    threads: threads.data?.threads ?? [],
    threadsLoaded: threads.isSuccess,
    threadsCut: !!threads.data?.cut,
    threadsLoading: threads.isLoading,
    threadsError: threads.error ? say(threads.error) : null,
    history,
    sentRuns,
    hasOlder: visibleWindow.hasOlder,
    hiddenCount: visibleWindow.hiddenCount,
    totalTurns: allRunIds.length,
    loadingOlder,
    loadOlder: () => {
      if (!visibleWindow.hasOlder || loadingOlder) return false;
      setVisibleCount((v) => nextVisibleTurnCount(v, allRunIds.length, OLDER_TURNS_PAGE_SIZE));
      return true;
    },
    sent: live,
    allSent: sent,
    refusal,
    clearRefusal: () => setRefusal(null),
    sending: live.some((s) => !s.runId && !s.error),
    /** A turn of ours ended: read the list again so it joins the history. */
    settled: () => void threads.refetch(),
    open: (session: string) => {
      setRefusal(null);
      if (session !== thread) setVisibleCount(INITIAL_VISIBLE_TURNS);
      setThread(session);
    },
    newChat: () => {
      setRefusal(null);
      setVisibleCount(INITIAL_VISIBLE_TURNS);
      setThread(newSession());
    },
    /** Send a turn. The message shows at once; true when the launch was taken. `session` sends it into that
     *  conversation (one just opened), and `about` replaces what the viewer has picked on the canvas. */
    say: async (text: string, opts: SayOpts = {}): Promise<boolean> => {
      const files = opts.files ?? [];
      const prompt = text.trim() || (files.length ? "See the attached files." : "");
      if (!prompt) return false;
      setRefusal(null);
      const key = `${Date.now()}:${Math.random()}`;
      const session = opts.session ?? thread;
      setSent((all) => [...all, { key, session, prompt, ...(opts.turnKey ? { turnKey: opts.turnKey } : {}) }]);
      try {
        const ctx = turnContext(new Date(), (host as { timeZone?: string }).timeZone);
        const about = opts.about ?? aboutRef.current;
        const line = `${ctx.line}${about ? `${about} ` : ""}`;
        const pick = opts.pick ?? "";
        const agent = pickedAgent(pick);
        const agentModel = pickedAgentModel(pick);
        const model = agent ? "" : (opts.model ?? pick);
        const attachments = files.length ? await filesData(files, client) : undefined;
        const l = await client.run<{ runId: string }>("run/launch", {
          workflow: ASSISTANT,
          input: {
            prompt,
            session,
            context: { ...ctx, line },
            ...(agent ? { agent, ...(agentModel ? { model: agentModel } : {}) } : {}),
          },
          ...modelParams(model, opts.effort ?? ""),
          ...(attachments ? { attachments } : {}),
        });
        setSent((all) => all.map((s) => (s.key === key ? { ...s, runId: l.runId } : s)));
        return true;
      } catch (err) {
        const msg = errorText(err);
        setSent((all) => all.map((s) => (s.key === key ? { ...s, error: msg } : s)));
        setRefusal(sendRefusal(msg));
        return false;
      }
    },
  };
}
type JamieState = ReturnType<typeof useJamie>;

/** A textarea that grows with its text, from one line up to about 8, then scrolls inside; shrinks back when the text goes. */
function AutoTextarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    const cs = getComputedStyle(el);
    const line = parseFloat(cs.lineHeight) || 20;
    const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
    const max = line * 8 + pad;
    el.style.height = Math.min(el.scrollHeight + (parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)), max) + "px";
    el.style.overflowY = el.scrollHeight + 2 > max ? "auto" : "hidden";
  }, [props.value]);
  return <textarea ref={ref} {...props} />;
}

/** The bar on the desk: type to Jamie about what is picked. Enter sends and opens the chat; Shift+Enter adds a line. */
function JamieBar({ jamie, subject, status, onOpen, shift }: { jamie: JamieState; subject: string | null; status?: string | null; onOpen: () => void; shift: number }) {
  const [text, setText] = useState("");
  const { pick } = useModelPick();
  const submit = () => {
    const words = text;
    if (!words.trim()) return;
    setText("");
    onOpen();
    void jamie.say(words, { pick });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
    if (e.key === "Escape") e.currentTarget.blur();
  };
  return (
    <div className="sb-jbar" style={{ left: `calc(50% + ${shift / 2}px)` }} data-testid="ic-jamie-bar">
      <div className="sb-jchips">
        {status && <span className="sb-jchip sb-jstatus">{status}</span>}
        {subject && <span className="sb-jchip sb-jquiet">About: {subject}</span>}
        <button type="button" className="sb-jchip" onClick={onOpen}>
          ⤢ Full chat
        </button>
      </div>
      <div className="sb-jfield">
        <AutoTextarea rows={1} value={text} placeholder={subject ? "Ask about this, or tell Jamie what to change" : "Message Jamie"} aria-label="Message Jamie" onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
      </div>
    </div>
  );
}

/** Jamie's failure is Jamie's alone: the canvas stays up, and the bar says what went wrong. */
class Guard extends Component<{ children: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };
  static getDerivedStateFromError(err: unknown) {
    return { error: say(err) };
  }
  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div className="sb-jbar" style={{ left: "50%" }}>
        <div className="sb-jfield">
          <span className="sb-need">Jamie could not start here: {this.state.error}</span>
        </div>
      </div>
    );
  }
}

interface DockProps {
  /** What the viewer is looking at, with ref_ids: added to every turn. */
  about: string;
  subject: string | null;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  shift: number;
  /** A turn the canvas itself sends (its right-click menu or Start brainstorm); a new `n` is a new turn. With
   *  `session`, that conversation opens first and the turn goes there; explicit `about` overrides the live canvas
   *  context (e.g. a brand-new brainstorm before the graph refresh lands). */
  ask?: { text?: string; session?: string; about?: string; turnKey?: string; n: number } | null;
  /** Called when a tracked turn (started with `ask.turnKey`) finishes, errors, or is cancelled. */
  onTurnSettled?: (turnKey: string, status: string) => void;
  /** A job to show (a press on it under Working now); a new `n` is a new press. */
  focusJob?: { job: string; n: number } | null;
  /** Live call scribe status line (e.g. "Taking notes"), shown as a chip above the bar. */
  status?: string | null;
  /** Restored conversation session id from saved canvas view state, applied once when loaded. */
  restoredThread?: string | null;
  /** Notified whenever the active Jamie conversation session changes. */
  onThreadChange?: (session: string) => void;
  zIndex?: number;
  onFocusOverlay?: () => void;
}

export function JamieDock(props: DockProps) {
  return (
    <Guard>
      <Dock {...props} />
    </Guard>
  );
}

/** A job opened from Working now: its newest run, and the conversation of this app's that started it, if one did. */
interface Focus {
  job: string;
  runId?: string;
  workflow?: string;
  /** The conversation it came from is open: its card is in the thread. */
  inThread: boolean;
  n: number;
}

function Dock({ about, open, onOpen, onClose, shift, ask, onTurnSettled, subject, focusJob, status, restoredThread, onThreadChange, zIndex, onFocusOverlay }: DockProps) {
  const jamie = useJamie(about, open);
  const client = useStrutClient();
  const onTurnSettledRef = useRef(onTurnSettled);
  onTurnSettledRef.current = onTurnSettled;
  const settledTurnKeysRef = useRef<Set<string>>(new Set());
  // Track any canvas-initiated brainstorm turns (identified by `turnKey`) even when the Jamie sidebar is closed,
  // reusing the shared `runKeys.run(ASSISTANT, runId)` cache entry so the indicator clears as soon as the turn ends.
  const trackedTurns = useMemo(
    () => jamie.allSent.filter((s) => !!s.turnKey && !settledTurnKeysRef.current.has(s.turnKey)),
    [jamie.allSent],
  );
  const trackedRunQueries = useQueries({
    queries: trackedTurns
      .filter((s): s is Sent & { turnKey: string; runId: string } => !!s.runId && !s.error)
      .map((s) => ({
        queryKey: runKeys.run(ASSISTANT, s.runId),
        queryFn: () => client.run<RunSummary>("run/get", { workflow: ASSISTANT, runId: s.runId }),
        staleTime: (q: { state: { data?: RunSummary } }) => (isTurnInFlight(q.state.data) ? 0 : Infinity),
        refetchInterval: (q: { state: { data?: RunSummary } }) => (isTurnInFlight(q.state.data) ? 2_500 : false),
      })),
  });
  const trackedStatusSig = trackedRunQueries
    .map((q) => `${q.data?.runId ?? ""}:${q.data?.status ?? ""}:${q.dataUpdatedAt}`)
    .join(",");
  useEffect(() => {
    for (const s of trackedTurns) {
      if (!s.turnKey || settledTurnKeysRef.current.has(s.turnKey)) continue;
      if (s.error) {
        settledTurnKeysRef.current.add(s.turnKey);
        onTurnSettledRef.current?.(s.turnKey, "error");
      }
    }
    const withRun = trackedTurns.filter((s): s is Sent & { turnKey: string; runId: string } => !!s.runId && !s.error);
    withRun.forEach((s, idx) => {
      if (settledTurnKeysRef.current.has(s.turnKey)) return;
      const data = trackedRunQueries[idx]?.data;
      if (data && !isTurnInFlight(data)) {
        settledTurnKeysRef.current.add(s.turnKey);
        onTurnSettledRef.current?.(s.turnKey, data.status);
      }
    });
  }, [trackedTurns, trackedStatusSig]);
  const appliedRestoredThreadRef = useRef<string | null>(null);
  useEffect(() => {
    if (!restoredThread || appliedRestoredThreadRef.current === restoredThread) return;
    appliedRestoredThreadRef.current = restoredThread;
    if (!ask && !focusJob && jamie.thread !== restoredThread) {
      jamie.open(restoredThread);
    }
  }, [restoredThread, ask, focusJob]);
  const onThreadChangeRef = useRef(onThreadChange);
  onThreadChangeRef.current = onThreadChange;
  useEffect(() => {
    onThreadChangeRef.current?.(jamie.thread);
  }, [jamie.thread]);
  const asked = useRef(0);
  useEffect(() => {
    if (!ask || asked.current === ask.n) return;
    asked.current = ask.n;
    if (ask.session) jamie.open(ask.session);
    // Explicit `ask.about` wins (e.g. a newly created brainstorm before graph re-read finishes);
    // a handoff from elsewhere (the Calls page: `ask.session` without `ask.about`) sends its own context alone.
    if (ask.text) {
      const opts: SayOpts = {};
      if (ask.session) opts.session = ask.session;
      if (ask.about !== undefined) opts.about = ask.about;
      else if (ask.session) opts.about = "";
      if (ask.turnKey) opts.turnKey = ask.turnKey;
      void jamie.say(ask.text, opts);
    }
  }, [ask, jamie]);
  // As the Jamie app opens a job: the conversation that started it, scrolled to its card. A job no conversation
  // of this app's started (one begun elsewhere) shows as its own card at the top of the chat.
  const [focus, setFocus] = useState<Focus | null>(null);
  useEffect(() => {
    if (!focusJob) return;
    let gone = false;
    setFocus({ job: focusJob.job, inThread: false, n: focusJob.n });
    void client
      .run<{ runs?: Array<{ workflow: string; runId: string; parentRunId?: string; startedBy?: { workflow?: string; session?: string } }> }>("job/get", { job: focusJob.job })
      .then((v) => {
        if (gone) return;
        const turn = (v.runs ?? []).find((r) => !r.parentRunId);
        const from = (v.runs ?? []).map((r) => r.startedBy).find((s) => s?.workflow === ASSISTANT && s.session);
        const raw = from?.session;
        const name = raw?.startsWith("app/") ? raw.split("/").slice(3).join("/") : raw;
        const session = name && !isHidden(name) ? name : null;
        if (session) jamie.open(session);
        setFocus({ job: focusJob.job, ...(turn ? { runId: turn.runId, workflow: turn.workflow } : {}), inThread: !!session, n: focusJob.n });
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [focusJob?.n]);
  return open ? <JamiePanel jamie={jamie} focus={focus} onClose={onClose} zIndex={zIndex} onFocusOverlay={onFocusOverlay} /> : <JamieBar jamie={jamie} subject={subject} status={status ?? null} onOpen={onOpen} shift={shift} />;
}

/** Jamie's working card, as the Jamie app draws it. */
function Working({ stopping }: { stopping?: boolean }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2.5" data-testid="ic-jamie-working">
      <Loader2 className="size-3.5 animate-spin text-sky-600" />
      <span className="text-sm font-medium">{stopping ? "Stopping…" : "Jamie is working on it"}</span>
    </div>
  );
}

/** The person's words (and any attached files), at once. */
function You({ text, details, run }: { text: string; details?: boolean; run?: RunSummary }) {
  const attachments = useMemo(() => attachmentsFromRun(run), [run]);
  return (
    <div className="flex flex-col items-end gap-1.5">
      {text && (
        <div data-chat-bubble="you" className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-primary px-3 py-2 text-sm text-primary-foreground shadow-sm" data-testid="ic-jamie-you">
          <LinkedText text={text} />
        </div>
      )}
      {details && text && <CopyButton text={text} label="Copy message" className="-my-1 size-5 [&_svg]:size-3" />}
      {run && attachments.length > 0 && <TurnAttachments files={attachments} workflow={ASSISTANT} runId={run.runId} />}
    </div>
  );
}

/** Context callback to open any proposal card in a spacious modal over the canvas. */
const ProposalExpandCtx = createContext<((brief: ProposalBrief) => void) | null>(null);

/** Renders a ProposalCard from strut/jamie inline, with an Expand button to open Concept/editable
 *  proposals in a spacious modal and a direct link to strut for pending/failed cards. */
function CanvasProposalCard({ brief }: { brief: ProposalBrief }) {
  const host = useHost();
  const onExpand = useContext(ProposalExpandCtx);
  const actionable = brief.status === "pending" || brief.status === "failed";
  const canExpand =
    !!onExpand &&
    (isConceptProposalStep(brief.step) ||
      !!brief.card?.editable?.length ||
      !!brief.card?.fields?.some((f) => f.kind === "diff"));
  return (
    <div className="space-y-1" data-testid="ic-proposal-wrap" data-proposal-id={brief.id}>
      <ProposalCard brief={brief} />
      {(canExpand || actionable) && (
        <div className="flex items-center justify-between gap-2 px-1">
          {canExpand ? (
            <button
              type="button"
              onClick={() => onExpand!(brief)}
              data-testid="ic-proposal-expand"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline"
            >
              <Maximize2 className="size-3" />
              Open in modal
            </button>
          ) : (
            <span />
          )}
          {actionable && (
            <button
              type="button"
              onClick={() => void host.openLink(brief.url || `/proposals/${encodeURIComponent(brief.id)}`)}
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground hover:underline"
            >
              <ExternalLink className="size-3" />
              Open in Strut
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Reads proposals emitted by a job started in this turn (from the job's run/events, live job/updates, and proposal/list). */
function JobProposals({ job, workflow, runId, includeListed, settled, exclude }: { job: string; workflow?: string; runId: string; includeListed: boolean; settled?: boolean; exclude: ReadonlySet<string> }) {
  const client = useStrutClient();
  const { updates } = useJobUpdates(job, { live: false });
  const jobEvents = useRunEvents(workflow ?? "job", runId, { enabled: !!settled && !!runId });
  const listed = useQuery({
    queryKey: ["ic", "job-proposals", job, settled ? "done" : "live"],
    enabled: includeListed,
    queryFn: () => client.run<{ proposals?: ProposalBrief[] }>("proposal/list", { job, limit: 50 }).catch(() => ({ proposals: [] })),
    staleTime: 15_000,
  });
  const proposals = useMemo(() => {
    const fromEvents = proposalsFromEvents(jobEvents.data);
    const fromUpdates = proposalsFromJobUpdates(updates, runId);
    const fromList = includeListed ? (listed.data?.proposals ?? []) : [];
    return mergeProposals(fromEvents, fromUpdates, fromList).filter((p) => !exclude.has(p.id));
  }, [jobEvents.data, updates, runId, includeListed, listed.data, exclude]);
  if (!proposals.length) return null;
  return (
    <>
      {proposals.map((p) => (
        <CanvasProposalCard key={p.id} brief={p} />
      ))}
    </>
  );
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

interface SpawnedImplementJob {
  job: string;
  title: string;
  workflow: string;
  runId: string | null;
  status: string;
  running: boolean;
  text: string;
  ask?: unknown;
  error?: string | null;
  artifacts: ArtifactRef[];
  updates: LiveUpdate[];
  proposals: ProposalBrief[];
}

/** Renders a spawned implementation job (created via `stadeum/canvas/implement`) with its live status/checklist, completion summary, deliverables, and proposals. */
function SpawnedImplementCard({ item, excludeProposals }: { item: SpawnedImplementJob; excludeProposals: ReadonlySet<string> }) {
  const ask = useMemo(() => extractAsk(item.ask).message, [item.ask]);
  const look = jobLook(item.status, ask);
  const strip = useMemo(() => liveStrip(item.updates, item.runId ?? undefined), [item.updates, item.runId]);
  const plan = useMemo(() => planConcepts(settledChecklist(strip.items, item.status)), [strip.items, item.status]);
  const hasPlan = plan.steps.length > 0;
  const ended = !item.running && (item.status === "success" || item.status === "error");
  const cleanedText = useMemo(() => {
    if (!ended) return "";
    const cleaned = withoutAsk(item.text, ask).trim();
    return cleaned && !silentReply(cleaned) ? cleaned : "";
  }, [ended, item.text, ask]);

  const cardedArts = useMemo(() => (item.artifacts ?? []).filter(carded), [item.artifacts]);
  const prsAndCaptchas = useMemo(() => cardedArts.filter((a) => a.kind === "captcha" || !!prOf(a)), [cardedArts]);
  const bodyArts = useMemo(
    () => (ended ? cardedArts.filter((a) => a.kind !== "captcha" && a.kind !== "prd" && !prOf(a)) : []),
    [ended, cardedArts],
  );
  const implRuns = useMemo(() => {
    const wf = item.workflow || "job";
    return {
      byJob: new Map(item.runId ? [[item.job, { workflow: wf, runId: item.runId }]] : []),
      byRun: new Map(item.runId ? [[item.runId, { workflow: wf, runId: item.runId }]] : []),
    };
  }, [item.job, item.workflow, item.runId]);
  const friendly = item.error && item.status === "error" ? friendlyError(item.error) : null;
  const proposals = useMemo(
    () => mergeProposals(item.proposals ?? []).filter((p) => !excludeProposals.has(p.id)),
    [item.proposals, excludeProposals],
  );

  return (
    <div className="space-y-2" data-testid="ic-tracked-job" data-job={item.job} data-spawned="implement">
      <div className="rounded-lg border bg-card text-card-foreground" data-testid="job-card" data-job={item.job} data-status={item.status}>
        <div className="flex min-w-0 items-center gap-2 px-3 py-2.5">
          <Bot className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium" title={item.title}>
            {item.title}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">build</span>
          <Pill tone={look.tone} spin={item.running}>
            {look.label}
          </Pill>
        </div>
        {item.running && (strip.status || hasPlan) && (
          <div className="space-y-1 border-t px-3 py-2" data-testid="job-live">
            {strip.status && (
              <div className="truncate text-xs text-foreground/80" title={strip.status}>
                {strip.status}
              </div>
            )}
            {hasPlan && <Plan steps={plan.steps} running />}
          </div>
        )}
        {!item.running && hasPlan && (
          <div className="space-y-1 border-t px-3 py-2" data-testid="job-plan">
            <Plan steps={plan.steps} running={false} />
          </div>
        )}
        {ask && (
          <div className="border-t px-3 py-2">
            <Markdown text={askMarkdown(ask)} />
          </div>
        )}
        {item.error && item.status === "error" && (
          friendly ? (
            <div className="border-t px-3 py-2">
              <ErrorCard error={friendly} compact />
            </div>
          ) : (
            <p className="border-t px-3 py-2 text-xs text-rose-700 dark:text-rose-300">{item.error}</p>
          )
        )}
        {prsAndCaptchas.map((a) => (
          <div key={a.id} className="border-t px-3 py-2">
            <ArtifactCard artifact={a} runs={implRuns} job={item.job} />
          </div>
        ))}
      </div>
      {cleanedText && (
        <div data-chat-bubble="assistant" data-testid="ic-job-summary" data-job={item.job} className="group/reply relative rounded-2xl bg-muted/40 py-2 pl-3 pr-8 shadow-sm">
          <Markdown text={cleanedText} />
          <CopyButton text={cleanedText} label="Copy summary" className="absolute right-1 top-1 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/reply:opacity-100" />
        </div>
      )}
      {bodyArts.length > 0 && (
        <Deliverables
          items={bodyArts.map((artifact) => ({ artifact, job: item.job }))}
          runs={implRuns}
          card={({ artifact }, opened) => <ArtifactCard key={`${item.job}:${artifact.id}`} artifact={artifact} runs={implRuns} job={item.job} defaultOpen={!!opened} />}
        />
      )}
      {proposals.map((p) => (
        <CanvasProposalCard key={p.id} brief={p} />
      ))}
    </div>
  );
}

/** Reads implementation jobs spawned by a parent job's `stadeum/canvas/implement` child runs via server-side `stadeum/canvas/implement-jobs`. */
function SpawnedImplementJobs({
  parentJob,
  parentRunId,
  runs,
  excludeProposals,
}: {
  parentJob: string;
  parentRunId: string;
  runs: readonly JobRunEntry[] | undefined;
  excludeProposals: ReadonlySet<string>;
}) {
  const client = useStrutClient();
  const childRuns = useMemo(() => implementRunsOf(runs, parentRunId), [runs, parentRunId]);
  const query = useQuery({
    queryKey: ["ic", "implement-jobs", parentJob, parentRunId, childRuns.map((r) => r.runId).join(",")],
    enabled: childRuns.length > 0,
    queryFn: () =>
      client
        .run<{ jobs?: SpawnedImplementJob[] }>("stadeum/canvas/implement-jobs", { job: parentJob, runId: parentRunId })
        .catch(() => ({ jobs: [] })),
    refetchInterval: (q) => (q.state.data?.jobs?.some((j) => j.running) ? 5_000 : false),
    staleTime: 5_000,
  });
  const jobs = query.data?.jobs ?? [];
  if (!jobs.length) return null;
  return (
    <>
      {jobs.map((item) => (
        <SpawnedImplementCard key={item.job} item={item} excludeProposals={excludeProposals} />
      ))}
    </>
  );
}

/**
 * A job card plus its completion summary, deliverables, proposals, and any child implementation jobs
 * spawned via `stadeum/canvas/implement`. Strut suppresses wake turns for non-first-party apps and
 * `JobCard` stays collapsed by default, so showing the settled summary inline gives the person the
 * full outcome in the chat thread without having to manually expand every card.
 */
function TrackedJob({
  job,
  runId,
  workflow,
  details,
  follows,
  excludeProposals,
}: {
  job: string;
  runId: string;
  workflow?: string;
  details: boolean;
  follows: boolean;
  excludeProposals: ReadonlySet<string>;
}) {
  // Shares React Query cache with JobCard's own useJob and useRun calls (no duplicate polling).
  const view = useJob(job, false);
  const resolvedWorkflow = jobRunWorkflow(runId, workflow, view.isError ? null : view.data);
  const turn = cardTurn({ ...(resolvedWorkflow ? { workflow: resolvedWorkflow } : {}), runId }, view.data?.runs, follows);
  const run = useRun(turn.workflow ?? "", turn.runId, { live: true });
  const ended = !!run.data && !isTurnInFlight(run.data);
  const showOutcome = ended && (run.data.status === "success" || run.data.status === "error");

  const { text, artifacts } = useMemo(
    () => (showOutcome ? jobSummaryParts(run.data, view.data) : { text: "", artifacts: [] as ArtifactRef[] }),
    [showOutcome, run.data, view.data],
  );
  const threadCards = useContext(ThreadCards);
  const items = useMemo<Shown[]>(() => {
    if (!artifacts.length) return [];
    return artifacts
      .map((artifact) => ({ artifact, job }))
      .filter(({ artifact }) => {
        const key = threadCardKey(artifact);
        return !key || !threadCards.has(key) || threadCards.get(key)?.runId === turn.runId;
      });
  }, [artifacts, job, threadCards, turn.runId]);
  const jobRuns = useMemo(() => {
    const wf = turn.workflow ?? "job";
    return {
      byJob: new Map([[job, { workflow: wf, runId: turn.runId }]]),
      byRun: new Map([[turn.runId, { workflow: wf, runId: turn.runId }]]),
    };
  }, [job, turn.workflow, turn.runId]);

  return (
    <div className="space-y-2" data-testid="ic-tracked-job" data-job={job}>
      <JobCard job={job} runId={runId} {...(workflow ? { workflow } : {})} showDetails={details} follows={follows} />
      {showOutcome && text && (
        <div data-chat-bubble="assistant" data-testid="ic-job-summary" data-job={job} className="group/reply relative rounded-2xl bg-muted/40 py-2 pl-3 pr-8 shadow-sm">
          <Markdown text={text} />
          <CopyButton text={text} label="Copy summary" className="absolute right-1 top-1 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/reply:opacity-100" />
        </div>
      )}
      {showOutcome && items.length > 0 && (
        <Deliverables
          items={items}
          runs={jobRuns}
          card={({ artifact }, opened) => <ArtifactCard key={`${job}:${artifact.id}`} artifact={artifact} runs={jobRuns} job={job} defaultOpen={!!opened} />}
        />
      )}
      <JobProposals job={job} workflow={turn.workflow} runId={turn.runId} includeListed={follows} settled={ended} exclude={excludeProposals} />
      <SpawnedImplementJobs
        parentJob={job}
        parentRunId={turn.runId}
        runs={view.data?.runs as JobRunEntry[] | undefined}
        excludeProposals={excludeProposals}
      />
    </div>
  );
}

interface ReplyProps {
  run: RunSummary;
  newest: boolean;
  details: boolean;
  stopping?: boolean;
  onSecretStored: (prompt: string, model: string) => Promise<void>;
  onEditPrompt?: (prompt: string) => void;
  onRetry?: (prompt: string) => Promise<unknown>;
  onJobsSeen?: (runId: string, jobs: TurnJob[]) => void;
  newestJobRun?: ReadonlyMap<string, string>;
  extraProposals?: readonly ProposalBrief[];
}

/** What a turn came back with: reply, ask, secret box, error/sign-in/stopped states, jobs, approval cards, and deliverables. */
function Reply({ run, newest, details, stopping, onSecretStored, onEditPrompt, onRetry, onJobsSeen, newestJobRun, extraProposals }: ReplyProps) {
  const ended = !isTurnInFlight(run);
  const events = useRunEvents(ASSISTANT, run.runId, { enabled: ended && run.status === "success" });
  const jobs = useMemo<TurnJob[]>(() => assistantJobs(events.data), [events.data]);
  const eventProposals = useMemo(
    () => mergeProposals(proposalsFromEvents(events.data), extraProposals ?? []),
    [events.data, extraProposals],
  );
  const eventProposalIds = useMemo(() => new Set(eventProposals.map((p) => p.id)), [eventProposals]);

  useEffect(() => {
    if (jobs.length && onJobsSeen) onJobsSeen(run.runId, jobs);
  }, [run.runId, jobs, onJobsSeen]);

  const out = (run.output ?? {}) as { text?: unknown; ask?: unknown; artifacts?: unknown };
  const text = typeof out.text === "string" ? out.text : "";
  const ask = useMemo(() => extractAsk(out.ask), [out.ask]);
  const rawArtifacts = Array.isArray(out.artifacts) ? (out.artifacts as ArtifactRef[]).map(normalizeJamieAppArtifact) : [];
  const artifacts = useMemo(() => rawArtifacts.filter(carded), [rawArtifacts]);
  const runs = useMemo(() => turnRunsFor(run.runId, jobs, ASSISTANT), [run.runId, jobs]);
  const prJob = jobs.length === 1 ? jobs[0]!.job : undefined;
  const threadCards = useContext(ThreadCards);
  const shownHere = ({ artifact }: Shown) => {
    const key = threadCardKey(artifact);
    return !key || !threadCards.has(key) || threadCards.get(key)?.runId === run.runId;
  };
  const items = useMemo<Shown[]>(() => artifacts.map((artifact) => ({ artifact })).filter(shownHere), [artifacts, threadCards, run.runId]);

  if (!ended) return <Working stopping={stopping || run.status === "cancelling"} />;

  const prompt = newest ? promptOf(run) : undefined;
  const hasFiles = attachmentsFromRun(run).length > 0;
  const errMsg = run.error?.message;
  const signIn = run.status === "error" ? signInOf(errMsg) : null;
  const friendly = run.status === "error" && !signIn ? friendlyError(errMsg) : null;
  const silent = silentReply(text);
  const showReply = run.status === "success" && !!text && !silent;
  const showAsk = run.status === "success" && !!ask.message;
  const secret = newest && run.status === "success" ? ask.secret : undefined;

  return (
    <div className="space-y-2" data-testid="ic-jamie-reply">
      {showReply && (
        <div data-chat-bubble="assistant" className="group/reply relative rounded-2xl bg-muted/40 py-2 pl-3 pr-8 shadow-sm">
          <Markdown text={withoutAsk(text, ask.message)} />
          <CopyButton text={text} label="Copy reply" className="absolute right-1 top-1 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/reply:opacity-100" />
        </div>
      )}
      {showAsk && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2" data-testid="ic-jamie-ask">
          <Markdown text={ask.message!} />
        </div>
      )}
      {secret && <SecretBox name={secret} tell={onSecretStored} />}
      {signIn ? (
        <SignInCard
          agent={signIn.agent}
          {...(signIn.command ? { command: signIn.command } : {})}
          {...(prompt && onRetry && !hasFiles ? { onRetry: () => onRetry(prompt) } : {})}
          {...(prompt && onEditPrompt && hasFiles ? { onEdit: () => onEditPrompt(prompt) } : {})}
        />
      ) : friendly ? (
        <ErrorCard
          error={friendly}
          {...(friendly.retryable && prompt && onRetry && !hasFiles ? { onRetry: () => onRetry(prompt) } : {})}
          {...(friendly.retryable && prompt && onEditPrompt && hasFiles ? { onEdit: () => onEditPrompt(prompt) } : {})}
        />
      ) : (
        run.status === "error" && <Notice tone="error">{errMsg ?? "This turn failed."}</Notice>
      )}
      {run.status === "cancelled" && (
        <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Square className="size-2.5 fill-current" />
            Stopped
          </span>
          {promptOf(run) && onEditPrompt && (
            <button type="button" onClick={() => onEditPrompt(promptOf(run))} className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
              Edit
            </button>
          )}
        </div>
      )}
      {run.status === "stale" && <Notice>This turn was cut off when the server restarted.</Notice>}
      {jobs.map((j) => (
        <TrackedJob
          key={`${j.job}:${j.runId}`}
          job={j.job}
          runId={j.runId}
          {...(j.workflow ? { workflow: j.workflow } : {})}
          details={details}
          follows={!newestJobRun || newestJobRun.get(j.job) === j.runId}
          excludeProposals={eventProposalIds}
        />
      ))}
      {eventProposals.map((p) => (
        <CanvasProposalCard key={p.id} brief={p} />
      ))}
      {items.length > 0 && (
        <Deliverables
          items={items}
          runs={runs}
          card={({ artifact, job }, opened) => {
            const from = job ?? prJob;
            return <ArtifactCard key={`${job ?? ""}:${artifact.id}`} artifact={artifact} runs={runs} defaultOpen={!!opened} {...(from ? { job: from } : {})} />;
          }}
        />
      )}
    </div>
  );
}

interface TurnActions {
  newest: boolean;
  details: boolean;
  stopping?: boolean;
  onSecretStored: (prompt: string, model: string) => Promise<void>;
  onEditPrompt?: (prompt: string) => void;
  onRetry?: (prompt: string) => Promise<unknown>;
  onJobsSeen?: (runId: string, jobs: TurnJob[]) => void;
  newestJobRun?: ReadonlyMap<string, string>;
  extraProposals?: readonly ProposalBrief[];
}

/** A turn this page just sent: its words at once, the working card, then — the moment its run ends (`run/get { wait }`) — the reply. */
function LiveTurn({ turn, onSettled, actions }: { turn: Sent; onSettled: () => void; actions: TurnActions }) {
  const run = useRun(ASSISTANT, turn.runId, { live: true });
  const ended = !!run.data && !isTurnInFlight(run.data);
  useEffect(() => {
    if (ended) onSettled();
  }, [ended]);
  return (
    <div className="flex flex-col gap-2" data-testid="ic-jamie-turn" data-run-id={turn.runId ?? ""} data-status={turn.error ? "error" : run.data?.status ?? "sending"}>
      <You text={turn.prompt} details={actions.details} run={run.data} />
      {turn.error ? <Notice tone="error">Not sent: {turn.error}</Notice> : run.data && ended ? <Reply run={run.data} {...actions} /> : <Working stopping={actions.stopping || run.data?.status === "cancelling"} />}
    </div>
  );
}

/** A turn read back from the history; one still running (the page was reopened mid-turn) is followed live. */
function PastTurn({ run, actions }: { run: RunSummary; actions: TurnActions }) {
  const live = useRun(ASSISTANT, isTurnInFlight(run) ? run.runId : undefined, { live: true });
  const now = live.data ?? run;
  return (
    <div className="flex flex-col gap-2" data-testid="ic-jamie-turn" data-run-id={now.runId} data-status={now.status}>
      <You text={promptOf(now)} details={actions.details} run={now} />
      <Reply run={now} {...actions} />
    </div>
  );
}

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(+d) ? "" : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

const STATUS_META: Record<ThreadStatusKind, { label: string; cls: string }> = {
  "needs-reply": { label: "Needs reply", cls: "is-reply" },
  finished: { label: "Finished", cls: "is-done" },
  running: { label: "Running", cls: "is-running" },
};

/** The viewer's conversations here and in Jamie, newest first: canvas chats open inline, Jamie chats open in Jamie. */
function Chats({
  jamie,
  statusBySession,
  onPick,
  onOpenExternal,
}: {
  jamie: JamieState;
  statusBySession: ReadonlyMap<string, ThreadStatusKind>;
  onPick: (session: string, lastAt?: string) => void;
  onOpenExternal: (session: string, lastAt?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = useMemo(() => {
    if (!words.length) return jamie.threads;
    return jamie.threads.filter((t) => {
      const hay = `${t.title} ${t.session}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [jamie.threads, query]);
  const hasBoth = useMemo(() => jamie.threads.some((t) => t.source === "jamie") && jamie.threads.some((t) => t.source !== "jamie"), [jamie.threads]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="ic-jamie-chats">
      {jamie.threads.length > 0 && (
        <div className="shrink-0 border-b px-2.5 py-2" onKeyDown={(e) => e.stopPropagation()}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations…"
            aria-label="Search conversations"
            data-testid="ic-jamie-chats-search"
            className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-ring"
          />
        </div>
      )}
      <div className="flex-1 overflow-y-auto">
        {jamie.threadsLoading && <p className="p-3 text-sm text-muted-foreground">Reading your conversations…</p>}
        {jamie.threadsError && <p className="sb-need p-3 text-sm">{jamie.threadsError}</p>}
        {!jamie.threadsLoading && !jamie.threads.length && !jamie.threadsError && <p className="p-3 text-sm text-muted-foreground">No earlier conversations here yet.</p>}
        {!jamie.threadsLoading && jamie.threads.length > 0 && !filtered.length && (
          <p className="p-3 text-sm text-muted-foreground">No conversations match “{query.trim()}”.</p>
        )}
        {filtered.map((t) => {
          const isExternal = t.source === "jamie";
          const status = statusBySession.get(t.session);
          const onClick = () => {
            if (isExternal) onOpenExternal(t.session, t.lastAt);
            else onPick(t.session, t.lastAt);
          };
          return (
            <button
              key={t.session}
              type="button"
              data-session={t.session}
              data-source={t.source ?? "canvas"}
              onClick={onClick}
              className="block w-full border-b px-3 py-2.5 text-left transition-colors hover:bg-muted"
            >
              <span className="flex items-start justify-between gap-2">
                <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium">{t.title}</span>
                {status && <span className={`sb-chats-popover-status ${STATUS_META[status].cls}`}>{STATUS_META[status].label}</span>}
              </span>
              <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                <span className="min-w-0 truncate">
                  {[
                    when(t.lastAt),
                    t.turns > 0 ? `${t.turns} ${t.turns === 1 ? "message" : "messages"}` : "",
                    t.running && !status ? "working" : "",
                    t.session === jamie.thread ? "open" : "",
                    hasBoth && !isExternal ? "Canvas" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {isExternal && (
                  <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground">
                    Jamie
                    <ExternalLink className="size-3" />
                  </span>
                )}
              </span>
            </button>
          );
        })}
        {jamie.threadsCut && <p className="p-3 text-xs text-muted-foreground">Showing the conversations in your latest 300 messages; older ones are not listed.</p>}
      </div>
    </div>
  );
}

const EMPTY_SEEN_STATE: SeenThreadsState = { baselineAt: "", seen: {} };

function JamiePanel({ jamie, focus, onClose, zIndex, onFocusOverlay }: { jamie: JamieState; focus: Focus | null; onClose: () => void; zIndex?: number; onFocusOverlay?: () => void }) {
  const host = useHost();
  const client = useStrutClient();
  const [listing, setListing] = useState(false);
  const [expandedProposal, setExpandedProposal] = useState<ProposalBrief | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const closePreviewTimer = useRef<number | null>(null);
  const [seenState, setSeenState, { loaded: seenLoaded }] = useAppState<SeenThreadsState>("jamieSeenThreads", EMPTY_SEEN_STATE);
  const [recentlyFinished, setRecentlyFinished] = useState<Set<string>>(() => new Set());
  const prevRunningRef = useRef<Set<string>>(new Set());
  const [effort, setEffort] = useState<string>(DEFAULT_EFFORT);
  const [restore, setRestore] = useState<{ id: string; text: string; force?: boolean } | null>(null);
  const [stoppingRunId, setStoppingRunId] = useState<string | null>(null);
  const stoppedByUser = useRef<string | null>(null);
  const stop = useStop();
  const { pick: remembered } = useModelPick();
  const scroller = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = useRef(true);
  const focusingJobRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const prependAnchorRef = useRef<{
    runId: string;
    offsetFromTop: number;
    scrollTop: number;
    scrollHeight: number;
    startedAt: number;
    settleTimer: number | null;
  } | null>(null);
  const clearPrependAnchor = () => {
    if (prependAnchorRef.current?.settleTimer != null) {
      window.clearTimeout(prependAnchorRef.current.settleTimer);
    }
    prependAnchorRef.current = null;
  };
  const schedulePrependAnchorClear = (delayMs = 1500) => {
    const anchor = prependAnchorRef.current;
    if (!anchor) return;
    if (anchor.settleTimer != null) window.clearTimeout(anchor.settleTimer);
    const remaining = Math.max(0, 5000 - (Date.now() - anchor.startedAt));
    anchor.settleTimer = window.setTimeout(() => {
      prependAnchorRef.current = null;
    }, Math.min(delayMs, remaining));
  };
  const restorePrependAnchor = () => {
    const el = scroller.current;
    const anchor = prependAnchorRef.current;
    if (!el || !anchor) return;
    const target = el.querySelector<HTMLElement>(`[data-testid="ic-jamie-turn"][data-run-id="${CSS.escape(anchor.runId)}"]`);
    if (target) {
      const currentOffset = target.getBoundingClientRect().top - el.getBoundingClientRect().top;
      const delta = currentOffset - anchor.offsetFromTop;
      if (Math.abs(delta) > 0.5) {
        el.scrollTop = Math.max(0, el.scrollTop + delta);
        lastScrollTopRef.current = el.scrollTop;
        schedulePrependAnchorClear(1500);
      }
    } else if (el.scrollHeight !== anchor.scrollHeight) {
      el.scrollTop = preservedScrollTop(
        { scrollTop: anchor.scrollTop, scrollHeight: anchor.scrollHeight },
        { scrollHeight: el.scrollHeight },
      );
      anchor.scrollTop = el.scrollTop;
      anchor.scrollHeight = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
      schedulePrependAnchorClear(1500);
    }
  };
  const triggerLoadOlder = () => {
    if (!jamie.hasOlder || jamie.loadingOlder) return;
    const el = scroller.current;
    if (el) {
      const firstTurn = el.querySelector<HTMLElement>(`[data-testid="ic-jamie-turn"][data-run-id]`);
      const runId = firstTurn?.getAttribute("data-run-id") ?? "";
      if (runId && firstTurn) {
        clearPrependAnchor();
        prependAnchorRef.current = {
          runId,
          offsetFromTop: firstTurn.getBoundingClientRect().top - el.getBoundingClientRect().top,
          scrollTop: el.scrollTop,
          scrollHeight: el.scrollHeight,
          startedAt: Date.now(),
          settleTimer: null,
        };
      }
    }
    pinnedToBottomRef.current = false;
    jamie.loadOlder();
  };
  const count = jamie.history.length + jamie.sent.length;
  const currentThread = jamie.threads.find((t) => t.session === jamie.thread);
  const title = currentThread?.title;

  const markSeen = useMemo(
    () => (session: string, lastAt?: string) => {
      setRecentlyFinished((prev) => {
        if (!prev.has(session)) return prev;
        const next = new Set(prev);
        next.delete(session);
        return next;
      });
      const stamp = lastAt || new Date().toISOString();
      setSeenState((prev) => {
        const base = prev?.baselineAt || stamp;
        const cur = prev?.seen?.[session];
        if (cur && cur >= stamp && prev?.baselineAt) return prev;
        return {
          baselineAt: base,
          seen: pruneSeenThreads({ ...(prev?.seen ?? {}), [session]: stamp }),
        };
      });
    },
    [setSeenState],
  );

  // Seed quiet baseline on first load so historical settled chats do not trigger false badges.
  useEffect(() => {
    if (!seenLoaded || !jamie.threadsLoaded || seenState.baselineAt) return;
    const watermark = newestSettledAt(jamie.threads) || new Date().toISOString();
    setSeenState((prev) => (prev?.baselineAt ? prev : { baselineAt: watermark, seen: prev?.seen ?? {} }));
  }, [seenLoaded, jamie.threadsLoaded, seenState.baselineAt, jamie.threads, setSeenState]);

  // Mark the currently open thread as seen whenever opened or updated in place.
  useEffect(() => {
    if (!seenLoaded || listing || !currentThread || currentThread.running || !currentThread.lastAt) return;
    if (seenState.seen[currentThread.session] === currentThread.lastAt && !recentlyFinished.has(currentThread.session)) return;
    markSeen(currentThread.session, currentThread.lastAt);
  }, [seenLoaded, listing, currentThread?.session, currentThread?.lastAt, currentThread?.running, seenState.seen, recentlyFinished, markSeen]);

  // Detect background chats transitioning from running -> settled so they surface as finished/needs-reply.
  const { localRunning, localTitles } = useMemo(() => {
    const bySession = new Map(jamie.threads.map((t) => [t.session, t]));
    const runningSet = new Set<string>();
    const titlesMap = new Map<string, string>();
    for (const s of jamie.allSent) {
      if (s.error) continue;
      const existing = bySession.get(s.session);
      const settledInThreads = !!existing && !existing.running && !!s.runId && existing.runIds.includes(s.runId);
      if (!settledInThreads) {
        runningSet.add(s.session);
        if (!titlesMap.has(s.session)) {
          const clean = s.prompt.replace(/\s+/g, " ").trim();
          titlesMap.set(s.session, clean ? (clean.length > 80 ? `${clean.slice(0, 78)}…` : clean) : "Chat");
        }
      }
    }
    return { localRunning: runningSet, localTitles: titlesMap };
  }, [jamie.allSent, jamie.threads]);

  useEffect(() => {
    const nowRunning = new Set<string>(localRunning);
    for (const t of jamie.threads) {
      if (t.running) nowRunning.add(t.session);
    }
    const newlyFinished: string[] = [];
    for (const session of prevRunningRef.current) {
      if (!nowRunning.has(session) && session !== jamie.thread) newlyFinished.push(session);
    }
    prevRunningRef.current = nowRunning;
    if (newlyFinished.length > 0) {
      setRecentlyFinished((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const s of newlyFinished) {
          if (!next.has(s)) {
            next.add(s);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [jamie.threads, localRunning, jamie.thread]);

  const chatStatus = useMemo(
    () =>
      computeChatHeaderStatus({
        threads: jamie.threads,
        activeSession: jamie.thread,
        seenState: seenState.baselineAt ? seenState : EMPTY_SEEN_STATE,
        localRunning,
        localTitles,
        recentlyFinished,
      }),
    [jamie.threads, jamie.thread, seenState, localRunning, localTitles, recentlyFinished],
  );

  const statusBySession = useMemo(() => new Map(chatStatus.changed.map((c) => [c.session, c.status])), [chatStatus.changed]);
  const hasChanges = chatStatus.changed.length > 0;

  const cancelClosePreview = () => {
    if (closePreviewTimer.current !== null) {
      window.clearTimeout(closePreviewTimer.current);
      closePreviewTimer.current = null;
    }
  };
  const openPreview = () => {
    cancelClosePreview();
    if (!listing && hasChanges) setPreviewOpen(true);
  };
  const scheduleClosePreview = () => {
    cancelClosePreview();
    closePreviewTimer.current = window.setTimeout(() => {
      closePreviewTimer.current = null;
      setPreviewOpen(false);
    }, 160);
  };

  useEffect(() => () => {
    cancelClosePreview();
    clearPrependAnchor();
  }, []);
  useEffect(() => {
    if (listing || !hasChanges) {
      cancelClosePreview();
      setPreviewOpen(false);
    }
  }, [listing, hasChanges]);
  useEffect(() => {
    if (!previewOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        cancelClosePreview();
        setPreviewOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewOpen]);

  const openCanvasThread = (session: string, lastAt?: string) => {
    cancelClosePreview();
    setPreviewOpen(false);
    clearPrependAnchor();
    focusingJobRef.current = false;
    pinnedToBottomRef.current = true;
    markSeen(session, lastAt);
    jamie.open(session);
    setListing(false);
  };
  const openJamieThread = (session: string, lastAt?: string) => {
    cancelClosePreview();
    setPreviewOpen(false);
    markSeen(session, lastAt);
    void host.openLink(`?app=strut/jamie&input=session%3D${encodeURIComponent(session)}`);
  };
  const openChangedItem = (item: ChangedThread) => {
    if (item.source === "jamie") openJamieThread(item.session, item.lastAt);
    else openCanvasThread(item.session, item.lastAt);
  };

  const [jobsByTurn, setJobsByTurn] = useState<Record<string, TurnJob[]>>({});
  useEffect(() => {
    setListing(false);
    clearPrependAnchor();
    focusingJobRef.current = false;
    pinnedToBottomRef.current = true;
    setJobsByTurn({});
    setStoppingRunId(null);
    setRestore(null);
    stoppedByUser.current = null;
    stop.reset();
    setEffort(DEFAULT_EFFORT);
  }, [jamie.thread]);

  const onJobsSeen = useMemo(
    () => (runId: string, jobs: TurnJob[]) => {
      setJobsByTurn((prev) => (prev[runId]?.length === jobs.length ? prev : { ...prev, [runId]: jobs }));
    },
    [],
  );

  // Ordered runs in the thread (history + locally sent) read directly from the shared React Query cache.
  const orderedRuns = useMemo(() => {
    const all: RunSummary[] = [...jamie.history];
    const seen = new Set(all.map((r) => r.runId));
    for (const s of jamie.sent) {
      if (s.runId && !seen.has(s.runId)) {
        const r = jamie.sentRuns.get(s.runId);
        if (r) {
          all.push(r);
          seen.add(s.runId);
        }
      }
    }
    return all;
  }, [jamie.history, jamie.sent, jamie.sentRuns]);

  const threadCards = useMemo(() => threadCardsForRuns(orderedRuns), [orderedRuns]);
  const newestJobRun = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of orderedRuns) {
      for (const j of jobsByTurn[r.runId] ?? []) map.set(j.job, j.runId);
    }
    return map;
  }, [orderedRuns, jobsByTurn]);

  const newestRun = orderedRuns[orderedRuns.length - 1];
  const runningRunId = useMemo(
    () => activeRunningRunId({ sent: jamie.sent, history: jamie.history, sentRuns: jamie.sentRuns }),
    [jamie.sent, jamie.history, jamie.sentRuns],
  );
  const runningRun = runningRunId ? (jamie.sentRuns.get(runningRunId) ?? orderedRuns.find((r) => r.runId === runningRunId)) : undefined;

  // Fetch both pending proposals (up to 200, so older pending Concept cards are never buried)
  // and recent proposals (so applied/rejected cards in this chat stay visible), then match to this thread.
  const threadProposalsQuery = useQuery({
    queryKey: ["ic", "thread-proposals", jamie.thread],
    enabled: !listing,
    queryFn: async () => {
      const [pending, recent] = await Promise.all([
        client.run<{ proposals?: ProposalBrief[] }>("proposal/list", { status: "pending", limit: 200 }).catch(() => ({ proposals: [] })),
        client.run<{ proposals?: ProposalBrief[] }>("proposal/list", { limit: 100 }).catch(() => ({ proposals: [] })),
      ]);
      return mergeProposals(recent.proposals ?? [], pending.proposals ?? []);
    },
    staleTime: 8_000,
    refetchInterval: runningRunId ? 4_000 : 20_000,
  });
  const sessionProposals = useMemo(
    () => proposalsForSession(threadProposalsQuery.data, jamie.thread),
    [threadProposalsQuery.data, jamie.thread],
  );
  const assignedProposals = useMemo(
    () => assignSessionProposalsToTurns(sessionProposals, orderedRuns),
    [sessionProposals, orderedRuns],
  );

  const stopping = !!runningRunId && (stop.isPending || stoppingRunId === runningRunId || runningRun?.status === "cancelling");

  // Restore prompt into composer if user stopped the newest turn.
  useEffect(() => {
    if (stoppingRunId && runningRunId !== stoppingRunId) setStoppingRunId(null);
    if (newestRun && newestRun.status === "cancelled" && stoppedByUser.current === newestRun.runId) {
      const p = promptOf(newestRun);
      stoppedByUser.current = null;
      if (p) setRestore({ id: newestRun.runId, text: p });
    }
  }, [newestRun?.runId, newestRun?.status, runningRunId, stoppingRunId]);

  const onStop = () => {
    if (!runningRunId || stopping) return;
    setStoppingRunId(runningRunId);
    stoppedByUser.current = runningRunId;
    stop.mutate(
      { workflow: ASSISTANT, runId: runningRunId },
      {
        onSuccess: () => jamie.settled(),
        onError: () => {
          setStoppingRunId((cur) => (cur === runningRunId ? null : cur));
          if (stoppedByUser.current === runningRunId) stoppedByUser.current = null;
        },
      },
    );
  };

  const sentRunIds = jamie.sent.map((s) => s.runId ?? "").join(",");
  const historyRunIds = jamie.history.map((r) => r.runId).join(",");
  const loadOlderRef = useRef({ hasOlder: jamie.hasOlder, loadingOlder: jamie.loadingOlder, loadOlder: jamie.loadOlder });
  loadOlderRef.current = { hasOlder: jamie.hasOlder, loadingOlder: jamie.loadingOlder, loadOlder: jamie.loadOlder };

  // Keep the chat scrolled to the bottom on thread open, new messages, and async content hydration
  // (replies settling, job cards/summaries/deliverables expanding), unless the user scrolled up or
  // is jumping to a specific job card from "Working now". When prepending older turns, keep the
  // previously-topmost turn anchored in place so scroll position stays steady.
  useLayoutEffect(() => {
    if (listing) return;
    if (prependAnchorRef.current) {
      restorePrependAnchor();
      return;
    }
    const el = scroller.current;
    if (el && pinnedToBottomRef.current && !focusingJobRef.current) {
      el.scrollTop = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
    }
  }, [jamie.thread, listing, count, sentRunIds, historyRunIds, jamie.loadingOlder]);

  useEffect(() => {
    const anchor = prependAnchorRef.current;
    if (!anchor || jamie.loadingOlder) return;
    schedulePrependAnchorClear(1500);
    return () => {
      if (anchor.settleTimer != null) {
        window.clearTimeout(anchor.settleTimer);
        anchor.settleTimer = null;
      }
    };
  }, [jamie.loadingOlder, historyRunIds]);

  useEffect(() => {
    if (listing) return;
    const el = scroller.current;
    const inner = contentRef.current;
    if (!el || !inner) return;

    const snap = () => {
      if (prependAnchorRef.current) {
        restorePrependAnchor();
        return;
      }
      if (pinnedToBottomRef.current && !focusingJobRef.current) {
        el.scrollTop = el.scrollHeight;
        lastScrollTopRef.current = el.scrollTop;
      }
    };

    snap();
    const raf = window.requestAnimationFrame(snap);
    const ro = new ResizeObserver(snap);
    ro.observe(inner);
    ro.observe(el);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [jamie.thread, listing]);

  // A job opened from Working now: show the chat (not the list), and once its card is drawn, bring it into view.
  useEffect(() => {
    if (!focus) return;
    setListing(false);
    if (!focus.inThread) {
      focusingJobRef.current = false;
      return;
    }
    clearPrependAnchor();
    focusingJobRef.current = true;
    pinnedToBottomRef.current = false;
    let tries = 0;
    const t = window.setInterval(() => {
      const card = scroller.current?.querySelector<HTMLElement>(`[data-testid="job-card"][data-job="${CSS.escape(focus.job)}"]`);
      if (card) {
        window.clearInterval(t);
        card.scrollIntoView({ block: "center" });
        card.animate([{ boxShadow: "0 0 0 2px var(--ring)" }, { boxShadow: "0 0 0 0 transparent" }], { duration: 1600 });
        return;
      }
      if (loadOlderRef.current.hasOlder && !loadOlderRef.current.loadingOlder) {
        loadOlderRef.current.loadOlder();
      }
      if (++tries > 40) window.clearInterval(t);
    }, 250);
    return () => window.clearInterval(t);
  }, [focus?.n, focus?.inThread]);

  const onSend = async (text: string, files: File[], pick: string): Promise<boolean> => {
    clearPrependAnchor();
    focusingJobRef.current = false;
    pinnedToBottomRef.current = true;
    setListing(false);
    stop.reset();
    return jamie.say(text, { files, pick, ...(count === 0 ? { effort } : {}) });
  };

  const onSecretStored = async (prompt: string, model: string) => {
    await jamie.say(prompt, { model });
  };

  const lastHistoryIdx = jamie.sent.length === 0 ? jamie.history.length - 1 : -1;
  const lastSentIdx = jamie.sent.length - 1;
  const begun = count > 0;

  return (
    <aside
      className="sb-jamie bg-background text-foreground"
      data-testid="ic-jamie"
      style={zIndex !== undefined ? { zIndex } : undefined}
      onPointerDownCapture={onFocusOverlay}
    >
      <header className="sb-jamie-head" data-testid="ic-jamie-head">
        <strong className="truncate" title={title ?? "Jamie"}>
          {listing ? "Conversations" : (title ?? "Jamie")}
        </strong>
        <div className="sb-jamie-chats-wrap" onMouseEnter={openPreview} onMouseLeave={scheduleClosePreview}>
          <button
            type="button"
            className={`sb-btn sb-jamie-chats-btn${previewOpen ? " is-hovered" : ""}`}
            aria-pressed={listing}
            aria-haspopup={hasChanges && !listing ? "true" : undefined}
            aria-expanded={previewOpen ? true : undefined}
            data-testid="ic-jamie-chats-btn"
            onClick={() => {
              cancelClosePreview();
              setPreviewOpen(false);
              setListing((v) => !v);
            }}
          >
            <span>Chats</span>
            {chatStatus.attentionCount > 0 ? (
              <span
                className="sb-chats-badge-count"
                data-testid="ic-chats-badge-count"
                aria-label={`${chatStatus.attentionCount} ${chatStatus.attentionCount === 1 ? "chat updated" : "chats updated"}`}
              >
                {chatStatus.attentionCount}
              </span>
            ) : chatStatus.runningCount > 0 ? (
              <span
                className="sb-chats-badge-spinner"
                data-testid="ic-chats-badge-spinner"
                title={`${chatStatus.runningCount} ${chatStatus.runningCount === 1 ? "chat running" : "chats running"}`}
                aria-label={`${chatStatus.runningCount} ${chatStatus.runningCount === 1 ? "chat running" : "chats running"}`}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <circle cx="8" cy="8" r="5.5" stroke="#d8ceb7" strokeWidth="2" />
                  <path d="M8 2.5A5.5 5.5 0 0 1 13.5 8" stroke="#4a4134" strokeWidth="2.1" strokeLinecap="round" />
                </svg>
              </span>
            ) : null}
          </button>
        </div>
        <button
          type="button"
          className="sb-btn"
          disabled={!count && !listing}
          onClick={() => {
            cancelClosePreview();
            setPreviewOpen(false);
            clearPrependAnchor();
            focusingJobRef.current = false;
            pinnedToBottomRef.current = true;
            setListing(false);
            jamie.newChat();
          }}
        >
          New chat
        </button>
        <button type="button" className="sb-btn" aria-label="Close the chat" onClick={onClose}>
          ✕
        </button>
        {previewOpen && !listing && hasChanges && (
          <div
            className="sb-chats-popover"
            role="region"
            aria-label="Chats with status changes"
            data-testid="ic-chats-preview"
            onMouseEnter={cancelClosePreview}
            onMouseLeave={scheduleClosePreview}
          >
            <div className="sb-chats-popover-inner">
              <div className="sb-chats-popover-head">
                <span>Status changed</span>
                <span>
                  {chatStatus.changed.length} {chatStatus.changed.length === 1 ? "chat" : "chats"}
                </span>
              </div>
              <div className="sb-chats-popover-list">
                {chatStatus.changed.map((item) => {
                  const meta = STATUS_META[item.status];
                  return (
                    <button
                      key={item.session}
                      type="button"
                      className="sb-chats-popover-item"
                      data-testid="ic-chats-preview-item"
                      data-session={item.session}
                      data-status={item.status}
                      onClick={() => openChangedItem(item)}
                    >
                      <span className="sb-chats-popover-title" title={item.title}>
                        {item.title}
                      </span>
                      <span className={`sb-chats-popover-status ${meta.cls}`}>{meta.label}</span>
                    </button>
                  );
                })}
              </div>
              <div className="sb-chats-popover-foot">
                <span>Click a chat to jump straight in</span>
                <button
                  type="button"
                  className="sb-chats-popover-all"
                  data-testid="ic-chats-preview-all"
                  onClick={() => {
                    cancelClosePreview();
                    setPreviewOpen(false);
                    setListing(true);
                  }}
                >
                  All chats &rarr;
                </button>
              </div>
            </div>
          </div>
        )}
      </header>
      <div className="sb-jamie-body">
        {listing ? (
          <Chats
            jamie={jamie}
            statusBySession={statusBySession}
            onPick={openCanvasThread}
            onOpenExternal={openJamieThread}
          />
        ) : (
          <div
            ref={scroller}
            className="flex-1 overflow-y-auto p-3"
            data-testid="ic-jamie-thread"
            onWheel={() => clearPrependAnchor()}
            onTouchStart={() => clearPrependAnchor()}
            onPointerDown={() => clearPrependAnchor()}
            onScroll={() => {
              const el = scroller.current;
              if (!el) return;
              const prevTop = lastScrollTopRef.current;
              const curTop = el.scrollTop;
              lastScrollTopRef.current = curTop;
              const userScrolled = Math.abs(curTop - prevTop) > 1;
              if (userScrolled && prependAnchorRef.current) {
                clearPrependAnchor();
              }
              if (isNearBottom(el)) {
                pinnedToBottomRef.current = true;
                focusingJobRef.current = false;
              } else if (curTop < prevTop - 2) {
                // Only unpin when the user actually scrolled up; async content growth below
                // the viewport must not break auto-scroll-to-bottom.
                pinnedToBottomRef.current = false;
              }
              if (curTop < prevTop - 1 && isNearTop(el) && jamie.hasOlder && !jamie.loadingOlder && !pinnedToBottomRef.current) {
                triggerLoadOlder();
              }
            }}
          >
            <div ref={contentRef} className="space-y-3">
            {(jamie.hasOlder || (jamie.loadingOlder && jamie.history.length > 0)) && (
              <div className="flex justify-center pb-1" data-testid="ic-jamie-older-bar">
                <button
                  type="button"
                  disabled={jamie.loadingOlder}
                  onClick={triggerLoadOlder}
                  data-testid="ic-jamie-load-older"
                  className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60"
                >
                  {jamie.loadingOlder ? (
                    <>
                      <Loader2 className="size-3 animate-spin" />
                      <span>Loading older messages…</span>
                    </>
                  ) : (
                    <span>Load older messages ({jamie.hiddenCount} earlier)</span>
                  )}
                </button>
              </div>
            )}
            {focus && !focus.inThread && focus.runId && (
              <div className="space-y-1" data-testid="ic-jamie-focus">
                <span className="sb-meta">Working now</span>
                <TrackedJob
                  job={focus.job}
                  runId={focus.runId}
                  {...(focus.workflow ? { workflow: focus.workflow } : {})}
                  details={false}
                  follows
                  excludeProposals={EMPTY_IDS}
                />
              </div>
            )}
            {!count && !focus && !assignedProposals.unmatched.length && (
              <p className="text-sm text-muted-foreground">Ask Jamie about what you have picked on the canvas, or open an earlier conversation from Chats.</p>
            )}
            <ProposalExpandCtx.Provider value={setExpandedProposal}>
            <ThreadCards.Provider value={threadCards}>
              {jamie.history.map((r, i) => (
                <PastTurn
                  key={r.runId}
                  run={r}
                  actions={{
                    newest: i === lastHistoryIdx,
                    details: false,
                    stopping: stopping && r.runId === runningRunId,
                    onSecretStored,
                    onEditPrompt: runningRunId ? undefined : (prompt) => setRestore({ id: `${r.runId}:${Date.now()}`, text: prompt, force: true }),
                    onRetry: runningRunId ? undefined : (prompt) => onSend(prompt, [], remembered),
                    onJobsSeen,
                    newestJobRun,
                    extraProposals: assignedProposals.byRunId.get(r.runId),
                  }}
                />
              ))}
              {jamie.sent.map((s, i) => (
                <LiveTurn
                  key={s.key}
                  turn={s}
                  onSettled={() => {
                    jamie.settled();
                    void threadProposalsQuery.refetch();
                  }}
                  actions={{
                    newest: i === lastSentIdx,
                    details: false,
                    stopping: stopping && !!s.runId && s.runId === runningRunId,
                    onSecretStored,
                    onEditPrompt: runningRunId ? undefined : (prompt) => setRestore({ id: `${s.key}:${Date.now()}`, text: prompt, force: true }),
                    onRetry: runningRunId ? undefined : (prompt) => onSend(prompt, [], remembered),
                    onJobsSeen,
                    newestJobRun,
                    extraProposals: s.runId ? assignedProposals.byRunId.get(s.runId) : undefined,
                  }}
                />
              ))}
              {assignedProposals.unmatched.length > 0 && (
                <div className="space-y-2" data-testid="ic-thread-proposals">
                  {assignedProposals.unmatched.map((p) => (
                    <CanvasProposalCard key={p.id} brief={p} />
                  ))}
                </div>
              )}
            </ThreadCards.Provider>
            </ProposalExpandCtx.Provider>
            </div>
          </div>
        )}
        {expandedProposal && (
          <ConceptProposalModal
            brief={expandedProposal}
            onClose={() => setExpandedProposal(null)}
            onDecided={() => void threadProposalsQuery.refetch()}
          />
        )}
        <div className="shrink-0 space-y-1.5 border-t p-2" onKeyDown={(e) => e.stopPropagation()}>
          {stop.isError && <Notice tone="error">{errorText(stop.error)}</Notice>}
          {jamie.refusal && <Notice tone={jamie.refusal.kind === "error" ? "error" : "warn"}>{jamie.refusal.text}</Notice>}
          <Composer
            placeholder="Message Jamie"
            draft={count === 0 ? NEW_CHAT : jamie.thread}
            focusKey={jamie.thread}
            sending={jamie.sending}
            onSend={onSend}
            effort={{ value: effort, onChange: begun ? undefined : setEffort }}
            running={runningRunId ? { stopping, onStop } : null}
            restore={restore}
          />
        </div>
      </div>
    </aside>
  );
}
