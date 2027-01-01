// Priority ranking and view-model for the Infinite Canvas default Hero Triad view.
// Surfaces the top 3 initiatives prioritizing open decisions waiting on the viewer,
// active work in flight, and (for owners of a Product/Subsystem) explicit P0/P1/P2
// priorities on their owned initiatives. Pure: no React, no client.
import { asksIn, brainstormSummary, type Brainstorms } from "./brainstorm";
import { descendantActionsOf, goalOf, lastActivity, mapGoals, type Card, type Plan, type State } from "./plan";
import { cardPriority, priorityRank, type InitiativePriority } from "./schematic";
import type { Why } from "./why";

export interface PriorityInitiative {
  id: string;
  rank: number;
  title: string;
  state: State;
  priority: InitiativePriority | null;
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

/** Rank live initiatives and return the top `limit` (default 3) for the Hero Triad default view.
 *  When `ownedInitIds` is non-empty (the signed-in viewer owns one or more Products/Subsystems),
 *  explicit `priority` (p0/p1/p2) on those owned initiatives participates in bubbling them up
 *  for that owner alone; non-owners see the standard ranking unchanged. */
export function topPriorityGoals(
  plan: Plan,
  b: Brainstorms | null | undefined,
  workingCardIds: ReadonlySet<string> = new Set(),
  why?: Why | null,
  limit = 3,
  ownedInitIds?: ReadonlySet<string>,
  waitingInitIds?: ReadonlySet<string>,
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
    isOwned: boolean;
    isWaiting: boolean;
    priority: InitiativePriority | null;
    ownerPrioRank: number;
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
    const isOwned = Boolean(ownedInitIds && ownedInitIds.has(id));
    const isWaiting = Boolean(waitingInitIds && waitingInitIds.has(id));
    const priority = cardPriority(card);
    // Priority boosts only apply to initiatives belonging to Products/Subsystems owned by this viewer.
    const ownerPrioRank = isOwned ? priorityRank(priority) : 3;
    const sub = subtreeCards(plan, id);
    const hasLiveJob = liveGoals.has(id);
    const activeChild = sub.find((c) => c.state === "prog");
    const hasActiveWork = card.state === "prog" || Boolean(activeChild) || hasLiveJob;
    const blockedChild = sub.find((c) => c.state === "block");
    const isBlocked = card.state === "block" || Boolean(blockedChild);
    const isDoneOrDropped = card.state === "done" || DROPPED.has(card.status);
    const actionItems = isDoneOrDropped ? [] : descendantActionsOf(plan, id);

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
    // 0: Unblocked owned P0 launch blockers (for Product/Subsystem owners only — never displaced by non-owned items)
    // 1: Owned P0 waiting on upstream OR Active work in flight AND open decision(s) waiting on you
    // 2: Open decision(s) waiting on you
    // 3: Active work in flight
    // 4: Blocked (or owned P1 for the product owner)
    // 5: Planned / other open initiatives
    // 6: Done / dropped (only used as fallback if fewer than 3 open initiatives exist)
    let tier = 5;
    if (isDoneOrDropped) tier = 6;
    else if (isOwned && priority === "p0" && !isWaiting) tier = 0;
    else if ((isOwned && priority === "p0") || (openQuestions.length > 0 && hasActiveWork)) tier = 1;
    else if (openQuestions.length > 0) tier = 2;
    else if (hasActiveWork) tier = 3;
    else if (isBlocked || (isOwned && priority === "p1")) tier = 4;

    return {
      id,
      card,
      isOwned,
      isWaiting,
      priority,
      ownerPrioRank,
      tier,
      openQuestions,
      hasActiveWork,
      hasLiveJob,
      isBlocked,
      actionItems,
      activeChildTitle: activeChild?.title ?? null,
      blockedReason,
      recentAt,
    };
  });

  scored.sort((a, bItem) => {
    if (a.tier !== bItem.tier) return a.tier - bItem.tier;
    if (a.ownerPrioRank !== bItem.ownerPrioRank) return a.ownerPrioRank - bItem.ownerPrioRank;
    if (a.isOwned !== bItem.isOwned) return Number(bItem.isOwned) - Number(a.isOwned);
    if (a.openQuestions.length !== bItem.openQuestions.length && a.tier <= 2) {
      if (a.tier === 0) return bItem.openQuestions.length - a.openQuestions.length;
    }
    if (a.hasLiveJob !== bItem.hasLiveJob) return Number(bItem.hasLiveJob) - Number(a.hasLiveJob);
    if (a.isBlocked !== bItem.isBlocked) return Number(bItem.isBlocked) - Number(a.isBlocked);
    if (a.tier <= 2 && a.openQuestions.length !== bItem.openQuestions.length) {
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
    } else if (s.actionItems.length > 0) {
      const firstAct = s.actionItems[0]!;
      calloutTone = "urgent";
      calloutLabel =
        s.actionItems.length === 1
          ? "Action required · Needs you"
          : `${s.actionItems.length} actions required · Needs you`;
      calloutText = `${firstAct.title}: ${firstAct.action.action}`;
      primaryActionLabel = "Open initiative";
      primaryActionKind = "open";
      jamiePrompt = `Walk me through the human action needed on "${s.card.title}" (${firstAct.title}).`;
    } else if (s.isOwned && s.priority === "p0") {
      calloutTone = "urgent";
      calloutLabel = "P0 Blocker · Ready to start";
      calloutText = "Top-priority launch blocker on a product you own — ready to spec or kick off.";
      primaryActionLabel = "Open initiative";
      primaryActionKind = "open";
      secondaryActionLabel = "Ask Jamie to kick off";
      jamiePrompt = `Help me spec and kick off the P0 initiative "${s.card.title}".`;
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
      priority: s.isOwned ? s.priority : null,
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
  const anyP0 = items.some((i) => i.priority === "p0");
  const anyQuestions = items.some((i) => i.openQuestionCount > 0);
  const anyActive = items.some((i) => i.hasActiveWork || i.hasLiveJob);
  if (anyP0 && anyQuestions) {
    return "Shown first because they are P0 blockers or have open decisions waiting on you.";
  }
  if (anyP0) {
    return "Shown first because they are top-priority P0 blockers on products you own.";
  }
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
