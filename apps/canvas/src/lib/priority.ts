// Priority ranking and view-model for the Infinite Canvas default Hero Triad view.
// Surfaces the top 3 initiatives prioritizing open decisions waiting on the viewer
// and active work in flight. Pure: no React, no client.
import { asksIn, brainstormSummary, type Brainstorms } from "./brainstorm";
import { goalOf, lastActivity, mapGoals, type Card, type Plan, type State } from "./plan";
import type { Why } from "./why";

export interface PriorityInitiative {
  id: string;
  rank: number;
  title: string;
  state: State;
  statusLabel: string;
  statusTone: "blue" | "amber" | "muted";
  openQuestionCount: number;
  topOpenQuestion: { id: string; text: string } | null;
  hasActiveWork: boolean;
  hasLiveJob: boolean;
  isBlocked: boolean;
  contextText: string;
  calloutTone: "urgent" | "neutral";
  calloutLabel: string;
  calloutText: string;
  primaryActionLabel: string;
  primaryActionKind: "question" | "open";
  secondaryActionLabel: string;
  jamiePrompt: string;
}

const DROPPED = new Set(["dropped", "cancelled", "canceled", "archived"]);

function cleanSentence(raw: unknown, maxLen = 190): string {
  if (typeof raw !== "string") return "";
  const oneLine = raw.replace(/\s+/g, " ").trim();
  if (!oneLine) return "";
  if (oneLine.length <= maxLen) return oneLine;
  const cut = oneLine.slice(0, maxLen - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > maxLen * 0.55 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

function subtreeCards(plan: Plan, goalId: string): Card[] {
  const out: Card[] = [];
  const walk = (id: string, depth: number) => {
    const c = plan.cards[id];
    if (!c || depth > 8) return;
    if (id !== goalId) out.push(c);
    for (const k of plan.kids[id] ?? []) walk(k, depth + 1);
  };
  walk(goalId, 0);
  return out;
}

function statusMeta(card: Card, hasActiveWork: boolean, hasLiveJob: boolean, isBlocked: boolean): { label: string; tone: "blue" | "amber" | "muted" } {
  if (isBlocked) return { label: "Blocked", tone: "amber" };
  if (card.state === "prog" || hasActiveWork || hasLiveJob) return { label: "Active", tone: "blue" };
  if (card.state === "done") return { label: "Done", tone: "muted" };
  if (DROPPED.has(card.status)) return { label: "Dropped", tone: "muted" };
  return { label: "Planned", tone: "muted" };
}

/** Rank live initiatives and return the top `limit` (default 3) for the Hero Triad default view. */
export function topPriorityGoals(
  plan: Plan,
  b: Brainstorms | null | undefined,
  workingCardIds: ReadonlySet<string> = new Set(),
  why?: Why | null,
  limit = 3,
): PriorityInitiative[] {
  const goals = mapGoals(plan).filter((g) => !plan.cards[g]?.pencil);
  if (!goals.length) return [];

  // Map any currently working card to its owning goal.
  const liveGoals = new Set<string>();
  for (const cid of workingCardIds) {
    const g = plan.cards[cid]?.role === "goal" ? cid : goalOf(plan, cid);
    if (g) liveGoals.add(g);
  }

  interface Scored {
    id: string;
    card: Card;
    tier: number;
    openQuestions: Array<{ id: string; text: string; at: number }>;
    hasActiveWork: boolean;
    hasLiveJob: boolean;
    isBlocked: boolean;
    activeChildTitle: string | null;
    blockedReason: string;
    recentAt: number;
  }

  const scored: Scored[] = goals.map((id) => {
    const card = plan.cards[id]!;
    const sub = subtreeCards(plan, id);
    const hasLiveJob = liveGoals.has(id);
    const activeChild = sub.find((c) => c.state === "prog");
    const hasActiveWork = card.state === "prog" || Boolean(activeChild) || hasLiveJob;
    const blockedChild = sub.find((c) => c.state === "block");
    const isBlocked = card.state === "block" || Boolean(blockedChild);
    const isDoneOrDropped = card.state === "done" || DROPPED.has(card.status);

    const openQuestions: Array<{ id: string; text: string; at: number }> = [];
    if (b) {
      for (const qid of asksIn(plan, b, id)) {
        const ask = b.asks[qid];
        if (!ask) continue;
        if (brainstormSummary(b, qid).open) {
          openQuestions.push({ id: qid, text: ask.text, at: ask.at });
        }
      }
    }

    const latestQuestionAt = openQuestions.reduce((m, q) => Math.max(m, q.at), 0);
    const recentAt = Math.max(lastActivity(plan, id), latestQuestionAt);
    const blockedReason =
      cleanSentence(card.props["blocked_reason"]) ||
      cleanSentence(blockedChild?.props["blocked_reason"]) ||
      "";

    // Priority tiers:
    // 0: Active work in flight AND open decision(s) waiting on you
    // 1: Open decision(s) waiting on you
    // 2: Active work in flight
    // 3: Blocked
    // 4: Planned / other open initiatives
    // 5: Done / dropped (only used as fallback if fewer than 3 open initiatives exist)
    let tier = 4;
    if (isDoneOrDropped) tier = 5;
    else if (openQuestions.length > 0 && hasActiveWork) tier = 0;
    else if (openQuestions.length > 0) tier = 1;
    else if (hasActiveWork) tier = 2;
    else if (isBlocked) tier = 3;

    return {
      id,
      card,
      tier,
      openQuestions,
      hasActiveWork,
      hasLiveJob,
      isBlocked,
      activeChildTitle: activeChild?.title ?? null,
      blockedReason,
      recentAt,
    };
  });

  scored.sort((a, bItem) => {
    if (a.tier !== bItem.tier) return a.tier - bItem.tier;
    if (a.hasLiveJob !== bItem.hasLiveJob) return Number(bItem.hasLiveJob) - Number(a.hasLiveJob);
    if (a.isBlocked !== bItem.isBlocked) return Number(bItem.isBlocked) - Number(a.isBlocked);
    if (a.tier <= 1 && a.openQuestions.length !== bItem.openQuestions.length) {
      // Within decision-bearing tiers, prefer more recent movement first, then higher decision backlog.
      if (a.recentAt !== bItem.recentAt) return bItem.recentAt - a.recentAt;
      return bItem.openQuestions.length - a.openQuestions.length;
    }
    if (a.recentAt !== bItem.recentAt) return bItem.recentAt - a.recentAt;
    return a.card.title.localeCompare(bItem.card.title);
  });

  return scored.slice(0, limit).map((s, idx) => {
    const rank = idx + 1;
    const st = statusMeta(s.card, s.hasActiveWork, s.hasLiveJob, s.isBlocked);
    const openCount = s.openQuestions.length;
    const topQ = s.openQuestions[0] ? { id: s.openQuestions[0].id, text: s.openQuestions[0].text } : null;

    const desc = cleanSentence(s.card.props["description"]) || cleanSentence(why?.brief[s.id]);
    const contextText =
      desc ||
      (openCount > 0 && s.hasActiveWork
        ? "Active work is in flight and waiting on your decision."
        : openCount > 0
          ? "Waiting on your call before the next steps move forward."
          : s.hasLiveJob
            ? "Work is actively running on this initiative right now."
            : s.hasActiveWork
              ? "Active work is currently moving forward on this initiative."
              : s.isBlocked && s.blockedReason
                ? s.blockedReason
                : "Ready to review, plan milestones, or start a brainstorm.");

    let calloutTone: "urgent" | "neutral" = "neutral";
    let calloutLabel = "Next step · Ready to focus";
    let calloutText = "Open this initiative to review its roadmap or start a brainstorm.";
    let primaryActionLabel = "Open initiative";
    let primaryActionKind: "question" | "open" = "open";
    let secondaryActionLabel = "Ask Jamie to summarize";
    let jamiePrompt = `Summarize where "${s.card.title}" stands right now and what needs my attention next.`;

    if (topQ) {
      calloutTone = "urgent";
      calloutLabel = openCount === 1 ? "Open question · Needs you" : `${openCount} open questions · Needs you`;
      calloutText = topQ.text;
      primaryActionLabel = openCount === 1 ? "Answer question" : `Review ${openCount} questions`;
      primaryActionKind = "question";
      secondaryActionLabel = openCount === 1 ? "Ask Jamie to summarize" : "Ask Jamie to draft defaults";
      jamiePrompt =
        openCount === 1
          ? `Summarize the open question on "${s.card.title}": "${topQ.text}" and help me weigh the options.`
          : `Summarize the ${openCount} open questions on "${s.card.title}" (starting with "${topQ.text}") and suggest defaults.`;
    } else if (s.isBlocked) {
      calloutTone = "urgent";
      calloutLabel = "Blocked · Needs you";
      calloutText = s.blockedReason || "This initiative has blocked work waiting for a decision.";
      primaryActionLabel = "Open initiative";
      primaryActionKind = "open";
      jamiePrompt = `What is blocking "${s.card.title}" right now and how can we unblock it?`;
    } else if (s.hasActiveWork) {
      calloutTone = "neutral";
      calloutLabel = s.hasLiveJob ? "Working now · Active" : "In flight · Active";
      calloutText = s.activeChildTitle
        ? `Currently working on: ${s.activeChildTitle}`
        : "Active work is currently underway in this initiative.";
      primaryActionLabel = "Open initiative";
      primaryActionKind = "open";
    }

    return {
      id: s.id,
      rank,
      title: s.card.title,
      state: s.card.state,
      statusLabel: st.label,
      statusTone: st.tone,
      openQuestionCount: openCount,
      topOpenQuestion: topQ,
      hasActiveWork: s.hasActiveWork,
      hasLiveJob: s.hasLiveJob,
      isBlocked: s.isBlocked,
      contextText,
      calloutTone,
      calloutLabel,
      calloutText,
      primaryActionLabel,
      primaryActionKind,
      secondaryActionLabel,
      jamiePrompt,
    };
  });
}

/** Single quiet plain-English line below the 3 cards explaining why these initiatives are shown first. */
export function heroTriadReasonLine(items: readonly PriorityInitiative[]): string {
  if (!items.length) return "";
  const anyQuestions = items.some((i) => i.openQuestionCount > 0);
  const anyActive = items.some((i) => i.hasActiveWork || i.hasLiveJob);
  if (anyQuestions && anyActive) {
    return "Shown first because they have open decisions waiting on you and active work in flight.";
  }
  if (anyQuestions) {
    return "Shown first because they have open decisions waiting on you.";
  }
  if (anyActive) {
    return "Shown first because they have active work in flight.";
  }
  return "Shown first based on your most recent activity.";
}
