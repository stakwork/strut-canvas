// Contextual right-click menu model for Infinite Canvas.
// Pure logic: resolves what was right-clicked, computes the exact menu items
// and submenus for that target, and computes defaults for creating linked
// dependent / prerequisite features.
import { goalOf, type Card, type Plan, type State } from "./plan";
import type { Ask, Brainstorms } from "./brainstorm";

export type ContextTarget =
  | { kind: "feature"; card: Card }
  | { kind: "milestone"; card: Card }
  | { kind: "initiative"; card: Card }
  | { kind: "question"; ask: Ask }
  | { kind: "home-bg" }
  | { kind: "initiative-bg"; initiative: Card };

export type StatusChoiceValue = "planned" | "active" | "done" | "BLOCKED";

export interface StatusChoice {
  value: StatusChoiceValue;
  label: string;
  state: State;
}

export const STATUS_CHOICES: readonly StatusChoice[] = [
  { value: "planned", label: "Not started", state: "idle" },
  { value: "active", label: "In progress", state: "prog" },
  { value: "done", label: "Done", state: "done" },
  { value: "BLOCKED", label: "Blocked", state: "block" },
];

export function currentStatusChoice(card: Card): StatusChoiceValue {
  if (card.state === "block") return "BLOCKED";
  if (card.state === "done") return "done";
  if (card.state === "prog") return "active";
  return "planned";
}

export interface MilestoneOption {
  id: string;
  title: string;
  label: string;
}

export type ContextMenuActionId =
  | "add-initiative"
  | "open-map"
  | "start-brainstorm"
  | "open-brainstorm-pill"
  | "add-milestone"
  | "add-next-milestone"
  | "add-feature"
  | "add-dependent-feature"
  | "add-prerequisite-feature"
  | "change-status"
  | "move-milestone"
  | "implement-jamie"
  | "brainstorm-jamie"
  | "ask-jamie"
  | "add-option"
  | "work-through-jamie"
  | "delete";

export interface ContextMenuItem {
  id: ContextMenuActionId;
  label: string;
  submenu?: "status" | "move" | "add-option";
  highlight?: boolean;
  danger?: boolean;
}

export interface ContextMenuSpec {
  header?: string;
  headerRole?: string;
  sections: ContextMenuItem[][];
  otherMilestones: MilestoneOption[];
}

export interface FeatureDepLink {
  kind: "dependent" | "prerequisite";
  featureId: string;
  featureTitle: string;
}

/** Resolve what a right-click targeted. Returns null for proposed (pencil) cards. */
export function resolveContextTarget(opts: {
  plan: Plan;
  brainstorms?: Brainstorms | null;
  clickedId: string | null;
  goalId: string | null;
}): ContextTarget | null {
  const { plan, brainstorms, clickedId, goalId } = opts;
  if (clickedId) {
    const card = plan.cards[clickedId];
    if (card) {
      if (card.pencil) return null;
      if (card.role === "work") return { kind: "feature", card };
      if (card.role === "group") return { kind: "milestone", card };
      if (card.role === "goal") return { kind: "initiative", card };
    }
    const ask = brainstorms?.asks[clickedId];
    if (ask) return { kind: "question", ask };
  }
  if (goalId) {
    const init = plan.cards[goalId];
    if (init && !init.pencil) return { kind: "initiative-bg", initiative: init };
  }
  return { kind: "home-bg" };
}

/** All live milestones belonging to an initiative, in sequence order. */
export function initiativeMilestones(plan: Plan, initiativeId: string): MilestoneOption[] {
  return (plan.kids[initiativeId] ?? [])
    .map((id) => plan.cards[id])
    .filter((c): c is Card => !!c && c.role === "group" && !c.pencil)
    .map((m, idx) => ({
      id: m.id,
      title: m.title,
      label: `M${idx + 1} · ${m.title}`,
    }));
}

/** Other live milestones in the same initiative that a feature can move to. */
export function otherMilestonesForFeature(plan: Plan, featureId: string): MilestoneOption[] {
  const initId = goalOf(plan, featureId);
  if (!initId) return [];
  const currentMs = plan.parent[featureId];
  return initiativeMilestones(plan, initId).filter((m) => m.id !== currentMs);
}

/** Compute the contextual menu specification for a resolved target. */
export function buildContextMenuSpec(
  target: ContextTarget,
  opts: { plan: Plan; goalId: string | null },
): ContextMenuSpec {
  const { plan, goalId } = opts;

  switch (target.kind) {
    case "feature": {
      const otherMilestones = otherMilestonesForFeature(plan, target.card.id);
      const stateGroup: ContextMenuItem[] = [
        { id: "change-status", label: "Change status", submenu: "status" },
        ...(otherMilestones.length > 0
          ? [{ id: "move-milestone" as const, label: "Move to another milestone", submenu: "move" as const }]
          : []),
      ];
      return {
        header: target.card.title,
        headerRole: "Feature",
        otherMilestones,
        sections: [
          [{ id: "start-brainstorm", label: "Start brainstorm", highlight: true }],
          [
            { id: "add-dependent-feature", label: "Add dependent feature" },
            { id: "add-prerequisite-feature", label: "Add prerequisite feature" },
          ],
          stateGroup,
          [
            { id: "implement-jamie", label: "Implement with Jamie" },
            { id: "brainstorm-jamie", label: "Brainstorm with Jamie" },
            { id: "ask-jamie", label: "Ask Jamie about this" },
          ],
          [{ id: "delete", label: "Delete", danger: true }],
        ],
      };
    }

    case "milestone":
      return {
        header: target.card.title,
        headerRole: "Milestone",
        otherMilestones: [],
        sections: [
          [{ id: "start-brainstorm", label: "Start brainstorm", highlight: true }],
          [
            { id: "add-feature", label: "Add feature" },
            { id: "add-next-milestone", label: "Add next milestone" },
          ],
          [{ id: "change-status", label: "Change status", submenu: "status" }],
          [
            { id: "brainstorm-jamie", label: "Brainstorm with Jamie" },
            { id: "ask-jamie", label: "Ask Jamie about this" },
          ],
          [{ id: "delete", label: "Delete", danger: true }],
        ],
      };

    case "initiative": {
      const onHomeMap = !goalId;
      return {
        header: target.card.title,
        headerRole: "Initiative",
        otherMilestones: [],
        sections: [
          [
            ...(onHomeMap ? [{ id: "open-map" as const, label: "Open its map" }] : []),
            { id: "start-brainstorm", label: "Start brainstorm", highlight: true },
            { id: "add-milestone", label: "Add milestone" },
          ],
          [{ id: "change-status", label: "Change status", submenu: "status" }],
          [
            { id: "brainstorm-jamie", label: "Brainstorm with Jamie" },
            { id: "ask-jamie", label: "Ask Jamie about this" },
          ],
          [{ id: "delete", label: "Delete", danger: true }],
        ],
      };
    }

    case "question":
      return {
        header: target.ask.text,
        headerRole: "Brainstorm",
        otherMilestones: [],
        sections: [
          [
            { id: "open-brainstorm-pill", label: "Open brainstorm", highlight: true },
            { id: "add-option", label: "Add option", submenu: "add-option" },
            { id: "work-through-jamie", label: "Work through it with Jamie" },
          ],
          [{ id: "delete", label: "Delete", danger: true }],
        ],
      };

    case "home-bg":
      return {
        otherMilestones: [],
        sections: [[{ id: "add-initiative", label: "Add initiative" }]],
      };

    case "initiative-bg": {
      const hasMilestones = initiativeMilestones(plan, target.initiative.id).length > 0;
      return {
        header: target.initiative.title,
        headerRole: "Initiative",
        otherMilestones: [],
        sections: [
          [{ id: "start-brainstorm", label: "Start brainstorm", highlight: true }],
          [
            { id: "add-milestone", label: "Add milestone" },
            ...(hasMilestones ? [{ id: "add-feature" as const, label: "Add feature" }] : []),
          ],
          [
            { id: "brainstorm-jamie", label: "Brainstorm with Jamie" },
            { id: "ask-jamie", label: "Ask Jamie about this" },
          ],
        ],
      };
    }
  }
}

/** Default milestone & step sequence when opening the New Feature popover,
 *  optionally pre-linked as a dependent or prerequisite of a clicked feature. */
export function featureCreateDefaults(
  plan: Plan,
  goalMilestones: readonly Card[],
  opts: {
    preferredMilestoneId?: string;
    pickedId?: string | null;
    depLink?: FeatureDepLink;
  },
): { milestoneId: string; sequence: string } | null {
  if (!goalMilestones.length) return null;
  const { preferredMilestoneId, pickedId, depLink } = opts;
  const linkedCard = depLink ? plan.cards[depLink.featureId] : undefined;
  const linkedMs = linkedCard ? plan.parent[linkedCard.id] : undefined;
  const pickedMs =
    pickedId && plan.cards[pickedId]?.role === "group" && !plan.cards[pickedId]!.pencil
      ? pickedId
      : pickedId && plan.cards[pickedId]?.role === "work" && plan.parent[pickedId] && plan.cards[plan.parent[pickedId]!]?.role === "group"
        ? plan.parent[pickedId]!
        : null;
  const milestoneId =
    (preferredMilestoneId && goalMilestones.some((m) => m.id === preferredMilestoneId) ? preferredMilestoneId : null) ??
    (linkedMs && goalMilestones.some((m) => m.id === linkedMs) ? linkedMs : null) ??
    (pickedMs && goalMilestones.some((m) => m.id === pickedMs) ? pickedMs : null) ??
    goalMilestones[0]!.id;

  let sequence = "";
  if (depLink && linkedCard && typeof linkedCard.props["sequence"] === "number" && Number.isFinite(linkedCard.props["sequence"])) {
    const base = Math.max(1, Math.round(linkedCard.props["sequence"]));
    sequence = depLink.kind === "dependent" ? String(base + 1) : String(Math.max(1, base - 1));
  }
  return { milestoneId, sequence };
}
