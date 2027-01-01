// Jamie on the canvas: wraps strut/jamie's reusable `JamieEmbed` + `JamieProvider`
// in `left-sidebar` layout with the bottom message bar trigger, warm paper theme,
// live canvas selection context/place chip, clickable CanvasRef links, wide
// ConceptProposalModal on proposal expansion, programmatic brainstorm/call hand-over
// turns, persisted active thread, focusJob navigation, and live call status.
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useHost, useStrutClient } from "@strut/kit";
import { JamieEmbed, JamieProvider, useJamie } from "strut/jamie";
import type { ConversationTurn, ProposalBrief } from "strut/jamie/lib/types";
import { isLiveWorkQueryKey } from "../lib/liveRefresh";
import { shouldBlockFoldedBarShiftEnter } from "../lib/keyboard";
import { isRawUuid, parseCanvasHref } from "../lib/refs";
import { useCanvasRefs } from "./CanvasRef";
import { ConceptProposalModal } from "./ConceptProposalModal";

const ASSISTANT = "orchestrator";
const HIDDEN = ["infinite-canvas"];
const isHidden = (s: string) => HIDDEN.some((h) => s === h || s.startsWith(`${h}-`));

/** A new conversation's id, named as earlier Infinite Canvas sessions were. */
export const newSession = () => `canvas-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function stripSessionPrefix(session: string | undefined): string {
  if (!session) return "";
  const trimmed = session.trim();
  if (!trimmed.startsWith("app/")) return trimmed;
  return trimmed.split("/").slice(3).join("/") || trimmed;
}

function plainTextOf(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (Array.isArray(children)) return children.map(plainTextOf).join("");
  return "";
}

function canExpandInModal(proposal: ProposalBrief): boolean {
  return (
    proposal.step.startsWith("knowledge/") ||
    !!proposal.card?.editable?.length ||
    !!proposal.card?.fields?.some((f) => f.kind === "diff")
  );
}

/** Keeps a Jamie failure inside its own bar so the canvas never goes blank. */
class Guard extends Component<{ children: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };
  static getDerivedStateFromError(err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="sb-jbar" style={{ left: "50%" }}>
        <div className="sb-jfield">
          <span className="sb-need">Jamie could not start here: {this.state.error}</span>
        </div>
      </div>
    );
  }
}

export interface DockProps {
  /** What the viewer is looking at, with ref_ids: sent as hidden context with every turn. */
  about: string;
  /** Short label of the selected canvas item, shown as a place chip. */
  subject: string | null;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  shift: number;
  /** A turn the canvas itself sends (right-click menu, Start brainstorm, or call hand-over); a new `n` is a new turn. */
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
      <JamieProvider
        open={props.open}
        onOpenChange={(next) => (next ? props.onOpen() : props.onClose())}
        onSessionChange={props.onThreadChange}
      >
        <DockInner {...props} />
      </JamieProvider>
    </Guard>
  );
}

function DockInner({
  about,
  subject,
  open,
  shift,
  ask,
  onTurnSettled,
  focusJob,
  status,
  restoredThread,
  onThreadChange,
  zIndex,
  onFocusOverlay,
}: DockProps) {
  const jamie = useJamie();
  const host = useHost();
  const client = useStrutClient();
  const qc = useQueryClient();
  const { refs, openRef } = useCanvasRefs();

  const wrapRef = useRef<HTMLDivElement>(null);
  const [expandedProposal, setExpandedProposal] = useState<ProposalBrief | null>(null);
  const [externalJob, setExternalJob] = useState<string | null>(null);

  // Track pending brainstorm turnKeys by normalized session id so `onTurnSettled` clears them.
  const pendingTurnKeysRef = useRef<Map<string, string[]>>(new Map());
  const onTurnSettledRef = useRef(onTurnSettled);
  onTurnSettledRef.current = onTurnSettled;

  // Report initial and updated active session to App.tsx for view-state persistence.
  const onThreadChangeRef = useRef(onThreadChange);
  onThreadChangeRef.current = onThreadChange;
  useEffect(() => {
    onThreadChangeRef.current?.(jamie.session);
  }, [jamie.session]);

  // Apply restored thread from saved view state once when loaded.
  const appliedRestoredRef = useRef<string | null>(null);
  useEffect(() => {
    if (!restoredThread || appliedRestoredRef.current === restoredThread) return;
    appliedRestoredRef.current = restoredThread;
    if (!ask && !focusJob && stripSessionPrefix(jamie.session) !== stripSessionPrefix(restoredThread)) {
      jamie.openChat(restoredThread);
    }
  }, [restoredThread, ask, focusJob, jamie]);

  // Handle programmatic turns (Start brainstorm, context menu actions, call hand-over).
  const lastAskRef = useRef(0);
  useEffect(() => {
    if (!ask || lastAskRef.current === ask.n) return;
    lastAskRef.current = ask.n;
    setExternalJob(null);

    if (ask.text) {
      const targetSession = ask.session ?? jamie.session;
      if (ask.turnKey) {
        const key = stripSessionPrefix(targetSession);
        const list = pendingTurnKeysRef.current.get(key) ?? [];
        list.push(ask.turnKey);
        pendingTurnKeysRef.current.set(key, list);
      }
      jamie.ask(ask.text, {
        ...(ask.session ? { session: ask.session } : {}),
        ...(ask.about !== undefined ? { context: ask.about } : {}),
        open: true,
      });
    } else if (ask.session) {
      jamie.openChat(ask.session);
      jamie.setOpen(true);
    }
  }, [ask, jamie]);

  // Handle focusJob (clicking a job under "Working now"): resolve its conversation and scroll to its card.
  const lastFocusRef = useRef(0);
  useEffect(() => {
    if (!focusJob || lastFocusRef.current === focusJob.n) return;
    lastFocusRef.current = focusJob.n;
    let cancelled = false;
    let pollTimer: number | null = null;

    setExternalJob(null);
    jamie.setOpen(true);

    void client
      .run<{ runs?: Array<{ startedBy?: { workflow?: string; session?: string } }> }>("job/get", { job: focusJob.job })
      .then((v) => {
        if (cancelled) return;
        const from = (v.runs ?? []).map((r) => r.startedBy).find((s) => s?.workflow === ASSISTANT && s.session);
        const name = stripSessionPrefix(from?.session);
        const session = name && !isHidden(name) ? name : null;
        if (session) {
          jamie.openChat(session);
          let tries = 0;
          pollTimer = window.setInterval(() => {
            const root = wrapRef.current;
            const cards = root?.querySelectorAll<HTMLElement>(`[data-testid="job-card"][data-job="${CSS.escape(focusJob.job)}"]`);
            const card = cards && cards.length > 0 ? cards[cards.length - 1] : null;
            if (card) {
              if (pollTimer !== null) window.clearInterval(pollTimer);
              card.scrollIntoView({ block: "center", behavior: "smooth" });
              card.animate([{ boxShadow: "0 0 0 2px var(--ring)" }, { boxShadow: "0 0 0 0 transparent" }], { duration: 1600 });
              return;
            }
            if (++tries > 30 && pollTimer !== null) window.clearInterval(pollTimer);
          }, 250);
        } else {
          setExternalJob(focusJob.job);
        }
      })
      .catch(() => {
        if (!cancelled) setExternalJob(focusJob.job);
      });

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
    };
  }, [focusJob, client, jamie]);

  // Notify App.tsx when a tracked brainstorm turn settles, and refresh live-job indicators after any turn.
  const handleTurnSettled = useCallback((turn: ConversationTurn, session: string) => {
    void qc.invalidateQueries({ predicate: (q) => isLiveWorkQueryKey(q.queryKey), refetchType: "active" });
    const key = stripSessionPrefix(session);
    const pending = pendingTurnKeysRef.current.get(key);
    if (!pending || pending.length === 0) return;
    const turnKey = pending.shift();
    if (pending.length === 0) pendingTurnKeysRef.current.delete(key);
    if (turnKey) onTurnSettledRef.current?.(turnKey, turn.status);
  }, [qc]);

  // Intercept canvas ref links inside Jamie markdown and navigate directly on the canvas.
  const renderLink = useCallback(
    ({ href, children }: { href: string; children: ReactNode; defaultOpen: () => void }) => {
      const target = parseCanvasHref(href, refs);
      if (!target) return null;
      const childText = plainTextOf(children).trim();
      const showTitle = !childText || isRawUuid(childText) || childText === href;
      return (
        <a
          href={`#canvas-ref:${encodeURIComponent(target.id)}`}
          className="sb-ref-link"
          title={`Open ${target.kindLabel}: ${target.fullTitle}`}
          data-testid="ic-ref-link"
          data-ref-id={target.id}
          data-ref-kind={target.kind}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            openRef(target.targetId);
          }}
        >
          {showTitle ? target.title : children}
        </a>
      );
    },
    [refs, openRef],
  );

  // Open Concept / editable proposals in the wide ConceptProposalModal when expanded.
  const handleProposalExpand = useCallback((proposal: ProposalBrief, expanded: boolean) => {
    if (expanded && canExpandInModal(proposal)) {
      setExpandedProposal(proposal);
    } else if (!expanded) {
      setExpandedProposal((cur) => (cur?.id === proposal.id ? null : cur));
    }
  }, []);

  const headerActions =
    status || externalJob ? (
      <div className="flex items-center gap-1.5">
        {status && (
          <span className="sb-jchip sb-jquiet !py-0.5 !px-2 !text-[11px]" data-testid="ic-jamie-call-status">
            {status}
          </span>
        )}
        {externalJob && (
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => void host.openLink(`?app=strut/jamie&input=job%3D${encodeURIComponent(externalJob)}`)}
            title="Open job in Jamie"
          >
            <span>Open job</span>
            <ExternalLink className="size-3" />
          </button>
        )}
      </div>
    ) : undefined;

  return (
    <>
      <div
        ref={wrapRef}
        className={open ? "sb-jamie sb-jamie-paper" : "sb-jbar sb-jamie-paper"}
        data-testid={open ? "ic-jamie" : "ic-jamie-bar-wrap"}
        style={
          open
            ? zIndex !== undefined
              ? { zIndex }
              : undefined
            : { left: `calc(50% + ${shift / 2}px)` }
        }
        onPointerDownCapture={open ? onFocusOverlay : undefined}
        onKeyDownCapture={(e) => {
          const target = e.target as HTMLElement | null;
          if (shouldBlockFoldedBarShiftEnter(e, open, !!target?.closest?.('[data-testid="jamie-bar"]'))) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {!open && status && (
          <div className="sb-jchips">
            <span className="sb-jchip sb-jquiet" data-testid="ic-jamie-call-status">
              {status}
            </span>
          </div>
        )}
        <JamieEmbed
          layout="left-sidebar"
          trigger="bar"
          width="100%"
          className={open ? "h-full w-full border-0 shadow-none" : "w-full max-w-none"}
          placeholder="Ask Jamie…"
          place={subject}
          context={about}
          headerActions={headerActions}
          onTurnSettled={handleTurnSettled}
          renderLink={renderLink}
          onProposalExpand={handleProposalExpand}
        />
      </div>
      {expandedProposal && (
        <ConceptProposalModal
          brief={expandedProposal}
          onClose={() => setExpandedProposal(null)}
        />
      )}
    </>
  );
}
