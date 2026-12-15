// Pure helpers for the docked Jamie chat in Infinite Canvas: extracting
// proposals from run events and job updates, resolving ask/secret payloads,
// building TurnRuns and ThreadCards maps, and tracking each job's newest turn.
import type { RunSummary } from "@strut/kit";
import { threadCardKey } from "strut/jamie/lib/artifacts";
import type { TurnRuns } from "strut/jamie/components/ArtifactCard";
import type { ArtifactRef, ProposalBrief, ProposalStatus, TurnJob } from "strut/jamie/lib/types";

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

/** Extract ProposalBriefs from a run's event log (`step.end` outputs containing `{ proposal }`). */
export function proposalsFromEvents(events: readonly unknown[] | undefined): ProposalBrief[] {
  if (!Array.isArray(events)) return [];
  const out: ProposalBrief[] = [];
  const seen = new Set<string>();
  for (const ev of events) {
    if (!isRec(ev) || ev["type"] !== "step.end") continue;
    const output = ev["output"];
    if (!isRec(output)) continue;
    const id = str(output["proposal"]);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const rawStatus = str(output["status"]) as ProposalStatus | undefined;
    const status: ProposalStatus = rawStatus && STATUSES.has(rawStatus) ? rawStatus : "pending";
    const step = str(output["step"]) ?? str(ev["step"]) ?? str(ev["stepType"]) ?? "proposal";
    const title = str(output["title"]) ?? step;
    const url = str(output["url"]) ?? `/proposals/${encodeURIComponent(id)}`;
    const createdAt = str(ev["at"]) ?? str(ev["ts"]) ?? "";
    out.push({ id, step, title, status, url, createdAt });
  }
  return out;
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
