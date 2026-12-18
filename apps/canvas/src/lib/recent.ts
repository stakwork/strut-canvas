export const RECENT_INITIATIVES_KEY = "recentInitiatives";
export const RECENT_INITIATIVES_LIMIT = 3;

/** Validate a restored list of recently viewed initiative ref_ids from app state. */
export function validRecentInitiatives(value: unknown, limit = RECENT_INITIATIVES_LIMIT): string[] {
  if (!Array.isArray(value) || limit <= 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || id.startsWith("__pending_") || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= limit) break;
  }
  return out;
}

/** Record an initiative view: most recent first, deduplicated, capped at `limit`. */
export function recordRecentInitiative(current: unknown, id: string, limit = RECENT_INITIATIVES_LIMIT): string[] {
  const clean = typeof id === "string" ? id.trim() : "";
  const prev = validRecentInitiatives(current, limit);
  if (!clean || clean.startsWith("__pending_") || limit <= 0) return prev;
  return [clean, ...prev.filter((x) => x !== clean)].slice(0, limit);
}

/** Resolve recently viewed initiative ref_ids against the currently existing initiatives, skipping deleted/missing ones. */
export function resolveRecentInitiatives(
  recent: unknown,
  validIds: ReadonlySet<string>,
  limit = RECENT_INITIATIVES_LIMIT,
): string[] {
  if (limit <= 0) return [];
  return validRecentInitiatives(recent, Number.MAX_SAFE_INTEGER)
    .filter((id) => validIds.has(id))
    .slice(0, limit);
}

/** True when two initiative ref_id lists have identical entries in the same order. */
export function sameRecentList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
