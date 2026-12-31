import { z, defineStep } from "strut";
import { normBuildsIn, reposOf } from "./_canvas.js";

const WHO = "stadeum/canvas/implement-brief";

export interface PrRef {
  url: string;
  repo: string | null;
  number: number | null;
  title: string | null;
  state: string;
  head: string | null;
  base: string | null;
  feature_ref?: string;
  feature_name?: string;
}

export interface StackedOnRef {
  feature_ref: string;
  feature_name: string;
  pr_url: string | null;
  pr_number: number | null;
  repo: string | null;
  head: string;
  base: string | null;
}

export interface PrerequisiteStatus {
  ref_id: string;
  name: string;
  status: "merged" | "done" | "open_pr" | "in_progress" | "not_started";
  merged: boolean;
  work_state: string;
  open_prs: PrRef[];
}

/** Normalize a repository URL or owner/repo string for comparison. */
export function normRepo(raw: unknown): string {
  const s = String(raw ?? "").trim().toLowerCase().replace(/\.git$/, "").replace(/\/+$/, "");
  if (!s) return "";
  const gh = /^https?:\/\/(?:www\.)?github\.com\/([^/]+\/[^/]+)$/.exec(s);
  if (gh) return gh[1]!;
  return s;
}

/** Extract `owner/repo` (or normalized repo URL) from a pull request URL. */
export function repoFromPrUrl(url: string): string | null {
  const m = /^https?:\/\/(?:www\.)?github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/i.exec(url.trim());
  return m ? m[1]!.toLowerCase() : null;
}

/** Extract PR number from a pull request URL. */
export function prNumberFromUrl(url: string): number | null {
  const m = /\/pull\/(\d+)(?:[/?#]|$)/i.exec(url.trim());
  return m ? Number(m[1]) : null;
}

function githubOwnerRepo(url: string): string | null {
  const m = /^https?:\/\/(?:www\.)?github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? m[1]! : null;
}

function prMatchesRepos(pr: { repo?: string | null; url?: string | null }, targetNormRepos: Set<string>): boolean {
  if (targetNormRepos.size === 0) return true;
  const r = normRepo(pr.repo || (pr.url ? repoFromPrUrl(pr.url) : ""));
  return Boolean(r && targetNormRepos.has(r));
}

function formatPrLabel(pr: { number?: number | null; url?: string | null; head?: string | null }): string {
  const parts: string[] = [];
  if (pr.number) parts.push(`#${pr.number}`);
  if (pr.head) parts.push(`branch \`${pr.head}\``);
  if (pr.url) parts.push(pr.url);
  return parts.join(" · ");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function callOptional(ctx: any, type: string, cfg: Record<string, unknown>): Promise<any | null> {
  const def = ctx?.registry?.[type];
  if (!def) return null;
  try {
    const out = await def.run(def.input.parse(cfg), ctx);
    return typeof out === "string" ? null : out;
  } catch {
    return null;
  }
}

/**
 * The brief for the job that builds one feature, and which job it is: where
 * the feature's architecture says it is built. Code in a repository is a
 * Code Change job (`job`, with the repositories); workflows, steps or an app
 * on this strut server is a `builder` job.
 *
 * For repository builds, inspects `DEPENDS_ON` prerequisites and open PRs in
 * the target repository(s):
 * - Wait mode (`stack: false`, default): refuses/defers when a prerequisite is
 *   still unmerged (in `dry_run: true`, returns `blocked: true` so the caller
 *   or UI can show the blocker and offer stacking).
 * - Stacked-PR mode (`stack: true`): passes the prerequisite PR's head branch
 *   as `base_branch` (with checkout, PR base, and retargeting instructions in
 *   the prompt) when a clean prerequisite branch exists.
 * - Surfaces other open PRs in the target repo(s) for conflict awareness.
 */
export default defineStep({
  type: "stadeum/canvas/implement-brief",
  effect: "read",
  description:
    "Builds { title, prompt, feature, builds_in, workflow, kind, repos, base_branch, stacked_on, blocked, reason, sequencing } " +
    "for the job that implements one canvas feature, from `read`'s output. " +
    "For repo builds, checks DEPENDS_ON prerequisites and open PRs in target repos: enforces wait-until-merged by default, " +
    "or passes the prerequisite PR's head branch as base_branch when `stack: true`. Throws when the feature has no architecture yet " +
    "or when blocked on unmerged prerequisites (unless `dry_run: true`).",
  input: z.object({
    ctx: z.any(),
    feature: z.string(),
    builds_in: z.string().optional().describe("repo or strut: overrides the architecture's"),
    repos: z.any().optional().describe("Repositories' https addresses: override the architecture's (repo only)"),
    stack: z.boolean().default(false).describe("When true, stack on an unmerged prerequisite PR's head branch instead of waiting"),
    base_branch: z.string().optional().describe("Explicit base branch for stacked-PR mode (overrides auto-detected prerequisite head branch)"),
    dry_run: z.boolean().default(false).describe("When true, return sequencing/blocking status without throwing on unmerged prerequisites"),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const ini = cfg.ctx?.initiative;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const all: any[] = [
      ...(ini?.milestones ?? []).flatMap((m: any) => (m.features ?? []).map((f: any) => ({ ...f, milestone: m }))),
      ...(ini?.features ?? []),
    ];
    const byRef = new Map<string, any>(all.map((x) => [x.ref_id, x]));
    const f = byRef.get(cfg.feature);
    if (!f) throw new Error(`${WHO}: feature ${cfg.feature} is not in the initiative read (wrong ref, or it was removed)`);
    const a = (f.architecture ?? [])[0];
    if (!a) throw new Error(`${WHO}: "${f.name}" has no architecture yet. Draft it first (ask Jamie), then implement.`);
    const builds_in = normBuildsIn(cfg.builds_in || a.builds_in || "repo", WHO);
    const given = cfg.repos !== undefined && cfg.repos !== null && cfg.repos !== "" && !(Array.isArray(cfg.repos) && !cfg.repos.length);
    const repos = builds_in === "strut" ? [] : reposOf(given ? cfg.repos : (a.repos ?? []), WHO);
    const sat = (f.satisfies ?? []).map((id: string) => (cfg.ctx.requirements ?? []).find((r: any) => r.ref_id === id)?.text).filter(Boolean);

    // ── Conflict detection, DEPENDS_ON sequencing & stacked-PR resolution ──
    const explicitBase = typeof cfg.base_branch === "string" && cfg.base_branch.trim() ? cfg.base_branch.trim() : null;
    let mode: "default" | "wait" | "stack" | "none" = builds_in === "strut" ? "none" : "default";
    let blocked = false;
    let can_stack = false;
    let reason: string | null = null;
    let base_branch: string | null = null;
    let stacked_on: StackedOnRef[] = [];
    const prerequisites: PrerequisiteStatus[] = [];
    const open_prs: PrRef[] = [];

    if (builds_in === "repo") {
      const targetNormRepos = new Set(repos.map(normRepo).filter(Boolean));
      const directDepIds: string[] = Array.isArray(f.depends_on) ? f.depends_on : [];
      const prereqFeatures = directDepIds
        .map((id) => byRef.get(id))
        .filter((p) => p && p.status !== "dropped");

      const siblingFeatures = all.filter((other) => {
        if (!other || other.ref_id === f.ref_id || other.status === "dropped") return false;
        if (directDepIds.includes(other.ref_id)) return false;
        const oa = (other.architecture ?? [])[0];
        const ob = oa?.builds_in ? String(oa.builds_in).toLowerCase() : "repo";
        if (ob === "strut") return false;
        if (targetNormRepos.size === 0) return true;
        const oRepos: string[] = (() => {
          try { return reposOf(oa?.repos ?? [], WHO); } catch { return []; }
        })();
        return oRepos.length === 0 || oRepos.some((r) => targetNormRepos.has(normRepo(r)));
      });

      const toInspect = [...prereqFeatures, ...siblingFeatures];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let workByRef: Record<string, any> = {};
      if (toInspect.length > 0) {
        const workRes = await callOptional(ctx, "stadeum/canvas/work", {
          features: toInspect.map((x) => ({ ref_id: x.ref_id, name: x.name })),
          detail: true,
        });
        if (workRes?.work && typeof workRes.work === "object") workByRef = workRes.work;
      }

      const toPrRef = (pr: any, feat?: any): PrRef => {
        const url = String(pr?.url ?? "").trim();
        const repo = pr?.repo ? String(pr.repo).trim() : (url ? repoFromPrUrl(url) : null);
        const number = typeof pr?.number === "number" ? pr.number : (url ? prNumberFromUrl(url) : null);
        return {
          url,
          repo,
          number,
          title: pr?.title ? String(pr.title) : null,
          state: String(pr?.state ?? "open").toLowerCase(),
          head: typeof pr?.head === "string" && pr.head.trim() ? pr.head.trim() : null,
          base: typeof pr?.base === "string" && pr.base.trim() ? pr.base.trim() : null,
          ...(feat ? { feature_ref: feat.ref_id, feature_name: feat.name } : {}),
        };
      };

      const seenOpenUrls = new Set<string>();
      const addOpenPr = (pr: PrRef) => {
        if (!["open", "draft"].includes(pr.state)) return;
        if (!prMatchesRepos(pr, targetNormRepos)) return;
        const key = pr.url || `${normRepo(pr.repo)}#${pr.number ?? pr.head ?? ""}`;
        if (key && seenOpenUrls.has(key)) return;
        if (key) seenOpenUrls.add(key);
        open_prs.push(pr);
      };

      for (const p of prereqFeatures) {
        const w = workByRef[p.ref_id];
        const rawPrs: any[] = Array.isArray(w?.prs) ? w.prs : [];
        const prs = rawPrs.map((pr) => toPrRef(pr, p));
        const openPrs = prs.filter((pr) => ["open", "draft"].includes(pr.state));
        const mergedPrs = prs.filter((pr) => pr.state === "merged");
        const workState = String(w?.state ?? "not_started");

        let merged = false;
        let status: PrerequisiteStatus["status"] = "not_started";
        if (openPrs.length > 0) {
          merged = false;
          status = "open_pr";
        } else if (prs.length > 0 && mergedPrs.length === prs.length && workState !== "running") {
          merged = true;
          status = "merged";
        } else if (p.status === "done") {
          merged = true;
          status = "done";
        } else if (workState === "running" || p.status === "active") {
          merged = false;
          status = "in_progress";
        }

        for (const opr of openPrs) addOpenPr(opr);
        prerequisites.push({
          ref_id: p.ref_id,
          name: p.name,
          status,
          merged,
          work_state: workState,
          open_prs: openPrs,
        });
      }

      for (const s of siblingFeatures) {
        const w = workByRef[s.ref_id];
        const rawPrs: any[] = Array.isArray(w?.prs) ? w.prs : [];
        for (const pr of rawPrs) addOpenPr(toPrRef(pr, s));
      }

      // Best-effort live open PRs from GitHub API when stadeum/github/api is installed on this server.
      if (repos.length > 0 && ctx?.registry?.["stadeum/github/api"]) {
        for (const r of repos.slice(0, 4)) {
          const slug = githubOwnerRepo(r);
          if (!slug) continue;
          const res = await callOptional(ctx, "stadeum/github/api", {
            path: `/repos/${slug}/pulls`,
            query: { state: "open", per_page: 30 },
          });
          const list = Array.isArray(res?.body) ? res.body : [];
          for (const ghPr of list) {
            const url = String(ghPr?.html_url ?? "").trim();
            if (!url) continue;
            addOpenPr({
              url,
              repo: slug,
              number: typeof ghPr?.number === "number" ? ghPr.number : null,
              title: typeof ghPr?.title === "string" ? ghPr.title : null,
              state: ghPr?.draft ? "draft" : "open",
              head: typeof ghPr?.head?.ref === "string" ? ghPr.head.ref : null,
              base: typeof ghPr?.base?.ref === "string" ? ghPr.base.ref : null,
            });
          }
        }
      }

      const unmerged = prerequisites.filter((p) => !p.merged);
      if (unmerged.length === 0) {
        if (explicitBase) {
          mode = "stack";
          base_branch = explicitBase;
          const match = open_prs.find((pr) => pr.head === explicitBase);
          if (match) {
            stacked_on = [{
              feature_ref: match.feature_ref ?? "",
              feature_name: match.feature_name ?? (match.title ?? explicitBase),
              pr_url: match.url || null,
              pr_number: match.number,
              repo: match.repo,
              head: explicitBase,
              base: match.base,
            }];
          }
        } else {
          mode = "default";
        }
      } else {
        // Pick tip/leaf unmerged prerequisites so a chain A <- B <- C stacks on B, not A.
        const tips = unmerged.filter((p) =>
          !unmerged.some((other) => {
            if (other.ref_id === p.ref_id) return false;
            const otherNode = byRef.get(other.ref_id);
            const otherDeps: string[] = Array.isArray(otherNode?.depends_on) ? otherNode.depends_on : [];
            return otherDeps.includes(p.ref_id);
          }),
        );

        const missingBranchTips: PrerequisiteStatus[] = [];
        const stackCandidates: StackedOnRef[] = [];
        const headsByRepo = new Map<string, Set<string>>();

        for (const tip of tips) {
          const matching = tip.open_prs.filter((pr) => pr.head && prMatchesRepos(pr, targetNormRepos));
          if (matching.length === 0) {
            missingBranchTips.push(tip);
          } else {
            for (const pr of matching) {
              const repoKey = normRepo(pr.repo || (pr.url ? repoFromPrUrl(pr.url) : "")) || "default";
              (headsByRepo.get(repoKey) ?? headsByRepo.set(repoKey, new Set()).get(repoKey)!).add(pr.head!);
              stackCandidates.push({
                feature_ref: tip.ref_id,
                feature_name: tip.name,
                pr_url: pr.url || null,
                pr_number: pr.number,
                repo: pr.repo,
                head: pr.head!,
                base: pr.base,
              });
            }
          }
        }

        const ambiguousRepos = [...headsByRepo.entries()]
          .filter(([, heads]) => heads.size > 1)
          .map(([repo]) => repo);

        can_stack = Boolean(explicitBase) || (missingBranchTips.length === 0 && ambiguousRepos.length === 0 && stackCandidates.length > 0);

        const describePrereq = (p: PrerequisiteStatus) => {
          const pr = p.open_prs[0];
          if (pr) {
            const detail = formatPrLabel(pr);
            return `"${p.name}" (open PR${detail ? `: ${detail}` : ""})`;
          }
          return `"${p.name}" (${p.status.replace(/_/g, " ")})`;
        };

        if (!cfg.stack) {
          mode = "wait";
          blocked = true;
          const listText = unmerged.map(describePrereq).join(", ");
          const primary = stackCandidates[0];
          const hint = can_stack && primary
            ? `Wait for it to merge, or pass stack: true to stack on branch \`${primary.head}\`${primary.pr_number ? ` (#${primary.pr_number})` : ""}.`
            : "Wait for prerequisite(s) to open a PR or merge before starting this feature.";
          reason = `"${f.name}" depends on unmerged prerequisite(s): ${listText}. ${hint}`;
          if (!cfg.dry_run) throw new Error(`${WHO}: prerequisite_unmerged: ${reason}`);
        } else if (explicitBase) {
          mode = "stack";
          blocked = false;
          base_branch = explicitBase;
          const match = stackCandidates.find((s) => s.head === explicitBase) ?? open_prs.find((pr) => pr.head === explicitBase);
          if (match) {
            stacked_on = [{
              feature_ref: "feature_ref" in match ? (match.feature_ref ?? "") : "",
              feature_name: "feature_name" in match ? (match.feature_name ?? explicitBase) : explicitBase,
              pr_url: "pr_url" in match ? match.pr_url : (match.url || null),
              pr_number: "pr_number" in match ? match.pr_number : match.number,
              repo: match.repo,
              head: explicitBase,
              base: match.base,
            }];
          }
        } else if (missingBranchTips.length > 0) {
          mode = "wait";
          blocked = true;
          can_stack = false;
          reason = `Cannot stack "${f.name}": prerequisite ${missingBranchTips.map((t) => `"${t.name}"`).join(", ")} has no open PR branch yet. Wait for it to open a PR or merge.`;
          if (!cfg.dry_run) throw new Error(`${WHO}: prerequisite_unmerged: ${reason}`);
        } else if (ambiguousRepos.length > 0) {
          mode = "wait";
          blocked = true;
          can_stack = false;
          reason = `Cannot stack "${f.name}" automatically: multiple independent prerequisites have open PRs in ${ambiguousRepos.join(", ")}. Pass base_branch to choose one, or wait for one to merge.`;
          if (!cfg.dry_run) throw new Error(`${WHO}: prerequisite_unmerged: ${reason}`);
        } else {
          mode = "stack";
          blocked = false;
          stacked_on = stackCandidates;
          base_branch = stackCandidates[0]?.head ?? null;
        }
      }
    }

    const line = `On the Infinite Canvas: initiative "${ini.node?.name}" (ref_id ${ini.ref_id}), feature "${f.name}" (ref_id ${f.ref_id}).`;
    const how =
      builds_in === "strut"
        ? "Build it on this strut server, as workflows, steps or an app. Return what you published (each workflow, step or app, and its version) as artifacts, so it shows on the feature's card."
        : `Follow the Code Change page${repos.length ? `, in ${repos.join(", ")}` : ""}. Return each pull request as a \`pull_request\` artifact, so it shows on the feature's card.`;

    const stackNote =
      mode === "stack" && base_branch
        ? [
            `Stacked PR mode (base branch: \`${base_branch}\`):`,
            stacked_on.length
              ? `This feature stacks on unmerged prerequisite(s): ${stacked_on.map((s) => `"${s.feature_name}" (${formatPrLabel({ number: s.pr_number, url: s.pr_url, head: s.head })})`).join("; ")}.`
              : `This feature stacks on base branch \`${base_branch}\`.`,
            `- Check out and create your new branch from \`${base_branch}\` (not the default branch).`,
            `- Open the pull request with \`base: "${base_branch}"\`.`,
            `- Include a retargeting/merge-order note in the PR description referencing the prerequisite PR${stacked_on[0]?.pr_number ? ` (#${stacked_on[0].pr_number}${stacked_on[0].pr_url ? `, ${stacked_on[0].pr_url}` : ""})` : ""} so it merges in order and retargets cleanly to the default branch once the base PR merges.`,
          ].join("\n")
        : "";

    const stackedUrls = new Set(stacked_on.map((s) => s.pr_url).filter(Boolean));
    const stackedHeads = new Set(stacked_on.map((s) => s.head));
    const otherOpenPrs = open_prs.filter((pr) => !(pr.url && stackedUrls.has(pr.url)) && !(pr.head && stackedHeads.has(pr.head)));
    const openPrsNote =
      builds_in === "repo" && otherOpenPrs.length > 0
        ? [
            "Open PRs currently active in target repo(s) (check for overlapping touchpoints per PR Stacking and Conflict Detection before branching):",
            ...otherOpenPrs.slice(0, 10).map((pr) => {
              const label = formatPrLabel(pr);
              const owner = pr.feature_name ? ` [feature: "${pr.feature_name}"]` : "";
              return `- ${pr.title || "Open PR"}${label ? ` (${label})` : ""}${owner}`;
            }),
          ].join("\n")
        : "";

    const prompt = [
      line,
      `Implement this feature: "${f.name}"${f.milestone ? `, in milestone "${f.milestone.name}"` : ""}.`,
      sat.length ? `It satisfies these requirements:\n${sat.map((t: string) => `- ${t}`).join("\n")}` : "",
      `Its architecture: ${a.name}${a.description ? `\n${a.description}` : ""}${a.diagram ? `\n\nDiagram (mermaid):\n${a.diagram}` : ""}`,
      stackNote,
      openPrsNote,
      how,
    ].filter(Boolean).join("\n\n");

    const sequencing = {
      mode,
      blocked,
      can_stack,
      base_branch,
      stacked_on,
      prerequisites,
      open_prs,
    };

    return {
      title: `Implement: ${f.name} [${f.ref_id}]`,
      prompt,
      feature: { ref_id: f.ref_id, name: f.name },
      builds_in,
      workflow: builds_in === "strut" ? "builder" : "job",
      kind: builds_in === "strut" ? "" : "Code Change",
      repos,
      base_branch,
      stacked_on,
      blocked,
      reason,
      sequencing,
    };
  },
});
