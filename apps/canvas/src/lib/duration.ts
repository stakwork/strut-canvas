// Human-readable running time for initiative cards: relative for recent starts
// ("Started today", "Started yesterday", "Started 3 days ago", "Started last week · Dec 18")
// and explicit start date + elapsed span once more than a few days old. Pure.

const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseTime(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    return v < 1e12 ? v * 1000 : v;
  }
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return parseTime(n);
    const t = Date.parse(v);
    return Number.isNaN(t) || t <= 0 ? 0 : t;
  }
  return 0;
}

function localDayStart(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function shortDate(d: Date, ref: Date): string {
  const base = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === ref.getFullYear() ? base : `${base}, ${d.getFullYear()}`;
}

function fullDate(d: Date): string {
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function elapsedSpan(days: number): string {
  if (days < 30) return `${days} days`;
  if (days < 365) {
    const months = Math.max(1, Math.round(days / 30));
    return `${months} ${months === 1 ? "month" : "months"}`;
  }
  const years = Math.max(1, Math.round(days / 365));
  return `${years} ${years === 1 ? "year" : "years"}`;
}

export interface InitiativeTimeCard {
  at: number;
  state?: string;
  props: Record<string, unknown>;
}

/** When an initiative started/was created (epoch ms), or 0 when unknown. */
export function initiativeStartedAt(card: InitiativeTimeCard): number {
  return (
    parseTime(card.props["started_at"]) ||
    parseTime(card.props["created_at"]) ||
    parseTime(card.props["date_added_to_graph"]) ||
    parseTime(card.at)
  );
}

export interface InitiativeRunningInfo {
  /** Subtle footer text shown at the bottom of the initiative card. */
  label: string;
  /** Exact full date shown on hover. */
  title: string;
}

/** Format basic info on how long an initiative has been running. */
export function formatInitiativeRunning(
  card: InitiativeTimeCard,
  nowMs: number = Date.now(),
): InitiativeRunningInfo | null {
  const startMs = initiativeStartedAt(card);
  if (!startMs) return null;

  const startDate = new Date(startMs);
  const nowDate = new Date(nowMs);
  const startDay = localDayStart(startMs);
  const nowDay = localDayStart(nowMs);
  const days = Math.round((nowDay - startDay) / DAY_MS);

  if (card.state === "done") {
    const endMs = parseTime(card.props["completed_at"]);
    if (endMs >= startMs) {
      const endDate = new Date(endMs);
      const endDay = localDayStart(endMs);
      if (endDay === startDay) {
        const endAgo = Math.round((nowDay - endDay) / DAY_MS);
        const when =
          endAgo <= 0
            ? "today"
            : endAgo === 1
              ? "yesterday"
              : shortDate(endDate, nowDate);
        return {
          label: `Completed ${when}`,
          title: `Started and completed ${fullDate(endDate)}`,
        };
      }
      return {
        label: `Ran ${shortDate(startDate, nowDate)} – ${shortDate(endDate, nowDate)}`,
        title: `Ran ${fullDate(startDate)} – ${fullDate(endDate)}`,
      };
    }
  }

  const title = `Started ${fullDate(startDate)}`;
  if (days <= 0) return { label: "Started today", title };
  if (days === 1) return { label: "Started yesterday", title };
  if (days <= 5) return { label: `Started ${days} days ago`, title };
  if (days <= 13) return { label: `Started last week · ${shortDate(startDate, nowDate)}`, title };
  return {
    label: `Started ${shortDate(startDate, nowDate)} · ${elapsedSpan(days)}`,
    title,
  };
}
