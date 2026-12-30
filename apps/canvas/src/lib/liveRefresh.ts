/** Pure helpers for keeping Canvas live-job boxes fresh on revisit and job state transitions. */

const LIVE_WORK_KEYS: ReadonlySet<string> = new Set(["live", "work", "card-work"]);
const WORK_DETAIL_KEYS: ReadonlySet<string> = new Set(["work", "card-work"]);

/** Minimum gap between revisit-triggered refetches so rapid focus events don't spam the server. */
export const REVISIT_MIN_INTERVAL_MS = 3_000;
/** Minimum gap between revisit-triggered plan refetches so returning to a tab picks up missed graph updates. */
export const PLAN_REVISIT_MIN_INTERVAL_MS = 15_000;

export interface WorkStateShape {
  jobs_by_ref?: Record<string, ReadonlyArray<{ state?: string }>>;
  links?: Record<string, ReadonlyArray<{ kind?: string; state?: string }>>;
}

/** True when any job or linked chat in a `stadeum/canvas/work` response is currently running. */
export function hasRunningWork(work: WorkStateShape | undefined): boolean {
  if (!work) return false;
  const jobRunning = Object.values(work.jobs_by_ref ?? {}).some((js) => js.some((j) => j.state === "running"));
  if (jobRunning) return true;
  return Object.values(work.links ?? {}).some((ls) => ls.some((l) => l.kind === "chat" && l.state === "running"));
}

/** Stable signature of the currently running job IDs, used to detect starts/completions. */
export function liveJobSignature(live: ReadonlyArray<{ job: string }> | undefined): string {
  if (!live?.length) return "";
  return live
    .map((j) => j.job)
    .filter(Boolean)
    .sort()
    .join(",");
}

/** True when a React Query key belongs to Canvas live-job or card-work queries. */
export function isLiveWorkQueryKey(queryKey: readonly unknown[]): boolean {
  return queryKey[0] === "ic" && LIVE_WORK_KEYS.has(String(queryKey[1]));
}

/** True when a React Query key belongs to Canvas card/goal work queries (excluding `live` itself). */
export function isWorkDetailQueryKey(queryKey: readonly unknown[]): boolean {
  return queryKey[0] === "ic" && WORK_DETAIL_KEYS.has(String(queryKey[1]));
}

/** True when a React Query key belongs to the Canvas plan query (`Initiative` / `Milestone` / `Feature` statuses). */
export function isPlanQueryKey(queryKey: readonly unknown[]): boolean {
  return queryKey[0] === "ic" && queryKey[1] === "plan";
}

/** True when a page revisit event (visibilitychange / window focus / pageshow) should trigger a refresh. */
export function shouldRefreshOnRevisit(now: number, lastRefreshAt: number, minIntervalMs: number, hidden: boolean): boolean {
  if (hidden) return false;
  return now - lastRefreshAt >= minIntervalMs;
}
