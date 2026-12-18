// Pure helpers for the redesigned right-hand Details panel (Compact Header + Tabs):
// tab definitions per card role, work/dependency counts, breadcrumbs, and status tones.
import type { Card, Plan } from "./plan.ts";
import type { CardJob, CardLink, CardWork } from "./read.ts";

export type DetailsTabId = "overview" | "work" | "deps" | "children";

export interface DetailsTab {
  id: DetailsTabId;
  label: string;
  count?: number;
}

export interface BreadcrumbItem {
  id: string;
  title: string;
  kind: "initiative" | "milestone";
}

export type StatusTone = "done" | "prog" | "block" | "idle";

/** Map a card's status string + blocked flag to its visual tone. */
export function statusTone(status: string, blocked: boolean): StatusTone {
  if (blocked) return "block";
  const s = status.trim().toLowerCase();
  if (s === "done" || s === "completed" || s === "complete" || s === "shipped") return "done";
  if (s === "in_progress" || s === "in progress" || s === "active" || s === "started" || s === "working") return "prog";
  if (s === "blocked") return "block";
  return "idle";
}

/** Count all linked work items on a card for the Work tab badge. */
export function countCardWork(work?: CardWork, jobs: CardJob[] = [], links: CardLink[] = [], artifactCount?: number): {
  chats: number;
  jobs: number;
  prs: number;
  artifacts: number;
  other: number;
  total: number;
} {
  const chats = links.filter((l) => l.kind === "chat").length;
  const other = links.filter((l) => l.kind !== "job" && l.kind !== "chat").length;
  const prs = work?.prs.length ?? 0;
  const artifacts = artifactCount ?? (work?.artifacts.length ?? 0);
  const jobCount = jobs.length;
  return {
    chats,
    jobs: jobCount,
    prs,
    artifacts,
    other,
    total: chats + jobCount + prs + artifacts + other,
  };
}

/** Whether the Build summary line should be shown (suppresses noisy "No pull requests yet"). */
export function showBuildSummary(work?: CardWork): boolean {
  if (!work) return false;
  return work.prs.length > 0 || work.state === "blocked";
}

/** Ordered tabs for a picked card's Details panel. */
export function tabsForCard(card: Pick<Card, "id" | "role">, plan: Pick<Plan, "deps" | "blocks" | "kids">, workTotal: number): DetailsTab[] {
  if (card.role === "work") {
    const depCount = (plan.deps[card.id]?.length ?? 0) + (plan.blocks[card.id]?.length ?? 0);
    return [
      { id: "overview", label: "Overview" },
      { id: "work", label: "Work", count: workTotal },
      { id: "deps", label: "Dependencies", count: depCount },
    ];
  }
  const childCount = plan.kids[card.id]?.length ?? 0;
  const childLabel = card.role === "goal" ? "Milestones" : "Features";
  return [
    { id: "overview", label: "Overview" },
    { id: "children", label: childLabel, count: childCount },
    { id: "work", label: "Work", count: workTotal },
  ];
}

/** Single-line breadcrumb items from initiative down to parent milestone (never includes the card itself). */
export function breadcrumbsForCard(
  card: Pick<Card, "id">,
  plan: Pick<Plan, "cards" | "parent">,
  initiativeId: string | null,
): BreadcrumbItem[] {
  const out: BreadcrumbItem[] = [];
  if (initiativeId && initiativeId !== card.id && plan.cards[initiativeId]) {
    out.push({ id: initiativeId, title: plan.cards[initiativeId]!.title, kind: "initiative" });
  }
  const parentId = plan.parent[card.id];
  if (parentId && parentId !== card.id && parentId !== initiativeId && plan.cards[parentId]) {
    out.push({ id: parentId, title: plan.cards[parentId]!.title, kind: "milestone" });
  }
  return out;
}
