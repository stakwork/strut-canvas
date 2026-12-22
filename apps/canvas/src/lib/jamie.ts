// Pure helpers for the docked Jamie chat in Infinite Canvas: extracting
// proposals from run events and job updates, resolving ask/secret payloads,
// building TurnRuns and ThreadCards maps, and tracking each job's newest turn.
import type { RunSummary } from "@strut/kit";
import { carded, threadCardKey } from "strut/jamie/lib/artifacts";
import { silentReply, withoutAsk } from "strut/jamie/lib/chat";
import { prOf } from "strut/jamie/lib/pr";
import type { TurnRuns } from "strut/jamie/components/ArtifactCard";
import type { ArtifactRef, JobView, ProposalBrief, ProposalStatus, TurnJob } from "strut/jamie/lib/types";

const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const STATUSES = new Set<ProposalStatus>(["pending", "accepted", "rejected", "applied", "failed"]);

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Extract the ask message and optional secret name from a turn's `output.ask`. */
export function extractAsk(raw: unknown): { message?: string; secret?: string } {
  if (typeof raw === "string") {
    const message = raw.trim();
    return message ? { message } : {};
  }
  if (!isRec(raw)) return {};
  const message = str(raw["message"]);
  const rawSecret = str(raw["secret"]);
  const secret = rawSecret && SECRET_NAME.test(rawSecret) ? rawSecret : undefined;
  return { ...(message ? { message } : {}), ...(secret ? { secret } : {}) };
}

function parseEventPayload(raw: unknown): Record<string, unknown> | null {
  if (isRec(raw)) return raw;
  if (typeof raw === "string") {
    const t = raw.trim();
    if (t.startsWith("{") && t.includes("proposal")) {
      try {
        const parsed: unknown = JSON.parse(t);
        if (isRec(parsed)) return parsed;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Extract ProposalBriefs from a run's event log (`step.end` / `tool.end` outputs containing `{ proposal }`, object or JSON string). */
export function proposalsFromEvents(events: readonly unknown[] | undefined): ProposalBrief[] {
  if (!Array.isArray(events)) return [];
  const byId = new Map<string, ProposalBrief>();
  for (const ev of events) {
    if (!isRec(ev) || (ev["type"] !== "step.end" && ev["type"] !== "tool.end")) continue;
    const output = parseEventPayload(ev["output"]) ?? parseEventPayload(ev["result"]);
    if (!output) continue;
    const id = str(output["proposal"]);
    if (!id) continue;
    const rawStatus = str(output["status"]) as ProposalStatus | undefined;
    const status: ProposalStatus = rawStatus && STATUSES.has(rawStatus) ? rawStatus : "pending";
    const step = str(output["step"]) ?? str(ev["step"]) ?? str(ev["stepType"]) ?? str(ev["tool"]);
    const title = str(output["title"]);
    const url = str(output["url"]) ?? `/proposals/${encodeURIComponent(id)}`;
    const createdAt = str(ev["at"]) ?? str(ev["ts"]) ?? "";
    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, { id, step: step ?? "proposal", title: title ?? step ?? "Proposal", status, url, createdAt });
    } else {
      byId.set(id, {
        ...prev,
        step: step && step !== "proposal" ? step : prev.step,
        title: title ?? (prev.title !== "Proposal" && prev.title !== "proposal" ? prev.title : (step ?? prev.title)),
        status: rawStatus && STATUSES.has(rawStatus) ? rawStatus : prev.status,
        url: str(output["url"]) ?? prev.url,
        createdAt: prev.createdAt || createdAt,
      });
    }
  }
  return [...byId.values()];
}

/** True when a proposal targets a Concept in the knowledge graph (add, edit, write, or merge). */
export function isConceptProposalStep(step: string | undefined): boolean {
  if (!step) return false;
  return step.startsWith("knowledge/");
}

/** Strip Strut's `app/<app>/<viewer>/` session prefix so a stored proposal session matches Canvas's local thread id. */
export function stripAppSessionPrefix(session: string | undefined): string {
  if (!session) return "";
  const trimmed = session.trim();
  if (!trimmed.startsWith("app/")) return trimmed;
  return trimmed.split("/").slice(3).join("/") || trimmed;
}

/** Filter `proposal/list` entries to those belonging to `session`, dropping replaced cards, oldest first. */
export function proposalsForSession(proposals: readonly ProposalBrief[] | undefined, session: string): ProposalBrief[] {
  const target = stripAppSessionPrefix(session);
  if (!target || !Array.isArray(proposals) || !proposals.length) return [];
  const matched = proposals.filter((p) => {
    if (p.replacedBy) return false;
    const ps = stripAppSessionPrefix(p.session);
    return !!ps && ps === target;
  });
  matched.sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || "") || a.id.localeCompare(b.id));
  return matched;
}

/**
 * Assign session-level proposals (from `proposal/list`) to the turn in `orderedRuns` that created them
 * (by timestamp). Any proposal whose timestamp precedes the loaded turn window is returned in `unmatched`
 * so it is still surfaced. Callers pass the assigned proposal ids to `TrackedJob`'s `excludeProposals`
 * to prevent duplicates with `JobProposals`.
 */
export function assignSessionProposalsToTurns(
  sessionProposals: readonly ProposalBrief[],
  orderedRuns: ReadonlyArray<Pick<RunSummary, "runId" | "startedAt">>,
): { byRunId: Map<string, ProposalBrief[]>; unmatched: ProposalBrief[] } {
  const byRunId = new Map<string, ProposalBrief[]>();
  const unmatched: ProposalBrief[] = [];
  if (!sessionProposals.length) return { byRunId, unmatched };

  const runsWithTime = orderedRuns.map((r) => ({
    runId: r.runId,
    ms: r.startedAt ? Date.parse(r.startedAt) : NaN,
  }));

  for (const p of sessionProposals) {
    const pMs = p.createdAt ? Date.parse(p.createdAt) : NaN;
    let targetRunId: string | null = null;
    if (Number.isFinite(pMs) && runsWithTime.length > 0) {
      for (const r of runsWithTime) {
        if (Number.isFinite(r.ms) && r.ms <= pMs + 2_000) {
          targetRunId = r.runId;
        }
      }
    }
    if (targetRunId) {
      const list = byRunId.get(targetRunId) ?? [];
      list.push(p);
      byRunId.set(targetRunId, list);
    } else {
      unmatched.push(p);
    }
  }
  return { byRunId, unmatched };
}

/** True when `proposal/decide` was refused by Strut's first-party app gate. */
export function isFirstPartyDecideError(message: string | undefined | null): boolean {
  if (!message) return false;
  return /strut's own app|person's decision/i.test(message);
}

/**
 * Repair an app artifact that points to bare `"jamie"` (causing "This app is not published here.")
 * so clicking it opens `strut/jamie` directly.
 */
export function normalizeJamieAppArtifact(ref: ArtifactRef): ArtifactRef {
  if (ref.kind !== "app") return ref;
  const appName = ref.app?.name?.trim().toLowerCase();
  const titleLower = (ref.title ?? "").trim().toLowerCase();
  const isBareJamie = appName === "jamie" || (!appName && titleLower === "jamie");
  if (!isBareJamie) return ref;
  return {
    ...ref,
    app: { ...(ref.app ?? {}), name: "strut/jamie" },
    error: undefined,
  };
}

/** Extract ProposalBriefs from `job/updates` entries (`kind === "proposal"`). */
export function proposalsFromJobUpdates(updates: readonly unknown[] | undefined, runId?: string): ProposalBrief[] {
  if (!Array.isArray(updates)) return [];
  const byId = new Map<string, ProposalBrief>();
  for (const u of updates) {
    if (!isRec(u) || u["kind"] !== "proposal") continue;
    if (runId && typeof u["runId"] === "string" && u["runId"] !== runId) continue;
    const id = str(u["id"]);
    if (!id) continue;
    const detail = isRec(u["detail"]) ? u["detail"] : undefined;
    const rawStatus = str(u["state"]) as ProposalStatus | undefined;
    const status: ProposalStatus = rawStatus && STATUSES.has(rawStatus) ? rawStatus : "pending";
    const step = str(detail?.["step"]) ?? "proposal";
    const title = str(u["title"]) ?? step;
    const url = str(u["url"]) ?? `/proposals/${encodeURIComponent(id)}`;
    const createdAt = str(u["at"]) ?? "";
    byId.set(id, { id, step, title, status, url, createdAt });
  }
  return [...byId.values()];
}

/** Merge multiple lists of ProposalBriefs by `id` (later/richer wins), dropping replaced cards. */
export function mergeProposals(...lists: ReadonlyArray<readonly ProposalBrief[]>): ProposalBrief[] {
  const byId = new Map<string, ProposalBrief>();
  for (const list of lists) {
    for (const p of list) {
      const prev = byId.get(p.id);
      if (!prev) {
        byId.set(p.id, p);
      } else {
        byId.set(p.id, {
          ...prev,
          ...p,
          card: p.card ?? prev.card,
          summary: p.summary ?? prev.summary,
          rationale: p.rationale ?? prev.rationale,
          replacedBy: p.replacedBy ?? prev.replacedBy,
        });
      }
    }
  }
  return [...byId.values()].filter((p) => !p.replacedBy);
}

/** Build `TurnRuns` for a turn and the jobs it started so `ArtifactCard` / `Deliverables` can read files. */
export function turnRunsFor(turnRunId: string, jobs: readonly TurnJob[], workflow = "orchestrator"): TurnRuns {
  const byJob = new Map<string, { workflow: string; runId: string }>();
  const byRun = new Map<string, { workflow: string; runId: string }>([[turnRunId, { workflow, runId: turnRunId }]]);
  for (const j of jobs) {
    const r = { workflow: j.workflow ?? "job", runId: j.runId };
    byJob.set(j.job, r);
    byRun.set(j.runId, r);
  }
  return { byJob, byRun };
}

/** Deduplicate PR and Requirements cards across turns: each key maps to its newest turn and total mentions. */
export function threadCardsForRuns(runs: readonly RunSummary[]): ReadonlyMap<string, { runId: string; count: number }> {
  const map = new Map<string, { runId: string; count: number }>();
  for (const run of runs) {
    const out = isRec(run.output) ? run.output : undefined;
    const artifacts = Array.isArray(out?.["artifacts"]) ? (out!["artifacts"] as ArtifactRef[]) : [];
    const seenInTurn = new Set<string>();
    for (const a of artifacts) {
      if (!isRec(a)) continue;
      const key = threadCardKey(a as ArtifactRef);
      if (!key || seenInTurn.has(key)) continue;
      seenInTurn.add(key);
      const prev = map.get(key);
      map.set(key, { runId: run.runId, count: (prev?.count ?? 0) + 1 });
    }
  }
  return map;
}

/** Extract attachment metadata from a run summary (if present) for `TurnAttachments`. */
export function attachmentsFromRun(run: RunSummary | undefined): Array<{ name: string; mediaType: string; size: number; path?: string }> {
  const raw = (run as { attachments?: unknown } | undefined)?.attachments;
  if (!Array.isArray(raw)) return [];
  const out: Array<{ name: string; mediaType: string; size: number; path?: string }> = [];
  for (const item of raw) {
    if (!isRec(item)) continue;
    const name = str(item["name"]);
    if (!name) continue;
    out.push({
      name,
      mediaType: str(item["mediaType"]) ?? "application/octet-stream",
      size: typeof item["size"] === "number" ? item["size"] : 0,
      ...(str(item["path"]) ? { path: str(item["path"]) } : {}),
    });
  }
  return out;
}

export const IMPLEMENT_WORKFLOW = "stadeum/canvas/implement";

export interface JobRunEntry {
  workflow: string;
  runId: string;
  status?: string;
  parentRunId?: string;
}

/** Child runs of a job that ran `stadeum/canvas/implement` and succeeded, oldest first. */
export function implementRunsOf(runs: readonly JobRunEntry[] | undefined, parentRunId?: string): JobRunEntry[] {
  if (!Array.isArray(runs) || !runs.length) return [];
  const out: JobRunEntry[] = [];
  const seen = new Set<string>();
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i]!;
    if (r.workflow !== IMPLEMENT_WORKFLOW || r.status !== "success") continue;
    if (parentRunId && r.parentRunId && r.parentRunId !== parentRunId) continue;
    if (seen.has(r.runId)) continue;
    seen.add(r.runId);
    out.push(r);
  }
  return out;
}

/** Extract the spawned implementation job id and metadata from a `stadeum/canvas/implement` run summary. */
export function implementedJobFromRun(run: RunSummary | undefined): { job: string; title?: string; workflow?: string } | null {
  const out = isRec(run?.output) ? run!.output : undefined;
  if (!out || out["dry_run"] === true) return null;
  const job = str(out["job"]);
  if (!job) return null;
  const title = str(out["title"]);
  const workflow = str(out["workflow"]);
  return { job, ...(title ? { title } : {}), ...(workflow ? { workflow } : {}) };
}

/** The newest top-level turn of a job (first entry without `parentRunId`). */
export function newestTurnOf(runs: readonly JobRunEntry[] | undefined): { runId: string; workflow: string } | null {
  if (!Array.isArray(runs)) return null;
  const turn = runs.find((r) => !r.parentRunId && r.runId && r.workflow);
  return turn ? { runId: turn.runId, workflow: turn.workflow } : null;
}

/**
 * Extract the summary text and non-duplicated deliverables for a settled job so the
 * docked Infinite Canvas chat can show them inline (since strut suppresses wake turns
 * for non-first-party apps and `JobCard` stays collapsed by default).
 *
 * Strips any `ask` (already shown collapsed on `JobCard`) and omits pull requests and
 * captchas (also already shown collapsed on `JobCard`).
 */
export function jobSummaryParts(
  run: RunSummary | undefined,
  view?: Pick<JobView, "text" | "artifacts"> | undefined,
): { text: string; artifacts: ArtifactRef[] } {
  const out = isRec(run?.output) ? run!.output : undefined;
  const rawText = (typeof out?.["text"] === "string" ? out["text"] : undefined) ?? (typeof view?.text === "string" ? view.text : "");
  const ask = extractAsk(out?.["ask"]).message;
  const cleaned = withoutAsk(rawText, ask).trim();
  const text = cleaned && !silentReply(cleaned) ? cleaned : "";

  const runArts = Array.isArray(run?.artifacts) ? (run!.artifacts as ArtifactRef[]) : [];
  const viewArts = Array.isArray(view?.artifacts) ? (view!.artifacts as ArtifactRef[]) : [];
  const source = runArts.length > 0 ? runArts : viewArts;
  const artifacts = source.filter((a) => carded(a) && a.kind !== "captcha" && a.kind !== "prd" && !prOf(a));
  return { text, artifacts };
}

export type ThreadStatusKind = "needs-reply" | "finished" | "running";

export interface ThreadSummary {
  session: string;
  title: string;
  lastAt: string;
  running: boolean;
  waiting?: boolean;
  source?: "canvas" | "jamie";
}

export interface ChangedThread {
  session: string;
  title: string;
  lastAt: string;
  status: ThreadStatusKind;
  source?: "canvas" | "jamie";
}

export interface ChatHeaderStatus {
  /** Other chats with a status change, ordered: needs-reply, finished, running (newest first within each). */
  changed: ChangedThread[];
  /** Number of other chats that finished with unread updates or need a reply. */
  attentionCount: number;
  /** Number of other chats currently running in the background. */
  runningCount: number;
}

export interface SeenThreadsState {
  /** Watermark ISO timestamp captured on first load so historical settled chats stay quiet. */
  baselineAt: string;
  /** Per-session ISO timestamp of the latest turn the viewer has opened/seen. */
  seen: Record<string, string>;
}

const STATUS_PRIORITY: Record<ThreadStatusKind, number> = {
  "needs-reply": 0,
  finished: 1,
  running: 2,
};

/** Newest `lastAt` across all settled (non-running) threads, used as initial quiet watermark. */
export function newestSettledAt(threads: readonly ThreadSummary[]): string {
  let newest = "";
  for (const t of threads) {
    if (!t.running && t.lastAt && t.lastAt > newest) newest = t.lastAt;
  }
  return newest;
}

/** Cap the persisted `seen` map to the most recently seen sessions so app state stays tiny. */
export function pruneSeenThreads(seen: Readonly<Record<string, string>>, max = 120): Record<string, string> {
  const entries = Object.entries(seen);
  if (entries.length <= max) return { ...seen };
  entries.sort((a, b) => b[1].localeCompare(a[1]));
  return Object.fromEntries(entries.slice(0, max));
}

/**
 * Compute background chat status changes for the Option 4 header badge and hover preview.
 * Excludes the currently open `activeSession`. Quiet by default when no other chat is
 * running, finished with unread updates, or waiting for a reply.
 */
export function computeChatHeaderStatus(args: {
  threads: readonly ThreadSummary[];
  activeSession: string;
  seenState: SeenThreadsState;
  localRunning?: ReadonlySet<string>;
  localTitles?: ReadonlyMap<string, string>;
  recentlyFinished?: ReadonlySet<string>;
}): ChatHeaderStatus {
  const { threads, activeSession, seenState, localRunning, localTitles, recentlyFinished } = args;
  const changed: ChangedThread[] = [];
  const listed = new Set<string>();

  for (const t of threads) {
    listed.add(t.session);
    if (t.session === activeSession) continue;

    const isRunning = t.running || !!localRunning?.has(t.session);
    if (isRunning) {
      changed.push({
        session: t.session,
        title: t.title || "Chat",
        lastAt: t.lastAt,
        status: "running",
        ...(t.source ? { source: t.source } : {}),
      });
      continue;
    }

    const seenAt = seenState.seen[t.session];
    const hasNewUpdate =
      !!recentlyFinished?.has(t.session) ||
      (seenAt ? !!t.lastAt && t.lastAt > seenAt : !!seenState.baselineAt && !!t.lastAt && t.lastAt > seenState.baselineAt);

    if (!hasNewUpdate) continue;

    changed.push({
      session: t.session,
      title: t.title || "Chat",
      lastAt: t.lastAt,
      status: t.waiting ? "needs-reply" : "finished",
      ...(t.source ? { source: t.source } : {}),
    });
  }

  // Include locally started background turns that haven't appeared in `threads` yet.
  if (localRunning) {
    for (const session of localRunning) {
      if (session === activeSession || listed.has(session)) continue;
      changed.push({
        session,
        title: localTitles?.get(session) || "Chat",
        lastAt: "",
        status: "running",
        source: "canvas",
      });
    }
  }

  changed.sort(
    (a, b) =>
      STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status] ||
      b.lastAt.localeCompare(a.lastAt) ||
      a.title.localeCompare(b.title),
  );

  let attentionCount = 0;
  let runningCount = 0;
  for (const item of changed) {
    if (item.status === "running") runningCount++;
    else attentionCount++;
  }

  return { changed, attentionCount, runningCount };
}

/** True when a scroll container is already at or within `threshold` px of its bottom edge. */
export function isNearBottom(
  metrics: { scrollTop: number; scrollHeight: number; clientHeight: number },
  threshold = 48,
): boolean {
  const remaining = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  return remaining <= Math.max(0, threshold);
}

/** Number of most-recent turns fetched and rendered when opening a chat. */
export const INITIAL_VISIBLE_TURNS = 8;

/** Number of older turns loaded per scroll-up batch. */
export const OLDER_TURNS_PAGE_SIZE = 8;

/** Distance from the top edge (px) that triggers loading older turns on scroll. */
export const LOAD_OLDER_SCROLL_THRESHOLD = 80;

/**
 * Slice a thread's oldest-first `runIds` down to the newest `visibleCount` turns,
 * reporting how many older turns remain unloaded.
 */
export function visibleRunIdsWindow(
  allRunIds: readonly string[],
  visibleCount: number,
): { runIds: string[]; hiddenCount: number; hasOlder: boolean } {
  const safeVisible = Math.max(0, Math.floor(visibleCount));
  const start = Math.max(0, allRunIds.length - safeVisible);
  return {
    runIds: allRunIds.slice(start),
    hiddenCount: start,
    hasOlder: start > 0,
  };
}

/** Next `visibleCount` after loading one more batch of older turns. */
export function nextVisibleTurnCount(
  currentVisible: number,
  totalCount: number,
  pageSize = OLDER_TURNS_PAGE_SIZE,
): number {
  const step = Math.max(1, Math.floor(pageSize));
  return Math.min(Math.max(0, totalCount), Math.max(0, Math.floor(currentVisible)) + step);
}

/** True when a scroll container is within `threshold` px of its top edge. */
export function isNearTop(
  metrics: { scrollTop: number },
  threshold = LOAD_OLDER_SCROLL_THRESHOLD,
): boolean {
  return metrics.scrollTop <= Math.max(0, threshold);
}

/** Compute the adjusted `scrollTop` that keeps the viewport steady after prepending content above it. */
export function preservedScrollTop(
  before: { scrollTop: number; scrollHeight: number },
  after: { scrollHeight: number },
): number {
  return Math.max(0, before.scrollTop + (after.scrollHeight - before.scrollHeight));
}

/**
 * True while a run is actively in flight.
 * Unlike `@strut/kit`'s `isInFlight`, `"stale"` (cut off by a server restart) is treated as settled
 * so stale turns render their notice instead of polling forever or locking the composer.
 */
export function isTurnInFlight(run: Pick<RunSummary, "status"> | undefined | null): boolean {
  if (!run) return false;
  return (
    run.status === "running" ||
    run.status === "paused" ||
    run.status === "pending" ||
    run.status === "queued" ||
    run.status === "cancelling"
  );
}

/**
 * Return the active in-flight runId for the composer Stop button, checking only the newest turn
 * (locally sent turns first, else the newest history turn) so an older stuck/stale turn never
 * locks the composer.
 */
export function activeRunningRunId(args: {
  sent: ReadonlyArray<{ runId?: string; error?: string }>;
  history: ReadonlyArray<Pick<RunSummary, "runId" | "status">>;
  sentRuns: ReadonlyMap<string, Pick<RunSummary, "status">>;
}): string | null {
  const { sent, history, sentRuns } = args;
  for (let i = sent.length - 1; i >= 0; i--) {
    const s = sent[i]!;
    if (s.error) continue;
    if (!s.runId) return null;
    const run = sentRuns.get(s.runId);
    return !run || isTurnInFlight(run) ? s.runId : null;
  }
  const newest = history[history.length - 1];
  return newest && isTurnInFlight(newest) ? newest.runId : null;
}




