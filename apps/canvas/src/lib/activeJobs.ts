import { goalOf, isWaiting, type Plan } from "./plan.ts";

export interface WorkingEntry {
  job: string;
  title: string;
  kind?: "job" | "chat";
}

export interface ActiveJobInput {
  plan?: Plan;
  work?: {
    jobs_by_ref?: Record<string, Array<{ job: string; title: string; state: string }>>;
    links?: Record<string, Array<{ kind: string; state?: string; job?: string | null; title?: string | null; session?: string | null }>>;
  };
  live?: ReadonlyArray<{ job: string; title: string; about?: readonly string[] }>;
  brainstormJobs?: Record<string, readonly string[]>;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "into", "that", "this", "your", "our", "are", "was", "were",
  "add", "fix", "update", "build", "run", "runs", "test", "make", "use", "set", "get", "new", "all",
  "strut", "canvas", "cycle", "phase", "step", "task", "job", "jobs", "work", "prep", "data",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/** Match an initiative-linked running job to specific non-done features under that initiative by title overlap. */
function matchInitiativeJobToFeatures(plan: Plan, goalId: string, jobTitle: string): string[] {
  const goalCard = plan.cards[goalId];
  if (!goalCard || goalCard.role !== "goal") return [];

  const jobTokens = new Set(tokenize(jobTitle));
  if (!jobTokens.size) return [];

  const goalTokens = new Set(tokenize(goalCard.title));

  // Collect all live, non-done, non-dropped features under this initiative.
  const features: Array<{ id: string; tokens: Set<string>; waiting: boolean }> = [];
  const tokenFreq = new Map<string, number>();

  for (const msId of plan.kids[goalId] ?? []) {
    const ms = plan.cards[msId];
    if (!ms || ms.pencil || ms.status === "dropped") continue;
    for (const fId of plan.kids[msId] ?? []) {
      const f = plan.cards[fId];
      if (!f || f.pencil || f.role !== "work" || f.state === "done" || f.status === "dropped") continue;
      const tokens = new Set(tokenize(f.title));
      features.push({ id: fId, tokens, waiting: isWaiting(plan, fId) });
      for (const t of tokens) {
        if (!goalTokens.has(t)) tokenFreq.set(t, (tokenFreq.get(t) ?? 0) + 1);
      }
    }
  }

  const matched: string[] = [];
  for (const f of features) {
    let score = 0;
    let distinctiveCount = 0;
    let hasUniqueLongToken = false;

    for (const t of f.tokens) {
      if (!jobTokens.has(t)) continue;
      if (goalTokens.has(t)) {
        score += 0.5;
      } else {
        score += 1;
        distinctiveCount += 1;
        if (t.length >= 7 && tokenFreq.get(t) === 1) {
          hasUniqueLongToken = true;
        }
      }
    }

    if (distinctiveCount === 0) continue;
    const strong = score >= 1.5 || hasUniqueLongToken;
    // Waiting features need a stronger match so incidental word overlap doesn't light them up.
    if (strong && (!f.waiting || score >= 3)) {
      matched.push(f.id);
    }
  }

  return matched;
}

/** Collect every canvas card ref currently being worked on by a running job or chat. */
export function collectWorkingCards({ plan, work, live, brainstormJobs }: ActiveJobInput): Map<string, WorkingEntry> {
  const out = new Map<string, WorkingEntry>();
  // Track all running jobs per card (a card like an initiative can have multiple parallel running jobs).
  const runningJobsByCard = new Map<string, Array<{ job: string; title: string }>>();
  const recordJob = (card: string, job: string, title: string) => {
    if (!card || !job) return;
    const list = runningJobsByCard.get(card) ?? [];
    if (!list.some((x) => x.job === job)) {
      list.push({ job, title });
      runningJobsByCard.set(card, list);
    }
    if (!out.has(card)) out.set(card, { job, title, kind: "job" });
  };

  for (const [card, jobs] of Object.entries(work?.jobs_by_ref ?? {})) {
    for (const j of jobs) {
      if (j.state === "running") recordJob(card, j.job, j.title);
    }
  }

  for (const [card, ls] of Object.entries(work?.links ?? {})) {
    if (out.has(card)) continue;
    const planCard = plan?.cards[card];
    if (planCard && (planCard.state === "done" || planCard.status === "dropped")) continue;
    const ch = ls.find((l) => l.kind === "chat" && l.state === "running");
    if (ch) out.set(card, { job: ch.job ?? "", title: ch.title ?? ch.session ?? "Chat", kind: "chat" });
  }

  if (live?.length) {
    const busy = new Map(live.map((j) => [j.job, j.title]));
    // Live jobs linked directly to any canvas card via `about` (works on Home & Schematic views too).
    for (const j of live) {
      for (const ref of j.about ?? []) {
        if (ref) recordJob(ref, j.job, j.title);
      }
    }
    if (brainstormJobs) {
      for (const [card, jobs] of Object.entries(brainstormJobs)) {
        const j = jobs.find((id) => busy.has(id));
        if (j) recordJob(card, j, busy.get(j)!);
      }
    }
  }

  if (plan) {
    // Track which jobs are already directly linked to a specific milestone or feature.
    const directlyLinkedChildJobs = new Set<string>();
    for (const [cardId, jobs] of runningJobsByCard.entries()) {
      const role = plan.cards[cardId]?.role;
      if (role === "work" || role === "group") {
        for (const j of jobs) directlyLinkedChildJobs.add(j.job);
      }
    }

    // Roll down initiative-linked running jobs to matching features within that initiative.
    for (const [cardId, jobs] of runningJobsByCard.entries()) {
      if (plan.cards[cardId]?.role !== "goal") continue;
      for (const j of jobs) {
        if (directlyLinkedChildJobs.has(j.job)) continue;
        for (const featureId of matchInitiativeJobToFeatures(plan, cardId, j.title)) {
          if (!out.has(featureId)) {
            out.set(featureId, { job: j.job, title: j.title, kind: "job" });
          }
        }
      }
    }

    // Roll up any active feature to its parent milestone (when the milestone is not done/dropped).
    for (const [cardId, entry] of [...out.entries()]) {
      if (plan.cards[cardId]?.role !== "work") continue;
      const parentId = plan.parent[cardId];
      const parent = parentId ? plan.cards[parentId] : undefined;
      if (parent && parent.role === "group" && parent.state !== "done" && parent.status !== "dropped" && !out.has(parentId!)) {
        out.set(parentId!, entry);
      }
    }
  }

  return out;
}

/** Map any working card IDs (initiative, milestone, or feature) to their owning initiative IDs. */
export function activeGoalIdsFor(plan: Plan | undefined, workingCardIds: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  if (!plan || !workingCardIds.size) return out;
  for (const cid of workingCardIds) {
    const card = plan.cards[cid];
    if (!card) continue;
    if (card.role === "goal") {
      out.add(cid);
    } else {
      const g = goalOf(plan, cid);
      if (g) out.add(g);
    }
  }
  return out;
}
